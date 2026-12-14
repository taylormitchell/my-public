/**
 * Every command's name and keys, for both clients. Labels, key hints, and help
 * read from here, and each client's key handling looks keys up here, so a
 * listed key is a bound key. What a command does, and where it is available,
 * is in `actions.ts`.
 *
 * Keys: a printable character as typed (`j`, `J`, `?`), two characters for a
 * sequence (`yy`, `zR`), or a lowercase name with modifiers (`shift+down`,
 * `alt+up`, `ctrl+d`). `mod+` is Cmd or Ctrl.
 *
 * Arrows have letter twins: a listed arrow key, bare or with Alt, Shift or both,
 * is also bound as h, j, k or l with the same modifiers (`alt+up` as `alt+k`,
 * `shift+down` as `J`), unless another command lists that key itself (`H` and
 * `L`). Cmd and Ctrl keys get none, since Cmd-H, Cmd-J and Cmd-L are system or
 * browser shortcuts and Cmd-K is command search. Clients read an Alt letter by
 * its physical key, because Option types a symbol on a Mac.
 */
export type CommandGroup = "Navigation" | "Disclosure" | "Selection" | "Creation" | "Editing" | "Organizing" | "Clipboard" | "Todos" | "Queries and view";

type Command = {
  name: string;
  group: CommandGroup;
  /** The name when the command would undo its own state: Reopen for Complete. */
  opposite?: string;
  /** Words command search also matches, beside the name. */
  aliases?: string;
  /** Keys both clients bind. */
  keys?: readonly string[];
  /** Keys only the TUI binds, because a browser owns them or the web has no such command. */
  tui?: readonly string[];
  /** Keys only the web client binds, because a terminal cannot report them or binding them would add risk. */
  web?: readonly string[];
  /** Help text where the name alone would not say what the keys do. */
  help?: string;
  /** Left out of help; another command's line covers it. */
  unlisted?: boolean;
  /** The label and hint on an empty line's slash menu. */
  slash?: { label: string; hint: string; aliases?: string };
};

