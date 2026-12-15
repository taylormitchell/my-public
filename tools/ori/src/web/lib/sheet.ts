import type { MovePlanRow } from "../../client/view";
import { create } from "zustand";
import type { OriItem } from "../../client/types";
import type { DetailRow, FormSpec } from "../../client/plugins";
import type { IconName } from "../components/ui/Icon";
import type { Row } from "../../client/rows";
import type { PhoneMenu } from "./phone-menu";
import type { CommandOrigin } from "../../client/command-usage";

export type SheetAction = {
  /** The command this row runs, when it is one; a plugin's command is not in the catalogue. */
  id?: string;
  label: string;
  /** Words command search also matches, beside the label. */
  aliases?: string;
  /** The label in flat command lists, where its submenu's name no longer shows. */
  flatLabel?: string;
  icon?: IconName;
  /** The target's current value, shown at the end of the row. */
  hint?: string;
  /** Overrides the key hint a menu looks up by label. */
  keys?: string;
  /** Already the target's value, so a phone's tile shows as chosen and does nothing. */
  current?: boolean;
  /** One of a set of choices, such as a layout: whether it is the one in effect, which a menu marks with a check. */
  checked?: boolean;
  destructive?: boolean;
  /** The mutation validates its captured targets under the server lock. */
  revalidate?: false;
  /** The key chord that does this from the keyboard. */
  shortcut?: { key: string; shift: boolean };
  /** Starts a new group in the list. */
  /** The design component the entry is, stamped as `data-component` for the workbench's inspector. */
  component?: string;
  divider?: boolean;
  /** Opens a nested list in the same sheet instead of running. */
  children?: SheetAction[];
  /** Folds `children` under this row, which stands for no submenu of its own. */
  expand?: boolean;
  /** `origin` is the surface the command is run from, which counts it (ST-16). */
  run(origin?: CommandOrigin): void | Promise<void>;
};

/** What a target's menu lists; `own` is the part specific to the target when `actions` also holds global commands. */
export type Menu = {
  title: string;
  actions: SheetAction[];
  rowKeys?: boolean;
  own?: SheetAction[];
  /** The target's commands the menu leaves out to stay short; command search still lists them, and their keys run them by ID. */
  unlisted?: SheetAction[];
  /** How a phone's short sheet projects this menu, as `ori-view` arranged it or, for a menu the web composes, the kind it arranges it for; without one it lists every action. */
  phone?: PhoneMenu | string;
};

/** One step of a location: a route level, a section scope, or a folder on an item's physical path. */
export type LocationLevel = { key: string; label: string; icon: IconName; current?: boolean; run(): void };

/** What Cmd+K offers beyond global commands: the row or selection it opened over, and the open page. */
export type PaletteTargets = { row: { menu: Menu; source: "selection" | "edit" | "cursor" | "identity-line" } | null; page: Menu | null; insertion: Row[] };

export type Sheet = (
  | ({ kind: "actions" } & Omit<Menu, "own" | "unlisted">)
  | { kind: "move"; paths: string[]; title: string; operation?: "move" | "link-into" | "move-and-leave-link"; targetPaths?: string[]; rows?: MovePlanRow[] }
  | { kind: "place-item"; directoryPath: string; relativeTo?: string; position: "above" | "below"; title: string }
  | { kind: "schedule"; paths: string[] }
  | { kind: "status"; paths: string[] }
  | { kind: "blocked"; path: string }
  | { kind: "comment"; path: string; about?: string }
  | { kind: "form"; form: FormSpec }
  | { kind: "link-details"; title: string; rows: DetailRow[] }
  | { kind: "reminder"; path: string }
  | { kind: "block-time"; path: string }
  | { kind: "link-event"; path: string }
  | { kind: "query"; path: string; field: "query" | "sort" | "group" }
  | { kind: "save-query"; title?: string }
  | { kind: "new-database"; parentPath: string }
  | { kind: "settings" }
  | { kind: "visibility"; target: "filter" | "hidden" }
  | { kind: "facets"; target: "filter" | "hidden" | "query"; path?: string }
  | { kind: "help" }
  /** The route taken and, when it crossed a link, where the opened item lives. */
  | { kind: "location"; route: LocationLevel[]; physical: LocationLevel[] | null }
  /** A phone's view of the opened todo's fields. */
  | { kind: "details"; path: string }
  | { kind: "command"; targets?: PaletteTargets }
) & { anchor?: HTMLElement; at?: Point };

/** A viewport position, where a desktop menu or popover puts its top-left corner. */
export type Point = { x: number; y: number };

let menuTrigger: HTMLElement | undefined;

