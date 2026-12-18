import { useLayoutEffect, useRef, useState } from "react";
import { useOriStore } from "../../../client/store";
import { displayTitle } from "../../../client/types";
import { useDesktop } from "../../lib/desktop";
import { store } from "../../lib/api";
import { BottomSheet } from "../ui/BottomSheet";

/**
 * The Add comment box (COM-06): one focused field whose text is the comment,
 * on the directory and about the entry it opened for.
 */
export function AddCommentSheet({ path, about, onClose }: { path: string; about?: string; onClose(): void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const directoryItem = useOriStore((state) => state.itemsByPath[path]);
  const aboutItem = useOriStore((state) => about ? state.itemsByPath[path ? `${path}/${about}` : about] : undefined);
  const desktop = useDesktop();
  const input = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => input.current?.focus(), []);

  const save = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    const comment = await store.getState().addComment({ path, body: text, ...(about ? { about } : {}) });
    setSaving(false);
    if (!comment) {
      setError(store.getState().error ?? "Could not add the comment.");
      return;
    }
    onClose();
  };

  const target = about ? (aboutItem ? displayTitle(aboutItem) : about) : path === "" ? "the workspace root" : directoryItem ? displayTitle(directoryItem) : path;
  return (
    <BottomSheet title="Add comment" onClose={onClose} head={<header className="sheet-title">Comment on {target}</header>}>
      <div className="field">
        <textarea ref={input} rows={3} aria-label="Comment" placeholder="Add a comment…" value={text} onChange={(event) => { setText(event.target.value); setError(null); }} onKeyDown={(event) => {
          // A hardware keyboard saves on Enter and breaks a line with Shift+Enter; a phone's keyboard has no Shift+Enter, so its Enter breaks the line.
          if (desktop && event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          }
        }} />
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        <button type="button" className="secondary" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Enter Meta+Enter Control+Enter" disabled={saving || !text.trim()} onClick={() => void save()}>Add</button>
      </div>
    </BottomSheet>
  );
}
