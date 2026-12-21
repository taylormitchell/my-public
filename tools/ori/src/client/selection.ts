import { selectionRowFor, isCommentSectionRow, type Row } from "./rows";
import { select } from "./view";
import { sameSelectionHost, type SelectionHost, type SelectionRow } from "./interaction";
import type { OriStore } from "./store";

type Line = { id: string; depth: number; selectable: boolean; heading?: number; blank?: boolean; directory?: string };

export type SelectionEvent =
  | { kind: "click"; id: string; shift: boolean; cmd: boolean }
  | { kind: "handle-click" | "move" | "edit" | "toggle" | "section" | "extend-to" | "through"; id: string }
  | { kind: "extend"; step: -1 | 1 }
  | { kind: "step"; step: number }
  | { kind: "band"; ids: string[] }
  | { kind: "escape" | "select-all" | "stop-editing" | "clear" };

type Answer = { state: { cursor: string | null; selected: string[]; anchor: string | null; editing: string | null }; error: string | null; focus: string | null; blur: boolean; message: string | null };

/** The rows as the selection machine reads them (`selection.rs`): in order, with their depth, which are selectable, and a heading's level for Select section. A page's Comments section sits one level below its heading, so it is a host of its own. */
function linesOf(rows: readonly Row[], section: Parameters<typeof selectionRowFor>[1], extra: readonly SelectionRow[]): { lines: Line[]; hosts: Map<string, SelectionHost> } {
  const hosts = new Map<string, SelectionHost>();
  const lines = rows.map((row): Line => {
    const selection = row.kind === "draft" ? null : selectionRowFor(row, section);
    if (selection) hosts.set(selection.key, selection.host);
    const text = row.kind === "text-item" ? row : null;
    return {
      id: row.key,
      depth: row.depth + (row.kind === "item" && isCommentSectionRow(row) ? 1 : 0),
      selectable: selection !== null,
      ...(text?.headingLevel != null ? { heading: text.headingLevel } : {}),
      ...(text && text.rawText.trim() === "" ? { blank: true } : {}),
      ...(text ? { directory: text.directoryPath } : {}),
    };
  });
  let host: SelectionHost | null = null;
  for (const line of extra) {
    if (!host || !sameSelectionHost(host, line.host)) lines.push({ id: `host:${line.key}`, depth: 0, selectable: false });
    host = line.host;
    hosts.set(line.key, line.host);
    lines.push({ id: line.key, depth: 1, selectable: true });
  }
  return { lines, hosts };
}

/**
 * Sends one selection event to `ori-view` with the rows as shown, and keeps what it answers: the selected rows, their host and the anchor of the next Shift-click, which outlives an ended selection until the next press. `cursor` is the focused row and `editing` the row whose editor is open, which the web holds in the DOM. Says the error or message the machine answers.
 */
export function selectionEvent(store: OriStore, rows: readonly Row[], event: SelectionEvent, input: { cursor?: string | null; editing?: string | null; extra?: readonly SelectionRow[] } = {}): Answer {
  const state = store.getState();
  const { lines, hosts } = linesOf(rows, state.zoomStack.at(-1), input.extra ?? []);
  const request = { lines, state: { cursor: input.cursor ?? null, selected: state.selectionRowKeys, anchor: state.selectionPickAnchor, editing: input.editing ?? null }, event };
  const answer = select<Answer>(request);
  const selected = answer.state.selected;
  state.applySelection(selected.length ? hosts.get(selected[0]!) ?? null : null, selected, answer.state.anchor);
  if (answer.error ?? answer.message) state.setStatus(answer.error ?? answer.message!);
  return answer;
}
