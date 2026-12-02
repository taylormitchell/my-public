import { mkdirSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { runProcess } from "./process";
import { OriRepositoryError } from "./repository-error";
import type { HostRequest, PlaceResult, SqlParam, SqlResult } from "./sqlite-host";
import type { RemoteLink } from "../shared/remote-file";

export type { SqlParam, SqlResult };

type SqliteLink = Extract<RemoteLink, { kind: "sqlite" }>;

const HOSTS_FILE = new URL("../../../infra/hosts.yml", import.meta.url);
const SSH_DIRECTORY = join(homedir(), ".cache", "ori");
const SSH_TIMEOUT_MS = 120_000;

/** The host name `tools/infra/hosts.yml` knows this machine by. */
export function currentHost(): string {
  return process.env.ORI_HOST ?? hostname().replace(/\.local$/, "");
}

function repoRootOf(host: string): string {
  let hosts: Record<string, { repo_root?: string }>;
  try {
    hosts = parse(readFileSync(HOSTS_FILE, "utf8")).hosts ?? {};
  } catch {
    throw new OriRepositoryError(`A database on ${host} cannot be reached from here: this Ori has no host list (tools/infra/hosts.yml)`);
  }
  const root = hosts[host]?.repo_root;
  if (!root) throw new OriRepositoryError(`${host} is not a host in tools/infra/hosts.yml (${Object.keys(hosts).join(", ")})`);
  return root;
}

/** Runs `request` against the SQLite file a link names: in this process when the file is on this host, otherwise by the same code on its host over SSH. */
export async function runOnHost(host: string, request: HostRequest): Promise<SqlResult | PlaceResult> {
  if (host === currentHost()) {
    let engine: typeof import("./sqlite-host");
    try {
      // Loaded by URL so a bundle for Node does not pull in bun:sqlite, which Node cannot load.
      engine = await import(new URL("./sqlite-host.ts", import.meta.url).href);
    } catch {
      throw new OriRepositoryError("SQLite databases need Bun, which this Ori is not running on");
    }
    try {
      return engine.handleRequest(request);
    } catch (error) {
      if (error instanceof engine.HostError) throw new OriRepositoryError(error.message, error.status);
      throw error;
    }
  }
  return runOverSsh(host, request);
}

async function runOverSsh(host: string, request: HostRequest): Promise<SqlResult | PlaceResult> {
  const script = process.env.ORI_SQLITE_REMOTE_SCRIPT ?? `${repoRootOf(host)}/tools/ori/src/server/sqlite-host.ts`;
  mkdirSync(SSH_DIRECTORY, { recursive: true, mode: 0o700 });
  const args = [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=5",
    "-o", "ControlMaster=auto",
    "-o", "ControlPersist=10m",
    "-o", `ControlPath=${join(SSH_DIRECTORY, "ssh-%C")}`,
    host,
    `"$HOME/.bun/bin/bun" '${script.replace(/'/g, "'\\''")}'`,
  ];
  const { exitCode, stdout, stderr } = await runProcess(["ssh", ...args], { input: JSON.stringify(request), timeout: SSH_TIMEOUT_MS }).catch((error: unknown) => {
    throw new OriRepositoryError(`Cannot run ssh to reach ${host}: ${error instanceof Error ? error.message : String(error)}`);
  });
  let reply: unknown;
  try {
    reply = JSON.parse(stdout);
  } catch {
    const detail = stderr.trim() || stdout.trim() || `exit code ${exitCode}`;
    throw new OriRepositoryError(`Could not run the database on ${host} over SSH: ${detail}`);
  }
  if (exitCode !== 0 && typeof reply === "object" && reply !== null && "error" in reply) {
    const status = Reflect.get(reply, "status") === 404 ? 404 : 400;
    throw new OriRepositoryError(String(reply.error), status);
  }
  return reply as SqlResult | PlaceResult;
}

export async function runSql(link: SqliteLink, sql: string, params?: SqlParam[]): Promise<SqlResult> {
  return (await runOnHost(link.host, { op: "sql", path: link.path, sql, ...(params ? { params } : {}) })) as SqlResult;
}

/** Puts a new database file at `link`'s place, empty or with `bytes`; false when a file is already there. */
export async function placeDatabase(link: SqliteLink, bytes?: Uint8Array): Promise<boolean> {
  const request: HostRequest = bytes ? { op: "store", path: link.path, base64: Buffer.from(bytes).toString("base64") } : { op: "create", path: link.path };
  return ((await runOnHost(link.host, request)) as PlaceResult).placed;
}
