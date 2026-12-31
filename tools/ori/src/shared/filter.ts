/** Predicates whose non-matches are dropped everywhere; see docs/QUERIES.md. */
export const DEFAULT_HIDDEN = "-dot:true -log:true";
/** Predicates whose non-matches fold behind a per-collection "filtered" row. */
export const DEFAULT_FILTER =
  "-status:done -status:closed -status:completed -status:answered -status:withdrawn";

export interface VisibilitySettings {
  hidden: string;
  filter: string;
}

export const QUERY_FIELDS = new Set([
  "type", "path", "name", "title", "id", "description", "status",
  "createdAt", "completedAt", "activityAt", "touchedAt", "openedAt", "answeredAt", "deliveredAt", "upvotes", "assignee", "owner", "next", "url", "links",
  "author", "tag", "about",
  "schedule", "schedule.from", "schedule.by", "schedule.next", "schedule.repeat", "schedule.description", "schedule.laterCount",
  "reminder.at", "blocked.reason", "blocked.by", "review.ask",
  "query", "sort", "group", "order",
  "blocked", "review", "actionable", "due", "assigned", "owned", "scheduled", "reminder", "booked",
  "dot", "log", "directory", "linked-from",
]);

export function queryFieldError(field: string): string | undefined {
  if (field.split(".").some((segment) => segment === "tags" || segment === "checklist"))
    return `Retired query field: ${field}`;
  if (!QUERY_FIELDS.has(field)) return `Unknown query field: ${field}`;
}

export const QUERY_PREDICATE_RE = /^(-?)([a-zA-Z0-9_][a-zA-Z0-9_.-]*)(!=|<=|>=|:|<|>)([^\s:<>!=][^\s]*)$/;

export function queryPredicateError(token: string): string | undefined {
  const match = QUERY_PREDICATE_RE.exec(token);
  if (!match) return `Malformed query predicate: ${token}. Use field:value or field<=value.`;
  const field = match[2]!;
  const error = queryFieldError(field);
  if (error) return `${error} in predicate ${token}`;
  if ((field === "directory" || field === "linked-from") && match[3] !== ":")
    return `Predicate ${token} requires the : operator; prefix with - to negate it.`;
  if (["blocked", "review", "actionable", "assigned", "owned", "scheduled", "reminder", "booked", "dot", "log"].includes(field)) {
    if (match[4] !== "true" && match[4] !== "false")
      return `Predicate ${token} requires true or false.`;
  }
}

export function isQueryPredicate(value: string): boolean {
  return queryPredicateError(value.trim()) === undefined;
}

export function queryTokens(expression: string): string[] {
  return expression.trim() ? expression.trim().split(/\s+/) : [];
}

const DEFAULT_FILTER_TOKENS = new Set(queryTokens(DEFAULT_FILTER));

/** Drops the hide-done defaults so a saved query carries only what was added. */
export function withoutDefaultFilter(predicates: string[]): string[] {
  return predicates.filter((predicate) => !DEFAULT_FILTER_TOKENS.has(predicate));
}

/** True when the expression is the default filter, in any token order. */
export function isDefaultFilter(expression: string): boolean {
  const tokens = queryTokens(expression);
  return (
    tokens.length === DEFAULT_FILTER_TOKENS.size &&
    tokens.every((token) => DEFAULT_FILTER_TOKENS.has(token))
  );
}
