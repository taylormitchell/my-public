import { flattenActions, useSheet } from "../../lib/sheet";
import { globalCommands, rowShortcuts, WEB_SHORTCUTS } from "../../lib/commands";
import { BottomSheet } from "../ui/BottomSheet";
import { DIALOG_SAVE_SHORTCUT } from "../../lib/dialog";
import { useDesktop } from "../../lib/desktop";
import { SIDEBAR_TREE_SHORTCUT, TREE_SHORTCUTS } from "../../lib/sidebar";

function shortcut({ key, shift }: { key: string; shift: boolean }): string {
  const suffix = `${shift ? "Shift+" : ""}${key.toUpperCase()}`;
  return `Ctrl+${suffix} or Cmd+${suffix}`;
}

export function HelpSheet() {
  const close = useSheet((state) => state.close);
  const desktop = useDesktop();
  const commands = flattenActions(globalCommands());
  const shortcuts = [...Object.values(WEB_SHORTCUTS), ...(desktop ? [SIDEBAR_TREE_SHORTCUT] : [])];
  return (
    <BottomSheet title="Ori web help" onClose={close}>
      <p>{desktop
        ? "Click a row to edit it. Hover a row and click Open, or click its icon, to open it; todos open from Open only, since their icon is the completion checkbox. Drag the handle on the left to move a row, or click it for the row's commands."
        : "Tap todo title text to edit it; tap the margin around it to open the todo. Other item titles open their items, and text item text edits in place."} Press and hold a row, or right-click it, for its commands; right-click or press and hold a todo checkbox to choose its status.{desktop
        ? " Shift-click extends a run of rows, Cmd or Ctrl-click adds or removes a row, and dragging on empty space draws a box around rows; Escape or the ✕ in the selection pill ends the selection."
        : " Choose Select to pick several rows, then tap rows to add or remove them; use Shift-click to extend a run, and Done to finish."}</p>
      <p>Use disclosure controls to expand or fold. Todo completion stays on the left.{desktop ? " Selected rows are tinted." : " Selection checkboxes appear on the right."} Use your browser's Find command to find text in the page. Type “expand 3” in search to show three layers.</p>
      <h3>Commands available here</h3>
      <dl>{commands.map((command) => <div key={command.label}><dt>{command.label}</dt><dd>Search for this command or open the header menu.</dd></div>)}</dl>
      <h3>Keyboard shortcuts</h3>
      <p>{shortcut(DIALOG_SAVE_SHORTCUT)} saves a dialog, including from its text fields. Escape dismisses it without saving.</p>
      <dl>{shortcuts.map((entry) => <div key={entry.label}><dt>{entry.label}</dt><dd>{shortcut(entry)}; {entry.gesture}; {entry.scope}</dd></div>)}</dl>
      <h3>Keyboard: outline</h3>
      <p>Tab enters the list once and lands on the cursor row. The cursor row has a ring; arrow keys move it.</p>
      <dl>{rowShortcuts().map((entry) => <div key={`${entry.scope}:${entry.keys}`}><dt>{entry.keys}{entry.scope === "edit" ? " (while editing)" : ""}</dt><dd>{entry.label}</dd></div>)}</dl>
      {desktop ? <>
        <h3>Keyboard: sidebar</h3>
        <p>Tab enters the sidebar tree once; arrow keys move within it.</p>
        <dl>{TREE_SHORTCUTS.map((entry) => <div key={entry.keys}><dt>{entry.keys}</dt><dd>{entry.label}</dd></div>)}</dl>
      </> : null}
    </BottomSheet>
  );
}
