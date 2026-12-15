import { useMemo, useState } from "react";
import { useStore } from "zustand";
import { createForm, type DetailRow, type FormController, type FormField, type FormSpec } from "../../../client/plugins";
import { BottomSheet } from "../ui/BottomSheet";
import { LinkSearchPanel } from "../ui/LinkSearchPanel";

/** The one form every command asks its input in: a plugin command's fields, Message assignee…, and the pickers of Assign… (docs/PLUGINS.md). A form whose only field is a link submits when one is chosen. */
export function FormSheet({ form, onClose }: { form: FormSpec; onClose(): void }) {
  const controller = useMemo(() => createForm(form), [form]);
  const state = useStore(controller.store);
  const [choosing, setChoosing] = useState<FormField | null>(null);
  const only = form.fields.length === 1 && form.fields[0]!.kind === "link" ? form.fields[0]! : null;

  const submit = async () => {
    if (await controller.submit()) onClose();
  };

  if (only || choosing) {
    const field = (only ?? choosing)!;
    return (
      <LinkSearchPanel
        label={form.title}
        caption={form.summary?.join(" · ")}
        placeholder={`Search ${field.label.toLowerCase()}`}
        provider={field.provider}
        send={field.send}
        disabled={state.busy}
        onChoose={(result) => {
          controller.set(field.name, result.uri, result.title);
          setChoosing(null);
          if (only) void submit();
        }}
        onClose={only ? onClose : () => setChoosing(null)}
      />
    );
  }

  return (
    <BottomSheet title={form.title} onClose={onClose} autoFocus={false}>
      {form.summary?.map((line) => <p key={line}>{line}</p>)}
      <form className="plugin-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {form.fields.map((field, index) => (
          <label key={field.name} className="plugin-form-field">
            <span>{field.label}{field.required ? "" : " (optional)"}</span>
            <FieldControl controller={controller} field={field} autoFocus={index === 0} choose={() => setChoosing(field)} submit={() => void submit()} />
          </label>
        ))}
        {state.error ? <p className="field-error" role="alert">{state.error}</p> : null}
        <div className="agent-message-foot">
          <button type="submit" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={state.busy || !controller.canSubmit(state)}>
            {state.busy ? "Working…" : form.submitLabel}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}

function FieldControl({ controller, field, autoFocus, choose, submit }: { controller: FormController; field: FormField; autoFocus: boolean; choose(): void; submit(): void }) {
  const state = useStore(controller.store);
  const value = state.values[field.name] ?? "";
  if (field.kind === "choice") {
    const options = state.options[field.name] ?? [];
    return (
      <select value={value} disabled={state.loading[field.name]} onChange={(event) => controller.set(field.name, event.target.value)}>
        {state.loading[field.name] && options.length === 0 ? <option value="">Loading…</option> : null}
        {options.map((option) => <option key={option.value} value={option.value} title={option.description}>{option.label}</option>)}
      </select>
    );
  }
  if (field.kind === "link") {
    return <button type="button" className="assignee-choose" onClick={choose}>{state.labels[field.name] ?? "Choose…"}</button>;
  }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };
  return field.kind === "multiline"
    ? <textarea className="agent-message-input" rows={3} autoFocus={autoFocus} value={value} onChange={(event) => controller.set(field.name, event.target.value)} onKeyDown={onKeyDown} />
    : <input type="text" autoFocus={autoFocus} value={value} onChange={(event) => controller.set(field.name, event.target.value)} onKeyDown={onKeyDown} />;
}

/** Every field of a link provider's details (VW-08), one row each, the same rows in every client. */
export function LinkDetailsSheet({ title, rows, onClose }: { title: string; rows: DetailRow[]; onClose(): void }) {
  return (
    <BottomSheet title={title} onClose={onClose}>
      <dl className="link-details">
        {rows.map((row, index) => (
          <div key={`${row.label}:${index}`} className={`link-details-row${row.tone ? ` tone-${row.tone}` : ""}`}>
            <dt>{row.label}</dt>
            <dd>{row.url ? <a href={row.url} target="_blank" rel="noopener noreferrer">{row.value}</a> : row.value}</dd>
          </div>
        ))}
      </dl>
    </BottomSheet>
  );
}
