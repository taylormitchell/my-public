// The command bar's catalogue: names, groups and key hints from Ori web's src/client/commands.ts, availability by target type.
// When ori-view's row_commands lands (step 2b), availability and labels come from there instead of this list.

// run: the shared dispatcher action and how to build its payload from the target row; null means not wired in the prototype.
const C = (id, label, group, keys, applies, run = null) => ({ id, label, group, keys, applies, run });
const todo = (t) => t === "todo";
const anyRow = (t) => t !== null;
const texts = (t) => t === "text" || t === "heading";
const container = (t) => t === "todo" || t === "folder" || t === "symlink";

export const ROW_COMMANDS = [
  C("item.open", "Open", "Navigation", "⌥↩", (t) => t !== null && !texts(t), (row) => ["open row", { key: row.key }]),
  C("item.expand", "Expand", "Disclosure", "→", (t, row) => row?.expandable && !row.expanded, (row) => ["toggle expanded", { key: row.key }]),
  C("item.collapse", "Collapse", "Disclosure", "←", (t, row) => row?.expandable && row.expanded, (row) => ["toggle expanded", { key: row.key }]),
  C("item.complete", "Complete", "Todos", "X", (t, row) => todo(t) && row.todo?.display !== "done", (row) => ["complete", { key: row.key }]),
  C("item.reopen", "Reopen", "Todos", "X", (t, row) => todo(t) && row.todo?.display === "done", (row) => ["complete", { key: row.key }]),
  C("todo.status", "Set status…", "Todos", "S", todo),
  C("todo.schedule.today", "Today", "Todos", "T T", todo),
  C("todo.schedule.tomorrow", "Tomorrow", "Todos", "T M", todo),
  C("todo.schedule.this-weekend", "This weekend", "Todos", "T W", todo),
  C("todo.schedule.next-week", "Next week", "Todos", "T N", todo),
  C("todo.schedule.later", "Later", "Todos", "T L", todo),
  C("todo.schedule.set", "Schedule…", "Todos", "T S", todo),
  C("todo.reminder.set", "Reminder…", "Todos", "T R", todo),
  C("todo.block", "Blocked…", "Todos", "", todo),
  C("item.message-agent", "Message agent…", "Todos", "A M", todo),
  C("todo.assign", "Assign agent…", "Todos", "A A", todo),
  C("comment.add", "Add comment…", "Todos", "", container),
  C("row.menu", "Row menu", "Selection", "⇧F10", anyRow, (row) => ["open row menu", { key: row.key }]),
  C("selection.row", "Select", "Selection", "", anyRow),
  C("item.edit", "Rename", "Editing", "I", anyRow),
  C("item.edit-text", "Edit text", "Editing", "", texts),
  C("item.convert-text-to-todo", "Turn into todo", "Editing", "", texts),
  C("item.turn-into-heading", "Turn into heading", "Editing", "", (t) => t === "text"),
  C("item.reorder-up", "Move up", "Organizing", "⌥K", anyRow, (row) => ["arrange", { key: row.key, kind: "up" }]),
  C("item.reorder-down", "Move down", "Organizing", "⌥J", anyRow, (row) => ["arrange", { key: row.key, kind: "down" }]),
  C("item.indent", "Indent", "Organizing", "⇥", anyRow, (row) => ["arrange", { key: row.key, kind: "indent" }]),
  C("item.outdent", "Outdent", "Organizing", "⇧⇥", anyRow, (row) => ["arrange", { key: row.key, kind: "outdent" }]),
  C("item.move-to", "Move to…", "Organizing", "M", anyRow),
  C("item.symlink-in", "Add to…", "Organizing", "⇧M", anyRow),
  C("item.favourite", "Add to favourites", "Organizing", "", (t) => t !== null && !texts(t)),
  C("item.copy", "Copy", "Clipboard", "⌘C", anyRow),
  C("item.copy-rendered", "Copy text", "Clipboard", "Y S", anyRow),
  C("item.copy-links", "Copy as link", "Clipboard", "Y L", anyRow),
  C("item.cut", "Cut", "Clipboard", "⌘X", anyRow),
  C("item.remove", "Delete", "Organizing", "⌫", anyRow),
];

