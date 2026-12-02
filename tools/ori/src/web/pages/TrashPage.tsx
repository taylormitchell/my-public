import { useEffect, useMemo, useState } from "react";
import { useOriStore } from "../../client/store";
import { permanentDeleteConfirmation, trashCommandLabel } from "../../client/trash";
import type { OriTrashPreviewResponse } from "../../sdk/client";
import { store } from "../lib/api";
import { openPath } from "../lib/location";
import { useSheet, type SheetAction } from "../lib/sheet";
import { BottomSheet } from "../components/ui/BottomSheet";
import { Icon } from "../components/ui/Icon";
import { useDesktop } from "../lib/desktop";
import { SelectionToolbar } from "../components/ui/SelectionToolbar";
import { longPress } from "../lib/gestures";

type TrashEntry = NonNullable<ReturnType<typeof store.getState>["trash"]>["entries"][number];
type TrashGroup = { id: string; command: string; removedAt: string; entries: TrashEntry[] };

export function TrashPage() {
  const trash = useOriStoreTrash();
  const desktop = useDesktop();
  const status = useOriStore((state) => state.status);
  const loadError = useOriStore((state) => state.error);
  const [loading, setLoading] = useState(!trash);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ entry: TrashEntry; result: OriTrashPreviewResponse } | null>(null);
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const groups = useMemo(() => groupEntries(trash?.entries ?? []), [trash]);
  const confirmEntries = (trash?.entries ?? []).filter((entry) => confirmIds?.includes(entry.id));
  const selectedEntry = selectedIds.length === 1 ? trash?.entries.find((entry) => entry.id === selectedIds[0]) : undefined;
  const selectionMode = selectedIds.length > 0;

  useEffect(() => {
    let active = true;
    setLoading(true);
    void store.getState().loadTrash().finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (status.startsWith("Undid ") || status.startsWith("Redid ")) void store.getState().loadTrash();
  }, [status]);

  useEffect(() => {
    if (!trash) return;
    const available = new Set(trash.entries.map((entry) => entry.id));
    setSelectedIds((ids) => ids.filter((id) => available.has(id)));
  }, [trash]);

  const previewEntry = async (entry: TrashEntry) => {
    const result = await store.getState().previewTrash(entry.id);
    if (result) setPreview({ entry, result });
  };

  const restore = async (ids: string[]) => {
    const result = await store.getState().restoreTrash(ids);
    if (result) setSelectedIds((selected) => selected.filter((id) => !result.results.some((entry) => entry.id === id)));
  };

  const beginPermanentDelete = (ids: string[]) => {
    setConfirmError(null);
    setConfirmIds(ids);
  };

  const deletePermanently = async () => {
    if (!confirmIds?.length) return;
    setDeleting(true);
    const result = await store.getState().deleteTrashPermanently(confirmIds);
    setDeleting(false);
    if (!result) {
      setConfirmError(store.getState().error ?? "Could not delete these entries.");
      return;
    }
    if (result.failures.length) {
      setConfirmError(result.failures.map((failure) => `${failure.path}: ${failure.error}`).join("; "));
      const failedIds = result.failures.flatMap((failure) => failure.id ? [failure.id] : []);
      if (failedIds.length) setConfirmIds(failedIds);
      return;
    }
    setSelectedIds((selected) => selected.filter((id) => !confirmIds.includes(id)));
    setConfirmIds(null);
  };

  const openRowActions = (entry: TrashEntry) => {
    const actions: SheetAction[] = [
      { label: "Preview", run: () => previewEntry(entry) },
      { label: "Restore", run: () => restore([entry.id]) },
      { label: "Reveal original folder", run: () => void openPath(parentPath(entry.originalPath), { physical: true }) },
      { label: selectedIds.includes(entry.id) ? "Deselect" : "Select", run: () => toggleSelected(entry.id) },
      { label: "Delete permanently", destructive: true, divider: true, run: () => beginPermanentDelete([entry.id]) },
    ];
    useSheet.getState().open({ kind: "actions", title: entryName(entry), actions, phone: "trash" });
  };

  const toggleSelected = (id: string) => setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  const confirmation = permanentDeleteConfirmation(confirmEntries);

  return (
    <article className="trash-page" data-component="page" data-variant={`kind:trash state:${loading ? "loading" : !trash && loadError ? "error" : trash && groups.length === 0 ? "empty" : "ideal"}`}>
      <header className="page-header"><h1 className="page-title">Trash</h1></header>
      {selectionMode ? (
        <SelectionToolbar count={selectedIds.length} label="Trash selection actions" onDone={() => setSelectedIds([])} actions={[
          { label: "Restore", icon: "back", run: () => void restore(selectedIds) },
          ...(selectedEntry ? [{ label: "Reveal", icon: "file" as const, run: () => void openPath(parentPath(selectedEntry.originalPath), { physical: true }) }] : []),
          { label: "Delete permanently", icon: "trash", destructive: true, run: () => beginPermanentDelete(selectedIds) },
        ]} />
      ) : null}
      {loading ? <p className="page-note">Loading Trash…</p> : null}
      {!loading && !trash && loadError ? <p className="page-note" role="alert">Trash could not be loaded: {loadError}</p> : null}
      {!loading && trash && groups.length === 0 && trash.unavailable.length === 0 ? (
        desktop
          ? <div className="empty-state"><Icon name="trash" size={28} /><strong>Trash is empty</strong><span>Deleted items appear here until you delete them permanently.</span></div>
          : <p className="page-note">Trash is empty.</p>
      ) : null}
      {groups.map((group) => (
        <section className="trash-group" key={group.id} aria-label={`${trashCommandLabel(group.command)} group`}>
          <header><strong>{trashCommandLabel(group.command)}</strong><time dateTime={group.removedAt}>{new Date(group.removedAt).toLocaleString()}</time></header>
          {group.entries.map((entry) => {
            const selected = selectedIds.includes(entry.id);
            return (
              <div className={`trash-row${selected ? " selected" : ""}`} data-component="item" data-variant="placement:trash" key={entry.id} data-trash-id={entry.id} {...longPress(() => openRowActions(entry))}>
                <button type="button" className="trash-row-main" onClick={() => selectionMode ? toggleSelected(entry.id) : void previewEntry(entry)}>
                  <strong>{entryName(entry)}</strong>
                  <span>/{entry.originalPath}</span>
                </button>
                {selectionMode ? <label className="selection-checkbox" data-no-select>
                  <input type="checkbox" aria-label={`Select ${entryName(entry)}`} checked={selected} onChange={() => toggleSelected(entry.id)} />
                </label> : null}
              </div>
            );
          })}
        </section>
      ))}
      {trash?.unavailable.map((entry, index) => (
        <p className="trash-unavailable" role="alert" key={entry.id ?? `${entry.trashPath}:${index}`}>
          {entry.originalPath ? `/${entry.originalPath}: ` : ""}{entry.error}
        </p>
      ))}
      {preview ? <TrashPreview entry={preview.entry} result={preview.result} onClose={() => setPreview(null)} /> : null}
      {confirmIds ? (
        <BottomSheet title="Delete permanently" onClose={() => { if (!deleting) { setConfirmIds(null); setConfirmError(null); } }}>
          <p>{confirmation.scope}</p>
          <p>{confirmation.warning}</p>
          {confirmError ? <p role="alert">{confirmError}</p> : null}
          <div className="sheet-form-actions">
            <button type="button" disabled={deleting} onClick={() => { setConfirmIds(null); setConfirmError(null); }}>Cancel</button>
            <button type="button" className="destructive" disabled={deleting} onClick={() => void deletePermanently()}>{deleting ? "Deleting…" : "Delete permanently"}</button>
          </div>
        </BottomSheet>
      ) : null}
    </article>
  );
}

