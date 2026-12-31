import { chmod, link, rename, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { OriComment, OriItem, OriPasteItem } from "../contracts";
import type { ItemDisplay } from "../../shared/item-display";
import type { PlacementPosition } from "../../shared/query-order";
import type { TextIndentDirection } from "../../shared/text-indentation";
import { OriRepositoryError } from "../repository-error";
import { validateQueryDefinition } from "../query-validation";
import type { RustHost } from "./host";
import type { RustOutcome } from "./engine";

/** `query` creates a folder with a query. */
export type CreatableOriType = "todo" | "query" | "file" | "md" | "folder" | "symlink";

export interface CreateItemInput {
  parentPath: string;
  title: string;
  /** Physical/document name when it differs from display metadata. */
  name?: string;
  type: CreatableOriType;
  targetPath?: string;
  body?: string;
  description?: string;
  fields?: Record<string, unknown>;
  relativeTo?: string;
  position?: PlacementPosition;
  exactName?: boolean;
  /** Reject collisions instead of allocating a copy suffix. */
  strictName?: boolean;
  asOf?: string;
  /** How the new entry shows in Document, stored with its placement. */
  display?: ItemDisplay;
  /** Creates a missing parent directory instead of failing, as a query always does. */
  createParent?: boolean;
}

export interface CreateManyInput {
  parentPath: string;
  texts: string[];
  relativeTo?: string;
  position?: PlacementPosition;
}

export interface PasteEntriesInput {
  parentPath: string;
  items: OriPasteItem[];
  relativeTo?: string;
  position?: PlacementPosition;
}

export interface UpdateFileContentInput {
  path: string;
  body: string;
  expectedHash?: string;
  continues?: boolean;
}

export interface MoveItemInput {
  path: string;
  parentPath: string;
  relativeTo?: string;
  position?: PlacementPosition;
}

export type CopyItemInput = MoveItemInput;

interface Clock {
  asOf?: string;
  timeZone?: string;
}

export interface ReorderInput extends Clock {
  hostKind: "listing" | "query";
  hostPath: string;
  path: string;
  relativeTo?: string;
  position: "above" | "below" | "end";
}

export interface ReorderItemsInput extends Clock {
  hostKind: "listing" | "query";
  hostPath: string;
  paths: string[];
  relativeTo?: string;
  position: PlacementPosition;
}

export interface TodoUpdatePatch {
  title?: string;
  description?: string | null;
  status?: string;
  body?: string;
  schedule?: Record<string, unknown> | null;
  blocked?: Record<string, unknown> | null;
  review?: { ask: string; url?: string } | null;
  assignee?: string | null;
  owner?: string | null;
  next?: string | null;
  url?: string | null;
  links?: string[];
  upvotes?: number;
  reminder?: Record<string, unknown> | null;
  events?: unknown[] | null;
}

type MoveAndLinkResult = { moved: Array<{ oldPath: string; item: OriItem }>; linked: OriItem[] };
type ShiftManyResult = { changedPaths: string[]; skippedPaths: string[]; failures: Array<{ path: string; error: string }>; changedCount: number; skippedCount: number };
type MovePlacement = { relativeTo?: string; position?: PlacementPosition };

/** Every workspace write the server makes, each one engine mutation (or a few, for a batch). */
export class RustMutationService {
  constructor(private readonly rust: RustHost) {}

  private async mutate(mutation: { op: string } & Record<string, unknown>): Promise<RustOutcome> {
    return this.rust.mutate(mutation);
  }

  private async requireBlocker(by: unknown, currentPath?: string): Promise<void> {
    if (typeof by !== "string") return;
    const [blocker] = await this.rust.todoReferences([by]);
    if (!blocker) throw new OriRepositoryError(`Blocking todo not found: ${by}`);
    if (currentPath && blocker.path === currentPath) throw new OriRepositoryError("A todo cannot block itself");
  }

  private async withBlockerChecked<Result>(blocked: unknown, currentPath: string | undefined, run: () => Promise<Result>): Promise<Result> {
    if (typeof blocked === "object" && blocked !== null) {
      await this.requireBlocker(Reflect.get(blocked, "by"), currentPath);
    }
    return run();
  }

  create(input: CreateItemInput): Promise<OriItem> {
    return (() => this.withBlockerChecked(input.fields?.blocked, undefined, async () => {
        if (input.type === "query") validateQueryDefinition(input.fields);
        return (await this.mutate({ op: "create", ...input })).item!;
      }))();
  }

  /** Puts the file at `source`, of any content, into a folder under the first free name `name(copy)` gives; `create` takes only text. The engine records no undo step for it. */
  async addBinary(parentPath: string, name: (copy: number) => string, source: string): Promise<OriItem> {
    for (let copy = 1; ; copy += 1) {
      const path = parentPath ? `${parentPath}/${name(copy)}` : name(copy);
      try {
        await link(source, join(this.rust.engine.root, path));
      } catch (error) {
        if (Reflect.get(error as object, "code") === "EEXIST") continue;
        throw error;
      }
      return this.binaryChanged(path);
    }
  }

  /** Puts the file at `source` in place of the file at `path`, in one step. The engine records no undo step for it; Tide holds the version before. */
  async replaceBinary(path: string, source: string): Promise<OriItem> {
    const absolute = join(this.rust.engine.root, path);
    await chmod(source, (await stat(absolute)).mode);
    await rename(source, absolute);
    return this.binaryChanged(path);
  }

  private async binaryChanged(path: string): Promise<OriItem> {
    const { engine } = this.rust;
    await engine.call("index-refresh", { paths: [path] });
    await this.rust.changed([path], null);
    return engine.call<OriItem>("get", { path });
  }

  createMany(input: CreateManyInput): Promise<OriItem[]> {
    return (async () => (await this.mutate({ op: "create-many", ...input })).items!)();
  }

  move(input: MoveItemInput): Promise<{ oldPath: string; item: OriItem }> {
    return (async () => {
        const outcome = await this.mutate({ op: "move", ...input });
        return { oldPath: outcome.oldPath ?? input.path, item: outcome.item! };
      })();
  }

  moveItems(input: { paths: string[]; parentPath: string } & MovePlacement): Promise<Array<{ oldPath: string; item: OriItem }>> {
    return (async () => {
        const outcome = await this.mutate({ op: "move-many", ...input });
        const results = outcome.items!.map((item, index) => ({ oldPath: input.paths[index]!, item }));
        return results;
      })();
  }

  copy(input: CopyItemInput): Promise<OriItem> {
    return (async () => (await this.mutate({ op: "copy", ...input })).item!)();
  }

  pasteMany(input: PasteEntriesInput): Promise<OriItem[]> {
    return (async () => (await this.mutate({ op: "paste", ...input })).items!)();
  }

  reorder(input: ReorderInput): Promise<OriItem> {
    return (async () => {
        const outcome = await this.mutate({ op: "reorder", hostKind: input.hostKind, hostPath: input.hostPath, paths: [input.path], relativeTo: input.relativeTo, position: input.position, asOf: input.asOf, timeZone: input.timeZone });
        return input.hostKind === "listing" ? outcome.items![0]! : this.rust.engine.call<OriItem>("get", { path: input.hostPath });
      })();
  }

  reorderItems(input: ReorderItemsInput): Promise<{ items: OriItem[] }> {
    return (async () => ({ items: (await this.mutate({ op: "reorder", hostKind: input.hostKind, hostPath: input.hostPath, paths: input.paths, relativeTo: input.relativeTo, position: input.position, asOf: input.asOf, timeZone: input.timeZone })).items! }))();
  }

  moveAndLeaveLinks(input: { paths: string[]; parentPath: string } & MovePlacement): Promise<{ results: Array<{ oldPath: string; item: OriItem }> }> {
    return (async () => {
        const outcome = await this.mutate({ op: "move-and-leave-links", ...input });
        return { results: (outcome.trash as unknown as Array<{ oldPath: string; item: OriItem }>).map(({ oldPath, item }) => ({ oldPath, item })) };
      })();
  }

  moveAndLink(input: { parentPath: string; items: Array<{ kind: "move"; path: string } | OriPasteItem> } & MovePlacement): Promise<MoveAndLinkResult> {
    return (async () => (await this.mutate({ op: "move-and-link", ...input })).trash as unknown as MoveAndLinkResult)();
  }

  setDirectoryOrder(path: string, orderedPaths: string[]): Promise<void> {
    return (async () => void (await this.mutate({ op: "set-directory-order", path, orderedPaths })))();
  }

  retargetSymlink(path: string, targetPath: string): Promise<OriItem> {
    return (async () => (await this.mutate({ op: "retarget-symlink", path, targetPath })).item!)();
  }

  shiftMany(input: { entries: Array<{ path: string; expectedHash: string }>; direction: TextIndentDirection }): Promise<ShiftManyResult> {
    return (async () => (await this.mutate({ op: "shift-many", ...input })).trash as unknown as ShiftManyResult)();
  }

  setItemDisplay(input: { paths: string[]; display: ItemDisplay }): Promise<{ paths: string[] }> {
    return (async () => {
        await this.mutate({ op: "set-display", ...input });
        return { paths: input.paths };
      })();
  }

  setDirectoryDisplay(input: { path: string; display: ItemDisplay }): Promise<{ path: string }> {
    return (async () => {
        await this.mutate({ op: "set-directory-display", ...input });
        return { path: input.path };
      })();
  }

  rename(path: string, title: string, field: "title" | "name" = "title"): Promise<{ oldPath: string; item: OriItem }> {
    return (async () => {
        const outcome = await this.mutate({ op: "rename", path, title, field });
        return { oldPath: outcome.oldPath ?? path, item: outcome.item! };
      })();
  }

  updateTodo(path: string, patch: TodoUpdatePatch, clock: { asOf?: string; timeZone?: string } = {}): Promise<OriItem> {
    return (() => this.withBlockerChecked(patch.blocked, path, async () => (await this.mutate({ op: "update-todo", path, patch, ...clock })).item!))();
  }

  setTodoCompleted(path: string, completed: boolean, asOf?: string, timeZone?: string): Promise<{ item: OriItem; advanced: boolean }> {
    return (async () => {
        const outcome = await this.mutate({ op: "complete", path, completed, asOf, timeZone });
        return { item: outcome.item!, advanced: outcome.trash?.advanced === true };
      })();
  }

  completeTodos(input: { paths: string[]; completed: boolean } & Clock): Promise<Array<{ item: OriItem; advanced: boolean }>> {
    return (async () => {
        const results: Array<{ item: OriItem; advanced: boolean }> = [];
        for (const path of new Set(input.paths)) results.push(await this.setTodoCompleted(path, input.completed, input.asOf, input.timeZone));
        return results;
      })();
  }

  scheduleTodoLater(path: string, asOf?: string): Promise<{ item: OriItem; days: number }> {
    return (async () => {
        const outcome = await this.mutate({ op: "schedule-later", path, asOf });
        return { item: outcome.item!, days: outcome.trash!.days as number };
      })();
  }

  addComment(input: { path: string; body: string; summary?: string; tag?: string; about?: string; author?: string | null; name?: string }): Promise<OriComment> {
    return (async () => {
        const outcome = await this.mutate({ op: "add-comment", ...input });
        return this.rust.engine.route<OriComment>("/comments/get", { path: outcome.oldPath! });
      })();
  }

  async appendTodoLog(input: { path: string; body: string; summary?: string; name?: string; author?: string | null }) {
    const comment = await this.addComment(input);
    return { path: comment.path, name: comment.name, createdAt: comment.createdAt!, summary: comment.summary, author: comment.author, body: comment.body };
  }

  /** The name a link to `targetPath` gets: its last segment, or the workspace's folder name for the root. */
  linkName(targetPath: string): string {
    return targetPath.split("/").at(-1) || basename(this.rust.engine.root) || "workspace";
  }

  updateComment(input: { path: string; summary?: string | null; body?: string }): Promise<OriComment> {
    return (async () => {
        await this.mutate({ op: "update-comment", ...input });
        return this.rust.engine.route<OriComment>("/comments/get", { path: input.path });
      })();
  }

  updateListingField(input: { path: string; field: "query" | "sort" | "group"; value: string | null }): Promise<OriItem> {
    return (async () => (await this.mutate({ op: "update-listing-field", ...input })).item!)();
  }

  setFieldOrder(path: string, names: string[]): Promise<OriItem> {
    return (async () => (await this.mutate({ op: "set-field-order", path, names })).item!)();
  }

  removeQuery(path: string): Promise<OriItem> {
    return (async () => (await this.mutate({ op: "remove-query", path })).item!)();
  }

  clearQueryResultOrder(path: string): Promise<OriItem> {
    return (async () => (await this.mutate({ op: "clear-query-result-order", path })).item!)();
  }

  async updateFileContent(input: UpdateFileContentInput): Promise<OriItem> {
    return (await this.mutate({ op: "write-file", path: input.path, body: input.body, expectedHash: input.expectedHash, continues: input.continues })).item!;
  }
}
