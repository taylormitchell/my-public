import { DIRTY_CHECK_INTERVAL_MS, resolveChangeSource, type OriChangeSource, type OriChangeSourceOptions, type OriIndexCheckpoint } from "../change-source";
import type { RustCheckpoint, RustEngine } from "./engine";

export type OriIndexRefreshReason = "startup" | "catch-up" | "explicit" | "targeted-failure" | "mutation-failure";

export interface OriIndexReconciliationRun {
  scope: "items" | "references";
  reason: OriIndexRefreshReason;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  changedCount: number;
  deletedCount: number;
  retryCount: number;
  error: string | null;
}

interface RustIndexStatus {
  state: "missing" | "ready" | "stale" | "refreshing";
  schemaVersion: number;
  generation: number;
  indexedAt: string | null;
  lastDurationMs: number;
  itemCount: number;
  changedCount: number;
  referenceCount: number;
}

/** How often a process asks its change source whether anything changed. */
const HEAD_CHECK_INTERVAL_MS = 1_000;

/**
 * Keeps the Rust index current from the workspace's change source (feed, git
 * or walk), with the checkpoint stored in the Rust index.
 * Ori's own writes refresh the index inside the engine; this follows what
 * happened outside it.
 */
export class RustIndexCoordinator {
  private source: Promise<OriChangeSource> | null = null;
  private catchUpPromise: Promise<void> | null = null;
  private caughtUp = false;
  private lastCheckAt = 0;
  private dirtyKickedAt = 0;
  private lastError: string | null = null;
  private lastRuns: OriIndexReconciliationRun[] = [];

  /** `onChanged` tells `/changes/poll` clients when a catch-up brought in an outside change, as `ori-host`'s `catch_up` does. */
  constructor(private readonly engine: RustEngine, private readonly options: OriChangeSourceOptions, private readonly onChanged: () => Promise<void>) {}

  status() {
    return { running: this.catchUpPromise !== null, building: false, dirty: false, lastError: this.lastError, lastRuns: [...this.lastRuns] };
  }

  /** Cheap enough for every request: it asks the source at most once a second, and the dirty-file scan runs in the background. */
  async ensureFresh(): Promise<void> {
    if (this.caughtUp && Date.now() - this.lastCheckAt < HEAD_CHECK_INTERVAL_MS) {
      await this.catchUpPromise?.catch(() => undefined);
      return;
    }
    this.lastCheckAt = Date.now();
    const wasCaughtUp = this.caughtUp;
    const kickDirty = wasCaughtUp && Date.now() - this.dirtyKickedAt >= DIRTY_CHECK_INTERVAL_MS;
    await this.catchUp("catch-up", false, wasCaughtUp).catch(() => undefined);
    if (!wasCaughtUp) this.dirtyKickedAt = Date.now();
    if (kickDirty) {
      this.dirtyKickedAt = Date.now();
      void this.catchUp("catch-up", false).catch(() => undefined);
    }
  }

  requestRefresh(reason: OriIndexRefreshReason = "explicit"): Promise<void> {
    return this.catchUp(reason, true).catch(() => undefined);
  }

  async rebuild(reason: OriIndexRefreshReason = "explicit"): Promise<void> {
    await this.catchUpPromise?.catch(() => undefined);
    await this.track(reason, async () => {
      const source = await this.resolve();
      const before = await source.checkpoint(await this.known());
      const status = await this.engine.call<RustIndexStatus>("index-rebuild");
      await this.save(before);
      return status;
    });
  }

  async indexStatus(): Promise<RustIndexStatus> {
    return this.engine.call<RustIndexStatus>("index-status");
  }

  private catchUp(reason: OriIndexRefreshReason, force: boolean, skipDirty = false): Promise<void> {
    if (this.catchUpPromise) {
      if (!force) return this.catchUpPromise;
      return this.catchUpPromise.catch(() => undefined).then(() => this.catchUp(reason, true));
    }
    this.catchUpPromise = this.track(reason, async () => {
      const status = await this.runCatchUp(force, skipDirty);
      if (status) await this.onChanged();
      return status;
    }).finally(() => {
      this.catchUpPromise = null;
    });
    return this.catchUpPromise;
  }

  private async runCatchUp(force: boolean, skipDirty: boolean): Promise<RustIndexStatus | null> {
    const source = await this.resolve();
    const known = await this.known();
    if (!known || !source.recognizes(known)) return this.walk(source, known);
    const request = { force, skipDirty };
    if (await source.isCurrent(known, request)) {
      this.caughtUp = true;
      return null;
    }
    const caughtUp = await source.catchUp(known, request);
    if (caughtUp.type === "walk") return this.walk(source, known);
    if (caughtUp.type === "current") {
      this.caughtUp = true;
      return null;
    }
    const status = caughtUp.paths.length ? await this.engine.call<RustIndexStatus>("index-refresh", { paths: caughtUp.paths }) : null;
    await this.save(caughtUp.checkpoint);
    this.caughtUp = true;
    return status;
  }

  /** The source's position is read before the walk, so what changes during it is found next time. */
  private async walk(source: OriChangeSource, known: OriIndexCheckpoint | null): Promise<RustIndexStatus> {
    const before = await source.checkpoint(known);
    const status = await this.engine.call<RustIndexStatus>("index-rebuild");
    await this.save(before);
    this.caughtUp = true;
    return status;
  }

  private async known(): Promise<OriIndexCheckpoint | null> {
    const stored = await this.engine.call<RustCheckpoint>("checkpoint");
    return stored.dirtyCheckedAt === null ? null : { gitCommit: stored.gitCommit, dirtyPaths: stored.dirtyPaths, dirtyCheckedAt: stored.dirtyCheckedAt, feedCursor: stored.feedCursor, feedDeviceId: stored.feedDeviceId };
  }

  private async save(checkpoint: OriIndexCheckpoint): Promise<void> {
    await this.engine.call("set-checkpoint", checkpoint);
  }

  private resolve(): Promise<OriChangeSource> {
    this.source ??= resolveChangeSource(this.engine.root, this.options);
    return this.source;
  }

  private async track(reason: OriIndexRefreshReason, run: () => Promise<RustIndexStatus | null>): Promise<void> {
    const started = Date.now();
    try {
      const status = await run();
      this.lastError = null;
      if (!status) return;
      const record = { reason, startedAt: new Date(started).toISOString(), endedAt: new Date().toISOString(), durationMs: Date.now() - started, changedCount: status.changedCount, deletedCount: 0, retryCount: 0, error: null };
      this.lastRuns = [...this.lastRuns.filter((entry) => entry.scope !== "items"), { scope: "items", ...record }];
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }
}
