import { useEffect, useState } from "react";
import { displayTitle, isDirectoryItem } from "../../../client/types";
import { store } from "../../lib/api";
import { addFiles, addFileTarget, useAddFileQueue } from "../../lib/add-file";
import { itemLabel } from "../../lib/item";
import { currentRowList } from "../../lib/row-cursor";

const TARGET_CLASS = "file-drop-target";

const carriesFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") ?? false;

type Target = { path: string; label: string; element: Element | null };

/** The folder row under the pointer, else the open folder or todo, which dropped files are added to. */
function targetAt(event: DragEvent): Target | null {
  const element = event.target instanceof Element ? event.target.closest("[data-row-key]") : null;
  const key = element?.getAttribute("data-row-key");
  const row = key ? currentRowList()?.rows().find((candidate) => candidate.key === key) : undefined;
  if (element && row?.kind === "item" && !row.symlink && row.item.type !== "error" && isDirectoryItem(row.item)) {
    return { path: row.item.path, label: displayTitle(row.item), element };
  }
  const state = store.getState();
  const path = addFileTarget();
  return path === null ? null : { path, label: itemLabel(state.itemsByPath[path]!, state.config?.workspaceRoot), element: null };
}

/** The files of a drop; a folder arrives as an empty file, which cannot be added. */
function droppedFiles(event: DragEvent): File[] {
  const files = Array.from(event.dataTransfer?.files ?? []);
  const items = Array.from(event.dataTransfer?.items ?? []);
  const addable = files.filter((_, index) => items.length !== files.length || !items[index]?.webkitGetAsEntry?.()?.isDirectory);
  if (addable.length < files.length) store.setState({ error: "Folders cannot be added; drop their files instead" });
  return addable;
}

/**
 * Files dragged in from the computer are added to the open folder, or to the folder row they are dropped on.
 * It shows where they will go while they are over the page, and what is uploading until it is done.
 */
export function FileDrop() {
  const [over, setOver] = useState<string | null>(null);
  const names = useAddFileQueue((state) => state.names);

  useEffect(() => {
    let depth = 0;
    let highlighted: Element | null = null;
    const highlight = (element: Element | null) => {
      if (highlighted === element) return;
      highlighted?.classList.remove(TARGET_CLASS);
      element?.classList.add(TARGET_CLASS);
      highlighted = element;
    };
    const clear = () => {
      depth = 0;
      highlight(null);
      setOver(null);
    };
    const enter = (event: DragEvent) => {
      if (carriesFiles(event)) depth += 1;
    };
    const move = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      const target = targetAt(event);
      highlight(target?.element ?? null);
      if (event.dataTransfer) event.dataTransfer.dropEffect = target ? "copy" : "none";
      setOver(target?.label ?? null);
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) clear();
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      const target = targetAt(event);
      clear();
      if (target === null) store.setState({ error: "Open a folder to add files to it" });
      else addFiles(target.path, droppedFiles(event));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", move);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", move);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      clear();
    };
  }, []);

  return (
    <>
      {over !== null ? <div className="file-drop-overlay" role="status"><span>Drop to add to {over}</span></div> : null}
      {names.length ? (
        <div className="toast notice file-drop-progress" role="status">
          <span className="toast-message">Adding {names[0]}{names.length > 1 ? ` and ${names.length - 1} more` : ""}…</span>
        </div>
      ) : null}
    </>
  );
}
