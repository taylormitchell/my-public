import { useSheet } from "../../lib/sheet";

export type QueryFieldAction = "expression" | "filters" | "sort" | "group";

export function editQueryField(path: string, action: QueryFieldAction) {
  if (action === "filters") useSheet.getState().open({ kind: "facets", target: "query", path });
  else useSheet.getState().open({ kind: "query", path, field: action === "expression" ? "query" : action });
}
