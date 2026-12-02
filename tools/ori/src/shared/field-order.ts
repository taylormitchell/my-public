export const FIELD_ORDER_KEY = "fieldOrder";

/** Reads an item's stored `fieldOrder`: the names it lists, in order. Anything malformed counts as unset. */
export function parseFieldOrder(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((name): name is string => typeof name === "string"))] : [];
}

/** The metadata with `names` as its field order; an empty order is no key. */
export function withFieldOrder<Metadata extends Record<string, unknown>>(metadata: Metadata, names: string[]): Record<string, unknown> {
  const { [FIELD_ORDER_KEY]: _, ...rest } = metadata;
  return names.length ? { ...rest, [FIELD_ORDER_KEY]: [...new Set(names)] } : rest;
}