export const COMMANDS = {
  "item.open-physical": { name: "Open at its location", group: "Navigation", keys: ["enter"], help: "Open the row where it lives. Enter edits a text item, or a field, or opens a link" },
  "item.open": { name: "Open", group: "Navigation", web: ["alt+enter"], help: "Open the row where you are; . does too" },
  "item.open-to-right": { name: "Open to the Right", group: "Navigation", aliases: "side split pane beside", help: "Open the row in the pane to the right, splitting when there is none" },
  "view.zoom-in": { name: "Zoom into section", group: "Navigation", keys: ["."], help: "Open the row where you are, or zoom into a heading's section" },
  "nav.parent": { name: "Up", group: "Navigation", keys: [","] },
  "nav.back": { name: "Back", group: "Navigation", keys: ["["], tui: ["backspace"] },
  "nav.forward": { name: "Forward", group: "Navigation", keys: ["]"] },
  "nav.reveal": { name: "Reveal in folder", group: "Navigation", keys: ["gp"] },
  "nav.reveal-target": { name: "Reveal target in folder", group: "Navigation" },
  "nav.root": { name: "Go to workspace root", group: "Navigation" },
  "nav.todos": { name: "Go to todos", group: "Navigation" },
  "nav.views": { name: "Go to saved views", group: "Navigation" },
  "nav.notes": { name: "Go to notes", group: "Navigation" },
  "directory.open-inline-link": { name: "Follow item link", group: "Navigation", keys: ["L"] },
  "view.refresh": { name: "Refresh", group: "Navigation" },
  "index.refresh": { name: "Refresh index", group: "Navigation" },
  "workspace.migrate": { name: "Run migrations", group: "Navigation" },
  "help.open": { name: "Help", group: "Navigation", keys: ["?"] },
  "app.quit": { name: "Quit", group: "Navigation", tui: ["q", "ctrl+c"] },
  "trash.open": { name: "Open trash", group: "Navigation" },
  "settings.edit-workspace": { name: "Edit settings file", group: "Navigation" },
  "settings.workspace": { name: "Workspace settings", group: "Navigation" },

  "item.expand": { name: "Expand", group: "Disclosure", keys: ["right"], help: "Expand, or go to the first child" },
  "item.collapse": { name: "Collapse", group: "Disclosure", keys: ["left"], help: "Collapse, or collapse the container the row is in" },
  "item.fold-section": { name: "Fold section", group: "Disclosure", opposite: "Unfold section" },
  "item.toggle-contents": { name: "Toggle", group: "Disclosure", keys: ["space"], help: "Expand or collapse the row" },
  "item.drawer": { name: "Open drawer", group: "Disclosure", opposite: "Close drawer" },
  "item.show-more-lines": { name: "Show more lines", group: "Disclosure" },
  "item.show-filtered": { name: "Show filtered", group: "Disclosure", opposite: "Hide filtered" },
  "item.expand-subtree": { name: "Expand subtree", group: "Disclosure", keys: ["zO"] },
  "item.collapse-subtree": { name: "Collapse subtree", group: "Disclosure", keys: ["zC"] },
  "view.expand-layer": { name: "Expand next layer", group: "Disclosure", keys: ["zr"] },
  "view.collapse-layer": { name: "Collapse deepest layer", group: "Disclosure", keys: ["zm"] },
  "view.expand-all": { name: "Expand all", group: "Disclosure", keys: ["zR"] },
  "view.collapse-all": { name: "Collapse all", group: "Disclosure", keys: ["zM"] },
  "view.expand-to-layers.1": { name: "Show 1 layer", group: "Disclosure", keys: ["z1"], help: "z1 to z9 show that many layers" },
  "view.expand-to-layers.2": { name: "Show 2 layers", group: "Disclosure", keys: ["z2"], unlisted: true },
  "view.expand-to-layers.3": { name: "Show 3 layers", group: "Disclosure", keys: ["z3"], unlisted: true },
  "view.expand-to-layers.4": { name: "Show 4 layers", group: "Disclosure", keys: ["z4"], unlisted: true },
  "view.expand-to-layers.5": { name: "Show 5 layers", group: "Disclosure", keys: ["z5"], unlisted: true },
  "view.expand-to-layers.6": { name: "Show 6 layers", group: "Disclosure", keys: ["z6"], unlisted: true },
  "view.expand-to-layers.7": { name: "Show 7 layers", group: "Disclosure", keys: ["z7"], unlisted: true },
  "view.expand-to-layers.8": { name: "Show 8 layers", group: "Disclosure", keys: ["z8"], unlisted: true },
  "view.expand-to-layers.9": { name: "Show 9 layers", group: "Disclosure", keys: ["z9"], unlisted: true },
  "view.layout-toggle": { name: "View as List", group: "Disclosure", opposite: "View as Document", keys: ["zv"], help: "Switch between Document and List" },
  "item.show-as-content": { name: "Show as content", group: "Disclosure" },
  "item.show-as-file": { name: "Show as file", group: "Disclosure" },
  "view.markdown-display": { name: "Show Markdown as content here", group: "Disclosure", opposite: "Show Markdown as files here" },

  "selection.next": { name: "Move focus down", group: "Selection", keys: ["down"], help: "Move the row cursor down; in Cards and Icons, down a line of the grid. h, j, k and l do what the arrows do, with Alt or Shift too" },
  "selection.previous": { name: "Move focus up", group: "Selection", keys: ["up"], help: "Move the row cursor up; in Cards and Icons, up a line of the grid" },
  "selection.first": { name: "Jump to first row", group: "Selection", keys: ["gg", "home"] },
  "selection.last": { name: "Jump to last row", group: "Selection", keys: ["G", "end"] },
  "selection.half-page-down": { name: "Half page down", group: "Selection", keys: ["ctrl+d"] },
  "selection.half-page-up": { name: "Half page up", group: "Selection", keys: ["ctrl+u"] },
  "selection.page-down": { name: "Page down", group: "Selection", tui: ["ctrl+f"] },
  "selection.page-up": { name: "Page up", group: "Selection", tui: ["ctrl+b"] },
  "selection.extend-next": { name: "Extend selection down", group: "Selection", keys: ["shift+down"] },
  "selection.extend-previous": { name: "Extend selection up", group: "Selection", keys: ["shift+up"] },
  "selection.all": { name: "Select all rows of a host", group: "Selection", keys: ["mod+a"] },
  "selection.section": { name: "Select section", group: "Selection" },
  "selection.row": { name: "Select", group: "Selection", opposite: "Deselect" },
  "selection.through": { name: "Select through here", group: "Selection" },
  "selection.clear": { name: "Clear selection", group: "Selection", keys: ["escape"] },
  "search.open": { name: "Find in view", group: "Selection", tui: ["/"] },
  "search.next": { name: "Find next", group: "Selection", tui: ["n"] },
  "search.previous": { name: "Find previous", group: "Selection", tui: ["N"] },
  "jump.open": { name: "Item search", group: "Selection", tui: ["ctrl+p"] },
  "command.open": { name: "Command search", group: "Selection", keys: [":", "mod+k"], help: "Search commands and, on the web, items" },
  "row.menu": { name: "Row menu", group: "Selection", keys: ["menu", "shift+f10"] },

  "item.create": { name: "Add", group: "Creation", keys: ["n"], help: "Add a text item at the top of the view" },
  "item.insert-below": { name: "Insert below", group: "Creation", keys: ["o"] },
  "item.insert-above": { name: "Insert above", group: "Creation", keys: ["O"] },
  "item.add-field": { name: "Add field…", group: "Creation" },
  "item.add-inside": { name: "Add inside", group: "Creation" },
  "item.add-to-section": { name: "Add to section", group: "Creation" },
  "item.create-text": { name: "New text item", group: "Creation", slash: { label: "Text", hint: "Plain text item", aliases: "paragraph" } },
  "item.create-heading": { name: "New heading", group: "Creation", slash: { label: "Heading", hint: "Section heading", aliases: "h1 title" } },
  "item.create-todo": { name: "New todo", group: "Creation", slash: { label: "Todo", hint: "Todo with status and schedule", aliases: "to-do task checklist" } },
  "item.create-folder": { name: "New folder", group: "Creation", slash: { label: "Folder", hint: "Folder for nested entries", aliases: "directory group" } },
  "item.create-file": { name: "New file", group: "Creation", slash: { label: "File", hint: "Named file", aliases: "document" } },
  "item.create-note": { name: "New Markdown note", group: "Creation", slash: { label: "Markdown", hint: "Markdown note", aliases: "md note" } },
  "query.create": { name: "New query", group: "Creation", slash: { label: "Query", hint: "Saved query", aliases: "saved view search" } },
  "directory.item-picker": { name: "Link to item…", group: "Creation", slash: { label: "Link to item", hint: "Link to an existing item", aliases: "symlink alias existing" } },
  "opencode.link-session": { name: "Link to session…", group: "Creation", slash: { label: "Link to session", hint: "Link to an agent session", aliases: "opencode agent" } },
  "item.quick-note": { name: "Quick note", group: "Creation" },

  "item.edit": { name: "Rename", group: "Editing", keys: ["i", "r", "f2"], help: "Rename the row, or edit its text or a link" },
  "item.edit-text": { name: "Edit text", group: "Editing", unlisted: true },
  "item.rename-file": { name: "Rename file", group: "Editing" },
  // Open on a text item, whose activation edits its text instead (BLK-02).
  "item.open-file": { name: "Open", group: "Navigation", unlisted: true },
  "directory.insert-inline-link": { name: "Insert item link", group: "Editing" },
  "item.edit-source": { name: "Edit source", group: "Editing", tui: ["e"] },
  "file.toggle-preview": { name: "Edit", opposite: "Preview", group: "Editing", web: ["mod+e"], help: "Switch a file page between its preview and its editor" },
  "item.convert-text-to-todo": { name: "Turn into todo", group: "Editing" },
  "item.turn-into-heading": { name: "Turn into heading", group: "Editing", opposite: "Turn into text" },
  "text.shift-right": { name: "Shift text right", group: "Editing", keys: [">>"] },
  "text.shift-left": { name: "Shift text left", group: "Editing", keys: ["<<"] },

  "item.reorder-up": { name: "Move up", group: "Organizing", keys: ["alt+up", "alt+shift+up"], web: ["mod+shift+up"] },
  "item.reorder-down": { name: "Move down", group: "Organizing", keys: ["alt+down", "alt+shift+down"], web: ["mod+shift+down"] },
  "item.indent": { name: "Indent", group: "Organizing", keys: ["tab"], help: "Indent into the folder or todo above; on the web, Tab leaves the list where it cannot indent" },
  "item.outdent": { name: "Outdent", group: "Organizing", keys: ["shift+tab"] },
  "item.move-to": { name: "Move to…", group: "Organizing", keys: ["m"] },
  "item.move-and-leave-links": { name: "Move and leave link…", group: "Organizing" },
  "item.symlink-in": { name: "Add to…", group: "Organizing", keys: ["M"] },
  "item.favourite": { name: "Add to favourites", group: "Organizing", opposite: "Remove from favourites" },
  "item.remove": { name: "Remove", group: "Organizing", aliases: "later unassign unblock clear", web: ["backspace"], keys: ["delete"], help: "Take the row or selection off the page by undoing why it is there: delete a link or an item that lives here, or defer or clear what a view's query selects; clears a field; Undo restores it" },
  "item.delete": { name: "Delete", group: "Organizing", aliases: "trash", web: ["mod+backspace"], tui: ["D"], help: "Delete the row or selection to trash when it lives in this folder; on a link, only the link; on a query match, take it off the page as Remove does; Undo restores it" },

  "history.undo": { name: "Undo", group: "Clipboard", keys: ["u"], web: ["mod+z"] },
  "history.redo": { name: "Redo", group: "Clipboard", tui: ["ctrl+r"], web: ["mod+shift+z"] },
  "item.copy": { name: "Copy", group: "Clipboard", keys: ["yy"], web: ["mod+c"] },
  "item.copy-rendered": { name: "Copy text", group: "Clipboard", keys: ["ys"] },
  "item.copy-links": { name: "Copy as link", group: "Clipboard", keys: ["yl"] },
  "item.cut": { name: "Cut", group: "Clipboard", keys: ["dd"], web: ["mod+x"] },
  "item.paste": { name: "Paste", group: "Clipboard", keys: ["p"], web: ["mod+v"], help: "Paste below the row, or inside an expanded folder or todo" },
  "item.paste-below": { name: "Paste below", group: "Clipboard", unlisted: true },
  "item.paste-above": { name: "Paste above", group: "Clipboard", keys: ["P"] },
  "item.paste-inside": { name: "Paste inside", group: "Clipboard", unlisted: true },
  "item.paste-symlink-below": { name: "Paste as link below", group: "Clipboard", keys: ["alt+p"] },
  "item.paste-symlink-above": { name: "Paste as link above", group: "Clipboard", keys: ["alt+shift+p"] },
  "item.paste-symlink-inside": { name: "Paste as link inside", group: "Clipboard", unlisted: true },

  "item.complete": { name: "Complete", group: "Todos", opposite: "Reopen", keys: ["x"], web: ["mod+enter"], help: "Complete or reopen the todo or selected todos" },
  "todo.status": { name: "Set status…", group: "Todos", keys: ["s"] },
  "todo.schedule.today": { name: "Today", group: "Todos", keys: ["tt"] },
  "todo.schedule.tomorrow": { name: "Tomorrow", group: "Todos", keys: ["tm"] },
  "todo.schedule.this-weekend": { name: "This weekend", group: "Todos", keys: ["tw"] },
  "todo.schedule.next-week": { name: "Next week", group: "Todos", keys: ["tn"] },
  "todo.schedule.later": { name: "Later", group: "Todos", keys: ["tl"] },
  "todo.schedule.set": { name: "Schedule…", group: "Todos", keys: ["ts"] },
  "todo.schedule.clear": { name: "Clear schedule", group: "Todos", keys: ["tc"] },
  "todo.reminder.set": { name: "Reminder…", group: "Todos", keys: ["tr"] },
  "todo.calendar.block": { name: "Block time…", group: "Todos", keys: ["tb"] },
  "todo.calendar.link": { name: "Link event…", group: "Todos", keys: ["te"] },
  "todo.block": { name: "Blocked…", group: "Todos" },
  "todo.unblock": { name: "Unblock", group: "Todos" },
  "todo.description": { name: "Edit description", group: "Todos" },
  "todo.next.set": { name: "Edit next action", group: "Todos" },
  "todo.url.set": { name: "Edit URL", group: "Todos" },
  "todo.links.set": { name: "Edit links", group: "Todos" },
  "todo.review.set": { name: "Edit review ask", group: "Todos" },
  "todo.open-url": { name: "Open URL", group: "Todos" },
  "todo.copy-url": { name: "Copy URL", group: "Todos", keys: ["yw"] },
  "comment.add": { name: "Add comment…", group: "Todos" },
  "comment.copy-link": { name: "Copy link", group: "Todos" },
  "item.message-agent": { name: "Message agent…", group: "Todos", keys: ["am"] },
  "session.open": { name: "Open agent", group: "Todos", keys: ["ao"], help: "Run the agent's main action, as clicking it does" },
  "todo.assign": { name: "Assign agent…", group: "Todos", keys: ["aa"] },
  "todo.start-agent": { name: "Start agent…", group: "Todos", keys: ["as"] },
  "todo.link-session": { name: "Link agent session…", group: "Todos", keys: ["al"] },
  "todo.session-details": { name: "Session details…", group: "Todos" },
  "todo.clear-assignee": { name: "Clear assignee", group: "Todos", keys: ["ac"] },
  "todo.copy-agent-title": { name: "Copy agent title", group: "Todos", keys: ["ya"] },
  "opencode.mark-read": { name: "Mark reply read", group: "Todos", keys: ["ar"] },
  "opencode.open-tui": { name: "Open session", group: "Todos" },
  "opencode.open-web": { name: "Open session in browser", group: "Todos" },
  "opencode.copy-title": { name: "Copy session title", group: "Todos" },
  "opencode.copy-id": { name: "Copy session ID", group: "Todos" },
  "opencode.copy-url": { name: "Copy session URI", group: "Todos" },
  "session.open-opencode": { name: "Open in OpenCode", group: "Todos" },
  "session.copy-link": { name: "Copy link", group: "Todos" },

  "query.add": { name: "Add query…", group: "Queries and view" },
  "query.remove": { name: "Remove query", group: "Queries and view" },
  "query.expression": { name: "Edit expression", group: "Queries and view" },
  "query.edit": { name: "Edit filters…", group: "Queries and view" },
  "view.sort.add": { name: "Add sort", group: "Queries and view" },
  "view.group.add": { name: "Add group", group: "Queries and view" },
  "query.order.clear": { name: "Clear manual order", group: "Queries and view" },
  "view.hidden-toggle": { name: "Show hidden items", group: "Queries and view", opposite: "Hide hidden items", keys: ["H"] },
  "view.filter": { name: "Filter…", group: "Queries and view", keys: ["f"] },
  "view.filter-clear": { name: "Clear filter", group: "Queries and view" },
  "view.filter-save": { name: "Save view as query…", group: "Queries and view" },
  "settings.hidden": { name: "Configure hidden items…", group: "Queries and view" },
} as const satisfies Record<string, Command>;

