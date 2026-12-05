import { QUERY_PREDICATE_RE, queryFieldError, queryPredicateError } from "../shared/filter";
import { GROUPINGS } from "../shared/layout";
import { OriRepositoryError } from "./repository-error";

/** Checks a query expression's syntax with the engine's error texts; the engine evaluates it. */
export function validateQuery(query: string): void {
  for (const token of query.trim().split(/\s+/)) {
    if (!token) continue;
    const error = queryPredicateError(token);
    if (error) throw new OriRepositoryError(error);
    if (!QUERY_PREDICATE_RE.exec(token)) throw new OriRepositoryError(`Malformed query predicate: ${token}`);
  }
}

export function validateQueryField(field: string): void {
  const error = queryFieldError(field);
  if (error) throw new OriRepositoryError(error);
}

/** Checks a saved group: one of the clients' groupings or a query field. */
export function validateGroup(group: string): void {
  if (!(GROUPINGS as readonly string[]).includes(group)) validateQueryField(group);
}

export function validateQueryDefinition(fields: Record<string, unknown> | undefined): void {
  for (const field of ["query", "sort", "group"] as const) {
    const value = fields?.[field];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string") throw new OriRepositoryError(`Query ${field} must be text`);
    if (field === "query") validateQuery(value);
    else if (field === "group") validateGroup(value);
    else validateQueryField(value.replace(/^-/, ""));
  }
}
