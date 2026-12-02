import { Database } from "#sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

// Waiting happens in the async retry loop below, never inside SQLite, so a
// process waiting for another's catch-up keeps handling input.
const BUSY_TIMEOUT_MS = 0;
const DEFAULT_WAIT_MS = 5_000;

export interface OriIndexWriteLock {
  readonly database: Database;
  commit(): void;
  rollback(): void;
}

// Opening a connection makes SQLite parse the whole schema again, which costs
// more than most queries here, so each process keeps one reader and one writer
// per database. Writers take turns in process; other processes still contend
// through BEGIN IMMEDIATE.
const readers = new Map<string, Database>();
const writers = new Map<string, { database: Database; turn: Promise<void> }>();

/** A shared read-only connection. Callers never close it. */
export function readDatabase(databasePath: string): Database {
  let database = readers.get(databasePath);
  if (!database) {
    database = new Database(databasePath, { readonly: true });
    database.exec("PRAGMA busy_timeout = 5000;");
    readers.set(databasePath, database);
  }
  return database;
}

export async function acquireIndexWriteLock(
  databasePath: string,
  waitMs = DEFAULT_WAIT_MS,
): Promise<OriIndexWriteLock> {
  let writer = writers.get(databasePath);
  if (!writer) {
    await mkdir(dirname(databasePath), { recursive: true });
    writer = writers.get(databasePath);
  }
  if (!writer) {
    const database = new Database(databasePath, { create: true });
    database.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
    writer = { database, turn: Promise.resolve() };
    writers.set(databasePath, writer);
  }
  const { database } = writer;
  const previous = writer.turn;
  let release!: () => void;
  writer.turn = new Promise((resolve) => { release = resolve; });
  await previous;

  const deadline = Date.now() + waitMs;
  while (true) {
    try {
      database.exec("PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA journal_mode = WAL;");
      database.exec("BEGIN IMMEDIATE");
      let active = true;
      return {
        database,
        commit: () => {
          if (!active) return;
          database.exec("COMMIT");
          active = false;
          release();
        },
        rollback: () => {
          if (!active) return;
          try {
            database.exec("ROLLBACK");
          } finally {
            active = false;
            release();
          }
        },
      };
    } catch (error) {
      if (!isBusy(error) || Date.now() >= deadline) {
        release();
        throw error;
      }
      await delay(Math.min(50, Math.max(1, deadline - Date.now())));
    }
  }
}

export async function withIndexWriteTransaction<T>(
  databasePath: string,
  write: (database: Database) => T,
  waitMs = DEFAULT_WAIT_MS,
): Promise<T> {
  const lock = await acquireIndexWriteLock(databasePath, waitMs);
  try {
    const result = write(lock.database);
    lock.commit();
    return result;
  } catch (error) {
    lock.rollback();
    throw error;
  }
}

function isBusy(error: unknown): boolean {
  return (
    error instanceof Error &&
    /database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(
      error.message,
    )
  );
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
