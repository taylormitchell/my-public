import { phoneSheet, type PhoneEntry } from "../../client/view";
import type { IconName } from "../components/ui/Icon";
import type { Menu, SheetAction } from "./sheet";

/** A command in More's list; `family` is its label with the path of the submenu it came from. */
export type MoreAction = SheetAction & { family: string };
export type MoreSection = { title?: string; actions: MoreAction[] };

/** What a phone's action sheet shows: tiles, rows reading down toward the strip, and More's sections with the destructive commands pinned below. */
export type PhoneMenu = { strip: SheetAction[]; rows: SheetAction[]; more: MoreSection[]; pinned: MoreAction[] };

/** A sheet arranged by `ori-view`, its entries drawn as menu rows by `draw`. */
export function drawPhoneMenu(sheet: { strip: PhoneEntry[]; rows: PhoneEntry[]; more: Array<{ title?: string; actions: PhoneEntry[] }>; pinned: PhoneEntry[] }, draw: (entry: PhoneEntry) => SheetAction): PhoneMenu {
  const more = (entry: PhoneEntry): MoreAction => ({ ...draw(entry), family: entry.family ?? entry.label });
  return {
    strip: sheet.strip.map(draw),
    rows: sheet.rows.map(draw),
    more: sheet.more.map((section) => ({ title: section.title, actions: section.actions.map(more) })),
    pinned: sheet.pinned.map(more),
  };
}

/**
 * A menu's phone sheet: the one its row came with, or for a menu the web composes itself, such as a page's header, `ori-view`'s arrangement of its
 * entries for the kind. Each entry carries the index of its action in `slot`, which the arrangement passes through.
 */
export function phoneMenu(menu: Pick<Menu, "actions" | "phone">): PhoneMenu | null {
  if (!menu.phone) return null;
  if (typeof menu.phone === "object") return menu.phone;
  const actions: SheetAction[] = [];
  const entry = (action: SheetAction): PhoneEntry => {
    const slot = String(actions.push(action) - 1);
    return {
      id: action.id,
      label: action.label,
      hint: action.hint,
      current: action.current ? true : undefined,
      destructive: action.destructive ? true : undefined,
      icon: action.icon,
      divider: action.divider ? true : undefined,
      expand: action.expand ? true : undefined,
      children: action.children?.map(entry),
      slot,
    };
  };
  const entries = menu.actions.map(entry);
  return drawPhoneMenu(phoneSheet(menu.phone, entries), (drawn) => {
    const action = actions[Number(drawn.slot)]!;
    return { ...action, label: drawn.label, hint: drawn.hint, current: drawn.current, icon: (drawn.icon ?? action.icon) as IconName | undefined, divider: false };
  });
}
