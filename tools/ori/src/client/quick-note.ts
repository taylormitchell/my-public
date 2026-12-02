import type { OriStoreState } from "./store";
import type { OriItem } from "./types";

export function quickNoteFilename(date = new Date()): string {
  const offsetMinutes = -date.getTimezoneOffset();
  const offsetSign = offsetMinutes >= 0 ? "+" : "-";
  const absoluteOffset = Math.abs(offsetMinutes);
  const offsetHours = String(Math.floor(absoluteOffset / 60)).padStart(2, "0");
  const offsetRemainder = String(absoluteOffset % 60).padStart(2, "0");
  const part = (value: number) => String(value).padStart(2, "0");
  const timestamp = [
    String(date.getFullYear()).padStart(4, "0"),
    part(date.getMonth() + 1),
    part(date.getDate()),
    part(date.getHours()),
    part(date.getMinutes()),
    part(date.getSeconds()),
  ].join("-");

  return `${timestamp}${offsetSign}${offsetHours}${offsetRemainder}.md`;
}

/** Quick note (NEW-10): an empty Markdown note named for now, at the end of the notes destination. */
export function createQuickNote(state: OriStoreState): Promise<OriItem | null> {
  const filename = quickNoteFilename();
  return state.createItem({ parentPath: state.config?.notesParent ?? "", title: filename, name: filename, type: "file", body: "", position: "end" });
}
