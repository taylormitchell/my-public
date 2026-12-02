import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OriItem } from "../../../client/types";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { NAME_REQUIRED, renameContinuation, type InsertionPoint, type Placement } from "../../../client/drafts";
import { openPath } from "../../lib/location";
import { renameValue } from "../../lib/item";
import { useInlineLinkPicker } from "./InlineLinkPicker";
import { clearRecovery, readRecovery, registerEditorLeaveGuard, writeRecovery } from "../../lib/editor-recovery";

/** Edits an item's title in place; `path` is the entry the rename applies to. */
export function RenameField({
  item,
  path,
  editKey,
  caret,
  className,
  point = null,
  firstChild,
}: {
  item: OriItem;
  path: string;
  editKey: string;
  caret: number;
  className: string;
  point?: InsertionPoint | null;
  firstChild?: Placement;
}) {
  const [value, setValue] = useState(() => renameValue(item));
  const [base] = useState(() => renameValue(item));
  const [recovery, setRecovery] = useState(() => readRecovery(`rename:${path}`));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const ongoing = useRef<Promise<boolean> | null>(null);

  const edit = (next: string) => {
    setValue(next);
    if (next === base) clearRecovery(`rename:${path}`);
    else writeRecovery(`rename:${path}`, { text: next, baseText: base, baseVersion: null, context: path });
  };
  const titled = item.type === "todo";
  const links = useInlineLinkPicker({
    field,
    text: value,
    place: (next, position) => {
      edit(next);
      requestAnimationFrame(() => field.current?.setSelectionRange(position, position));
    },
  });

  useLayoutEffect(() => {
    if (!recovery) field.current?.focus();
    field.current?.setSelectionRange(caret, caret);
  }, [caret, recovery]);

  const finish = async (save: boolean, next = false, above = false): Promise<boolean> => {
    if (ongoing.current) return ongoing.current;
    if (done.current || recovery) return false;
    if (save && !value.trim()) { setError(NAME_REQUIRED); field.current?.focus(); return false; }
    const saving = (async () => {
      let savedPath = path;
      if (save && value !== base) {
        setSaving(true);
        const result = await store.getState().renameItem(path, value);
        setSaving(false);
        if (!result) { setError(store.getState().error ?? "Rename failed."); field.current?.focus(); return false; }
        savedPath = result.path;
      }
      done.current = true;
      clearRecovery(`rename:${path}`);
      useCompose.getState().stopEditing(editKey);
      if (next) {
        const continuation = renameContinuation({ path, type: item.type, point, firstChild }, savedPath, above);
        if ("unavailable" in continuation) store.getState().setStatus(continuation.unavailable);
        else {
          const { point, type } = continuation.next;
          if (continuation.reveal) await openPath(point.placement.directoryPath);
          useCompose.getState().startDraft({ ...point, type });
        }
      }
      return true;
    })();
    ongoing.current = saving;
    const result = await saving;
    ongoing.current = null;
    return result;
  };

  useEffect(() => registerEditorLeaveGuard(editKey, () => useCompose.getState().editing?.key === editKey ? finish(true) : Promise.resolve(true)), [value, recovery]);
  useEffect(() => {
    store.getState().protectInteraction(editKey, [editKey]);
    return () => store.getState().releaseInteraction(editKey);
  }, [editKey]);

  return (
    <>
    {recovery ? <div role="status">Unsaved name: {recovery.text}<button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => { setValue(recovery.text); setRecovery(null); }}>Recover draft</button></div> : null}
    <input
      ref={field}
      className={className}
      value={value}
      disabled={saving || !!recovery}
      enterKeyHint="next"
      onSelect={(event) => { if (titled) links.onSelect(event.currentTarget); }}
      onChange={(event) => {
        if (titled) links.onChange(event.target);
        edit(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (titled && links.onKeyDown(event)) return;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && item.type === "todo") {
          event.preventDefault();
          void store.getState().toggleTodo(item.path);
        } else if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          void finish(true, event.key === "Enter", event.key === "Enter" && value !== "" && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0);
        }
      }}
      onBlur={() => void finish(true)}
    />
    {titled ? links.element : null}
    {error ? <span role="alert">{error}<button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => void finish(true)}>Retry</button></span> : null}
    </>
  );
}
