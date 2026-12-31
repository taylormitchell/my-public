import { useEffect, useRef } from "react";
import { EditorState, Compartment, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { HighlightStyle, StreamLanguage, bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import { tags } from "@lezer/highlight";

const legacy = (parser: StreamParser<unknown>) => StreamLanguage.define(parser);

/** The CodeMirror language for each of `ori-view`'s code languages, loaded when a file first needs it. */
const LANGUAGES: Record<string, () => Promise<Extension>> = {
  javascript: async () => (await import("@codemirror/lang-javascript")).javascript(),
  jsx: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  typescript: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
  tsx: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true }),
  json: async () => (await import("@codemirror/lang-json")).json(),
  python: async () => (await import("@codemirror/lang-python")).python(),
  rust: async () => (await import("@codemirror/lang-rust")).rust(),
  go: async () => (await import("@codemirror/lang-go")).go(),
  c: async () => (await import("@codemirror/lang-cpp")).cpp(),
  cpp: async () => (await import("@codemirror/lang-cpp")).cpp(),
  java: async () => (await import("@codemirror/lang-java")).java(),
  css: async () => (await import("@codemirror/lang-css")).css(),
  scss: async () => (await import("@codemirror/lang-css")).css(),
  html: async () => (await import("@codemirror/lang-html")).html(),
  xml: async () => (await import("@codemirror/lang-xml")).xml(),
  sql: async () => (await import("@codemirror/lang-sql")).sql(),
  yaml: async () => (await import("@codemirror/lang-yaml")).yaml(),
  shell: async () => legacy((await import("@codemirror/legacy-modes/mode/shell")).shell),
  toml: async () => legacy((await import("@codemirror/legacy-modes/mode/toml")).toml),
  lua: async () => legacy((await import("@codemirror/legacy-modes/mode/lua")).lua),
  ruby: async () => legacy((await import("@codemirror/legacy-modes/mode/ruby")).ruby),
  swift: async () => legacy((await import("@codemirror/legacy-modes/mode/swift")).swift),
  kotlin: async () => legacy((await import("@codemirror/legacy-modes/mode/clike")).kotlin),
  diff: async () => legacy((await import("@codemirror/legacy-modes/mode/diff")).diff),
};

/** Colours from the app's own palette, so the editor follows light and dark with the rest of the page. */
const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.controlKeyword], color: "var(--code-keyword)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.inserted], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--code-number)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.meta], color: "var(--text-dim)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.function(tags.variableName))], color: "var(--code-function)" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName], color: "var(--code-type)" },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName], color: "var(--code-property)" },
  { tag: [tags.deleted, tags.invalid], color: "var(--danger, #c33)" },
  { tag: tags.heading, fontWeight: "600" },
]);

const theme = EditorView.theme({
  "&": { fontSize: "13px", backgroundColor: "transparent", color: "var(--text)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace', lineHeight: "1.55" },
  ".cm-content": { caretColor: "var(--text)" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--text-dim)", border: "0" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--text) 4%, transparent)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "color-mix(in srgb, var(--accent) 24%, transparent) !important" },
  ".cm-panels": { backgroundColor: "var(--bg)", color: "var(--text)" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--accent) 22%, transparent)" },
});

export type CodeEditorProps = {
  text: string;
  /** The edits that made `text` of the text `from`, when a version from elsewhere joined it. */
  merged?: { from: string; edits: Array<{ start: number; end: number; text: string }> } | null;
  language: string | null;
  readOnly: boolean;
  /** Where the caret goes when the editor opens, as an offset; the editor takes focus. */
  caret?: number;
  onChange?: (text: string) => void;
  onSave?: () => void;
  onBlur?: () => void;
  onEscape?: () => void;
  /** Called on e or Enter in the read-only view, which opens the editor (FIL-05). */
  onEdit?: (caret: number) => void;
  label: string;
};

/**
 * A text or code file in CodeMirror: highlighted, with line numbers, folding, brackets and search (Cmd+F). Read-only it is
 * the preview, and e or Enter opens the editor; editable it is the document editor, with Cmd+S to save and Escape to leave.
 */
export default function CodeEditor({ text, merged, language, readOnly, caret, onChange, onSave, onBlur, onEscape, onEdit, label }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onSave, onBlur, onEscape, onEdit });
  handlers.current = { onChange, onSave, onBlur, onEscape, onEdit };
  const languageSlot = useRef(new Compartment());

  useEffect(() => {
    const keys = keymap.of([
      { key: "Mod-s", preventDefault: true, run: () => { handlers.current.onSave?.(); return true; } },
      { key: "Escape", run: (editor) => {
        if (editor.dom.querySelector(".cm-search")) return false;
        handlers.current.onEscape?.();
        return !!handlers.current.onEscape;
      } },
      ...(readOnly ? [
        { key: "e", run: (editor: EditorView) => { handlers.current.onEdit?.(editor.state.selection.main.head); return !!handlers.current.onEdit; } },
        { key: "Enter", run: (editor: EditorView) => { handlers.current.onEdit?.(editor.state.selection.main.head); return !!handlers.current.onEdit; } },
      ] : []),
    ]);
    const state = EditorState.create({
      doc: text,
      selection: caret === undefined ? undefined : { anchor: Math.min(caret, text.length) },
      extensions: [
        keys,
        lineNumbers(),
        foldGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        highlightSelectionMatches(),
        keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...(readOnly ? [] : [indentWithTab])]),
        syntaxHighlighting(highlight),
        theme,
        EditorView.lineWrapping,
        EditorState.readOnly.of(readOnly),
        EditorView.contentAttributes.of({ "aria-label": label, ...(readOnly ? { "aria-readonly": "true" } : {}) }),
        languageSlot.current.of([]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) handlers.current.onChange?.(update.state.doc.toString());
          if (update.focusChanged && !update.view.hasFocus) handlers.current.onBlur?.();
        }),
      ],
    });
    const editor = new EditorView({ state, parent: host.current! });
    view.current = editor;
    if (caret !== undefined || (readOnly && document.activeElement === document.body)) {
      editor.focus();
      if (caret !== undefined) editor.dispatch({ effects: EditorView.scrollIntoView(Math.min(caret, text.length), { y: "center" }) });
    }
    return () => { editor.destroy(); view.current = null; };
  }, [readOnly]);

  // Text that changes from outside (a new file version) goes in where it differs, leaving the caret and Undo to the typing; typing never round-trips here.
  useEffect(() => {
    const editor = view.current;
    const shown = editor?.state.doc.toString();
    if (!editor || shown === text) return;
    const changes = merged && merged.from === shown ? merged.edits.map((edit) => ({ from: edit.start, to: edit.end, insert: edit.text })) : { from: 0, to: editor.state.doc.length, insert: text };
    editor.dispatch({ changes, annotations: Transaction.addToHistory.of(false) });
  }, [text]);

  useEffect(() => {
    const load = language ? LANGUAGES[language] : undefined;
    if (!load) return;
    let current = true;
    void load().then((extension) => {
      if (current) view.current?.dispatch({ effects: languageSlot.current.reconfigure(extension) });
    });
    return () => { current = false; };
  }, [language, readOnly]);

  return <div ref={host} className={`code-editor${readOnly ? " read-only" : ""}`} data-language={language ?? undefined} />;
}
