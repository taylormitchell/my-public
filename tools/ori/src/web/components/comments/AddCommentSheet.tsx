import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useOriStore } from "../../../client/store";
import { displayTitle, type OriDirectory } from "../../../client/types";
import { aboutChoices } from "../../../client/comments";
import { store } from "../../lib/api";
import { BottomSheet } from "../ui/BottomSheet";

const TAGS = [{ value: "", label: "None" }, { value: "decision", label: "Decision" }] as const;

/**
 * The Add comment form (COM-06): Summary, Body, Tag, and About, a chooser of
 * the directory's children. It keeps its directory and About from when it
 * opened and checks them again on Save.
 */
export function AddCommentSheet({ path, about: initialAbout, onClose }: { path: string; about?: string; onClose(): void }) {
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");
  const [tag, setTag] = useState("");
  const [about, setAbout] = useState(initialAbout ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loaded = useOriStore((state) => state.directoriesByPath[path]);
  const [listing, setListing] = useState<OriDirectory | null>(loaded ?? null);
  const directoryItem = useOriStore((state) => state.itemsByPath[path]);
  const summaryInput = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => summaryInput.current?.focus(), []);

  useEffect(() => {
    if (listing) return;
    let active = true;
    void store.getState().readDirectory(path).then((result) => { if (active && result) setListing(result); });
    return () => { active = false; };
  }, [path]);

  const children = aboutChoices(listing, initialAbout);

  const save = async () => {
    if (!summary.trim() && !body.trim()) {
      setError("Enter a summary or a body.");
      return;
    }
    if (summary.includes("\n")) {
      setError("The summary must be one line.");
      return;
    }
    setSaving(true);
    const comment = await store.getState().addComment({ path, summary, body, ...(tag ? { tag } : {}), ...(about ? { about } : {}) });
    setSaving(false);
    if (!comment) {
      setError(store.getState().error ?? "Could not add the comment.");
      return;
    }
    onClose();
  };

  const where = path === "" ? "the workspace root" : directoryItem ? displayTitle(directoryItem) : path;
  return (
    <BottomSheet title="Add comment" onClose={onClose}>
      <p className="sheet-context">On {where}</p>
      <label className="field">
        <span>Summary</span>
        <input ref={summaryInput} value={summary} onChange={(event) => { setSummary(event.target.value); setError(null); }} onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          }
        }} />
      </label>
      <label className="field">
        <span>Body</span>
        <textarea rows={5} value={body} onChange={(event) => { setBody(event.target.value); setError(null); }} />
      </label>
      <div className="field">
        <span>Tag</span>
        <span className="segmented" role="group" aria-label="Tag">
          {TAGS.map((choice) => (
            <button key={choice.value} type="button" aria-pressed={tag === choice.value} onClick={() => setTag(choice.value)}>{choice.label}</button>
          ))}
        </span>
      </div>
      <label className="field">
        <span>About</span>
        <select value={about} onChange={(event) => { setAbout(event.target.value); setError(null); }}>
          <option value="">Nothing in particular</option>
          {children.map((entry) => <option key={entry.name} value={entry.name}>{entry.label}</option>)}
          {about && !children.some((entry) => entry.name === about) ? <option value={about}>{about}</option> : null}
        </select>
      </label>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        <button type="button" className="secondary" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={saving} onClick={() => void save()}>Save</button>
      </div>
    </BottomSheet>
  );
}
