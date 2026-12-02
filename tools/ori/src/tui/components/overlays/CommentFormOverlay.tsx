import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";
import { leftClick } from "../../lib/mouse";
import { textInputStyle } from "../../lib/text-input";
import { COLORS } from "../../lib/theme";

export type CommentFormField = "summary" | "body" | "tag" | "about";
export const COMMENT_FORM_FIELDS: CommentFormField[] = ["summary", "body", "tag", "about"];
export const COMMENT_TAGS = ["", "decision"] as const;

export interface CommentFormValues {
  summary: string;
  body: string;
  tag: string;
  about: string;
}

/** The Add comment form (COM-06): Summary and Body are typed; Tag and About are chosen with left and right. */
export function CommentFormOverlay({ path, values, aboutChoices, activeField, error, saving, width, height, onInput, onFieldSelect }: {
  path: string;
  values: CommentFormValues;
  aboutChoices: Array<{ name: string; label: string }>;
  activeField: CommentFormField;
  error: string;
  saving: boolean;
  width: number;
  height: number;
  onInput: (value: string) => void;
  onFieldSelect: (field: CommentFormField) => void;
}) {
  const inputRef = useRef<InputRenderable>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.value = activeField === "summary" || activeField === "body" ? values[activeField] : "";
    input.cursorOffset = input.value.length;
    input.focus();
  }, [activeField]);
  const aboutLabel = values.about ? aboutChoices.find((choice) => choice.name === values.about)?.label ?? values.about : "nothing in particular";
  const fields: Array<{ field: CommentFormField; label: string; text: string }> = [
    { field: "summary", label: "Summary", text: values.summary },
    { field: "body", label: "Body", text: values.body },
    { field: "tag", label: "Tag", text: `‹ ${values.tag || "none"} ›` },
    { field: "about", label: "About", text: `‹ ${aboutLabel} ›` },
  ];
  const overlayWidth = Math.max(1, Math.min(88, width - 4));
  return <box style={{ position: "absolute", top: 2, left: Math.max(2, Math.floor((width - overlayWidth) / 2)), width: overlayWidth, height: Math.min(14, height - 4), zIndex: 50, border: true, borderStyle: "single", borderColor: COLORS.border, backgroundColor: COLORS.overlay, padding: 1, flexDirection: "column" }}>
    <text content="Add comment" style={{ fg: COLORS.bright, attributes: TextAttributes.BOLD }} />
    <text content={`On /${path}`} style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }} />
    <text content="" style={{ height: 1 }} />
    {fields.map(({ field, label, text }) => <box key={field} onMouseUp={leftClick(() => onFieldSelect(field))} style={{ height: 1, width: "100%", flexDirection: "row", backgroundColor: activeField === field ? COLORS.selected : COLORS.overlay }}>
      <text content={`${activeField === field ? ">" : " "} ${label.padEnd(9)}`} style={{ fg: activeField === field ? COLORS.selectedText : COLORS.amber, width: 11, flexShrink: 0 }} />
      {activeField === field && (field === "summary" || field === "body")
        ? <input key={field} ref={inputRef} focused value={values[field]} onInput={onInput} style={textInputStyle(COLORS.selected, COLORS.selectedText)} />
        : <text content={text} style={{ fg: activeField === field ? COLORS.selectedText : COLORS.text, truncate: true, wrapMode: "none" }} />}
    </box>)}
    <text content="" style={{ height: 1 }} />
    <text content={saving ? "Saving…" : error} style={{ fg: COLORS.red, height: 1, truncate: true }} />
    <text content="tab next field · ←/→ choose tag and about · enter save · esc cancel" style={{ fg: COLORS.dimmer, height: 1, truncate: true }} />
  </box>;
}
