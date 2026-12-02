import type { OriFacetField } from "../../client/types";
import { queryTokens } from "../../shared/filter";
import {
  FACET_BOOLEAN_FIELDS,
  FACET_DATE_FIELD,
  FACET_DATE_PREDICATES,
  FACET_VALUE_FIELDS,
} from "../../shared/facets";

const DATE_LABELS = new Map(
  FACET_DATE_PREDICATES.map(({ predicate, label }) => [predicate, label]),
);

/**
 * State and row model for the facet picker overlay, which edits a predicate
 * expression as a checklist of `field:value` rows. Tab cycles the focused row.
 *
 * "hidden" rows are two-state: checked means the negated predicate is on, so
 * the value is dropped everywhere. "filter" and "query" rows are three-state:
 * off → is → is not → off.
 */
export type FacetPickerMode = "hidden" | "filter" | "query";

export interface FacetPickerState {
  mode: FacetPickerMode;
  /** The saved query being edited; null for the workspace settings modes. */
  queryPath: string | null;
  /**
   * Row order fixed when the picker opens: rows enabled at that moment first,
   * then each field's values under a header. State changes update rows in
   * place so tab never moves a row out from under the cursor.
   */
  layout: FacetLayoutEntry[];
  /** The expression's tokens, in order; the picker saves them joined. */
  predicates: string[];
  query: string;
  selectedIndex: number;
  adding: boolean;
}

export type FacetRowState = "off" | "on" | "negated";

export type FacetLayoutEntry =
  | { kind: "header"; key: string; label: string }
  | {
      kind: "row";
      key: string;
      base: string;
      field: string | null;
      /** The section the row belongs to, matched by search alongside the label. */
      group: string;
      label: string;
      count: number | null;
      pinned: boolean;
    };

const FLAGS_GROUP = "flags";

export type FacetPickerRow =
  | { kind: "header"; key: string; label: string }
  | {
      kind: "predicate";
      key: string;
      /** The positive predicate, e.g. `status:done`. */
      base: string;
      /** The facet field, or null for a predicate outside the facet set. */
      field: string | null;
      label: string;
      count: number | null;
      state: FacetRowState;
      pinned: boolean;
    }
  | { kind: "add"; key: string };

export function createFacetPickerState(
  mode: FacetPickerMode,
  facets: OriFacetField[],
  expression: string,
  queryPath: string | null = null,
): FacetPickerState {
  const predicates = queryTokens(expression);
  return {
    mode,
    queryPath,
    layout: facetLayout(facets, predicates),
    predicates,
    query: "",
    selectedIndex: 0,
    adding: false,
  };
}

function facetLayout(
  facets: OriFacetField[],
  predicates: string[],
): FacetLayoutEntry[] {
  const counts = new Map<string, number>();
  for (const facet of facets) {
    for (const { value, count } of facet.values) {
      counts.set(`${facet.field}:${value}`, count);
    }
  }
  const pinned = new Set(predicates.map(positiveForm));
  const layout: FacetLayoutEntry[] = [];
  for (const base of pinned) {
    const field = facetField(base);
    layout.push({
      kind: "row",
      key: `pinned:${base}`,
      base,
      field,
      group: groupName(field, base),
      label: field
        ? facetLabel(field, base.slice(field.length + 1))
        : (DATE_LABELS.get(base) ?? base),
      count: counts.get(base) ?? null,
      pinned: true,
    });
  }
  const flags: FacetLayoutEntry[] = [];
  const dates: FacetLayoutEntry[] = [];
  for (const facet of facets) {
    if (facet.field === FACET_DATE_FIELD) {
      for (const { value, count } of facet.values) {
        if (pinned.has(value)) continue;
        dates.push({
          kind: "row",
          key: `date:${value}`,
          base: value,
          field: null,
          group: FACET_DATE_FIELD,
          label: DATE_LABELS.get(value) ?? value,
          count,
          pinned: false,
        });
      }
      continue;
    }
    const boolean = FACET_BOOLEAN_FIELDS[facet.field];
    if (boolean) {
      const base = `${facet.field}:true`;
      if (pinned.has(base)) continue;
      flags.push({
        kind: "row",
        key: `facet:${base}`,
        base,
        field: facet.field,
        group: FLAGS_GROUP,
        label: boolean,
        count: counts.get(base) ?? 0,
        pinned: false,
      });
      continue;
    }
    const group: FacetLayoutEntry[] = [];
    for (const { value, count } of facet.values) {
      const base = `${facet.field}:${value}`;
      if (pinned.has(base)) continue;
      group.push({
        kind: "row",
        key: `facet:${base}`,
        base,
        field: facet.field,
        group: facet.field,
        label: value,
        count,
        pinned: false,
      });
    }
    if (group.length === 0) continue;
    layout.push({ kind: "header", key: `header:${facet.field}`, label: facet.field });
    layout.push(...group);
  }
  if (flags.length > 0) {
    layout.push({ kind: "header", key: "header:flags", label: FLAGS_GROUP });
    layout.push(...flags);
  }
  if (dates.length > 0) {
    layout.push({ kind: "header", key: "header:dates", label: FACET_DATE_FIELD });
    layout.push(...dates);
  }
  return layout;
}

