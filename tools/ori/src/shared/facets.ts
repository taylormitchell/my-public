/**
 * Fields the facet picker enumerates, in display order. Value fields list
 * each distinct value; boolean fields are single rows labelled here.
 */
export const FACET_VALUE_FIELDS = ["status", "type"] as const;

export const FACET_BOOLEAN_FIELDS: Record<string, string> = {
  blocked: "blocked",
  review: "has review ask",
  actionable: "actionable",
  assigned: "has assignee",
  scheduled: "has schedule",
  reminder: "has reminder",
  booked: "on calendar",
  dot: "dot entries",
  log: "logs",
};

/**
 * Date rows are whole predicates rather than enumerated values, since dates
 * need an operator against `today`. The facets route reports their counts
 * under the pseudo-field `FACET_DATE_FIELD`, keyed by predicate.
 */
export const FACET_DATE_FIELD = "dates";

export const FACET_DATE_PREDICATES: Array<{ label: string; predicate: string }> = [
  { label: "scheduled later", predicate: "schedule.from>today" },
  { label: "due today or earlier", predicate: "due<=today" },
];

export const FACET_FIELDS: string[] = [
  ...FACET_VALUE_FIELDS,
  ...Object.keys(FACET_BOOLEAN_FIELDS),
];