export type CommandId = keyof typeof COMMANDS;

/** Commands on any link provider's details that `ori-view` offers, to a client that lists them in `handles`, before any client runs them: each gets an action and a place in `COMMANDS` when a client does. */
export const CORE_ONLY_COMMANDS: ReadonlySet<string> = new Set(["directory.link-from", "item.message-assignee", "link.details", "link.mark-read", "link.open"]);
export type CommandClient = "tui" | "web";

const COMMAND_IDS = Object.keys(COMMANDS) as CommandId[];

export const ARROW_LETTERS = { left: "h", down: "j", up: "k", right: "l" } as const;

const LISTED = new Set(COMMAND_IDS.flatMap((id) => {
  const { keys = [], tui = [], web = [] } = command(id);
  return [...keys, ...tui, ...web];
}));

function command(id: CommandId): Command {
  return COMMANDS[id];
}

export function commandGroup(id: CommandId): CommandGroup {
  return command(id).group;
}

export function commandName(id: CommandId, opposite = false): string {
  const { name, opposite: other } = command(id);
  return opposite && other ? other : name;
}

export function commandAliases(id: CommandId): string | undefined {
  return command(id).aliases;
}

/** What command search matches for a command: its label and its aliases. */
export function commandSearchText(id: CommandId, label: string): string {
  const aliases = commandAliases(id);
  return aliases ? `${label} ${aliases}` : label;
}

