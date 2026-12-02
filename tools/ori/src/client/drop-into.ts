import { parentItemPath } from "./types";

/**
 * A row carried by a drop into a container: an entry placed in the page's
 * own directory, which moves, or a query result, which links. `linkTarget`
 * is what a link to the result points at.
 */
export type DroppedRow = {
  key: string;
  kind: "entry" | "result";
  path: string;
  linkTarget: string;
};

/** The container row dropped into, and the link targets it already holds, or null while they are unknown. */
export type DropContainer = {
  key: string;
  path: string;
  linkTargets: ReadonlySet<string> | null;
};

export type DropIntoPlan<T extends DroppedRow> = { move: T[]; link: T[] };

/**
 * What dropping rows into a container does (QRY-07): entries move into it and
 * results get a link in it. A result that already lives there, is already
 * linked there, or is the container or holds it adds nothing. An entry cannot
 * move into itself or its descendants, so then nothing drops. Null when the
 * drop would change nothing.
 */
export function planDropInto<T extends DroppedRow>(rows: T[], container: DropContainer): DropIntoPlan<T> | null {
  const within = (path: string) => container.path === path || container.path.startsWith(`${path}/`);
  const move: T[] = [];
  const link: T[] = [];
  for (const row of rows) {
    if (row.kind === "entry") {
      if (row.key === container.key || within(row.path)) return null;
      move.push(row);
      continue;
    }
    if (row.key === container.key || within(row.path) || parentItemPath(row.path) === container.path || container.linkTargets?.has(row.linkTarget)) continue;
    link.push(row);
  }
  return move.length || link.length ? { move, link } : null;
}

/** The link targets a directory's entries hold: each symlink's target path and each heading link's heading. */
export function heldLinkTargets(entries: Array<{ entryKind: string; targetPath: string | null; link: { target: { kind: string; entryPath?: string } | null } | null }>): Set<string> {
  return new Set(entries.flatMap((entry) => {
    if (entry.entryKind === "symlink" && entry.targetPath !== null) return [entry.targetPath];
    const target = entry.link?.target;
    return target?.kind === "ori-heading" && target.entryPath ? [headingLinkTarget(target.entryPath)] : [];
  }));
}

export function headingLinkTarget(entryPath: string): string {
  return `heading:${entryPath}`;
}
