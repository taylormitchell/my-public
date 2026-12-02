import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type FocusEvent, type KeyboardEvent } from "react";
import type { OriItem } from "../../../client/types";
import { clearRecovery, readRecovery, registerEditorLeaveGuard, writeRecovery } from "../../lib/editor-recovery";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { Icon } from "../ui/Icon";
import { captureTodoField, releaseTodoField, revalidateTodoField } from "./todo-field-target";

export function TodoInlineField({
  path,
  field,
  label,
  rowKey,
  value,
  placeholder,
  multiline = false,
  target,
  autoEdit = false,
  display,
  onDone,
  onSave,
  getError,
}: {
  path: string;
  field: string;
  label: string;
  /** The field row's key, under which its disclosure is kept. */
  rowKey?: string;
  value: string;
  placeholder: string;
  multiline?: boolean;
  target?: OriItem;
  /** Starts editing on mount, for a field the user just chose to add. */
  autoEdit?: boolean;
  /** What to show for the value when not editing, if not the value itself. */
  display?: string;
  /** Called when editing ends, whether or not anything changed. */
  onDone?(): void;
  onSave(value: string, path?: string): Promise<boolean>;
  getError?(): string | null;
}) {
  const recoveryKey = `todo-field:${path}:${field}`;
  const [recovery, setRecovery] = useState(() => readRecovery(recoveryKey));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => recovery?.text ?? value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const base = useRef(recovery?.baseText ?? value);
  const input = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const finishing = useRef(false);
  const preview = useRef<HTMLButtonElement>(null);
  const disclosureKey = rowKey ?? recoveryKey;
  const previewOpen = useOriStore((state) => Boolean(state.expandedMetadataFields[disclosureKey]));
  const [cut, setCut] = useState(false);
  const targetOwner = useRef<string | null>(null);

  useEffect(() => () => {
    if (targetOwner.current) releaseTodoField(targetOwner.current);
  }, []);

  useEffect(() => {
    if (editing || recovery) return;
    base.current = value;
    setDraft(value);
  }, [editing, recovery, value]);

  useLayoutEffect(() => {
    if (!editing) return;
    if (multiline) {
      textarea.current?.focus();
    } else {
      input.current?.focus();
      const end = input.current?.value.length ?? 0;
      input.current?.setSelectionRange(end, end);
    }
  }, [editing, multiline]);

  const finish = async (): Promise<boolean> => {
    if (!editing || finishing.current) return false;
    if (draft === base.current) {
      finishing.current = true;
      if (targetOwner.current) releaseTodoField(targetOwner.current);
      targetOwner.current = null;
      clearRecovery(recoveryKey);
      setRecovery(null);
      setEditing(false);
      onDone?.();
      return true;
    }
    finishing.current = true;
    setSaving(true);
    const currentTarget = targetOwner.current ? await revalidateTodoField(targetOwner.current) : target;
    if (targetOwner.current && !currentTarget) {
      setSaving(false);
      finishing.current = false;
      setError(getError?.() ?? `This ${label.toLowerCase()} is no longer available. Your text is still here.`);
      if (multiline) textarea.current?.focus();
      else input.current?.focus();
      return false;
    }
    const saved = await onSave(draft, currentTarget?.path ?? path);
    setSaving(false);
    if (!saved) {
      finishing.current = false;
      setError(getError?.() ?? "Could not save this field. Your text is still here.");
      if (multiline) textarea.current?.focus();
      else input.current?.focus();
      return false;
    }
    base.current = draft;
    if (targetOwner.current) releaseTodoField(targetOwner.current);
    targetOwner.current = null;
    clearRecovery(recoveryKey);
    setRecovery(null);
    setError(null);
    setEditing(false);
    onDone?.();
    return true;
  };

  useEffect(() => {
    if (!editing) return;
    const key = `${recoveryKey}:active`;
    return registerEditorLeaveGuard(key, () => finish());
  }, [editing, draft, recoveryKey]);

  const start = (raiseKeyboard = true) => {
    if (raiseKeyboard) keepKeyboardOpen();
    finishing.current = false;
    if (target) targetOwner.current = captureTodoField(target, field);
    base.current = value;
    setDraft(value);
    setError(null);
    setEditing(true);
  };

  useLayoutEffect(() => {
    const element = preview.current;
    if (element && !previewOpen) setCut(element.scrollWidth > element.clientWidth);
  }, [value, display, previewOpen, editing]);

  useEffect(() => {
    if (autoEdit && !recovery) start(false);
  }, []);

  if (recovery && !editing) {
    return (
      <div role="status">
        Unsaved {label.toLowerCase()} draft
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            base.current = recovery.baseText;
            if (target) targetOwner.current = captureTodoField(target, field);
            setDraft(recovery.text);
            setRecovery(null);
            setError(null);
            finishing.current = false;
            keepKeyboardOpen();
            setEditing(true);
          }}
        >
          Recover draft
        </button>
      </div>
    );
  }

  if (!editing) {
    return (
      <span className="field-line">
        <button ref={preview} type="button" className={`${value ? "" : "empty"}${previewOpen ? "" : " field-preview"}`.trim()} title={value && display ? value : undefined} onClick={() => start()}>
          {(value && display) || value || placeholder}
        </button>
        {cut || previewOpen ? (
          <button type="button" className="field-icon" aria-label={`${previewOpen ? "Collapse" : "Expand"} ${label.toLowerCase()}`} aria-expanded={previewOpen} data-field-action="toggle" onClick={() => store.getState().setMetadataFieldOpen(disclosureKey, !previewOpen)}>
            <Icon name={previewOpen ? "expand" : "chevron"} size={14} />
          </button>
        ) : null}
      </span>
    );
  }

  const inputProps = {
    "aria-label": label,
    className: "description-field",
    value: draft,
    disabled: saving,
    placeholder,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = event.target.value;
      setDraft(next);
      setError(null);
      writeRecovery(recoveryKey, {
        text: next,
        baseText: base.current,
        baseVersion: null,
        context: path,
      });
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape" || (event.key === "Enter" && (!multiline || event.ctrlKey || event.metaKey))) {
        event.preventDefault();
        void finish();
      }
    },
    onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      void finish();
    },
  };

  return (
    <>
      {multiline ? <textarea {...inputProps} ref={textarea} rows={3} /> : <input {...inputProps} ref={input} enterKeyHint="done" />}
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
