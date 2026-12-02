import type { OriItem } from "./types";
import type { CapturedTarget } from "../shared/captured-target";
export { targetMismatch, type CapturedTarget } from "../shared/captured-target";

export type SelectionHost = {
  kind: "directory" | "query" | "section" | "file" | "trash" | "comments";
  path: string;
  scope?: string;
};

export type SelectionRow = {
  key: string;
  host: SelectionHost;
  placementPath: string;
  contentPath: string;
};

export function sameSelectionHost(left: SelectionHost, right: SelectionHost): boolean {
  if (left.path !== right.path) return false;
  if (left.kind === "query" || right.kind === "query") return queryList(left) && queryList(right);
  return left.kind === right.kind && left.scope === right.scope;
}

/** A query page lists its own entries and its results as one list, so they are one host (INT-02). */
function queryList(host: SelectionHost): boolean {
  return host.kind === "query" || host.kind === "directory" || host.kind === "section";
}

export function selectedRowsInOrder(rows: SelectionRow[], keys: string[], host: SelectionHost | null): SelectionRow[] {
  if (!host) return [];
  const selected = new Set(keys);
  return rows.filter((row) => selected.has(row.key) && sameSelectionHost(row.host, host));
}

/** The action target among `rows` (INT-06): the selected rows in display order when a selection exists, else the row the user used. */
export function actionTargetRows<R extends { key: string }>(rows: readonly R[], selected: readonly SelectionRow[], used: R | null): R[] {
  const keys = new Set(selected.map((row) => row.key));
  const picked = rows.filter((row) => keys.has(row.key));
  return picked.length ? picked : used ? [used] : [];
}

export function selectionIsRun(rows: SelectionRow[], keys: string[], host: SelectionHost | null): boolean {
  if (!host || keys.length === 0) return false;
  const visible = rows.filter((row) => sameSelectionHost(row.host, host));
  const selected = new Set(keys);
  const indexes = visible.flatMap((row, index) => selected.has(row.key) ? [index] : []);
  return indexes.length === selected.size && indexes.at(-1)! - indexes[0]! + 1 === indexes.length;
}

export function selectionPaths(rows: SelectionRow[], kind: "content" | "placement"): string[] {
  return [...new Set(rows.map((row) => kind === "content" ? row.contentPath : row.placementPath))];
}

export function captureTarget(item: OriItem, field?: string): CapturedTarget {
  const id = item.frontmatter.id;
  return {
    path: item.path,
    entryKind: item.entryKind,
    type: item.type,
    ...(item.type === "todo" && typeof id === "string" ? { todoId: id } : {}),
    ...(field === undefined ? {} : { field }),
  };
}

export function remapTarget(target: CapturedTarget, oldPath: string, newPath: string): CapturedTarget {
  return { ...target, path: remapInteractionPath(target.path, oldPath, newPath) };
}

export function remapInteractionPath(path: string, oldPath: string, newPath: string): string {
  return path === oldPath ? newPath : path.startsWith(`${oldPath}/`) ? `${newPath}${path.slice(oldPath.length)}` : path;
}