function useOriStoreTrash() {
  return useOriStore((state) => state.trash);
}

function TrashPreview({ entry, result, onClose }: { entry: TrashEntry; result: OriTrashPreviewResponse; onClose(): void }) {
  return (
    <BottomSheet title={`Preview ${entryName(entry)}`} onClose={onClose}>
      <p>/{entry.originalPath}</p>
      {result.kind === "text" ? <pre className="trash-preview">{result.text ?? ""}</pre> : (
        <p>{result.kind === "directory" ? "Directory contents cannot be previewed in Trash." : result.kind === "symlink" ? "Symlink targets cannot be previewed in Trash." : `This item cannot be previewed (${formatBytes(result.size)}).`}</p>
      )}
    </BottomSheet>
  );
}

function groupEntries(entries: TrashEntry[]): TrashGroup[] {
  const groups = new Map<string, TrashGroup>();
  for (const entry of entries) {
    let group = groups.get(entry.groupId);
    if (!group) {
      group = { id: entry.groupId, command: entry.command, removedAt: entry.removedAt, entries: [] };
      groups.set(entry.groupId, group);
    }
    group.entries.push(entry);
  }
  return [...groups.values()];
}

function entryName(entry: TrashEntry): string {
  return entry.originalPath.split("/").at(-1) || entry.originalPath;
}

function parentPath(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

function formatBytes(size: number): string {
  return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`;
}
