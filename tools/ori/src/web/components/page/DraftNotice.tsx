import { acceptBoth, saveFile, type FileDraft } from "../../lib/file-drafts";

/** What an editor says about its draft, only when there is something wrong: a save that failed, or lines changed on both sides (EDT-08). */
export function DraftNotice({ path, draft }: { path: string; draft: FileDraft | undefined }) {
  // Pressing a button here keeps the editor's focus.
  const hold = { onPointerDown: (event: { preventDefault(): void }) => event.preventDefault() };
  if (draft?.failure) return (
    <div role="alert" className="draft-notice">
      Not saved yet: {draft.failure} Your text is kept on this device and Ori tries again.
      <button type="button" {...hold} onClick={() => void saveFile(path)}>Try now</button>
      <button type="button" {...hold} onClick={() => void navigator.clipboard.writeText(draft.text)}>Copy my text</button>
    </div>
  );
  if (draft?.both) return (
    <div role="status" className="draft-notice">
      Lines you changed were also changed elsewhere. Both versions are in the text, theirs first.
      <button type="button" {...hold} onClick={() => acceptBoth(path)}>OK</button>
    </div>
  );
  return null;
}