export function commandSlash(id: CommandId): { label: string; hint: string } | undefined {
  return command(id).slash;
}

/** The letter beside an arrow key, with the same Alt and Shift: `alt+up` is `alt+k`, `shift+down` is `J`. */
function letterTwin(key: string): string | undefined {
  const modifiers = key.split("+");
  const letter = ARROW_LETTERS[modifiers.pop() as keyof typeof ARROW_LETTERS];
  if (!letter || modifiers.some((part) => part !== "alt" && part !== "shift")) return undefined;
  return modifiers.join("+") === "shift" ? letter.toUpperCase() : [...modifiers, letter].join("+");
}

/** The keys one client binds for a command, the client's own first when it has a platform key to prefer, each arrow after its letter. */
export function commandKeys(id: CommandId, client: CommandClient): readonly string[] {
  const entry = command(id);
  return [...(entry[client] ?? []), ...(entry.keys ?? [])].flatMap((key) => {
    const twin = letterTwin(key);
    return twin && !LISTED.has(twin) ? [twin, key] : [key];
  });
}

/** A key lookup for one client, kept apart from each client's way of reading a key press. */
export function commandsByKey(client: CommandClient): Map<string, CommandId> {
  const byKey = new Map<string, CommandId>();
  for (const id of COMMAND_IDS) for (const key of commandKeys(id, client)) byKey.set(key, id);
  return byKey;
}

export function isKeySequence(key: string): boolean {
  return key.length === 2 && !/^f\d$/.test(key);
}

/** A terminal shows Cmd or Ctrl as the Ctrl it can always report. */
export function tuiKeyLabel(key: string): string {
  return key.replace(/^mod\+/, "ctrl+");
}

export type HelpEntry = { id: CommandId; group: CommandGroup; keys: readonly string[]; label: string };

/** One client's key reference, in catalogue order. */
export function commandHelp(client: CommandClient): HelpEntry[] {
  return COMMAND_IDS.flatMap((id) => {
    const entry = command(id);
    const keys = commandKeys(id, client);
    if (!keys.length || entry.unlisted) return [];
    return [{ id, group: entry.group, keys, label: entry.help ?? entry.name }];
  });
}
