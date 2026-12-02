import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { enterTextItem, slashOptions, slashQuery, typedShortcut, type SlashOption } from "../../../client/drafts";
import { useOriStore } from "../../../client/store";
import { pageGroup } from "../../../client/view";
import { parseDirectoryText } from "../../../shared/directory";
import { isFlatLayout } from "../../../shared/layout";
import { store } from "../../lib/api";
import { variantPath } from "../../lib/components";
import { useCompose } from "../../lib/compose";
import { runRowAction } from "../../lib/actions";
import { useDesktop } from "../../lib/desktop";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { firstTextLine, renameEditKey, type TextItemRow } from "../../../client/rows";
import { autosize, editPreviousRow, indentStyle, useListRows } from "./list";
import { caretFromPoint, InlineText } from "./InlineText";
import { Icon } from "../ui/Icon";
import { clearRecovery, readRecovery, registerEditorLeaveGuard, writeRecovery } from "../../lib/editor-recovery";
import { RenameField } from "./RenameField";
import { RowGutter } from "./RowGutter";
import { SlashMenu } from "./SlashMenu";
import { useInlineLinkPicker } from "./InlineLinkPicker";

/**
 * `identity` marks the heading shown as a section view's title: its level marker is static and it has no fold control.
 */
export function TextItemRowView({ row, identity = false }: { row: TextItemRow; identity?: boolean }) {
  const desktop = useDesktop();
  const layout = useOriStore((state) => state.layout);
  const grouped = useOriStore((state) => row.directoryPath !== null && pageGroup(state, row.directoryPath) !== null);
  const listed = Boolean(row.asFile) && !identity;
  const editing = useCompose((state) => (state.editing?.key === row.key ? state.editing : null));
  const renameCaret = useCompose((state) => (state.editing?.key === renameEditKey(row.key) ? state.editing.caret : null));
  const entry = useOriStore((state) => state.directoriesByPath[row.directoryPath]?.entries.find((candidate) => candidate.path === row.entryPath));
  const [recovery, setRecovery] = useState(() => readRecovery(`text-item:${row.entryPath}`));
  if (editing) return <TextItemEditor row={row} caret={editing.caret} initialText={editing.recoveredText ?? editing.baseText ?? row.rawText} baseText={editing.baseText ?? row.rawText} baseVersion={editing.baseVersion} recovered={editing.recoveredText !== undefined} />;
  if (renameCaret !== null && entry) {
    return (
      <div className="row" data-row-key={row.key} style={indentStyle(row.depth)}>
        <RowGutter row={row} />
        <RenameField item={entry} path={row.entryPath} editKey={renameEditKey(row.key)} caret={renameCaret} className="rename-field" />
      </div>
    );
  }
  const presentation = parseDirectoryText(row.rawText);
  const label = listed ? firstTextLine(presentation.text) : { text: presentation.text, start: 0 };
  const rawStart = (presentation.kind === "heading" ? row.rawText.indexOf(presentation.text) : 0) + label.start;
  const heading = row.headingLevel === null || listed ? "" : ` heading h${Math.min(row.headingLevel, 3)}`;
  const level = row.headingLevel;
  const zoom = level !== null && !identity ? () => void runRowAction("view.zoom-in", [row]) : null;
  const openable = desktop && !identity ? row : null;
  const toggle = (event: MouseEvent) => {
    event.stopPropagation();
    store.getState().toggleHeading(row.key);
  };
  return (
    <div
      className={`row text-item${heading}${listed ? " listed" : ""}`}
      data-row-key={row.key}
      data-component="item"
      data-variant={`type:${level !== null ? "heading" : "text"} placement:placed path:${variantPath(row.entryPath)}`}
      data-action="edit"
      style={indentStyle(row.depth)}
      tabIndex={0}
      onClick={(event) => {
        keepKeyboardOpen();
        useCompose.getState().edit(row.key, caretFromPoint(event.clientX, event.clientY, row.rawText.length));
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.target !== event.currentTarget) return;
        event.preventDefault();
        useCompose.getState().edit(row.key, row.rawText.length);
      }}
    >
      <RowGutter row={row} />
      {zoom ? (
        <button
          type="button"
          className={`glyph heading-marker${row.collapsed ? " collapsed" : ""}`}
          aria-label={`Zoom into ${presentation.text || "section"}`}
          onClick={(event) => {
            event.stopPropagation();
            zoom();
          }}
        >
          {"#".repeat(level ?? 1)}
        </button>
      ) : identity && level !== null ? (
        <span className="glyph heading-marker identity" aria-hidden="true">{"#".repeat(level)}</span>
      ) : listed ? (
        <span className="glyph type-icon" aria-hidden="true"><Icon name={row.asFile ? "file" : "text"} size={17} /></span>
      ) : null}
      <div className="text-item-text" data-component="label" data-variant={`type:${level !== null ? "heading" : "text"}`}>
        {label.text ? <InlineText text={label.text} rawStart={rawStart} /> : listed ? <span className="empty-label">Blank text item</span> : <span role="img" aria-label="Blank text item">{" "}</span>}
        {zoom && row.collapsed ? <button type="button" className="fold-badge" aria-hidden="true" tabIndex={-1} onClick={toggle}>⋯</button> : null}
      </div>
      {zoom && !isFlatLayout(layout) && !grouped ? (
        <button
          type="button"
          className={`glyph disclosure trailing-disclosure${row.collapsed ? "" : " open"}`}
          data-component="fold"
          data-action="toggle"
          aria-label={row.collapsed ? "Expand section" : "Collapse section"}
          aria-expanded={!row.collapsed}
          onClick={toggle}
        ><Icon name="chevron" size={16} /></button>
      ) : null}
      {openable ? (
        <button
          type="button"
          className="open-pill"
          data-component="open-control"
          data-action="item.open"
          tabIndex={-1}
          aria-hidden={zoom ? true : undefined}
          aria-label={zoom ? undefined : `Open ${presentation.text || row.entryPath}`}
          data-no-gesture
          data-no-select
          onClick={(event) => {
            event.stopPropagation();
            void runRowAction("item.open", [openable]);
          }}
        ><Icon name="open" size={14} />Open</button>
      ) : null}
      {recovery ? <span role="status">Unsaved text available <button type="button" onClick={(event) => { event.stopPropagation(); keepKeyboardOpen(); useCompose.getState().edit(row.key, recovery.text.length, true); }}>Recover draft</button></span> : null}
    </div>
  );
}

