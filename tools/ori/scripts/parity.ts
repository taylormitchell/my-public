/**
 * The parity report: every command on every surface in every client, as one matrix. It joins three things:
 *
 * 1. the catalogue (`src/client/commands.ts`) and where each command is placed, read from the tables that place it
 *    (`src/client/surfaces.ts` names them and holds the few placements no table knows);
 * 2. what each client handles, read from its own dispatch code: the shared `ACTIONS` run map for the web, the TUI's
 *    `ACTIONS`, the desktop's `run_command`/`run_key` match arms, and iOS's `handlers` table and menu builders;
 * 3. `design/behavior/parity-exceptions.json`, where each missing cell is an adaptation (a PA id) or a known gap (a todo).
 *
 * Writes `design/parity/commands.md` and prints the unexcepted gaps by client. `bun scripts/parity.ts`. With `--check` (scripts/parity.test.ts, so
 * `bun run test`) it writes nothing and exits 1 on any unexcepted gap, drift, or stale or invalid exception.
 * Code is read as text where it cannot be imported (Rust, Swift, and closures inside React components), so a
 * command counts as handled when its id is a string literal in the dispatch code named for that client and surface.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMANDS, commandKeys, commandName, type CommandGroup, type CommandId } from "../src/client/commands";
import { isActionId } from "../src/client/actions";
import { declaredAdaptations } from "./behavior-docs";
import { ACTIONS as TUI_ACTIONS } from "../src/tui/lib/actions";
import { commandsCatalogue, draftRule } from "../src/client/view";
import { PARITY_CLIENTS, PLACED, SURFACES, SURFACE_IDS, type ParityClient, type SurfaceId } from "../src/client/surfaces";

const ori = join(import.meta.dir, "..");
const repo = join(ori, "../..");
const read = (path: string) => readFileSync(join(ori, path), "utf8");
const IDS = Object.keys(COMMANDS) as CommandId[];
const KNOWN = new Set<string>(IDS);

// --- Reading code ---

/** Where the bracket opened at `open` closes. */
function closing(text: string, open: number): number {
  const [left, right] = text[open] === "(" ? ["(", ")"] : ["{", "}"];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === left) depth++;
    else if (text[i] === right && --depth === 0) return i;
  }
  return text.length;
}

/** The text of the block that follows `signature`: from its first `{` (after the parameters, for a function) to the matching `}`. */
function block(text: string, signature: string, from = 0): string {
  const at = text.indexOf(signature, from);
  if (at < 0) throw new Error(`parity: \`${signature}\` not found; the report reads it`);
  const start = signature.endsWith("(") ? closing(text, at + signature.length - 1) : at + signature.length;
  return text.slice(at, closing(text, text.indexOf("{", start)) + 1);
}

/** Every block that follows `signature`. */
function blocks(text: string, signature: string): string[] {
  const out: string[] = [];
  for (let at = text.indexOf(signature); at >= 0; at = text.indexOf(signature, at + 1)) out.push(block(text, signature, at));
  return out;
}

