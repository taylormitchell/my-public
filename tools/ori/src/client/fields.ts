import { hasQuerySource, savedListingField } from "../shared/directory";
import { FIELD_ORDER_KEY, parseFieldOrder } from "../shared/field-order";
import { calendarEventLabel } from "../shared/calendar-event";
import { reminderLabel } from "../shared/reminder";
import { scheduleState, statusLabel, todayLocalDate } from "../shared/todo";
import type { OriStoreState } from "./store";
import { assigneeDisplayLabel, parentItemPath, todoBlocker, todoBlockedBy, todoBlockedReason, todoEventsFromItem, todoReminderAtFromItem, todoReviewAsk, todoSchedule, todoStatus, type OriItem } from "./types";

export type FieldName =
  | "location"
  | "status"
  | "schedule"
  | "reminder"
  | "calendar"
  | "description"
  | "next"
  | "url"
  | "links"
  | "blocked"
  | "review"
  | "assignee"
  | "upvotes"
  | "expression"
  | "sort"
  | "group"
  | "order"
  | "filters";

export const FIELD_LABELS: Record<FieldName, string> = {
  location: "Location",
  status: "Status",
  schedule: "Schedule",
  reminder: "Reminder",
  calendar: "Calendar",
  description: "Description",
  next: "Next action",
  url: "URL",
  links: "Links",
  blocked: "Blocked",
  review: "Review ask",
  assignee: "Assignee",
  upvotes: "Upvotes",
  expression: "Expression",
  sort: "Sort",
  group: "Group",
  order: "Manual order",
  filters: "Filters",
};

/** A field of an item's drawer or inline properties block. Expanded text shows in full; expanded Links is followed by one value row per link. */
export type FieldRow = {
  kind: "field";
  key: string;
  item: OriItem;
  name: FieldName;
  label: string;
  depth: number;
  expanded: boolean;
  /** The user chose to add this field, so its editor opens in place. */
  adding: boolean;
  /** Its block starts with Location, because the item is shown away from where it lives. */
  away: boolean;
};

/** One item of a list field: a link, or a linked calendar event. `field` is the key of the field it belongs to, which for Links is the row that discloses it; Calendar has no row of its own. `index` is its place in the stored list and `value` the link, or the event as JSON. */
export type FieldValueRow = {
  kind: "field-value";
  key: string;
  item: OriItem;
  name: "links" | "calendar";
  field: string;
  index: number;
  value: string;
  /** The first event shows the field's label; the rest line up under it. */
  label: string;
  depth: number;
  /** The user is adding this link (an empty row at the place it will take) or renaming it, so its editor is open in place. */
  editing?: "insert" | "replace";
};

/** A link being added at `index`, or renamed from `value`. */
export type LinkEdit = { item: OriItem; field: string; index: number; replace: boolean; value: string; from: string };

export type FieldBlockRow = FieldRow | FieldValueRow;

export type FieldState = Pick<OriStoreState, "queriesByPath"> & Partial<Pick<OriStoreState, "queryErrorsByPath" | "expandedMetadataFields" | "addingField" | "editingLink">>;

/** The names an item's stored field order lists, which may include fields it does not show and names no field has. */
export function storedFieldOrder(item: OriItem): string[] {
  return parseFieldOrder(item.frontmatter[FIELD_ORDER_KEY]);
}
export type { FieldBlock, FieldScope } from "./view";

export function isFieldRow(row: { kind: string }): row is FieldBlockRow {
  return row.kind === "field" || row.kind === "field-value";
}

/** Whether the item an expanded row shows lives elsewhere: it is reached through a symlink or is a query's result. */
export function shownAway(row: { symlink: boolean; resultOf?: string }): boolean {
  return row.symlink || row.resultOf !== undefined;
}

/** Whether the opened item was reached through a symlink, so its drawer starts with where it lives. */
export function openedAway(state: Pick<OriStoreState, "currentPath" | "routeLevels">, item: OriItem): boolean {
  return state.currentPath === item.path && state.routeLevels.some((level) => level.crossedSymlink);
}

export function stringFields(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function text(item: OriItem, name: "description" | "next" | "url"): string {
  const value = item.frontmatter[name];
  return typeof value === "string" ? value : "";
}

function manualOrderCount(item: OriItem, state: FieldState): number {
  const order = hasQuerySource(item) ? state.queriesByPath[item.path]?.query.frontmatter.order : undefined;
  return Array.isArray(order) ? order.filter((key) => typeof key === "string" && key.startsWith("/")).length : 0;
}

/** The key of the row of the link at `index`: its field's key and the link, told apart from an equal link before it by a count. */
export function linkRowKey(field: string, links: string[], index: number): string {
  const repeat = links.slice(0, index).filter((link) => link === links[index]).length;
  return `${field}:${links[index]}${repeat ? `#${repeat}` : ""}`;
}

/** The links after `value` is added at `index`, or takes the place of the link there. */
export function linksWith(links: string[], index: number, value: string, replace: boolean): string[] {
  return [...links.slice(0, index), value, ...links.slice(index + (replace ? 1 : 0))];
}

/** The links after the one at `from` is placed so it ends up at `to`; null when that changes nothing or is out of range. */
export function linksMoved(links: string[], from: number, to: number): string[] | null {
  if (from === to || from < 0 || to < 0 || from >= links.length || to >= links.length) return null;
  const moved = [...links];
  const [link] = moved.splice(from, 1);
  moved.splice(to, 0, link!);
  return moved;
}

/** The key prefix of the block a field row belongs to. */
export function fieldBase(row: FieldBlockRow): string {
  const key = row.kind === "field" ? row.key : row.field;
  return key.slice(0, key.length - row.name.length - 1);
}

/** The order to store once the block shows `names`: those first, then stored names the block does not show, so unset and unknown names are kept. */
function storedWith(item: OriItem, names: FieldName[]): string[] {
  return [...names, ...storedFieldOrder(item).filter((name) => !names.includes(name as FieldName))];
}

/** The stored order after `name` moves one place among the shown fields; null when it is already at that end. */
export function movedFieldOrder(item: OriItem, names: FieldName[], name: FieldName, direction: -1 | 1): string[] | null {
  const from = names.indexOf(name);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= names.length) return null;
  const moved = [...names];
  [moved[from], moved[to]] = [moved[to]!, moved[from]!];
  return storedWith(item, moved);
}

