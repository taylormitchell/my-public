import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { todoBlockedBy, todoBlockedReason, todoBlocker, type OriItem } from "../../../client/types";
import { store } from "../../lib/api";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { useOriStore } from "../../../client/store";
import { BottomSheet } from "../ui/BottomSheet";
import { itemLabel } from "../../lib/item";
import { sheetActions } from "../../lib/actions";
import { pageRow } from "../../lib/row-actions";
import type { ActionId } from "../../../client/actions";
import { Icon } from "../ui/Icon";
import { ItemShape } from "../ui/ItemShape";
import { useItemSearch } from "../sheets/search";
import { SearchPanel } from "../ui/SearchPanel";
import { useCapturedTodoField } from "./todo-field-target";

export function BlockedSheet({ item, onClose }: { item: OriItem; onClose(): void }) {
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const searchResults = useOriStore((state) => state.searchResults);
  const searchLoading = useOriStore((state) => state.searchLoading);
  const revalidate = useCapturedTodoField(item, "blocked");
  const [reason, setReason] = useState(() => todoBlockedReason(item) ?? "");
  const [blockerId, setBlockerId] = useState(() => todoBlockedBy(item));
  const [search, setSearch] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chooserInput = useRef<HTMLInputElement>(null);
  const cachedTodos = Object.values(itemsByPath).filter((candidate) => candidate.type === "todo" && candidate.path !== item.path);
  const choices = search.trim()
    ? searchResults.flatMap((path) => {
        const candidate = itemsByPath[path];
        return candidate?.type === "todo" && candidate.path !== item.path ? [candidate] : [];
      })
    : cachedTodos;
  const chosen = Object.values(itemsByPath).find(
    (candidate) => candidate.type === "todo" && candidate.frontmatter.id === blockerId,
  );
  const currentBlocker = chosen
    ? { title: chosen.title ?? chosen.name, path: chosen.path }
    : blockerId === todoBlockedBy(item) ? todoBlocker(item, itemsByPath) : null;

  useLayoutEffect(() => {
    if (choosing) chooserInput.current?.focus();
  }, [choosing]);

  const save = async () => {
    const id = typeof item.frontmatter.id === "string" ? item.frontmatter.id : null;
    if (blockerId && blockerId === id) {
      setError("A todo cannot block itself.");
      return;
    }
    setSaving(true);
    const target = await revalidate();
    if (!target) {
      setSaving(false);
      setError(store.getState().error ?? `/${item.path} is no longer the same item.`);
      return;
    }
    const saved = await store.getState().setTodoBlocked(target.path, reason, blockerId);
    setSaving(false);
    if (saved) onClose();
    else setError(store.getState().error ?? "Could not save the blocked field.");
  };

  if (choosing) {
    return (
      <BottomSheet title="Choose blocker" onClose={onClose}>
        <button type="button" className="field-button" onClick={() => setChoosing(false)}>Back to blocked field</button>
        <label className="field">
          <span>Search todos</span>
          <input
            ref={chooserInput}
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              void store.getState().search(event.target.value);
            }}
          />
        </label>
        <div className="sheet-actions">
          <button type="button" className="sheet-action" onClick={() => { setBlockerId(null); setChoosing(false); }}>
            No blocker
          </button>
          {choices.map((candidate) => {
            const id = typeof candidate.frontmatter.id === "string" ? candidate.frontmatter.id : null;
            return id ? (
              <button
                key={candidate.path}
                type="button"
                className="sheet-action"
                onClick={() => { setBlockerId(id); setChoosing(false); }}
              >
                {candidate.title ?? candidate.name} · /{candidate.path}
              </button>
            ) : null;
          })}
          {search.trim() && searchLoading ? <p>Searching todos…</p> : null}
          {!searchLoading && choices.length === 0 ? <p>No matching todos.</p> : null}
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet title="Blocked" onClose={onClose}>
      <label className="field">
        <span>Reason</span>
        <textarea rows={3} value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }} />
      </label>
      <div className="field">
        <span>Blocker</span>
        <button type="button" className="field-button" onClick={() => { keepKeyboardOpen(); setChoosing(true); }}>
          {currentBlocker ? `${currentBlocker.title} · /${currentBlocker.path}` : blockerId ? "Unavailable blocker" : "Choose a todo"}
        </button>
      </div>
      {blockerId && !currentBlocker ? (
        <button type="button" onClick={() => setBlockerId(null)}>Clear unavailable blocker</button>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        {reason || blockerId ? (
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const target = await revalidate();
              if (!target) {
                setSaving(false);
                setError(store.getState().error ?? `/${item.path} is no longer the same item.`);
                return;
              }
              const saved = await store.getState().setTodoBlocked(target.path, "", null);
              setSaving(false);
              if (saved) onClose();
              else setError(store.getState().error ?? "Could not unblock this todo.");
            }}
          >
            Unblock
          </button>
        ) : null}
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={saving} onClick={() => void save()}>
          Save
        </button>
      </div>
    </BottomSheet>
  );
}

/** Desktop blocker chooser: picking a todo applies at once, and "No blocker" removes the current one. */
export function BlockerChooser({
  item,
  blockerId,
  onChoose,
  onClose,
}: {
  item: OriItem;
  blockerId: string | null;
  onChoose(id: string | null): void;
  onClose(): void;
}) {
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const [query, setQuery] = useState("");
  const found = useItemSearch(query);
  const choices = (query.trim() ? found : Object.values(itemsByPath)).filter(
    (candidate) => candidate.type === "todo" && candidate.path !== item.path && typeof candidate.frontmatter.id === "string",
  );
  return (
    <SearchPanel label="Choose blocker" caption="Choose the todo this one waits on." placeholder="Search todos" query={query} onQuery={setQuery} onClose={onClose}>
      {blockerId && !query.trim() ? (
        <button type="button" className="result" onClick={() => onChoose(null)}>
          <Icon name="close" size={16} />
          <span className="result-title">No blocker</span>
        </button>
      ) : null}
      {choices.map((candidate) => (
        <button key={candidate.path} type="button" className="result" onClick={() => onChoose(candidate.frontmatter.id as string)}>
          <ItemShape item={candidate} />
          <span className="result-title">{itemLabel(candidate, workspaceRoot)}</span>
          <span className="result-path">/{candidate.path}</span>
        </button>
      ))}
      {query.trim() && choices.length === 0 ? <p className="search-panel-empty">No matching todos</p> : null}
    </SearchPanel>
  );
}
