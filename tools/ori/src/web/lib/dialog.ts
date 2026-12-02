import type { KeyboardEvent } from "react";

export const DIALOG_SAVE_SHORTCUT = { key: "Enter", shift: false } as const;

export function saveDialogOnKeyDown(event: KeyboardEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.key !== DIALOG_SAVE_SHORTCUT.key || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false;
  const save = event.currentTarget.querySelector<HTMLButtonElement>("button[data-dialog-save]");
  if (!save) return false;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat && !save.disabled) save.click();
  return true;
}
