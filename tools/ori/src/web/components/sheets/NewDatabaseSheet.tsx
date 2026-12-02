import { useState } from "react";
import { store } from "../../lib/api";
import { useSheet } from "../../lib/sheet";
import { BottomSheet } from "../ui/BottomSheet";

export function NewDatabaseSheet({ parentPath }: { parentPath: string }) {
  const close = useSheet((state) => state.close);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    const item = await store.getState().createDatabase({ parentPath, name });
    if (item) close();
    else setError(store.getState().error);
  };
  return (
    <BottomSheet title="New database" onClose={close}>
      <label className="form-field">
        <span>Name</span>
        <input autoFocus value={name} placeholder="plans.db" onChange={(event) => setName(event.target.value)} />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <div className="sheet-form-actions">
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={!name.trim()} onClick={() => void create()}>Create</button>
      </div>
    </BottomSheet>
  );
}