/** The command ids written as string literals in `text`; a prefix matched with `strip_prefix("…")` or `` `…${` `` stands for every id it starts. */
function literalIds(text: string): Set<CommandId> {
  const out = new Set<CommandId>();
  for (const [, id] of text.matchAll(/["']([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+)["']/g)) if (KNOWN.has(id!)) out.add(id as CommandId);
  for (const [, prefix] of text.matchAll(/(?:strip_prefix\("|`)([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*\.)(?:"\)|\$\{)/g)) for (const id of IDS) if (id.startsWith(prefix!)) out.add(id);
  return out;
}

/** Named lists of ids (`const NAME: [&str; N] = [...]`, `const NAME: ActionId[] = [...]`) in some files, by name. */
function lists(...files: string[]): Map<string, Set<CommandId>> {
  const out = new Map<string, Set<CommandId>>();
  for (const file of files) for (const [, name, body] of read(file).matchAll(/const ([A-Z_]+)[^=\n]*=\s*(\[[^\]]*\])/g)) out.set(name!, literalIds(body!));
  return out;
}

/** The ids `text` names, directly or through one of `named`'s lists. */
function idsIn(text: string, named = new Map<string, Set<CommandId>>()): Set<CommandId> {
  const out = literalIds(text);
  for (const [name, ids] of named) if (new RegExp(`\\b${name}\\b`).test(text)) for (const id of ids) out.add(id);
  return out;
}

const union = (...sets: Iterable<CommandId>[]) => new Set(sets.flatMap((set) => [...set]));
const minus = (a: Iterable<CommandId>, b: Set<CommandId>) => [...a].filter((id) => !b.has(id));

// --- Expected placements, from the tables that place commands ---

const SLASH = literalIds(block(read("core/ori-view/src/creation.rs"), "const SLASH"));
const menuRs = read("core/ori-view/src/menu.rs");
// The row, selection and comment menus `View::commands` composes, with the helpers they share; field rows' menus are left to the components report.
const ROW_MENU = idsIn(["fn single_menu(", "fn selection_menu(", "fn comment_menu(", "fn item_type_commands(", "fn copy_as(", "fn paste(", "fn insert(", "fn arrange("].map((signature) => block(menuRs, signature)).join("\n"), lists("core/ori-view/src/menu.rs"));
const webLists = lists("src/web/lib/commands.ts", "src/web/lib/row-actions.ts", "core/ori-view/src/menu.rs");
const rowActions = read("src/web/lib/row-actions.ts");
const webCommands = read("src/web/lib/commands.ts");
const HEADER_MENU = idsIn(["export function headerMenu(", "function commentHeaderMenu(", "function itemTypeCommands("].map((signature) => block(rowActions, signature)).join("\n")
  + ["export function layoutCommands(", "export function viewCommands(", "export function appCommands("].map((signature) => block(webCommands, signature)).join("\n"), webLists);
const PALETTE = union(idsIn(["export function globalCommands(", "export function layoutCommands(", "export function viewCommands(", "export function appCommands("].map((signature) => block(webCommands, signature)).join("\n"), webLists), SLASH, ROW_MENU, HEADER_MENU);

function expected(id: CommandId, surface: SurfaceId, client: ParityClient): boolean {
  switch (surface) {
    case "keys": return commandKeys(id, client === "tui" ? "tui" : "web").length > 0;
    case "row-menu": return ROW_MENU.has(id);
    case "header-menu": return HEADER_MENU.has(id);
    case "palette": return PALETTE.has(id);
    case "slash": return SLASH.has(id);
    default: return (PLACED[id] ?? []).some((placed) => placed.surface === surface);
  }
}

// --- What each client handles, from its dispatch code ---

/** What a client handles per surface, and where it cannot say: a surface, or the commands `covers` picks on it, with why. */
type Report = { handles: Partial<Record<SurfaceId, Set<CommandId>>>; unreported: Partial<Record<SurfaceId, { reason: string; covers?: (id: CommandId) => boolean }>>; notes: string[] };

function evidenced(client: ParityClient): Partial<Record<SurfaceId, Set<CommandId>>> {
  const out: Partial<Record<SurfaceId, Set<CommandId>>> = {};
  for (const [id, placements] of Object.entries(PLACED) as [CommandId, NonNullable<(typeof PLACED)[CommandId]>][]) {
    for (const placed of placements) {
      const evidence = placed.evidence?.[client];
      if (evidence && contains(evidence.path, evidence.text)) (out[placed.surface] ??= new Set()).add(id);
    }
  }
  return out;
}

function contains(path: string, text: string): boolean {
  const full = join(ori, path);
  if (!existsSync(full)) return false;
  if (!statSync(full).isDirectory()) return readFileSync(full, "utf8").includes(text);
  return readdirSync(full, { recursive: true, encoding: "utf8" }).some((name) => /\.(tsx?|rs|swift)$/.test(name) && readFileSync(join(full, name), "utf8").includes(text));
}

function webReport(phone: boolean): Report {
  // The web draws `ori-view`'s menus and its own compositions from the shared run map, and runs every pick through it.
  const runs = new Set<CommandId>(IDS.filter((id) => isActionId(id)));
  const rowKeys = read("src/web/components/entries/row-keys.ts");
  const elsewhere = readdirSync(join(ori, "src/web"), { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name) && !name.includes("e2e")).flatMap((name) => {
    const text = read(`src/web/${name}`);
    return [...text.matchAll(/pressesCommand\(\w+, "([^"]+)"\)/g)].map((match) => match[1]!).concat(...blocks(text, "const onKeyDown = (event: KeyboardEvent) =>").map((handler) => [...literalIds(handler)]));
  }).filter((id): id is CommandId => KNOWN.has(id));
  // The row cursor opens the row menu from the ContextMenu key by name, without the command's id.
  const byName: CommandId[] = rowKeys.includes('key === "ContextMenu"') ? ["row.menu"] : [];
  const keys = union(literalIds(rowKeys), literalIds(block(webCommands, "export const WEB_SHORTCUTS")), elsewhere, byName);
  const toolbar = literalIds(block(read("src/web/components/entries/EntryList.tsx"), "function SelectionBar("));
  const own = evidenced(phone ? "web-phone" : "web-desktop");
  return {
    handles: { keys, "row-menu": runs, "header-menu": runs, palette: runs, slash: new Set([...SLASH].filter((id) => runs.has(id))), toolbar, ...own },
    unreported: {},
    notes: [
      "Menus, command search and the slash menu: the shared run map (`ACTIONS` in `src/client/actions.ts`, `isActionId`), which every web pick runs through. A command whose form the web does not show (`ui.shows`) still counts.",
      "Keys: ids in `src/web/components/entries/row-keys.ts` (its key handlers and branches, and `row.menu` from its ContextMenu branch), `WEB_SHORTCUTS` (`src/web/lib/commands.ts`, dispatched in `App.tsx`), `pressesCommand` calls and `onKeyDown` handlers anywhere in `src/web`.",
      "Selection toolbar: `SelectionBar` in `src/web/components/entries/EntryList.tsx`.",
    ],
  };
}

function tuiReport(): Report {
  const runs = new Set(TUI_ACTIONS.map((action) => action.id).filter((id): id is CommandId => KNOWN.has(id)));
  return {
    handles: { keys: runs, "row-menu": runs, "header-menu": runs, palette: runs, slash: new Set([...SLASH].filter((id) => runs.has(id))) },
    unreported: {},
    notes: ["Every surface: `ACTIONS` in `src/tui/lib/actions.ts`, which the key map, the command bar and the slash menu all run through."],
  };
}

/** The desktop's handled sets, and where its hand-kept `HANDLES` and `KEY_ONLY` disagree with the code that dispatches. */
function desktopReport(): Report & { drift: string[] } {
  const commands = read("src/desktop/src/commands.rs");
  const constant = (name: string) => {
    const at = commands.indexOf(`pub const ${name}`);
    return literalIds(commands.slice(at, commands.indexOf("];", at)));
  };
  const handles = constant("HANDLES");
  const keyOnly = constant("KEY_ONLY");
  const dispatched = union(literalIds(block(commands, "pub fn run_command(")), literalIds(block(read("src/desktop/src/layers.rs"), "pub fn of(")));
  const ownKeys = union(literalIds(block(commands, "pub fn run_key(")), literalIds(block(read("src/desktop/src/outline.rs"), "fn move_target(")), literalIds(block(read("src/desktop/src/app.rs"), "pub fn window_keys(")));
  // `ori-view` offers only what `HANDLES` lists, and `run_key` runs only those, so a command must be in both to work.
  const runs = new Set([...handles].filter((id) => dispatched.has(id)));
  const drafts = new Set([...read("src/desktop/src/creation.rs").match(/pub const DRAFTS[^=]*=\s*&\[([^\]]*)\]/)![1]!.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
  const slash = new Set(draftRule<Array<{ id: CommandId; type: string }>>({ event: "slash", query: "" }).filter((option) => drafts.has(option.type)).map((option) => option.id));
  const drift = [
    ...minus(handles, dispatched).map((id) => `\`${id}\` is in \`HANDLES\`, so menus offer it, but \`run_command\` has no arm for it: picking it does nothing.`),
    ...minus(dispatched, handles).map((id) => `\`${id}\` has an arm in \`run_command\` but is not in \`HANDLES\`, so nothing offers it.`),
    ...minus(keyOnly, union(ownKeys, runs)).map((id) => `\`${id}\` is in \`KEY_ONLY\` but no key dispatch runs it.`),
    ...minus(ownKeys, union(keyOnly, handles)).map((id) => `\`${id}\` is run from a key (\`run_key\`, \`move_target\` or \`window_keys\`) but is in neither \`KEY_ONLY\` nor \`HANDLES\`, so \`tests/keys.rs\` does not see it.`),
  ];
  return {
    handles: { keys: union(ownKeys, runs), "row-menu": runs, "header-menu": runs, palette: runs, slash, toolbar: literalIds(block(read("src/desktop/src/view.rs"), "fn selection_pill(")), ...evidenced("desktop") },
    unreported: {},
    notes: [
      "Menus and command search: `HANDLES` (which `ori-view` filters by) intersected with the arms of `run_command` (`src/desktop/src/commands.rs`) and `Layers::of` (`layers.rs`), which do the work.",
      "Keys: those, plus the arms of `run_key`, `move_target` (`outline.rs`) and `window_keys` (`app.rs`).",
      "Slash menu: `SLASH` options whose draft type is in `DRAFTS` (`src/desktop/src/creation.rs`). Selection pill: `selection_pill` in `view.rs`.",
    ],
    drift,
  };
}

function iosReport(): Report {
  const sources = "src/ios/app/Sources/Ori";
  const rowCommands = read(`${sources}/RowCommands.swift`);
  const handlers = literalIds(block(rowCommands, "private var handlers:"));
  if (rowCommands.includes('table["todo.schedule.\\(pick.rawValue)"]')) {
    for (const line of block(rowCommands, "enum SchedulePick").split("\n").filter((line) => line.trim().startsWith("case "))) {
      for (const part of line.trim().slice(5).split(",")) {
        const raw = part.match(/"([^"]+)"/)?.[1] ?? part.trim();
        const id = `todo.schedule.${raw}`;
        if (KNOWN.has(id)) handlers.add(id as CommandId);
      }
    }
  }
  // The title menu's More… and the palette list every command `ori-view` offers for the opened item that `handlers` runs.
  const layouts = read(`${sources}/Layouts.swift`);
  const page = union(literalIds(read(`${sources}/PageCommands.swift`)), handlers, literalIds(block(layouts, "struct ViewOptionsItems")), literalIds(block(read(`${sources}/History.swift`), "struct HistoryMenuItems")), literalIds(layouts.match(/static let layers = \[[^\]]*\]/)?.[0] ?? ""));
  const search = union(literalIds(block(read(`${sources}/Search.swift`), "enum SearchCommand")), literalIds(block(layouts, "struct PageViewActions")), handlers);
  const swipe = union(...blocks(read(`${sources}/OriRowActions.swift`), ".swipeActions(").map(literalIds));
  // The type menu lists `ori-view`'s `slash` options and `SlashMenu`'s callers handle every one, the link choosers included.
  const slash = read(`${sources}/TextEditing.swift`).includes('"event": "slash"') ? new Set(SLASH) : new Set<CommandId>();
  return {
    handles: { "row-menu": handlers, "header-menu": page, palette: search, slash, swipe, toolbar: literalIds(block(read(`${sources}/Selection.swift`), "private struct SelectionChrome")), ...evidenced("ios") },
    unreported: {},
    notes: [
      "Row menu: the keys of `handlers` in `RowCommands.swift` (the table `\"handles\": Array(handlers.keys)` sends to `ori-view`), with `todo.schedule.*` from `SchedulePick`.",
      "Header menu: `PageCommands.swift`, the title menu's More… (every handler, for the opened item), the page `···` menu's `ViewOptionsItems` (`Layouts.swift`) and `HistoryMenuItems` (`History.swift`).",
      "Search: `SearchCommand` (`Search.swift`), `PageViewActions` (`Layouts.swift`), and the opened item's commands, every handler.",
      "Slash menu: every `SLASH` option, since `SlashMenu` (`TextEditing.swift`) lists `ori-view`'s `slash` answer and drafts and blank texts handle each type and both link choosers.",
      "Swipe: the `.swipeActions` blocks in `OriRowActions.swift`. Select mode toolbar: `SelectionChrome` in `Selection.swift`.",
    ],
  };
}

// --- Exceptions ---

type Exception = { subject: string | string[]; client: ParityClient; surface?: SurfaceId; pa?: string; todo?: string };
const exceptionsPath = "design/behavior/parity-exceptions.json";
// The component check's entries (`component:…`, `object:…`) and the tree masks (`tree:…`) share the file; scripts/parity-components.ts and scripts/parity.test.ts read them.
const allExceptions: Exception[] = JSON.parse(read(exceptionsPath)).exceptions;
const exceptions = allExceptions.filter((entry) => ![entry.subject].flat().some((subject) => /^(component|object|tree):/.test(subject)));
const used = new Map<Exception, number>();

function exceptionFor(id: CommandId, surface: SurfaceId, client: ParityClient): Exception | undefined {
  return exceptions.find((entry) => entry.client === client && (!entry.surface || entry.surface === surface) && [entry.subject].flat().some((subject) =>
    subject === `surface:${surface}` || subject === id || (subject.endsWith("*") && id.startsWith(subject.slice(0, -1)))));
}

function invalidExceptions(): string[] {
  const adaptations = declaredAdaptations();
  return allExceptions.flatMap((entry) => {
    const name = `${[entry.subject].flat().join(", ")} (${entry.client})`;
    if (!entry.pa === !entry.todo) return [`${name} needs exactly one of \`pa\` and \`todo\`.`];
    if (entry.pa && !adaptations.has(entry.pa)) return [`${name} cites ${entry.pa}, which no \`${entry.pa}:\` comment in the code declares.`];
    if (entry.todo) {
      const meta = join(repo, entry.todo, ".ori/meta.json");
      if (!existsSync(meta)) return [`${name} cites ${entry.todo}, which is not a todo.`];
      const status = JSON.parse(readFileSync(meta, "utf8")).status;
      if (status === "done" || status === "closed") return [`${name} cites ${entry.todo}, which is ${status}.`];
    }
    const unknown = [entry.subject].flat().filter((subject) => !/^(surface|component|object|tree):/.test(subject) && !subject.endsWith("*") && !KNOWN.has(subject));
    return unknown.length ? [`${name} names ${unknown.join(", ")}, which the catalogue does not have.`] : [];
  });
}

// --- Catalogue drift ---

/** Where `ori-view`'s catalogue (`catalogue.rs`) disagrees with `commands.ts`: it must hold exactly the commands with a rule, named alike. */
function catalogueDrift(): string[] {
  const rust = commandsCatalogue();
  const withRule = new Set<CommandId>(IDS.filter((id) => isActionId(id)));
  const rustIds = new Set(rust.map((command) => command.id));
  return [
    ...rust.filter((command) => !KNOWN.has(command.id)).map((command) => `\`${command.id}\` is in \`catalogue.rs\` but not in \`commands.ts\`.`),
    ...[...withRule].filter((id) => !rustIds.has(id)).map((id) => `\`${id}\` has a shared action but no \`catalogue.rs\` entry.`),
    ...rust.filter((command) => KNOWN.has(command.id) && !withRule.has(command.id as CommandId)).map((command) => `\`${command.id}\` is in \`catalogue.rs\` but has no shared action.`),
    ...rust.flatMap((command) => {
      const ts: { name: string; group: string; opposite?: string; aliases?: string } | undefined = COMMANDS[command.id as CommandId];
      if (!ts) return [];
      const differs = (["name", "group", "opposite", "aliases"] as const).filter((field) => (ts[field] ?? null) !== command[field]);
      return differs.length ? [`\`${command.id}\` differs in ${differs.join(", ")}.`] : [];
    }),
  ];
}

// --- The matrix ---

type Cell = { mark: "✓" | "–" | "✗" | "A" | "G" | "?"; cite?: string };

const desktop = desktopReport();
const reports: Record<ParityClient, Report> = { "web-desktop": webReport(false), "web-phone": webReport(true), desktop, ios: iosReport(), tui: tuiReport() };

function cell(id: CommandId, surface: SurfaceId, client: ParityClient): Cell {
  const place = SURFACES[surface];
  if (!expected(id, surface, client)) return { mark: "–" };
  if (!place.clients[client]) return place.absent?.[client] ? { mark: "A", cite: place.absent[client] } : { mark: "–" };
  const report = reports[client];
  if (report.handles[surface]?.has(id)) return { mark: "✓" };
  const exception = exceptionFor(id, surface, client);
  if (exception) {
    used.set(exception, (used.get(exception) ?? 0) + 1);
    return exception.pa ? { mark: "A", cite: exception.pa } : { mark: "G", cite: exception.todo };
  }
  const unreported = report.unreported[surface];
  if (unreported && (!unreported.covers || unreported.covers(id))) return { mark: "?" };
  return { mark: "✗" };
}

const matrix = SURFACE_IDS.map((surface) => ({
  surface,
  rows: IDS.filter((id) => PARITY_CLIENTS.some((client) => expected(id, surface, client))).map((id) => ({ id, cells: PARITY_CLIENTS.map((client) => cell(id, surface, client)) })),
}));

const stale = exceptions.filter((entry) => !used.has(entry)).map((entry) => `${[entry.subject].flat().join(", ")} (${entry.client}${entry.surface ? `, ${entry.surface}` : ""}) matches no missing cell.`);
const invalid = invalidExceptions();
const drift = catalogueDrift();

// --- Writing ---

const label = (mark: Cell) => mark.mark === "A" ? `A ${mark.cite}` : mark.mark;
const short = (todo: string) => todo.split("/").at(-1);
const groupOf = (id: CommandId): CommandGroup => COMMANDS[id].group;

const gaps = new Map<ParityClient, Map<SurfaceId, CommandId[]>>();
for (const { surface, rows } of matrix) for (const { id, cells } of rows) cells.forEach((mark, i) => {
  if (mark.mark !== "✗") return;
  const client = PARITY_CLIENTS[i]!;
  const bySurface = gaps.get(client) ?? new Map<SurfaceId, CommandId[]>();
  bySurface.set(surface, [...(bySurface.get(surface) ?? []), id]);
  gaps.set(client, bySurface);
});

const count = (client: ParityClient, mark: Cell["mark"]) => matrix.reduce((sum, { rows }) => sum + rows.filter((row) => row.cells[PARITY_CLIENTS.indexOf(client)]!.mark === mark).length, 0);
const knownGaps = new Map<string, Map<string, CommandId[]>>();
for (const { surface, rows } of matrix) for (const { id, cells } of rows) cells.forEach((mark, i) => {
  if (mark.mark !== "G") return;
  const where = `${PARITY_CLIENTS[i]} ${surface}`;
  const byPlace = knownGaps.get(mark.cite!) ?? new Map<string, CommandId[]>();
  byPlace.set(where, [...(byPlace.get(where) ?? []), id]);
  knownGaps.set(mark.cite!, byPlace);
});

const lines: string[] = [
  "# Command parity",
  "",
  "Generated by `bun scripts/parity.ts` from the command catalogue (`src/client/commands.ts`), the placements (`src/client/surfaces.ts` and the tables it names), each client's dispatch code, and `design/behavior/parity-exceptions.json`. Do not edit; rerun.",
  "",
  "Cells: ✓ wired, – not expected there, ✗ gap with no exception, A adaptation (its PA id), G known gap (its todo, listed below), ? the client cannot report this surface from code.",
  "",
  "A command is expected on a surface when a table places it there: its keys in `commands.ts` (each client's own column), `ori-view`'s `menu.rs` for the row menu and phone sheet, the web's `headerMenu` for the header menu until `ori-view` composes it, the web's command search for command search, `creation.rs` `SLASH` for the slash menu, and `PLACED` in `surfaces.ts` for the toolbar, swipe, drag and glyph clicks. A client that has no such surface shows –, or A where a PA comment says why.",
  "",
  "## Summary",
  "",
  `| Client | ✓ | ✗ | A | G | ? |`,
  `| --- | --- | --- | --- | --- | --- |`,
  ...PARITY_CLIENTS.map((client) => `| ${client} | ${count(client, "✓")} | ${count(client, "✗")} | ${count(client, "A")} | ${count(client, "G")} | ${count(client, "?")} |`),
  "",
  "## Checks",
  "",
  `- Catalogue drift (\`core/ori-view/src/catalogue.rs\` against \`commands.ts\`): ${drift.length ? "" : "none."}`,
  ...drift.map((line) => `  - ${line}`),
  `- Desktop \`HANDLES\` and \`KEY_ONLY\` against its dispatch: ${desktop.drift.length ? "" : "none."}`,
  ...desktop.drift.map((line) => `  - ${line}`),
  `- Stale exceptions: ${stale.length ? "" : "none."}`,
  ...stale.map((line) => `  - ${line}`),
  `- Invalid exceptions: ${invalid.length ? "" : "none."}`,
  ...invalid.map((line) => `  - ${line}`),
  "",
  "## Gaps with no exception",
  "",
  ...PARITY_CLIENTS.flatMap((client) => {
    const bySurface = gaps.get(client);
    if (!bySurface) return [`### ${client}`, "", "None.", ""];
    return [`### ${client}`, "", ...[...bySurface].map(([surface, ids]) => `- ${SURFACES[surface].clients[client]} (${ids.length}): ${ids.map((id) => `\`${id}\``).join(", ")}`), ""];
  }),
  "## Known gaps",
  "",
  ...[...knownGaps].flatMap(([todo, byPlace]) => [`- \`${todo}\`:`, ...[...byPlace].map(([where, ids]) => `  - ${where} (${ids.length}): ${ids.map((id) => `\`${id}\``).join(", ")}`)]),
  "",
  "## How each client reports",
  "",
  ...PARITY_CLIENTS.flatMap((client) => [`- **${client}**: ${[...reports[client].notes, ...Object.values(reports[client].unreported).map((entry) => entry.reason)].join(" ")}`]),
  "",
  "## Surfaces",
  "",
  `| Surface | Kind | Trigger | ${PARITY_CLIENTS.join(" | ")} |`,
  `| --- | --- | --- | ${PARITY_CLIENTS.map(() => "---").join(" | ")} |`,
  ...SURFACE_IDS.map((surface) => {
    const place = SURFACES[surface];
    return `| ${place.name} | ${place.kind} | ${place.trigger} | ${PARITY_CLIENTS.map((client) => place.clients[client] ?? (place.absent?.[client] ? `none (${place.absent[client]})` : "none")).join(" | ")} |`;
  }),
  "",
  ...matrix.flatMap(({ surface, rows }) => [
    `## ${SURFACES[surface].name}`,
    "",
    `| Command | Group | ${PARITY_CLIENTS.join(" | ")} |`,
    `| --- | --- | ${PARITY_CLIENTS.map(() => "---").join(" | ")} |`,
    ...rows.map(({ id, cells }) => `| \`${id}\` ${commandName(id)} | ${groupOf(id)} | ${cells.map(label).join(" | ")} |`),
    "",
  ]),
];

const check = process.argv.includes("--check");
const out = join(ori, "design/parity/commands.md");
if (!check) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, lines.join("\n"));
  console.log(`Wrote ${out.slice(repo.length + 1)}`);
}
for (const client of PARITY_CLIENTS) {
  const bySurface = gaps.get(client);
  const total = bySurface ? [...bySurface.values()].reduce((sum, ids) => sum + ids.length, 0) : 0;
  console.log(`\n${client}: ${total} unexcepted gaps`);
  for (const [surface, ids] of bySurface ?? []) console.log(`  ${surface} (${ids.length}): ${ids.join(" ")}`);
}
for (const [title, list] of [["catalogue drift", drift], ["desktop HANDLES drift", desktop.drift], ["stale exceptions", stale], ["invalid exceptions", invalid]] as const) {
  if (list.length) console.log(`\n${title}:\n${list.map((line) => `  ${line}`).join("\n")}`);
}
// The TUI is paused (docs/PRODUCT.md, principle 3): its gaps are reported but never fail the check.
const failing = [...gaps.keys()].filter((client) => client !== "tui");
if (check && (failing.length || drift.length || desktop.drift.length || stale.length || invalid.length)) {
  console.log("\nEach gap needs the command wired in that client, or an entry in design/behavior/parity-exceptions.json citing a PA id declared by a `PA-nn:` comment in the code (an adaptation) or a todo (a known gap). Remove a stale entry; fix an invalid one. `bun scripts/parity.ts` rewrites design/parity/commands.md.");
  process.exitCode = 1;
}