/** The stored order with `name` placed beside the shown field `anchor`, or after every shown field when there is none. */
export function placedFieldOrder(item: OriItem, names: FieldName[], name: FieldName, anchor: { name: FieldName; position: "above" | "below" } | null): string[] {
  const others = names.filter((candidate) => candidate !== name);
  const at = anchor ? others.indexOf(anchor.name) + (anchor.position === "below" ? 1 : 0) : others.length;
  return storedWith(item, [...others.slice(0, at < 0 ? others.length : at), name, ...others.slice(at < 0 ? others.length : at)]);
}

/** The fields Add field… offers: those the item has no value for, and an agent only where a server is configured. */
export function addableFields(unset: FieldName[], agentServers: boolean): FieldName[] {
  return unset.filter((name) => name !== "assignee" || agentServers);
}

/** What an addable field is called in the chooser. */
export const ADD_LABELS: Partial<Record<FieldName, string>> = { blocked: "Blocker", assignee: "Agent" };

/** The session a link names: an OpenCode session in the current or an older URI form. */
export function sessionIdOf(link: string): string | null {
  return /^(?:opencode:\/\/(?:[^/]+\/)?session\/|opencode-session:\/\/[^/]+\/)(ses_[A-Za-z0-9]+)$/.exec(link)?.[1]
    ?? null;
}

/** Fields whose value is computed or stored apart from the item, so Clear has nothing to take away. */
const KEPT: ReadonlySet<FieldName> = new Set(["location", "status", "upvotes", "expression", "order", "filters"]);

/** Whether Clear applies: a field a user can unset, or one value of a list. */
export function canClearField(row: FieldBlockRow): boolean {
  return row.kind === "field-value" || !KEPT.has(row.name);
}

/** Whether Edit applies: the field has an editor. Upvotes and Manual order are read-only, and Location changes by moving the item. */
export function canEditField(row: FieldBlockRow): boolean {
  return row.kind === "field-value" || (row.name !== "upvotes" && row.name !== "order" && row.name !== "location");
}

/** What a field row is named in a menu or the command bar: a field's label, a link, or an event. */
export function fieldRowTitle(row: FieldBlockRow): string {
  if (row.kind === "field") return row.label;
  if (row.name === "links") return row.value;
  const event = todoEventsFromItem(row.item)[row.index];
  return event ? calendarEventLabel(event, true) : FIELD_LABELS.calendar;
}

/** What a field row is called in a status line: its label, or for a list item the list it belongs to. */
export function fieldTitle(row: FieldBlockRow): string {
  if (row.kind === "field") return row.label;
  return row.name === "links" ? "link" : "event";
}

function listingText(state: FieldText, item: OriItem, name: "expression" | "sort" | "group"): string {
  if (name === "expression") return state.queriesByPath[item.path]?.expression ?? String(item.frontmatter.query ?? "");
  return savedListingField(item, name) ?? "";
}

type FieldText = Pick<OriStoreState, "queriesByPath" | "itemsByPath">;

/** A field's value as plain text, which Copy and Cut put on the clipboard. */
export function fieldText(state: FieldText, row: FieldBlockRow): string {
  const item = row.item;
  if (row.kind === "field-value") {
    if (row.name === "links") return row.value;
    const event = todoEventsFromItem(item)[row.index];
    return event ? event.url ?? calendarEventLabel(event, true) : "";
  }
  switch (row.name) {
    case "location":
      return parentItemPath(item.path);
    case "status":
      return statusLabel(todoStatus(item));
    case "schedule": {
      const schedule = todoSchedule(item);
      return [scheduleState(schedule, todayLocalDate()).label, schedule?.repeat, schedule?.description].filter(Boolean).join(" · ");
    }
    case "reminder": {
      const reminder = todoReminderAtFromItem(item);
      return reminder ? reminderLabel(reminder) : "";
    }
    case "calendar":
      return todoEventsFromItem(item).map((event) => event.url ?? calendarEventLabel(event, true)).join("\n");
    case "description":
    case "next":
    case "url":
      return text(item, row.name).trim();
    case "links":
      return stringFields(item.frontmatter.links).join("\n");
    case "blocked": {
      const blocker = todoBlocker(item, state.itemsByPath);
      const by = todoBlockedBy(item);
      return [todoBlockedReason(item), blocker ? `Blocked by ${blocker.title}` : by ? "Unavailable blocker" : null].filter(Boolean).join(" · ");
    }
    case "review":
      return todoReviewAsk(item) ?? "";
    case "assignee":
      return item.assignee ? assigneeDisplayLabel(item.assignee) : "";
    case "upvotes":
      return typeof item.frontmatter.upvotes === "number" ? String(item.frontmatter.upvotes) : "";
    case "expression":
    case "sort":
    case "group":
      return listingText(state, item, row.name);
    case "order":
      return `${manualOrderCount(item, state)} items placed`;
    case "filters":
      return listingText(state, item, "expression");
  }
}
