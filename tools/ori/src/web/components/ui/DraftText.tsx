import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { typeInFile, type FileDraft } from "../../lib/file-drafts";
import { autosize } from "../entries/list";

/** Brings the field to the draft's text after a version from elsewhere joined it, keeping the caret, the scroll and the field's own undo. */
function showMerged(field: HTMLTextAreaElement, draft: FileDraft): void {
  const edits = draft.merged?.from === field.value ? draft.merged.edits : [];
  const moved = (at: number) => edits.reduce((to, edit) => edit.end <= at ? to + edit.text.length - (edit.end - edit.start) : edit.start < at ? to + edit.start - at : to, at);
  const [start, end] = [moved(field.selectionStart), moved(field.selectionEnd)];
  if (document.activeElement === field) {
    const scrolled: Array<[Element, number]> = [];
    for (let element: Element | null = field; element; element = element.parentElement) if (element.scrollTop) scrolled.push([element, element.scrollTop]);
    for (const edit of [...edits].reverse()) {
      field.setSelectionRange(edit.start, edit.end);
      document.execCommand(edit.text ? "insertText" : "delete", false, edit.text);
    }
    for (const [element, top] of scrolled) element.scrollTop = top;
  }
  if (field.value !== draft.text) field.value = draft.text;
  field.setSelectionRange(start, end);
}

/** The text field of a file's draft. The browser owns its value, so saves and versions from elsewhere leave its undo alone. */
export function DraftText({ path, draft, caret, ...props }: { path: string; draft: FileDraft; caret: number } & Omit<ComponentProps<"textarea">, "value" | "defaultValue" | "onChange" | "ref">) {
  const field = useRef<HTMLTextAreaElement>(null);
  const merging = useRef(false);

  useLayoutEffect(() => {
    const element = field.current!;
    if (element.value !== draft.text) {
      merging.current = true;
      showMerged(element, draft);
      merging.current = false;
    }
    autosize(element);
  }, [draft.text]);

  useLayoutEffect(() => {
    const element = field.current!;
    element.focus({ preventScroll: true });
    element.setSelectionRange(caret, caret);
    const resize = () => autosize(element);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [caret]);

  return <textarea {...props} ref={field} defaultValue={draft.text} onChange={(event) => { if (!merging.current) typeInFile(path, event.target.value); }} />;
}
