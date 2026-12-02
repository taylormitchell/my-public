import { Database } from "bun:sqlite";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Everything Ori does to a SQLite file, on the host that holds it. It imports only `bun:sqlite` and node
 * built-ins so another host can run it from its own checkout: `bun sqlite-host.ts` reads one JSON request from
 * stdin and writes one JSON result to stdout, or `{ "error": ... }` with a non-zero exit.
 */

export const ROW_LIMIT = 10_000;
const BUSY_TIMEOUT_MS = 5_000;

export type SqlParam = string | number | boolean | null;

export type HostRequest =
  | { op: "sql"; path: string; sql: string; params?: SqlParam[] }
  | { op: "create"; path: string }
  | { op: "store"; path: string; base64: string };

/** A blob in a result is `{ $blob: <byte length> }`; its bytes stay in the database. */
export type SqlValue = string | number | null | { $blob: number };

export interface SqlResult {
  columns: string[];
  rows: SqlValue[][];
  /** Rows the statement or script inserted, updated, or deleted. */
  changes: number;
  /** The rowid of the last row the request inserted, or 0 when it inserted none. */
  lastInsertRowid: number;
  /** True when the statement had more than `ROW_LIMIT` rows and the rest were left out. */
  truncated: boolean;
}

/** Whether a file path was free to take; false means something already holds it and nothing was written. */
export interface PlaceResult {
  placed: boolean;
}

export class HostError extends Error {
  constructor(message: string, readonly status: 400 | 404 = 400) {
    super(message);
  }
}

export function handleRequest(request: HostRequest): SqlResult | PlaceResult {
  switch (request.op) {
    case "sql": return runSql(request.path, request.sql, request.params);
    case "create": return place(request.path, (path) => {
      const database = new Database(path);
      database.run("PRAGMA journal_mode = WAL");
      database.close();
    });
    case "store": return place(request.path, (path) => writeFileSync(path, Buffer.from(request.base64, "base64")));
  }
}

function runSql(path: string, sql: string, params: SqlParam[] = []): SqlResult {
  if (!existsSync(path)) throw new HostError(`No database at ${path}`, 404);
  let database: Database;
  try {
    database = new Database(path, { readwrite: true, safeIntegers: true });
  } catch (error) {
    throw new HostError(`Cannot open ${path}: ${errorMessage(error)}`);
  }
  try {
    database.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    const changesBefore = totalChanges(database);
    let columns: string[] = [];
    let rows: SqlValue[][] = [];
    let truncated = false;
    const statement = database.prepare(sql);
    // A prepared statement runs only the first statement of its text, so a script without parameters goes to exec.
    if (params.length === 0 && hasMoreStatements(sql, statement.toString())) {
      statement.finalize();
      database.exec(sql);
    } else {
      const bound = params.map((param) => (typeof param === "boolean" ? Number(param) : param));
      const values = statement.columnNames.length > 0 ? statement.values(...bound) : (statement.run(...bound), []);
      columns = columnNames(database, sql, statement.columnNames, values[0]?.length ?? 0);
      truncated = values.length > ROW_LIMIT;
      rows = values.slice(0, ROW_LIMIT).map((row) => row.map(resultValue));
      statement.finalize();
    }
    const changes = totalChanges(database) - changesBefore;
    const inserted = database.prepare("select last_insert_rowid()").values()[0]![0];
    return { columns, rows, changes, lastInsertRowid: Number(inserted), truncated };
  } catch (error) {
    throw error instanceof HostError ? error : new HostError(errorMessage(error));
  } finally {
    database.close();
  }
}

function totalChanges(database: Database): number {
  return Number(database.prepare("select total_changes()").values()[0]![0]);
}

/** Whether `sql` holds anything after the first statement, which `first` is the text of. Comments and semicolons do not count. */
function hasMoreStatements(sql: string, first: string): boolean {
  const start = sql.indexOf(first.replace(/;\s*$/, ""));
  if (start < 0) return false;
  const rest = sql.slice(start + first.replace(/;\s*$/, "").length);
  return rest.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, "").replace(/[\s;]/g, "") !== "";
}

/** The statement's column names. SQLite lists a repeated name once per column but Bun lists it once, so a short list is rebuilt from a wrapping select, which numbers repeats (`id`, `id:1`). */
function columnNames(database: Database, sql: string, names: string[], width: number): string[] {
  if (names.length === width || width === 0) return names;
  try {
    const wrapped = database.prepare(`select * from (${sql.replace(/[\s;]+$/, "")}\n)`);
    const rebuilt = wrapped.columnNames;
    wrapped.finalize();
    if (rebuilt.length === width) return rebuilt;
  } catch {}
  return Array.from({ length: width }, (_, index) => names[index] ?? `column${index + 1}`);
}

function resultValue(value: unknown): SqlValue {
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  if (value instanceof Uint8Array) return { $blob: value.byteLength };
  return String(value);
}

/** Writes a new file at `path` through `write`, creating its folders, and refuses to replace anything. The file appears whole or not at all. */
function place(path: string, write: (path: string) => void): PlaceResult {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) return { placed: false };
  const staged = `${path}.ori-${process.pid}.tmp`;
  try {
    write(staged);
    linkSync(staged, path);
    return { placed: true };
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "EEXIST") return { placed: false };
    throw error;
  } finally {
    rmSync(staged, { force: true });
    rmSync(`${staged}-wal`, { force: true });
    rmSync(`${staged}-shm`, { force: true });
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

if (import.meta.main) {
  try {
    const result = handleRequest(JSON.parse(readFileSync(0, "utf8")) as HostRequest);
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    process.stdout.write(JSON.stringify({ error: errorMessage(error), status: error instanceof HostError ? error.status : 400 }));
    process.exitCode = 1;
  }
}
