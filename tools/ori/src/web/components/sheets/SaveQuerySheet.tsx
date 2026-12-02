import { useState } from "react";
import { store } from "../../lib/api";
import { saveCurrentViewAsQuery } from "../../lib/commands";
import { useSheet } from "../../lib/sheet";
import { BottomSheet } from "../ui/BottomSheet";

export function SaveQuerySheet({ initialTitle = "" }: { initialTitle?: string }) {
  const close = useSheet((state) => state.close);
  const [title, setTitle] = useState(initialTitle);
  const [error, setError] = useState<string | null>(null);
  return (
    <BottomSheet title="Save view as query" onClose={close}>
      <label className="form-field">
        <span>Query title</span>
        <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <div className="sheet-form-actions">
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={!title.trim()} onClick={() => {
          void saveCurrentViewAsQuery(title).then(() => {
            const state = store.getState();
            if (state.error) setError(state.error);
            else close();
          }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
        }}>Save and open</button>
      </div>
    </BottomSheet>
  );
}
