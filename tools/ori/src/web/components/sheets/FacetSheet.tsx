import { useEffect, useState } from "react";
import { useOriStore } from "../../../client/store";
import { actingClock } from "../../../client/types";
import { FACET_BOOLEAN_FIELDS, FACET_DATE_PREDICATES, FACET_VALUE_FIELDS } from "../../../shared/facets";
import { DEFAULT_FILTER, DEFAULT_HIDDEN, queryTokens } from "../../../shared/filter";
import { client, store } from "../../lib/api";
import { useSheet } from "../../lib/sheet";
import { BottomSheet } from "../ui/BottomSheet";

type Facet = { predicate: string; label: string; count: number | null };
type FacetGroup = { label: string; facets: Facet[] };

const GROUP_LABELS: Record<string, string> = { status: "Status", type: "Type" };
const ACTIVE = "Active";

/**
 * Edits a filter-like expression by toggling facets. "Only" keeps matching
 * items and "Hide" drops them; the hidden-items list only hides. As in the
 * TUI, predicates in the expression when the sheet opens are pinned under
 * Active, and rows keep their places while toggled so nothing jumps.
 */
export function FacetSheet({ target, path }: { target: "filter" | "hidden" | "query"; path?: string }) {
  const config = useOriStore((state) => state.config);
  const query = useOriStore((state) => path ? state.queriesByPath[path] : undefined);
  const close = useSheet((state) => state.close);
  const expression = target === "hidden" ? config?.hidden ?? "" : target === "query" ? query?.expression ?? "" : config?.filter ?? "";
  const [groups, setGroups] = useState<FacetGroup[]>([]);
  const [text, setText] = useState(expression);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const tokens = queryTokens(text);
  const hideOnly = target === "hidden";
  const resetValue = target === "hidden" ? DEFAULT_HIDDEN : target === "filter" ? DEFAULT_FILTER : "";

  useEffect(() => {
    let active = true;
    const scope = target === "hidden" ? "all" : path || target === "filter" ? "view" : "all";
    const request = target === "query" && path
      ? client.ori.facets({ queryPath: path, ...actingClock() }).then((result) => result.fields)
      : store.getState().readFacets(scope);
    void request.then((fields) => {
      if (!active) return;
      const counts = new Map(fields.map((field) => [field.field, field.values]));
      const next: FacetGroup[] = FACET_VALUE_FIELDS.map((field) => ({
        label: GROUP_LABELS[field] ?? field,
        facets: (counts.get(field) ?? []).map((value) => ({ predicate: `${field}:${value.value}`, label: value.value, count: value.count })),
      }));
      next.push({
        label: "Properties",
        facets: Object.entries(FACET_BOOLEAN_FIELDS).flatMap(([field, label]) => {
          const value = counts.get(field)?.[0];
          return value ? [{ predicate: `${field}:true`, label, count: value.count }] : [];
        }),
      });
      next.push({
        label: "Dates",
        facets: FACET_DATE_PREDICATES.map(({ label, predicate }) => ({
          predicate,
          label,
          count: counts.get("dates")?.find((value) => value.value === predicate)?.count ?? 0,
        })),
      });
      const pinned = [...new Set(queryTokens(expression).map(positive))];
      const facets = new Map(next.flatMap((group) => group.facets.map((facet) => [facet.predicate, facet])));
      setGroups([
        { label: ACTIVE, facets: pinned.map((predicate) => ({ predicate, label: pinnedLabel(predicate, facets.get(predicate)?.label), count: facets.get(predicate)?.count ?? null })) },
        ...next.map((group) => ({ ...group, facets: group.facets.filter((facet) => !pinned.includes(facet.predicate)) })),
      ].filter((group) => group.facets.length > 0));
      setText(expression);
      setLoading(false);
    }).catch((cause: unknown) => {
      if (active) { setError(cause instanceof Error ? cause.message : String(cause)); setLoading(false); }
    });
    return () => { active = false; };
  }, [target, path, expression]);

  const set = (predicate: string, mode: "only" | "hide") => {
    const token = mode === "only" ? predicate : `-${predicate}`;
    const on = tokens.includes(token);
    const rest = tokens.filter((candidate) => candidate !== predicate && candidate !== `-${predicate}`);
    setText((on ? rest : [...rest, token]).join(" "));
  };

  const save = async () => {
    const value = tokens.join(" ");
    if (target === "query" && path) {
      if (!await store.getState().updateListingField(path, "query", value)) {
        setError(store.getState().error ?? "The expression was rejected.");
        return;
      }
    } else if (target === "hidden") await store.getState().saveVisibility({ hidden: value });
    else await store.getState().saveVisibility({ filter: value });
    if (store.getState().error) { setError(store.getState().error); return; }
    close();
  };

  const laidOut = new Set(groups.flatMap((group) => group.facets.map((facet) => facet.predicate)));
  const added = [...new Set(tokens.map(positive))].filter((predicate) => !laidOut.has(predicate)).map((predicate) => ({ predicate, label: pinnedLabel(predicate), count: null }));
  const withAdded = added.length === 0 ? groups
    : groups[0]?.label === ACTIVE ? [{ ...groups[0], facets: [...groups[0].facets, ...added] }, ...groups.slice(1)]
    : [{ label: ACTIVE, facets: added }, ...groups];
  const needle = search.trim().toLowerCase();
  const shown = withAdded
    .map((group) => ({ ...group, facets: group.facets.filter((facet) => `${group.label} ${facet.label} ${facet.predicate}`.toLowerCase().includes(needle)) }))
    .filter((group) => group.facets.length > 0);

  const title = target === "query" ? "Edit query filters" : target === "hidden" ? "Hidden items" : "Filter this view";
  return (
    <BottomSheet title={title} onClose={close} fullscreen>
      <input className="facet-search" type="search" value={search} placeholder="Filter" aria-label="Filter facets" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(event) => setSearch(event.target.value)} />
      <p className="sheet-hint">
        {hideOnly ? "Items matching these are hidden everywhere until you show hidden items." : "Only shows matching items. Hide removes matching items."}
      </p>
      {loading ? <p className="sheet-hint" role="status">Loading…</p> : null}
      {!loading && needle && shown.length === 0 ? <p className="sheet-hint">No matches.</p> : null}
      {shown.map((group) => (
        <section className="facet-group" key={group.label} aria-label={group.label}>
          <h3>{group.label}</h3>
          {group.facets.map((facet) => {
            const only = tokens.includes(facet.predicate);
            const hidden = tokens.includes(`-${facet.predicate}`);
            return (
              <div className="facet-row" key={facet.predicate}>
                <span className="facet-label">{facet.label}</span>
                <span className="facet-count">{facet.count ?? ""}</span>
                <span className="segmented">
                  {hideOnly ? null : (
                    <button type="button" aria-pressed={only} aria-label={`Only ${facet.label}`} onClick={() => set(facet.predicate, "only")}>Only</button>
                  )}
                  <button type="button" className="hide" aria-pressed={hidden} aria-label={`Hide ${facet.label}`} onClick={() => set(facet.predicate, "hide")}>Hide</button>
                </span>
              </div>
            );
          })}
        </section>
      ))}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-form-actions sticky">
        {tokens.join(" ") !== resetValue ? <button type="button" className="clear" onClick={() => setText(resetValue)}>{resetValue ? "Reset" : "Clear"}</button> : null}
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => void save()}>Apply</button>
      </div>
    </BottomSheet>
  );
}

function pinnedLabel(predicate: string, label?: string): string {
  const field = FACET_VALUE_FIELDS.find((candidate) => predicate.startsWith(`${candidate}:`));
  return field ? `${field}: ${predicate.slice(field.length + 1)}` : label ?? predicate;
}

function positive(predicate: string): string {
  return predicate.startsWith("-") ? predicate.slice(1) : predicate;
}