/** The focused element, unless nothing is focused and the page body is: a sheet anchored to the body would sit in the page's top-left corner. */
function focusedControl(): HTMLElement | undefined {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && focused !== document.body ? focused : undefined;
}
let menuPoint: Point | undefined;
let keyboardInput = false;
let menuPlacement: { at: Point; time: number } | undefined;

export function captureMenuTrigger(event: Event) {
  if (event.type === "keydown") {
    menuTrigger = focusedControl();
    menuPoint = undefined;
    keyboardInput = true;
  } else if (event.target instanceof Element) {
    menuTrigger = event.target.closest<HTMLElement>("button, [tabindex], a")
      ?? (event.target instanceof HTMLElement && event.target !== document.body ? event.target : undefined);
    const pointer = event instanceof MouseEvent && (event.type !== "click" || event.detail > 0);
    if (event.type === "contextmenu" && event instanceof MouseEvent && (event as PointerEvent).pointerType === "mouse") {
      menuPoint = { x: event.clientX, y: event.clientY };
      keyboardInput = false;
    } else if (pointer) {
      menuPoint = undefined;
      keyboardInput = false;
    }
  }
}

/** Whether the last input was the keyboard, so a menu should highlight its first item. */
export function lastInputWasKeyboard(): boolean {
  return keyboardInput;
}

/** Remembers where a menu was, so the form one of its items opens can take its place. */
export function rememberMenuPlacement(at: Point): void {
  menuPlacement = { at, time: Date.now() };
}

function takeMenuPlacement(): Point | undefined {
  const placement = menuPlacement;
  menuPlacement = undefined;
  return placement && Date.now() - placement.time < 1000 ? placement.at : undefined;
}

/**
 * The control a form should anchor to on desktop: the last pressed control,
 * unless it sits inside a sheet or the command palette, which are about to close.
 */
export function formAnchor(): HTMLElement | undefined {
  const trigger = menuTrigger ?? focusedControl();
  return trigger?.isConnected && !trigger.closest(".sheet, .search-layer") ? trigger : undefined;
}

/** The one sheet or menu that can be open at a time. */
export const useSheet = create<{
  sheet: Sheet | null;
  open(sheet: Sheet): void;
  close(): void;
}>((set) => ({
  sheet: null,
  open: (sheet) => {
    const anchor = sheet.anchor ?? (sheet.kind === "actions"
      ? menuTrigger ?? focusedControl()
      : formAnchor());
    const placement = takeMenuPlacement();
    set({ sheet: { ...sheet, anchor, at: sheet.at ?? menuPoint ?? (anchor && sheet.kind !== "actions" ? undefined : placement) } });
  },
  close: () => set({ sheet: null }),
}));

/** Joins non-empty groups, marking where each one starts. */
export function groups(...lists: SheetAction[][]): SheetAction[] {
  return lists
    .filter((list) => list.length > 0)
    .flatMap((list, index) => list.map((action, position) => position === 0 && index > 0 ? { ...action, divider: true } : action));
}

/** A nested list; a single entry is shown inline instead. */
export function submenu(label: string, children: SheetAction[], icon?: IconName): SheetAction[] {
  if (children.length <= 1) return children.map((child) => ({ icon, ...child }));
  return [{ label, icon, children, run: () => {} }];
}

/** Less-used commands, folded under one More row. */
export function more(...lists: SheetAction[][]): SheetAction[] {
  const children = groups(...lists);
  if (children.length <= 1) return children;
  return [{ label: "More", icon: "more", expand: true, children, run: () => {} }];
}

/** Every runnable action, with nested lists spread in place. */
export function flattenActions(actions: SheetAction[]): SheetAction[] {
  return actions.flatMap((action) => action.children ? flattenActions(action.children) : [{ ...action, label: action.flatLabel ?? action.label, divider: false }]);
}

/**
 * Every runnable action with nested lists spread out, labelled by the path
 * to it ("Copy as: Markdown"). Children of More keep their own label; `leaf`
 * is the label without the path. `keep` names submenus that stay whole.
 */
export function flattenMenu(actions: SheetAction[], prefix = "", keep?: (action: SheetAction) => boolean): Array<SheetAction & { leaf: string }> {
  return actions.flatMap((action) => {
    if (!action.children || keep?.(action)) return [{ ...action, label: prefix + action.label, leaf: action.label, divider: false }];
    return flattenMenu(action.children, action.expand ? prefix : `${prefix}${action.label}: `, keep);
  });
}

/** Every command a target offers, flattened: what its menu shows, then what it leaves out. */
export function menuCommands(menu: Pick<Menu, "actions" | "unlisted">): Array<SheetAction & { leaf: string }> {
  return flattenMenu([...menu.actions, ...menu.unlisted ?? []]);
}
