import { z } from "zod";
import { runProcess } from "./process";
import { openGitWorkspace, type OriGitWorkspace } from "./git-changes";

/** Where the index's change source stood when the index last caught up. */
export interface OriIndexCheckpoint {
  gitCommit: string | null;
  dirtyPaths: string[];
  dirtyCheckedAt: number;
  feedCursor: number | null;
  feedDeviceId: string | null;
}

/**
 * What a change feed reports: every path whose file state changed since the
 * cursor you passed, deletions included, as workspace-relative POSIX paths,
 * plus the latest cursor and the id of the device whose journal the cursors
 * count in. `reset` means the feed cannot say what changed (the cursor is 0
 * or older than it remembers), so the whole workspace must be walked; cursor 0
 * always answers reset, with the latest cursor, which is how a reader gets the
 * cursor to ask from after a walk. This is the JSON
 * `tide changes --since <cursor> --json` prints.
 */
export const OriFeedChangesSchema = z.object({
  deviceId: z.string(),
  cursor: z.number().int().nonnegative(),
  reset: z.boolean(),
  paths: z.array(z.string()),
});
export type OriFeedChanges = z.infer<typeof OriFeedChangesSchema>;

/** Asks a change feed what changed since `cursor`. */
export type OriChangeFeed = (cursor: number) => Promise<OriFeedChanges>;

export interface OriCatchUpRequest {
  /** An explicit refresh: look at everything the source can look at now. */
  force: boolean;
  /** Only follow cheap signals; leave the expensive scan to the background. */
  skipDirty: boolean;
}

export type OriSourceCatchUp =
  | { type: "current" }
  | { type: "changed"; paths: string[]; checkpoint: OriIndexCheckpoint }
  | { type: "walk" };

/**
 * Where the index learns what changed outside Ori. A source reads the
 * checkpoint the index stored last time and says which paths changed since,
 * or that it cannot, in which case the coordinator walks the workspace.
 */
export interface OriChangeSource {
  readonly kind: "git" | "feed" | "walk";
  /**
   * Where the source stands now. Read before a full walk so that anything
   * changing during it is found next time. `known` is the checkpoint to keep
   * when the source cannot answer.
   */
  checkpoint(known: OriIndexCheckpoint | null): Promise<OriIndexCheckpoint>;
  /** Whether a stored checkpoint came from this kind of source; otherwise walk. */
  recognizes(known: OriIndexCheckpoint): boolean;
  /** A cheap check outside the write lock: true only when nothing can have changed. */
  isCurrent(known: OriIndexCheckpoint, request: OriCatchUpRequest): Promise<boolean>;
  /** Inside the write lock. */
  catchUp(known: OriIndexCheckpoint, request: OriCatchUpRequest): Promise<OriSourceCatchUp>;
}

export interface OriChangeSourceOptions {
  /** A change feed supplied by the embedding host. */
  changeFeed?: OriChangeFeed;
  /** The workspace's change feed command from the global config, if any. */
  changeFeedCommand?(): Promise<string[] | null>;
  /** Nothing but Ori writes the workspace on this machine. */
  soleWriter?(): Promise<boolean>;
}

/** The dirty-file check runs at most this often, shared by every process. */
export const DIRTY_CHECK_INTERVAL_MS = 30_000;
/** After a feed fails, the index walks once and then leaves the feed alone this long. */
const FEED_RETRY_INTERVAL_MS = 60_000;
const FEED_COMMAND_TIMEOUT_MS = 30_000;

/**
 * An injected feed wins, then a configured command, then the sole-writer
 * setting, then git, and a workspace outside git is walked.
 */
export async function resolveChangeSource(
  root: string,
  options: OriChangeSourceOptions,
): Promise<OriChangeSource> {
  if (options.changeFeed) return feedSource(options.changeFeed);
  const command = await options.changeFeedCommand?.();
  if (command) return feedSource(commandFeed(command, root));
  if (await options.soleWriter?.()) return walkSource();
  const git = await openGitWorkspace(root);
  return git && await git.head() ? gitSource(git) : walkSource();
}

function emptyCheckpoint(overrides: Partial<OriIndexCheckpoint> = {}): OriIndexCheckpoint {
  return {
    gitCommit: null,
    dirtyPaths: [],
    dirtyCheckedAt: Date.now(),
    feedCursor: null,
    feedDeviceId: null,
    ...overrides,
  };
}

/** No outside changes are known: the index is walked when it has no checkpoint or on explicit refresh. */
export function walkSource(): OriChangeSource {
  return {
    kind: "walk",
    checkpoint: async () => emptyCheckpoint(),
    recognizes: () => true,
    isCurrent: async (_known, request) => !request.force,
    catchUp: async () => ({ type: "walk" }),
  };
}

