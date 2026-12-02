type TrashScopeEntry = { originalPath: string };

const entryName = (entry: TrashScopeEntry) => entry.originalPath.split("/").at(-1) || entry.originalPath;

/** What the Delete permanently confirmation says: the exact scope and that it cannot be undone (ORG-09). */
export function permanentDeleteConfirmation(entries: TrashScopeEntry[]): { scope: string; warning: string } {
  const scope = entries.length === 1
    ? `Delete ${entryName(entries[0]!)} at /${entries[0]!.originalPath} permanently?`
    : `Delete ${entries.length} entries permanently: ${entries.slice(0, 3).map((entry) => `${entryName(entry)} (/${entry.originalPath})`).join(", ")}${entries.length > 3 ? ` and ${entries.length - 3} more` : ""}?`;
  return { scope, warning: "This cannot be undone. Folders, todos, and queries include everything inside them." };
}

/** A trash record's stored command, as the Trash view shows it: records stored as Remove are deletions. */
export function trashCommandLabel(command: string): string {
  return command === "Remove" ? "Delete" : command;
}