export const PAGE_COMMANDS = [
  C("nav.back", "Back", "Navigation", "⌘[", () => true, () => ["back", {}]),
  C("nav.parent", "Up", "Navigation", ",", (t, row, page) => page.path !== "", (row, page) => ["navigate", { path: page.path.split("/").slice(0, -1).join("/") }]),
  C("view.refresh", "Refresh", "Navigation", "", () => true),
  C("item.create-text", "New text", "Creation", "N", () => true),
  C("item.create-todo", "New todo", "Creation", "", () => true),
  C("item.create-heading", "New heading", "Creation", "", () => true),
  C("item.create-folder", "New folder", "Creation", "", () => true),
  C("view.expand-all", "Expand all", "Disclosure", "Z R", () => true),
  C("view.collapse-all", "Collapse all", "Disclosure", "Z M", () => true),
  C("view.filter", "Filter…", "Queries and view", "F", () => true),
  C("view.hidden-toggle", "Show hidden items", "Queries and view", "", () => true),
  C("view.filter-save", "Save view as query…", "Queries and view", "", () => true),
];

export const GLOBAL_COMMANDS = [
  C("jump.open", "Item search", "Selection", "⌘P", () => true),
  C("item.quick-note", "Quick note", "Creation", "", () => true),
  C("nav.root", "Go to workspace root", "Navigation", "", () => true, () => ["navigate", { path: "" }]),
  C("nav.views", "Go to saved views", "Navigation", "", () => true, () => ["navigate", { path: "views" }]),
  C("history.undo", "Undo", "Clipboard", "⌘Z", () => true),
  C("history.redo", "Redo", "Clipboard", "⇧⌘Z", () => true),
  C("trash.open", "Open trash", "Navigation", "", () => true),
  C("settings.workspace", "Workspace settings", "Navigation", "", () => true),
  C("help.open", "Help", "Navigation", "?", () => true),
];

/** How well `query` matches `label`, CMD-06's order: equal, then a prefix or a word's prefix, then a fuzzy subsequence; null when it doesn't match. */
export function score(label, query) {
  const l = label.toLowerCase().replace(/…$/, "");
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  if (l === q) return 1000;
  if (l.startsWith(q)) return 900 - l.length;
  if (l.split(/\s+/).some((w) => w.startsWith(q))) return 800 - l.length;
  let at = 0;
  let gaps = 0;
  for (const ch of q) {
    const next = l.indexOf(ch, at);
    if (next < 0) return null;
    gaps += next - at;
    at = next + 1;
  }
  return 500 - gaps * 5 - l.length;
}

export const findCommand = (id) => [...ROW_COMMANDS, ...PAGE_COMMANDS, ...GLOBAL_COMMANDS].find((c) => c.id === id);

/** The command bar's sections for a target row (or none: the page) and query, as the web's search panel orders them. */
export function sections({ row, type, page, pageTitle, query, platform }) {
  const label = row ? (row.item ? (row.item.title ?? row.item.name) : row.rawText?.replace(/^#+\s*/, "")) : null;
  const fits = (c) => (!c.platform || c.platform === platform);
  const pick = (list, t) => list.filter((c) => fits(c) && c.applies(t, row, page)).map((c) => ({ ...c, score: score(c.label, query ?? "") })).filter((c) => c.score !== null);
  const sort = (list) => query?.trim() ? list.sort((a, b) => b.score - a.score) : list;
  const out = [];
  if (row) out.push({ title: `Actions on “${label}”`, commands: sort(pick(ROW_COMMANDS, type)) });
  if (!row || query?.trim()) out.push({ title: `Page: ${pageTitle}`, commands: sort(pick(PAGE_COMMANDS, null)) });
  out.push({ title: "Commands", commands: sort(pick(GLOBAL_COMMANDS, null)) });
  return out.filter((s) => s.commands.length);
}