/**
 * Projects the frozen layout through the current predicates and search text.
 * Predicates added after opening (custom entries) are not in the layout, so
 * they follow the pinned block.
 */
export function facetPickerRows(state: FacetPickerState): FacetPickerRow[] {
  const query = state.query.trim().toLowerCase();
  const matches = (...parts: string[]): boolean =>
    !query || parts.join(" ").toLowerCase().includes(query);
  const states = new Map<string, FacetRowState>(
    state.predicates.map((predicate) => [
      positiveForm(predicate),
      predicate.startsWith("-") ? "negated" : "on",
    ]),
  );
  const laidOut = new Set(
    state.layout.flatMap((entry) => (entry.kind === "row" ? [entry.base] : [])),
  );
  const extra: FacetPickerRow[] = [];
  for (const [base, rowState] of states) {
    if (laidOut.has(base)) continue;
    const label = DATE_LABELS.get(base) ?? base;
    if (!matches(groupName(null, base), label, base)) continue;
    extra.push({
      kind: "predicate",
      key: `extra:${base}`,
      base,
      field: null,
      label,
      count: null,
      state: rowState,
      pinned: true,
    });
  }

  const rows: FacetPickerRow[] = [];
  let pendingHeader: FacetPickerRow | null = null;
  let pinnedDone = false;
  for (const entry of state.layout) {
    if (!(entry.kind === "row" && entry.pinned) && !pinnedDone) {
      rows.push(...extra);
      pinnedDone = true;
    }
    if (entry.kind === "header") {
      pendingHeader = { kind: "header", key: entry.key, label: entry.label };
      continue;
    }
    if (!matches(entry.group, entry.label, entry.base)) continue;
    if (pendingHeader) {
      rows.push(pendingHeader);
      pendingHeader = null;
    }
    rows.push({
      kind: "predicate",
      key: entry.key,
      base: entry.base,
      field: entry.field,
      label: entry.label,
      count: entry.count,
      state: states.get(entry.base) ?? "off",
      pinned: entry.pinned,
    });
  }
  if (!pinnedDone) rows.push(...extra);
  rows.push({ kind: "add", key: "add" });
  return rows;
}

export function selectableFacetRows(
  rows: FacetPickerRow[],
): Array<Exclude<FacetPickerRow, { kind: "header" }>> {
  return rows.filter(
    (row): row is Exclude<FacetPickerRow, { kind: "header" }> =>
      row.kind !== "header",
  );
}

/** Tab on a row: hidden cycles off ↔ negated; the others off → on → negated → off. */
export function cycleFacetRow(
  state: FacetPickerState,
  row: Extract<FacetPickerRow, { kind: "predicate" }>,
): FacetPickerState {
  const next: FacetRowState =
    state.mode === "hidden"
      ? row.state === "off"
        ? "negated"
        : "off"
      : row.state === "off"
        ? "on"
        : row.state === "on"
          ? "negated"
          : "off";
  return withPredicate(state, row.base, next);
}

export function addCustomPredicate(
  state: FacetPickerState,
  predicate: string,
): FacetPickerState {
  const base = positiveForm(predicate);
  return withPredicate(state, base, predicate.startsWith("-") ? "negated" : "on");
}

function withPredicate(
  state: FacetPickerState,
  base: string,
  next: FacetRowState,
): FacetPickerState {
  const token = next === "negated" ? `-${base}` : base;
  const index = state.predicates.findIndex((p) => positiveForm(p) === base);
  const predicates = [...state.predicates];
  if (next === "off") {
    if (index !== -1) predicates.splice(index, 1);
  } else if (index === -1) {
    predicates.push(token);
  } else {
    predicates[index] = token;
  }
  return { ...state, predicates };
}

function positiveForm(predicate: string): string {
  return predicate.startsWith("-") ? predicate.slice(1) : predicate;
}

function facetField(base: string): string | null {
  const key = /^([a-zA-Z0-9_.][a-zA-Z0-9_.-]*):/.exec(base)?.[1];
  if (!key) return null;
  return key in FACET_BOOLEAN_FIELDS || FACET_VALUE_FIELDS.some((f) => f === key)
    ? key
    : null;
}

function groupName(field: string | null, base: string): string {
  if (DATE_LABELS.has(base)) return FACET_DATE_FIELD;
  if (field === null) return "custom";
  return field in FACET_BOOLEAN_FIELDS ? FLAGS_GROUP : field;
}

function facetLabel(field: string, value: string): string {
  const boolean = FACET_BOOLEAN_FIELDS[field];
  if (boolean) return value === "true" ? boolean : `${boolean}: ${value}`;
  return `${field}: ${value}`;
}