/**
 * Commits since the checkpoint, plus the working tree's dirty paths. HEAD is
 * checked on every call, the dirty check only when due.
 */
export function gitSource(git: OriGitWorkspace): OriChangeSource {
  const dirtyDue = (checkedAt: number, request: OriCatchUpRequest) =>
    request.force || (!request.skipDirty && Date.now() - checkedAt >= DIRTY_CHECK_INTERVAL_MS);
  return {
    kind: "git",
    async checkpoint() {
      const head = await git.head();
      return emptyCheckpoint({ gitCommit: head, dirtyPaths: head ? await git.dirtyPaths() : [] });
    },
    recognizes: (known) => known.gitCommit !== null,
    async isCurrent(known, request) {
      const head = await git.head();
      return head !== null && known.gitCommit === head && !dirtyDue(known.dirtyCheckedAt, request);
    },
    async catchUp(known, request) {
      const head = await git.head();
      if (!head || !known.gitCommit) return { type: "walk" };
      const checkDirty = dirtyDue(known.dirtyCheckedAt, request);
      if (known.gitCommit === head && !checkDirty) return { type: "current" };
      const committed = known.gitCommit === head
        ? []
        : await git.changedBetween(known.gitCommit, head).catch(() => null);
      if (!committed) return { type: "walk" };
      const dirtyNow = checkDirty ? await git.dirtyPaths() : known.dirtyPaths;
      return {
        type: "changed",
        paths: [...committed, ...dirtyNow, ...(checkDirty ? known.dirtyPaths : [])],
        checkpoint: {
          gitCommit: head,
          dirtyPaths: dirtyNow,
          dirtyCheckedAt: checkDirty ? Date.now() : known.dirtyCheckedAt,
          feedCursor: null,
          feedDeviceId: null,
        },
      };
    },
  };
}

/**
 * The feed's paths since the stored cursor. A cursor counts in one device's
 * journal, so a feed that now names another device is a reset. A feed that
 * fails is walked around once and then left alone for a minute, keeping the old cursor so
 * what it reports afterwards still covers the gap.
 */
export function feedSource(feed: OriChangeFeed): OriChangeSource {
  let failedAt = 0;
  const read = async (cursor: number): Promise<OriFeedChanges | null> => {
    try {
      const changes = await feed(cursor);
      failedAt = 0;
      return changes;
    } catch {
      failedAt = Date.now();
      return null;
    }
  };
  // A feed with no entries yet answers cursor 0 with a reset; there is nothing to walk for.
  const nothingNew = (known: OriIndexCheckpoint, changes: OriFeedChanges) =>
    changes.deviceId === known.feedDeviceId &&
    (!changes.reset || changes.cursor === 0) &&
    changes.paths.length === 0 &&
    changes.cursor === known.feedCursor;
  return {
    kind: "feed",
    async checkpoint(known) {
      const latest = await read(0);
      return latest
        ? emptyCheckpoint({ feedCursor: latest.cursor, feedDeviceId: latest.deviceId })
        : known ?? emptyCheckpoint();
    },
    recognizes: (known) => known.feedCursor !== null && known.feedDeviceId !== null,
    async isCurrent(known, request) {
      if (!request.force && failedAt && Date.now() - failedAt < FEED_RETRY_INTERVAL_MS) return true;
      const changes = await read(known.feedCursor ?? 0);
      return changes !== null && nothingNew(known, changes);
    },
    async catchUp(known) {
      const changes = await read(known.feedCursor ?? 0);
      if (changes && nothingNew(known, changes)) return { type: "current" };
      if (!changes || changes.reset || changes.deviceId !== known.feedDeviceId || changes.cursor < (known.feedCursor ?? 0)) {
        return { type: "walk" };
      }
      return {
        type: "changed",
        paths: changes.paths.filter(isWorkspacePath),
        checkpoint: emptyCheckpoint({ feedCursor: changes.cursor, feedDeviceId: changes.deviceId }),
      };
    },
  };
}

/** Runs `<command> --since <cursor> --json`, as `tide changes <config>` takes it. */
export function commandFeed(command: string[], cwd: string): OriChangeFeed {
  return async (cursor) => {
    const { stdout, stderr, exitCode } = await runProcess(
      [...command, "--since", String(cursor), "--json"],
      { cwd, timeout: FEED_COMMAND_TIMEOUT_MS },
    );
    if (exitCode !== 0) throw new Error(`${command[0]} failed: ${stderr.trim() || `exit ${exitCode}`}`);
    return OriFeedChangesSchema.parse(JSON.parse(stdout));
  };
}

function isWorkspacePath(path: string): boolean {
  return path !== "" && !path.startsWith("/") && !path.split("/").includes("..");
}