function TextItemEditor({ row, caret, initialText, baseText, baseVersion, recovered }: { row: TextItemRow; caret: number; initialText: string; baseText: string; baseVersion?: string; recovered: boolean }) {
  const [value, setValue] = useState(initialText);
  const [base, setBase] = useState(() => ({ text: baseText, version: baseVersion ?? null }));
  const [recovery, setRecovery] = useState(() => recovered ? null : readRecovery(`text-item:${row.entryPath}`));
  const stagedSlashType = useRef(readRecovery(`text-item:${row.entryPath}`)?.stagedType ?? null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const hadRecovery = useRef(!!recovery);
  const committed = useRef<Promise<boolean> | null>(null);
  const removing = useRef(false);
  const listRows = useListRows();
  const [slashClosed, setSlashClosed] = useState(false);
  const [slashEligible, setSlashEligible] = useState(!initialText.trim());
  const [slashIndex, setSlashIndex] = useState(0);
  const [textCaret, setTextCaret] = useState(caret);
  const slash = !slashClosed && slashEligible ? slashQuery(value, textCaret)?.toLowerCase() ?? null : null;
  const options = slash === null ? [] : slashOptions(slash);
  const activeOption = Math.min(slashIndex, options.length - 1);

  useEffect(() => {
    const owner = `text-item-editor:${row.key}`;
    store.getState().protectInteraction(owner, [row.key]);
    return () => store.getState().releaseInteraction(owner);
  }, [row.key]);

  const chooseType = (option: SlashOption) => {
    setSlashClosed(true);
    setSlashEligible(false);
    if (option.type === "text") {
      setValue(option.text);
      stagedSlashType.current = option.text || null;
      if (option.text === base.text) clearRecovery(`text-item:${row.entryPath}`);
      else writeRecovery(`text-item:${row.entryPath}`, { text: option.text, baseText: base.text, baseVersion: base.version, context: row.directoryPath, stagedType: option.text });
      requestAnimationFrame(() => field.current?.setSelectionRange(option.text.length, option.text.length));
      setError(null);
      return;
    }
    if (!base.version) { setError("The text item version is unavailable. Retry editing before replacing it."); return; }
    useCompose.getState().stageTextItemReplacement({
      rowKey: row.key,
      textItemPath: row.entryPath,
      directoryPath: row.directoryPath,
      depth: row.depth,
      type: option.type,
      text: "",
      expectedHash: base.version,
    });
  };

  const edit = (next: string) => {
    const shortcut = !base.text.trim() && base.version ? typedShortcut(next) : null;
    if (shortcut && base.version) {
      useCompose.getState().stageTextItemReplacement({
        rowKey: row.key,
        textItemPath: row.entryPath,
        directoryPath: row.directoryPath,
        depth: row.depth,
        type: shortcut.type,
        text: next.slice(shortcut.length),
        expectedHash: base.version,
      });
      return;
    }
    stagedSlashType.current = null;
    setSlashIndex(0);
    if (!next.trim()) { setSlashEligible(true); setSlashClosed(false); }
    else if (!value.trim() && next.startsWith("/")) setSlashEligible(true);
    setValue(next);
    if (next === base.text) clearRecovery(`text-item:${row.entryPath}`);
    else writeRecovery(`text-item:${row.entryPath}`, { text: next, baseText: base.text, baseVersion: base.version, context: row.directoryPath });
  };
  const links = useInlineLinkPicker({
    field,
    text: value,
    place: (next, caret) => {
      edit(next);
      requestAnimationFrame(() => {
        const element = field.current;
        if (!element) return;
        autosize(element);
        element.focus();
        element.setSelectionRange(caret, caret);
      });
    },
  });

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    autosize(element);
    element.focus();
    element.setSelectionRange(caret, caret);
  }, [caret]);

  useLayoutEffect(() => {
    if (hadRecovery.current && !recovery) field.current?.focus();
    hadRecovery.current = !!recovery;
  }, [recovery]);

  const commit = async (text: string, replace = false, version = base.version): Promise<boolean> => {
    if (recovery) return false;
    if (committed.current) return committed.current;
    const pending = (async () => {
      if (stagedSlashType.current === text) { clearRecovery(`text-item:${row.entryPath}`); return true; }
      if (text === base.text && !replace) { clearRecovery(`text-item:${row.entryPath}`); return true; }
      let expectedHash = version;
      if (replace) {
        const latest = await store.getState().readTextVersion(row.entryPath);
        expectedHash = latest?.contentHash ?? null;
      }
      if (!expectedHash) { setError("The text item version is unavailable. Your draft is kept."); return false; }
      setSaving(true);
      const outcome = await store.getState().saveText({ path: row.entryPath, body: text, expectedHash, kind: "text-item" });
      if (!outcome.ok) { setError(outcome.message); field.current?.focus(); return false; }
      clearRecovery(`text-item:${row.entryPath}`);
      const savedContent = await store.getState().readTextVersion(row.entryPath);
      setBase({ text, version: savedContent?.contentHash ?? store.getState().contentByPath[row.entryPath]?.contentHash ?? expectedHash });
      return true;
    })();
    committed.current = pending;
    try {
      return await pending;
    } finally {
      committed.current = null;
      setSaving(false);
    }
  };

  const finish = async () => { const ok = await commit(value); if (ok) useCompose.getState().stopEditing(row.key); return ok; };
  useEffect(() => registerEditorLeaveGuard(row.key, () => useCompose.getState().editing?.key === row.key ? finish() : Promise.resolve(true)), [value, base, recovery, row.rawText]);

  return (
    <div className="text-item-editor">
      <div className="row text-item editing" data-row-key={row.key} style={indentStyle(row.depth)}>
      {recovery ? <span role="status">Unsaved text: {recovery.text}<button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => { setValue(recovery.text); setBase({ text: recovery.baseText, version: recovery.baseVersion }); setRecovery(null); }}>Recover draft</button></span> : null}
      <textarea
        ref={field}
        className="text-item-field"
        value={value}
        disabled={saving || !!recovery}
        rows={1}
        enterKeyHint="enter"
        onChange={(event) => {
          links.onChange(event.target);
          setTextCaret(event.target.selectionStart);
          edit(event.target.value);
          autosize(event.target);
        }}
        onSelect={(event) => { links.onSelect(event.currentTarget); setTextCaret(event.currentTarget.selectionStart); }}
        onKeyDown={async (event) => {
          if (event.nativeEvent.isComposing) return;
          if (links.onKeyDown(event)) return;
          const element = event.currentTarget;
          const start = element.selectionStart;
          if (slash !== null && options.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setSlashIndex((activeOption + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
            return;
          }
          if (slash !== null && event.key === "Enter") {
            event.preventDefault();
            if (options[activeOption]) chooseType(options[activeOption]);
            return;
          }
          if (slash !== null && event.key === "Escape") {
            event.preventDefault();
            setSlashClosed(true);
            setSlashEligible(false);
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (stagedSlashType.current === value) stagedSlashType.current = null;
            const step = enterTextItem({ path: row.entryPath, directoryPath: row.directoryPath, depth: row.depth }, value, start);
            if (step.kind === "edit") {
              edit(step.text);
              requestAnimationFrame(() => field.current?.setSelectionRange(step.caret, step.caret));
              return;
            }
            if (!await commit(step.text)) return;
            const { point, type, text, caret } = step.next;
            useCompose.getState().stopEditing(row.key);
            useCompose.getState().startDraft({ ...point, type, text, caret });
            keepKeyboardOpen();
          } else if (event.key === "Backspace" && value === "") {
            event.preventDefault();
            removing.current = true;
            clearRecovery(`text-item:${row.entryPath}`);
            useCompose.getState().stopEditing(row.key);
            // Moving focus inside the keypress keeps the iOS keyboard up; the removal reports its own failure.
            editPreviousRow(listRows(), row.key);
            void store.getState().removeEntries([row.entryPath]);
          } else if (event.key === "Escape") {
            event.preventDefault();
            await finish();
          }
        }}
        onBlur={(event) => { if (removing.current) return; if (event.relatedTarget instanceof Node && event.currentTarget.parentElement?.contains(event.relatedTarget)) return; void finish(); }}
      />
      {links.element}
      {error ? <span role="alert">{error}<button type="button" onPointerDown={(event) => event.preventDefault()} onClick={async () => {
        if (base.version) { await finish(); return; }
        const latest = await store.getState().readTextVersion(row.entryPath);
        if (!latest?.contentHash) { setError(store.getState().error ?? "The text item version is unavailable."); return; }
        const text = latest.body?.replace(/\n$/, "") ?? "";
        if (text !== base.text) { setError("This text item changed elsewhere. Reload, replace with mine, or copy your text."); return; }
        setBase({ text, version: latest.contentHash });
        setError(null);
        if (await commit(value, false, latest.contentHash)) useCompose.getState().stopEditing(row.key);
      }}>Retry</button><button type="button" onPointerDown={(event) => event.preventDefault()} onClick={async () => { const latest = await store.getState().readTextVersion(row.entryPath); if (!latest?.contentHash) return; const text = latest.body?.replace(/\n$/, "") ?? ""; setValue(text); setBase({ text, version: latest.contentHash }); setError(null); clearRecovery(`text-item:${row.entryPath}`); }}>Reload</button><button type="button" onPointerDown={(event) => event.preventDefault()} onClick={async () => { if (await commit(value, true)) useCompose.getState().stopEditing(row.key); }}>Replace with mine</button><button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => void navigator.clipboard.writeText(value)}>Copy my text</button></span> : null}
      </div>
      <SlashMenu options={options} active={activeOption} depth={row.depth} choose={chooseType} />
    </div>
  );
}
