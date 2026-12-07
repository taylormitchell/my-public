/**
 * The surfaces a command is reached from, per client, for the parity report
 * (`scripts/parity.ts`, which writes `design/parity/commands.md`).
 *
 * A placement is one command on one surface. Most placements are already in a
 * table, and the report reads them there, so a new command is placed the
 * moment it has a key, a menu slot or a slash word:
 *
 * - keys: each client's column of `COMMANDS` (`commandKeys`), letter twins included;
 * - row menu and phone sheet: `ori-view`'s `menu.rs`, which composes them for every client;
 * - header menu: the web's `headerMenu`, until `ori-view` composes it (step 2c);
 * - command search: the web's `globalCommands`, plus the row and header menus it also lists;
 * - slash menu: `creation.rs` `SLASH`.
 *
 * `PLACED` below holds only what no table knows: toolbar buttons, swipe,
 * drag and glyph clicks. What each client actually handles is read from its
 * own dispatch code by the report, never declared here.
 */
import type { CommandId } from "./commands";

export const PARITY_CLIENTS = ["web-desktop", "web-phone", "desktop", "ios", "tui"] as const;
export type ParityClient = (typeof PARITY_CLIENTS)[number];

export const SURFACE_IDS = ["keys", "row-menu", "header-menu", "palette", "slash", "toolbar", "swipe", "drag", "glyph"] as const;
export type SurfaceId = (typeof SURFACE_IDS)[number];

type Surface = {
  name: string;
  /** VS Code's words: a menu places commands; a container is a place on screen whose controls run them. */
  kind: "menu" | "container";
  trigger: string;
  /** What each client calls the surface. A client left out has no such surface; `absent` says why when a PA row does. */
  clients: Partial<Record<ParityClient, string>>;
  absent?: Partial<Record<ParityClient, `PA-${string}`>>;
};

export const SURFACES: Record<SurfaceId, Surface> = {
  keys: {
    name: "Keys",
    kind: "menu",
    trigger: "a key or two-key sequence on the row cursor",
    clients: { "web-desktop": "row cursor keys", desktop: "row cursor keys (web's column)", ios: "hardware keyboard shortcuts", tui: "keys" },
  },
  "row-menu": {
    name: "Row menu",
    kind: "menu",
    trigger: "right-click, the row's … control, Menu or Shift+F10; long-press on touch",
    clients: { "web-desktop": "row menu", "web-phone": "phone sheet", desktop: "row menu", ios: "context menu and More… sheet", tui: "command bar on the row" },
  },
  "header-menu": {
    name: "Header menu",
    kind: "menu",
    trigger: "the page's … control",
    clients: { "web-desktop": "page … menu", "web-phone": "page sheet", desktop: "page … menu", ios: "page ··· menu", tui: "command bar on the title row" },
  },
  palette: {
    name: "Command search",
    kind: "menu",
    trigger: "Cmd/Ctrl+K or `:`; Search on touch",
    clients: { "web-desktop": "command search", "web-phone": "search", desktop: "command search", ios: "search", tui: "command bar" },
  },
  slash: {
    name: "Slash menu",
    kind: "menu",
    trigger: "`/` at the start of an empty text item",
    clients: { "web-desktop": "slash menu", "web-phone": "slash menu", desktop: "slash menu", ios: "slash menu", tui: "slash menu" },
  },
  toolbar: {
    name: "Selection toolbar",
    kind: "container",
    trigger: "a button while rows are selected",
    clients: { "web-desktop": "selection toolbar", "web-phone": "selection toolbar", desktop: "selection pill", ios: "Select mode toolbar" },
  },
  swipe: {
    name: "Swipe",
    kind: "menu",
    trigger: "swipe a row left or right",
    clients: { ios: "row swipe actions" },
  },
  drag: {
    name: "Drag",
    kind: "container",
    trigger: "drag a row, or its handle, to a gap",
    clients: { "web-desktop": "drag rows", "web-phone": "press, hold and drag", desktop: "drag rows", ios: "Select mode handles and lift" },
    absent: { tui: "PA-07" },
  },
  glyph: {
    name: "Glyph click",
    kind: "container",
    trigger: "click or tap a row's glyph or disclosure control",
    clients: { "web-desktop": "row glyph", "web-phone": "row glyph", desktop: "row glyph", ios: "row glyph" },
    absent: { tui: "PA-05" },
  },
};

/** Where a client's code shows a hand-placed command is wired: a file or folder, and text that only the wiring has. */
export type Evidence = { path: string; text: string };

type HandPlaced = { surface: "toolbar" | "swipe" | "drag" | "glyph"; evidence?: Partial<Record<ParityClient, Evidence>> };

const WEB_DRAG: Evidence = { path: "src/web/lib/gestures.ts", text: "RowGestures" };
const DESKTOP_DRAG: Evidence = { path: "src/desktop/src/drag.rs", text: "resolve_drop" };
const IOS_DRAG: Evidence = { path: "src/ios/app/Sources/Ori/RowHandles.swift", text: "resolveDrop" };
const drag: HandPlaced = { surface: "drag", evidence: { "web-desktop": WEB_DRAG, "web-phone": WEB_DRAG, desktop: DESKTOP_DRAG, ios: IOS_DRAG } };

/**
 * Placements no table holds. The toolbar and swipe are read from each client's code by the report; drag and
 * glyph clicks have no command id in any client's code, so each names the evidence the report checks instead.
 */
export const PLACED: Partial<Record<CommandId, HandPlaced[]>> = {
  "item.complete": [
    { surface: "toolbar" },
    { surface: "glyph", evidence: { "web-desktop": { path: "src/web/components", text: 'data-component="glyph"' }, "web-phone": { path: "src/web/components", text: 'data-component="glyph"' }, desktop: { path: "src/desktop/src/view.rs", text: "check:{uid}" }, ios: { path: "src/ios/app/Shared/TodoGlyph.swift", text: "struct TodoGlyph" } } },
  ],
  "todo.schedule.set": [{ surface: "toolbar" }, { surface: "swipe" }],
  "todo.schedule.today": [{ surface: "swipe" }],
  "item.copy": [{ surface: "toolbar" }],
  "item.move-to": [{ surface: "toolbar" }, { surface: "swipe" }, drag],
  "item.remove": [{ surface: "toolbar" }, { surface: "swipe" }],
  "item.reorder-up": [drag],
  "item.reorder-down": [drag],
  "item.indent": [drag],
  "item.outdent": [drag],
  "item.toggle-contents": [
    { surface: "glyph", evidence: { "web-desktop": { path: "src/web/components/entries/ScreenRow.tsx", text: "function Disclosure(" }, "web-phone": { path: "src/web/components/entries/ScreenRow.tsx", text: "function Disclosure(" }, desktop: { path: "src/desktop/src/view.rs", text: "disclose:{uid}" }, ios: { path: "src/ios/app/Sources/Ori/Chrome.swift", text: "struct Disclosure" } } },
  ],
  "session.open": [{ surface: "glyph", evidence: { "web-desktop": { path: "src/web/components", text: 'data-component="glyph"' }, "web-phone": { path: "src/web/components", text: 'data-component="glyph"' }, ios: { path: "src/ios/app/Sources/Ori/OriRoot.swift", text: "item.resolved.opensSession" } } }],
};
