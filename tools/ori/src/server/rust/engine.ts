import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OriRepositoryError } from "../repository-error";
import type { OriItem } from "../contracts";

interface NativeEngine {
  call(method: string, input: string): Promise<string>;
}

interface NativeModule {
  Engine: new (root: string) => NativeEngine;
}

type Answer = { ok: unknown } | { error: string; kind: "not-found" | "invalid" | "conflict" | "io"; step?: number };

const STATUS = { "not-found": 404, invalid: 400, conflict: 409, io: 400 } as const;

/** Where `core/scripts/build-node.ts` puts the Node-API library. */
export const NATIVE_LIBRARY = join(dirname(fileURLToPath(import.meta.url)), "../../../core/dist/ori-node.node");

let native: NativeModule | null = null;

/** `ORI_NATIVE_PATH`, the build in `core/dist`, or for a bundle (`build:node-cli`) the copy beside it. */
export function nativeLibraryPath(): string {
  if (process.env.ORI_NATIVE_PATH) return process.env.ORI_NATIVE_PATH;
  const beside = join(dirname(fileURLToPath(import.meta.url)), "ori-node.node");
  return !existsSync(NATIVE_LIBRARY) && existsSync(beside) ? beside : NATIVE_LIBRARY;
}

function loadNative(): NativeModule {
  if (native) return native;
  const path = nativeLibraryPath();
  if (!existsSync(path)) {
    throw new Error(`The Rust engine is not built (missing ${path}); run \`bun core/scripts/build-node.ts\` in tools/ori`);
  }
  native = createRequire(import.meta.url)(path) as NativeModule;
  return native;
}

export interface RustCheckpoint {
  feedCursor: number | null;
  feedDeviceId: string | null;
  gitCommit: string | null;
  dirtyPaths: string[];
  dirtyCheckedAt: number | null;
}

export interface RustOutcome {
  oldPath: string | null;
  item: OriItem | null;
  trash?: Record<string, unknown>;
  items?: OriItem[];
  changedPaths: string[];
}

export interface RustHistoryResult {
  label: string;
  direction: "undo" | "redo";
  step: number;
  /** The step that reverses this reversal, null when nothing applied. */
  next: number | null;
  applied: string[];
  conflicts: Array<{ effect: string; reason: string }>;
  residualEffects: string[];
  changedPaths: string[];
}

/** One Rust engine per workspace per process: the index, the write lock and every client's undo history live in it. */
export class RustEngine {
  private static readonly engines = new Map<string, RustEngine>();

  private native: NativeEngine | null = null;

  private constructor(readonly root: string) {}

  static open(root: string): RustEngine {
    let engine = RustEngine.engines.get(root);
    if (!engine) {
      engine = new RustEngine(root);
      RustEngine.engines.set(root, engine);
    }
    return engine;
  }

  /** The workspace is opened by the first call, so a server for a folder that does not exist yet can start. */
  async call<Result>(method: string, input: object = {}): Promise<Result> {
    this.native ??= new (loadNative().Engine)(this.root);
    const answer = JSON.parse(await this.native.call(method, JSON.stringify(input))) as Answer;
    if ("error" in answer) {
      const status = STATUS[answer.kind];
      throw Object.assign(new OriRepositoryError(answer.error, status), { step: answer.step });
    }
    return withSessions(answer.ok) as Result;
  }

  /** A route of the shared table (`core/ori-host/src/routes.rs`), answered as the server does; a route the table does not serve is a bug of the caller. */
  async route<Result>(path: string, body: object): Promise<Result> {
    const answer = await this.call<Result | null>("route", { path, body });
    if (answer === null) throw new Error(`The Rust engine does not serve ${path}`);
    return answer;
  }

  mutate(mutation: { op: string } & Record<string, unknown>, session: string | null): Promise<RustOutcome & { step?: number | null }> {
    return this.call<RustOutcome & { step?: number | null }>("mutate", { mutation, session });
  }
}

/** The server answers every link with its `session` details, null when it names no agent session; the engine leaves the key out. */
function withSessions(value: unknown): unknown {
  if (Array.isArray(value)) {
    for (const entry of value) withSessions(entry);
  } else if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.uri === "string" && "target" in record && !("session" in record)) record.session = null;
    for (const child of Object.values(record)) withSessions(child);
  }
  return value;
}
