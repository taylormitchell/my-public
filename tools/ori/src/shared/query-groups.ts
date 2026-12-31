import { dateGroupLabel, normalizeScheduleDate, statusLabel, readSchedule, scheduleState, todayLocalDate } from "./todo";

export type QueryGroup<T> = {
  key: string;
  label: string;
  items: T[];
};

const NO_VALUE = "(none)";

/**
 * Sorts a query's rows, given in the page's order, into groups by `field`. An
 * own entry with no value stays with the row before it, so text written among
 * results reads where it was written. Groups follow the query's sort when it
 * is on the same field, then the order they first appear, with no value last.
 * `today` is the viewer's local date, which a computed date field and a date
 * heading are read against.
 */
export function groupQueryRows<T>(
  rows: T[],
  field: string,
  sort: string | null | undefined,
  read: (row: T) => { frontmatter?: Record<string, unknown>; own: boolean },
  today = todayLocalDate(),
): QueryGroup<T>[] {
  const groups = new Map<string, QueryGroup<T>>();
  let previous: QueryGroup<T> | undefined;
  for (const row of rows) {
    const { frontmatter, own } = read(row);
    const key = frontmatter ? queryGroupKey(frontmatter, field, today) : NO_VALUE;
    const group = key === NO_VALUE && own && previous ? previous : groups.get(key) ?? { key, label: field === "status" ? statusLabel(key) : dateGroupLabel(key, today), items: [] };
    groups.set(group.key, group);
    group.items.push(row);
    previous = group;
  }
  const descending = sort?.startsWith("-") ?? false;
  const sorted = sort?.replace(/^-/, "") === field
    ? [...groups.values()].sort((left, right) => (descending ? -1 : 1) * left.key.localeCompare(right.key))
    : [...groups.values()];
  return [...sorted.filter((group) => group.key !== NO_VALUE), ...sorted.filter((group) => group.key === NO_VALUE)];
}

/** The fields a row groups by: its frontmatter plus the fields the index derives. */
export function groupableFields(item: { frontmatter: Record<string, unknown>; activityAt?: string | null; touchedAt?: string | null; openedAt?: string }): Record<string, unknown> {
  return {
    ...item.frontmatter,
    ...(item.activityAt ? { activityAt: item.activityAt } : {}),
    ...(item.touchedAt ? { touchedAt: item.touchedAt } : {}),
    ...(item.openedAt ? { openedAt: item.openedAt } : {}),
  };
}

/** The key of the group a row with this frontmatter sits in. */
export function queryGroupKey(frontmatter: Record<string, unknown>, field: string, today = todayLocalDate()): string {
  const value = queryGroupValue(frontmatter, field, today);
  return value === undefined || value === null ? NO_VALUE : String(value);
}

function queryGroupValue(
  frontmatter: Record<string, unknown>,
  field: string,
  today: string,
): unknown {
  if (field === "schedule.next") return scheduleState(readSchedule(frontmatter.schedule), today).nextDate;
  if (field === "schedule.from" || field === "schedule.by") return scheduleState(readSchedule(frontmatter.schedule), today)[field === "schedule.from" ? "from" : "by"];
  if (field === "status" && isRecord(frontmatter.review) && typeof frontmatter.review.ask === "string" && frontmatter.review.ask.trim()) return "review";
  let value: unknown = frontmatter;
  for (const segment of field.split(".")) {
    if (!isRecord(value)) return undefined;
    value = value[segment];
  }
  if ((field === "createdAt" || field === "activityAt" || field === "touchedAt" || field === "openedAt") && typeof value === "string") {
    return normalizeScheduleDate(value) ?? value;
  }
  return value;
}

/** What `/list` returns for a listing with a saved group: the groups in order, and the group each entry sits in. */
export type ListingGroups = { field: string; groups: { key: string; label: string }[]; keys: Record<string, string> };

/** A listing's entries sorted into groups by a field, as the web client groups the same rows. */
export function listingGroups(
  entries: Array<{ path: string; isResult?: boolean; presentationKind?: string; frontmatter: Record<string, unknown>; activityAt?: string | null; touchedAt?: string | null; openedAt?: string }>,
  field: string,
  sort: string | null | undefined,
  today: string,
): ListingGroups {
  const read = (entry: (typeof entries)[number]) => ({
    frontmatter: entry.presentationKind === "text" || entry.presentationKind === "heading" ? undefined : groupableFields(entry),
    own: entry.isResult !== true,
  });
  const groups = groupQueryRows(entries, field, sort, read, today);
  return {
    field,
    groups: groups.map(({ key, label }) => ({ key, label })),
    keys: Object.fromEntries(groups.flatMap((group) => group.items.map((entry) => [entry.path, group.key]))),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
