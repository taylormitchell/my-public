import { useState } from "react";
import { useOriStore } from "../../../client/store";
import { blockTimeRange, defaultBlockTime } from "../../../shared/calendar-event";
import { store } from "../../lib/api";
import { useSheet } from "../../lib/sheet";
import { useCapturedTodoField } from "../todos/todo-field-target";
import { BottomSheet } from "../ui/BottomSheet";

export function BlockTimeSheet({ path }: { path: string }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  const close = useSheet((state) => state.close);
  const revalidate = useCapturedTodoField(item, "events");
  const [draft, setDraft] = useState(() => defaultBlockTime());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const edit = (field: keyof typeof draft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setError(null);
  };
  const save = async () => {
    if (saving) return;
    const range = blockTimeRange(draft.date, draft.start, draft.end);
    if ("error" in range) {
      setError(range.error);
      return;
    }
    setSaving(true);
    try {
      const target = await revalidate();
      if (!target) setError(store.getState().error ?? `/${path} is no longer the same todo.`);
      else if (await store.getState().blockTodoTime(target.path, range)) close();
      else setError(store.getState().error ?? "Could not block time.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <BottomSheet title="Block time" onClose={close}>
      {!item ? <p role="alert">This todo is no longer available. Your edits are still here.</p> : null}
      <label className="field">
        <span>Date</span>
        <input type="date" value={draft.date} onChange={(event) => edit("date", event.target.value)} />
      </label>
      <div className="schedule-dates">
        <label className="field">
          <span>Start time</span>
          <input type="time" value={draft.start} onChange={(event) => edit("start", event.target.value)} />
        </label>
        <label className="field">
          <span>End time</span>
          <input type="time" value={draft.end} onChange={(event) => edit("end", event.target.value)} />
        </label>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        <button type="button" className="secondary" onClick={close}>Cancel</button>
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={!item || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </BottomSheet>
  );
}

export function LinkEventSheet({ path }: { path: string }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  const close = useSheet((state) => state.close);
  const revalidate = useCapturedTodoField(item, "events");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    if (!value.trim()) {
      setError("Enter a Google Calendar event link or ID.");
      return;
    }
    setSaving(true);
    try {
      const target = await revalidate();
      if (!target) setError(store.getState().error ?? `/${path} is no longer the same todo.`);
      else if (await store.getState().linkTodoEvent(target.path, value.trim())) close();
      else setError(store.getState().error ?? "Could not link the event.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <BottomSheet title="Link event" onClose={close}>
      {!item ? <p role="alert">This todo is no longer available. Your edit is still here.</p> : null}
      <label className="field">
        <span>Google Calendar event link or ID</span>
        <input value={value} autoCapitalize="none" autoCorrect="off" onChange={(event) => { setValue(event.target.value); setError(null); }} />
      </label>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        <button type="button" className="secondary" onClick={close}>Cancel</button>
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={!item || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </BottomSheet>
  );
}
