import { addDays, TODO_STATUS_VALUES } from "./todo";

/** A group of a grouped page: the grouping's field and the group's key, as the clients name them. */
export type ViewGroup = { field: string; key: string };

/** The view an item is made in: the query page it sits on and the group it is under. */
export type ViewContext = { queryPath?: string; group?: ViewGroup };

export type FillPredicate = {
  key: string;
  op: ":" | "!=" | "<=" | ">=" | "<" | ">";
  value: string;
  negated?: true;
};

/** The todo fields a view can write, and the folder it can choose for the entry. */
export type FillValues = {
  status?: string;
  from?: string;
  by?: string;
  assignee?: string;
  owner?: string;
  folder?: string;
};

export type ViewFill = {
  values: FillValues;
  /** Constraints Ori cannot write, so an item made for the view does not fit it. */
  unwritable: string[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WRITABLE_STATUSES: readonly string[] = TODO_STATUS_VALUES;
const BY_FIELDS = ["schedule.by", "schedule.next", "due"];
const FLAGS_WITHOUT_VALUE = ["assigned", "owned", "blocked", "review", "booked", "reminder"];

/** The type a view's `type:` predicate names, which new rows in it start as; null keeps Text (QRY-13). */
export function viewDefaultType(expression: unknown): "todo" | "folder" | null {
  const type = typeof expression === "string" ? /(?:^|\s)type:(\S+)/.exec(expression)?.[1] : undefined;
  return type === "todo" || type === "folder" ? type : null;
}

/** What dropping on or creating in a group writes, or null where its value cannot be written (QRY-13). */
export function groupValues(group: ViewGroup): FillValues | null {
  if (group.field === "status") return WRITABLE_STATUSES.includes(group.key) ? { status: group.key } : null;
  if (group.field === "schedule.next" || group.field === "schedule.by") return DATE.test(group.key) ? { by: group.key } : null;
  if (group.field === "schedule.from") return DATE.test(group.key) ? { from: group.key } : null;
  if (group.field === "assignee" || group.field === "owner") return group.key && group.key !== "(none)" ? { [group.field]: group.key } : null;
  if (group.field === "parent") return { folder: group.key.replace(/\/$/, "") };
  return null;
}

/** The date a comparison needs: the nearest one that satisfies it. */
function nearestDate(op: FillPredicate["op"], date: string): string | null {
  if (!DATE.test(date)) return null;
  if (op === "<") return addDays(date, -1);
  if (op === ">") return addDays(date, 1);
  return op === "!=" ? null : date;
}

/**
 * What one predicate writes. Null means nothing is needed or the matcher
 * decides; `"unwritable"` means no value Ori could write would satisfy it.
 */
function predicateValues(predicate: FillPredicate, resolve: (value: string) => string): FillValues | "unwritable" | null {
  if (predicate.negated) return null;
  const { key, op, value } = predicate;
  if (key === "status") return op === ":" && value !== "ready" ? WRITABLE_STATUSES.includes(value) ? { status: value } : "unwritable" : null;
  if (BY_FIELDS.includes(key) || key === "schedule.from") {
    const date = nearestDate(op, resolve(value));
    return date ? { [key === "schedule.from" ? "from" : "by"]: date } : null;
  }
  if (key === "scheduled") return value === "true" ? { by: resolve("today") } : null;
  if (key === "assignee" || key === "owner") return op === ":" ? { [key]: value } : null;
  if (FLAGS_WITHOUT_VALUE.includes(key) || key === "reminder.at") return value === "false" || op === "!=" ? null : "unwritable";
  return null;
}

/**
 * The fields a view fills on an item made in it: the group's value first, then
 * what each predicate can write into the fields still empty (QRY-13). It only
 * fills; the caller checks the result with the query's own matching.
 */
export function viewFill(input: {
  predicates: FillPredicate[];
  group?: ViewGroup | null;
  resolve: (value: string) => string;
}): ViewFill {
  const values: FillValues = {};
  const unwritable: string[] = [];
  const write = (next: FillValues) => {
    for (const [field, value] of Object.entries(next)) {
      if (!Object.hasOwn(values, field)) Object.assign(values, { [field]: value });
    }
  };
  if (input.group) {
    const written = groupValues(input.group);
    if (written) write(written);
    else unwritable.push(`group ${input.group.field}`);
  }
  for (const predicate of input.predicates) {
    const written = predicateValues(predicate, input.resolve);
    if (written === "unwritable") unwritable.push(`${predicate.key}${predicate.op}${predicate.value}`);
    else if (written) write(written);
  }
  return { values, unwritable };
}

/** The schedule an explicit write to `by` or `from` leaves, with From never later than By (SCH-01). */
export function writtenSchedule(existing: { from?: string; by?: string } | undefined, values: FillValues): { from?: string; by?: string } {
  let from = values.from ?? existing?.from;
  let by = values.by ?? existing?.by;
  if (from && by && from > by) {
    if (values.by) from = by;
    else by = from;
  }
  return { ...(from ? { from } : {}), ...(by ? { by } : {}) };
}
