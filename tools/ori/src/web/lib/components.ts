import { useSheet } from "./sheet";

/**
 * Component IDs for the design workbench's inspector. Elements carry their
 * component in `data-component` (space-separated when one element is several);
 * these two states move between rows, so they are added and removed here:
 * the row with the keyboard cursor (focus) and the row a menu acts on
 * (action-target). Names follow `design/workbench/components.json`.
 */
/** A path as a variant value: variant tokens split on whitespace, and `|` and `%` are escaped for the same reason. */
export const variantPath = (path: string): string => path.replace(/[%|\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** A date label's format as a variant: a relative one (Today, Fri) has no digit. */
export const variantFormat = (label: string): string => (/\d/.test(label) ? "absolute" : "relative");

/** An item's type as a component variant: a file's extension (`md`, `json`) is a file. */
export const variantType = (type: string): string => ["todo", "folder", "query", "link", "symlink", "error", "decision"].includes(type) ? type : "file";

function setToken(element: Element | null | undefined, token: string, on: boolean): void {
  if (!(element instanceof HTMLElement)) return;
  const tokens = new Set((element.dataset.component ?? "").split(" ").filter(Boolean));
  if (on) tokens.add(token);
  else tokens.delete(token);
  element.dataset.component = [...tokens].join(" ");
}

export function startComponentStates(): () => void {
  let target: Element | null = null;
  const onFocusIn = (event: FocusEvent) => {
    if (event.target instanceof Element) setToken(event.target.closest(".row[data-row-key]"), "focus", true);
  };
  const onFocusOut = (event: FocusEvent) => {
    if (event.target instanceof Element) setToken(event.target.closest(".row[data-row-key]"), "focus", false);
  };
  const onMenu = (event: MouseEvent) => {
    setToken(target, "action-target", false);
    target = event.target instanceof Element ? event.target.closest(".row[data-row-key]") : null;
    setToken(target, "action-target", true);
  };
  const stopSheet = useSheet.subscribe((state) => {
    if (state.sheet || !target) return;
    setToken(target, "action-target", false);
    target = null;
  });
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  document.addEventListener("contextmenu", onMenu, true);
  return () => {
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
    document.removeEventListener("contextmenu", onMenu, true);
    stopSheet();
  };
}
