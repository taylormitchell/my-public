import type { RustHost } from "./host";

export interface OriTrashEntry {
  id: string;
  groupId: string;
  command: string;
  removedAt: string;
  originalPath: string;
  previousPath: string | null;
  nextPath: string | null;
  positionAvailable: boolean;
}
export interface OriTrashFailure {
  path: string;
  error: string;
  trashPath?: string;
  id?: string;
  changed?: boolean;
}
export interface OriTrashPlacement {
  parentPath: string;
  beforePath?: string;
  afterPath?: string;
  positionAvailable?: boolean;
}
export interface OriTrashPasteCutResult {
  id: string;
  path: string;
  mode: "moved" | "duplicate";
}
type OriTrashRemoval = { results: Array<{ path: string; trashPath: string }>; failures: OriTrashFailure[] };

type Removed = OriTrashRemoval & { records: OriTrashEntry[] };
type Restored = { results: Array<{ id: string; path: string; positionAvailable: boolean }>; failures: OriTrashFailure[] };
type Deleted = { results: Array<{ id: string; path: string }>; failures: OriTrashFailure[] };


const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Trash: removal, restore, permanent deletion and cut paste, each an engine mutation. */
export class RustTrashService {
  constructor(private readonly rust: RustHost) {}

  remove(paths: string[], command = "Remove", targets?: unknown): Promise<Removed> {
    return this.rust.mutate({ op: "remove", paths: [...new Set(paths)], command, targets }).then((outcome) => outcome.trash as unknown as Removed);
  }

  async preview(id: string): Promise<unknown> {
    return this.rust.engine.route("/trash/preview", { id });
  }

  restore(ids: string[]): Promise<Restored> {
    return this.rust.mutate({ op: "restore", ids: [...new Set(ids)] }).then((outcome) => outcome.trash as unknown as Restored);
  }

  deletePermanently(ids: string[]): Promise<Deleted> {
    return this.rust.mutate({ op: "delete-permanently", ids: [...new Set(ids)] }).then((outcome) => outcome.trash as unknown as Deleted);
  }

  pasteCut(id: string, placement: OriTrashPlacement, currentPath?: string): Promise<OriTrashPasteCutResult> {
    return this.rust
      .mutate({
        op: "paste-cut",
        id,
        parentPath: placement.parentPath,
        currentPath,
        ...(placement.beforePath ?? placement.afterPath ? { relativeTo: placement.beforePath ?? placement.afterPath } : {}),
        position: placement.beforePath ? "above" : placement.afterPath ? "below" : "end",
      })
      .then((outcome) => ({ id, path: outcome.oldPath!, mode: outcome.trash!.mode as OriTrashPasteCutResult["mode"] }));
  }

  async pasteCutMany(
    entries: Array<{ id: string; currentPath?: string }>,
    placement: OriTrashPlacement,
  ): Promise<{ results: OriTrashPasteCutResult[]; failures: OriTrashFailure[] }> {
    const results: OriTrashPasteCutResult[] = [];
    const failures: OriTrashFailure[] = [];
    let next = placement;
    for (const entry of entries) {
      try {
        const result = await this.pasteCut(entry.id, next, entry.currentPath);
        results.push(result);
        next = { parentPath: placement.parentPath, afterPath: result.path, positionAvailable: true };
      } catch (error) {
        failures.push({ id: entry.id, path: entry.id, error: message(error) });
      }
    }
    return { results, failures };
  }

  async list(): Promise<{ entries: OriTrashEntry[]; unavailable: OriTrashFailure[] }> {
    return { entries: await this.rust.engine.call<OriTrashEntry[]>("trash-list"), unavailable: [] };
  }
}
