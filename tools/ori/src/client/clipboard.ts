import { headingLinkUri } from "../shared/heading-link";

export type OriClipboardEntry =
  | { kind: "entry"; path: string; targetPath?: string; paste: "copy" | "link"; sourcePath?: string; viewPath?: string }
  | { kind: "cut-entry"; path: string; trashPath: string; recordId?: string; groupId?: string }
  | { kind: "heading-link"; directoryPath: string; entryPath: string; text: string }
  | { kind: "text"; text: string };

export type OriClipboard = { entries: OriClipboardEntry[] };

export function remapClipboard(clipboard: OriClipboard | null, oldPath: string, newPath: string): OriClipboard | null {
  if (!clipboard) return null;
  return {
    entries: clipboard.entries.map((entry) => {
      if (entry.kind === "entry") return {
        ...entry,
        path: remapPath(entry.path, oldPath, newPath),
        ...(entry.targetPath === undefined ? {} : { targetPath: remapPath(entry.targetPath, oldPath, newPath) }),
        ...(entry.sourcePath === undefined ? {} : { sourcePath: remapPath(entry.sourcePath, oldPath, newPath) }),
      };
      if (entry.kind === "cut-entry") return { ...entry, path: remapPath(entry.path, oldPath, newPath) };
      if (entry.kind === "heading-link") return {
        ...entry,
        directoryPath: remapPath(entry.directoryPath, oldPath, newPath),
        entryPath: remapPath(entry.entryPath, oldPath, newPath),
      };
      return entry;
    }),
  };
}

/** The plain-text form (CLP-05): an entry as its repo-relative path (a query match as the path through its query), `.` for the workspace root, on every client and device. */
export function clipboardPlainText(clipboard: OriClipboard): string {
  return clipboard.entries.map((entry) => {
    if (entry.kind === "text") return entry.text;
    if (entry.kind === "heading-link") return headingLinkUri(entry);
    const path = entry.kind === "entry" && entry.viewPath !== undefined
      ? entry.viewPath
      : entry.kind === "entry" && entry.paste === "link"
        ? entry.targetPath ?? entry.path
        : entry.path;
    return path || ".";
  }).join("\n");
}

function remapPath(path: string, oldPath: string, newPath: string): string {
  return path === oldPath || path.startsWith(`${oldPath}/`)
    ? `${newPath}${path.slice(oldPath.length)}`
    : path;
}
