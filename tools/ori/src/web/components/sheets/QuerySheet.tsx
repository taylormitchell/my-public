import { useState } from "react";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { hasQuerySource } from "../../../shared/directory";
import { useSheet } from "../../lib/sheet";
import { BottomSheet } from "../ui/BottomSheet";

const labels = { query: "Expression", sort: "Sort", group: "Group" } as const;

export function QuerySheet({ path, field }: { path: string; field: keyof typeof labels }) {
  const query = useOriStore((state) => state.queriesByPath[path]);
  const item = useOriStore((state) => state.itemsByPath[path]);
  const close = useSheet((state) => state.close);
  // A query that cannot run has no parsed fields, only what its item stores.
  const stored = item?.frontmatter[field];
  const [value, setValue] = useState(query ? query[field === "query" ? "expression" : field] ?? "" : typeof stored === "string" ? stored : "");
  const [error, setError] = useState<string | null>(null);
  if (!query && !item) return null;
  const save = async () => {
    const ok = await store.getState().updateListingField(path, field, field === "query" ? value : value.trim() || null);
    if (!ok) {
      setError(store.getState().error ?? "Could not save this query field.");
      return;
    }
    close();
  };
  return (
    <BottomSheet title={field === "query" && !query && !(item && hasQuerySource(item)) ? "Add query" : `Edit ${labels[field].toLowerCase()}`} onClose={close}>
      <label className="form-field">
        <span>{labels[field]}</span>
        <textarea autoFocus value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      {field === "query" ? <p>Predicates are separated by spaces. Invalid predicates are not saved.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <div className="sheet-form-actions">
        <button type="button" onClick={close}>Cancel</button>
        {value ? <button type="button" onClick={() => { setValue(""); }}>Clear</button> : null}
        <button type="button" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => void save()}>Save</button>
      </div>
    </BottomSheet>
  );
}
