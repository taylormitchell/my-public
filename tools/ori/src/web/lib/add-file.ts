import { create } from "zustand";
import { isDirectoryItem } from "../../client/types";
import { store } from "./api";
import { useLocation } from "./location";
import { useSheet } from "./sheet";
import type { SheetAction } from "./sheet";

/** Names of the files waiting to be added; the first is uploading. */
export const useAddFileQueue = create<{ names: string[] }>(() => ({ names: [] }));

let queue: Promise<unknown> = Promise.resolve();

/** The folder files are added to when none is named: the open page, where it lists entries. */
export function addFileTarget(): string | null {
  const state = store.getState();
  const current = state.itemsByPath[state.currentPath];
  if (useLocation.getState().view === "trash" || !current || current.type === "error" || !isDirectoryItem(current)) return null;
  return current.path;
}

/** Adds files one after another in the order given; each is one Undo step and a failure leaves the rest going. */
export function addFiles(parentPath: string, files: File[]): void {
  if (!files.length) return;
  useAddFileQueue.setState((state) => ({ names: [...state.names, ...files.map((file) => file.name)] }));
  for (const file of files) {
    queue = queue.then(async () => {
      await store.getState().addFile({ parentPath, file });
      useAddFileQueue.setState((state) => ({ names: state.names.slice(1) }));
    });
  }
}

export function chooseFilesToAdd(parentPath: string): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.addEventListener("change", () => addFiles(parentPath, Array.from(input.files ?? [])));
  input.click();
}

/** The menu row that picks files for `path`'s folder, for clients that cannot drag them in. */
export function addFileActions(item: { path: string; type: string; entryKind: string }): SheetAction[] {
  if (item.type === "error" || item.entryKind !== "directory") return [];
  return [{ label: "Add file…", icon: "plus", revalidate: false, run: () => chooseFilesToAdd(item.path) }];
}

/** The menu row that asks for a name and creates an empty database in `path`'s folder. */
export function newDatabaseActions(item: { path: string; type: string; entryKind: string }): SheetAction[] {
  if (item.type === "error" || item.entryKind !== "directory") return [];
  return [{ label: "New database…", icon: "plus", revalidate: false, run: () => useSheet.getState().open({ kind: "new-database", parentPath: item.path }) }];
}
