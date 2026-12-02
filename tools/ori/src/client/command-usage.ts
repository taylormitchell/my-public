import type { ActionTarget } from "./actions";
import type { CommandId } from "./commands";
import { isDirectoryItem } from "./types";

const FLUSH_INTERVAL_MS = 60_000;

/** Where a command was run from: one door to the command (PRODUCT principle 4). */
export type CommandSurface =
  | "web.menu"
  | "web.sheet.strip"
  | "web.sheet.rows"
  | "web.sheet.more"
  | "web.selection-toolbar"
  | "web.command-search"
  | "web.keys"
  | "web.field-menu"
  | "tui.keys"
  | "tui.command-bar"
  | "tui.slash";

/** The door a command came through, which a surface hands to the command it runs. */
export type CommandOrigin = {
  surface: CommandSurface;
  /** The submenu the command sat in, such as More or Copy as. */
  submenu?: string;
  /** Names the target where the surface knows better than the command's own targets, such as a search result. */
  target?: string;
};

export type CommandUse = {
  /** A command ID, or a typed command's kind. */
  command: string;
  surface: CommandSurface;
  submenu?: string;
  /** The kind of thing it acted on, such as todo, folder, selection, or page:todo for a page header. */
  target?: string;
};

export type CommandUseSummary = CommandUse & { count: number };

const CURSOR_MOVES = new Set<CommandId>([
  "selection.next", "selection.previous", "selection.first", "selection.last",
  "selection.half-page-down", "selection.half-page-up", "selection.page-down", "selection.page-up",
  "selection.extend-next", "selection.extend-previous",
]);

/** Cursor steps are not commands anyone places in a menu, and would outnumber everything else. */
export function isCursorMove(id: string): boolean {
  return CURSOR_MOVES.has(id as CommandId);
}

/**
 * The kind of thing a command acted on, named the way a menu's target is: the
 * selection when it holds several rows, `page:<kind>` for an opened item's
 * header, and `query-result:<kind>` for a row in query results.
 */
export function commandTarget(targets: ActionTarget[]): string | undefined {
  const [target] = targets;
  if (!target) return undefined;
  if (targets.length > 1) return "selection";
  if (target.kind === "line") return "line";
  if (target.kind === "field" || target.kind === "field-value") return "field";
  if (target.kind === "text-item") return target.headingLevel !== null ? "heading" : "text";
  const item = target.item;
  const kind = item.type === "comment" ? "comment"
    : item.type === "todo" ? "todo"
    : item.type === "link" || item.type === "symlink" || target.symlink ? "link"
    : isDirectoryItem(item) ? "folder"
    : "file";
  if (target.key.startsWith("header:")) return `page:${kind}`;
  return target.resultOf !== undefined ? `query-result:${kind}` : kind;
}

/**
 * Counts each command run by surface and target, and reports one count per
 * combination each minute, off the input's path, so the log grows with time
 * rather than with clicks. Only which command ran is kept, never typed text.
 */
export function createCommandUsageRecorder(report: (summaries: CommandUseSummary[]) => Promise<unknown>) {
  const counts = new Map<string, CommandUseSummary>();

  const flush = () => {
    if (counts.size === 0) return;
    const summaries = [...counts.values()];
    counts.clear();
    void report(summaries).catch(() => undefined);
  };

  const timer = setInterval(flush, FLUSH_INTERVAL_MS);
  const handle: unknown = timer;
  if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") handle.unref();

  return {
    record(use: CommandUse) {
      if (!use.command || isCursorMove(use.command)) return;
      const key = [use.command, use.surface, use.submenu ?? "", use.target ?? ""].join("\0");
      const existing = counts.get(key);
      if (existing) existing.count++;
      else counts.set(key, { ...use, count: 1 });
    },
    flush,
    stop() {
      clearInterval(timer);
      flush();
    },
  };
}

export type CommandUsageRecorder = ReturnType<typeof createCommandUsageRecorder>;

let recorder: CommandUsageRecorder | null = null;

/** Starts counting this client's commands; the returned stop reports what is left. */
export function startCommandUsage(report: Parameters<typeof createCommandUsageRecorder>[0]): () => void {
  const current = createCommandUsageRecorder(report);
  recorder = current;
  return () => {
    if (recorder === current) recorder = null;
    current.stop();
  };
}

/** Reports what is counted so far, as a page does when it is hidden and may never return. */
export function flushCommandUsage(): void {
  recorder?.flush();
}

/** Notes that a command ran. Nothing counts until the client starts counting. */
export function recordCommandUse(use: CommandUse): void {
  recorder?.record(use);
}
