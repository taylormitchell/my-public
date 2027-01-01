import { lazy, Suspense, useCallback, useContext, useEffect, useMemo } from "react";
import { useOriStore } from "../../client/store";
import { openedAway } from "../../client/fields";
import { store } from "../lib/api";
import { isDirectoryItem, type DirectoryZoom, type OriItem } from "../../client/types";
import { hasQuerySource, parseDirectoryText } from "../../shared/directory";
import { useCompose } from "../lib/compose";
import { entryRowKey, type TextItemRow, type RowState } from "../../client/rows";
import { pageScreen, screenOf } from "../../client/view";
import type { Node } from "../../client/screen-types";
import { TextItemRowView } from "../components/entries/TextItemRowView";
import { caretFromPoint, InlineText } from "../components/entries/InlineText";
import { stamp } from "../components/entries/ScreenRow";
import { EntryList, useRowState } from "../components/entries/EntryList";
import { ListRowsContext } from "../components/entries/list";
import { PageHeader } from "../components/page/PageHeader";
import { IndexNotice } from "../components/page/IndexNotice";
import { isDesktop, useDesktop } from "../lib/desktop";
import { useFileMode } from "../lib/file-mode";
import { keepKeyboardOpen } from "../lib/keyboard";
import { bare } from "../lib/bare";
import { PaneMirror } from "../lib/pane-mirror";

const NO_ZOOM: DirectoryZoom[] = [];

const loadFileContents = () => import("../components/page/FileContents").then((module) => ({ default: module.FileContents }));
const FileContents = lazy(loadFileContents);
const DecisionPage = lazy(() => import("../components/decision/DecisionPage").then((module) => ({ default: module.DecisionPage })));
const CommentPage = lazy(() => import("../components/comments/CommentPage").then((module) => ({ default: module.CommentPage })));
// The markdown and YAML parsers load after startup, so the first file opens without waiting for them.
setTimeout(() => void loadFileContents(), 2000);

export function ItemPage({ path }: { path: string }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  if (!item) return null;
  if (item.type === "comment") return <Suspense fallback={<p className="page-note">Loading…</p>}><CommentPage path={path} /></Suspense>;
  if (item.type === "decision") return <Suspense fallback={<p className="page-note">Loading…</p>}><DecisionPage path={path} /></Suspense>;
  return <ListedPage path={path} item={item} />;
}

function ListedPage({ path, item }: { path: string; item: OriItem }) {
  const mirror = useContext(PaneMirror);
  const zoomStack = useOriStore((state) => mirror ? NO_ZOOM : state.zoomStack);
  const desktop = useDesktop();
  const away = useOriStore((state) => openedAway(state, item));
  const rowsOf = useCallback((state: Omit<RowState, "todoProperties">) => (
    pageScreen({ ...state, todoProperties: isDesktop() }, path, { client: { platform: "web", input: isDesktop() ? "pointer" : "touch" }, ui: { metadataFlipped: Boolean(state.collapsedMetadata?.[path]) } }, { scoped: true, crossedSymlink: away })
  ), [path, away]);
  const rowState = useRowState();
  const frame = useCompose((state) => state.frame);
  const scopedRows = useMemo(() => rowsOf(rowState), [rowsOf, rowState, frame]);
  const page = screenOf(scopedRows);
  const section = zoomStack.at(-1) ?? null;
  const queryError = useOriStore((state) => state.queryErrorsByPath[path]);
  const htmlPreview = useFileMode((state) => state.path === path && state.html && state.previewing);
  // A phone's top bar names the section, so its heading shows only while it is being edited.
  const sectionHeading = useCompose((state) => section !== null && (desktop || state.editing?.key === entryRowKey(section.directoryPath, section.entryPath)));
  const directory = isDirectoryItem(item) && item.type !== "error";
  useEffect(() => {
    if (directory && !section) void store.getState().loadComments(path);
  }, [directory, path, section]);
  return (
    <article className="item-page" data-component="page" data-variant={`kind:${item.type === "todo" ? "todo" : isDirectoryItem(item) ? "folder" : "file"} state:${queryError || item.type === "error" ? "error" : "ideal"}`}>
      {htmlPreview || bare || !page ? null : section ? sectionHeading ? <header className="page-header"><SectionHeading scope={section} node={page.children?.find((part) => part.component === "identity-line")} /></header> : null : <PageHeader item={item} page={page} />}
      {item.type === "error" && typeof item.frontmatter.error === "string" ? <p className="page-note" role="alert">{item.frontmatter.error}</p> : null}
      {queryError ? (
        <div className="page-error" role="alert">
          <p>This query could not run.</p>
          <p className="page-error-detail">{queryError}</p>
          <button type="button" className="secondary" onClick={() => void store.getState().reloadCurrentView()}>Retry</button>
        </div>
      ) : item.type === "error" ? null : hasQuerySource(item) ? (
        <>
          <IndexNotice path={path} />
          <EntryList pagePath={path} rowsOf={rowsOf} rowState={rowState} scopedRows={scopedRows} />
        </>
      ) : isDirectoryItem(item) ? (
        <>
          <EntryList pagePath={path} rowsOf={rowsOf} rowState={rowState} scopedRows={scopedRows} />
        </>
      ) : (
        <Suspense fallback={<p className="page-note">Loading…</p>}><FileContents path={path} /></Suspense>
      )}
    </article>
  );
}

function SectionHeading({ scope, node }: { scope: DirectoryZoom; node?: Node }) {
  const entry = useOriStore((state) => state.directoriesByPath[scope.directoryPath]?.entries.find((candidate) => candidate.path === scope.entryPath));
  const editing = useCompose((state) => state.editing?.key === entryRowKey(scope.directoryPath, scope.entryPath));
  const row = useMemo((): TextItemRow | null => {
    if (!entry || entry.rawText === null) return null;
    const parsed = parseDirectoryText(entry.rawText);
    if (parsed.kind !== "heading") return null;
    return {
      kind: "text-item",
      key: entryRowKey(scope.directoryPath, entry.path),
      directoryPath: scope.directoryPath,
      entryPath: entry.path,
      rawText: entry.rawText,
      headingLevel: parsed.level,
      collapsed: false,
      depth: 0,
    };
  }, [entry, scope.directoryPath]);
  const text = row ? parseDirectoryText(row.rawText).text : "";
  return (
    <div className="section-title" {...(node ? stamp(node) : {})} data-entry-path={scope.entryPath} role="heading" aria-level={scope.level}>
      {!row ? scope.text : editing ? (
        <ListRowsContext.Provider value={() => [row]}><TextItemRowView row={row} /></ListRowsContext.Provider>
      ) : (
        <div
          className={`row text-item heading h${Math.min(row.headingLevel!, 3)}`}
          data-row-key={row.key}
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
          <span className="glyph heading-marker identity" aria-hidden="true">{"#".repeat(row.headingLevel!)}</span>
          <div className="text-item-text">
            {text ? <InlineText text={text} rawStart={row.rawText.indexOf(text)} /> : <span role="img" aria-label="Blank text item">{" "}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
