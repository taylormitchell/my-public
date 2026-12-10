import { lazy, Suspense, useCallback, useContext, useEffect, useMemo } from "react";
import { useOriStore } from "../../client/store";
import { store } from "../lib/api";
import { isDirectoryItem, type DirectoryZoom } from "../../client/types";
import { hasQuerySource, parseDirectoryText } from "../../shared/directory";
import { useCompose } from "../lib/compose";
import { entryRowKey, type TextItemRow, type RowState } from "../../client/rows";
import { pageScreen } from "../../client/view";
import { TextItemRowView } from "../components/entries/TextItemRowView";
import { EntryList } from "../components/entries/EntryList";
import { ListRowsContext } from "../components/entries/list";
import { PageHeader } from "../components/page/PageHeader";
import { IndexNotice } from "../components/page/IndexNotice";
import { isDesktop, useDesktop } from "../lib/desktop";
import { useFileMode } from "../lib/file-mode";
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
  const mirror = useContext(PaneMirror);
  const zoomStack = useOriStore((state) => mirror ? NO_ZOOM : state.zoomStack);
  const desktop = useDesktop();
  const query = useOriStore((state) => state.queriesByPath[path]);
  const rowsOf = useCallback((state: Omit<RowState, "todoProperties">) => (
    pageScreen({ ...state, todoProperties: isDesktop() }, path, { client: { platform: "web", input: isDesktop() ? "pointer" : "touch" }, ui: { metadataFlipped: Boolean(state.collapsedMetadata?.[path]) } }, { scoped: true })
  ), [path]);
  const section = zoomStack.at(-1) ?? null;
  const queryError = useOriStore((state) => state.queryErrorsByPath[path]);
  const htmlPreview = useFileMode((state) => state.path === path && state.html && state.previewing);
  // A phone's top bar names the section, so its heading shows only while it is being edited.
  const sectionHeading = useCompose((state) => section !== null && (desktop || state.editing?.key === entryRowKey(section.directoryPath, section.entryPath)));
  const directory = item !== undefined && isDirectoryItem(item) && item.type !== "error";
  useEffect(() => {
    if (directory && !section) void store.getState().loadComments(path);
  }, [directory, path, section]);
  if (!item) return null;
  if (item.type === "comment") return <Suspense fallback={<p className="page-note">Loading…</p>}><CommentPage path={path} /></Suspense>;
  if (item.type === "decision") return <Suspense fallback={<p className="page-note">Loading…</p>}><DecisionPage path={path} /></Suspense>;
  return (
    <article className="item-page" data-component="page" data-variant={`kind:${item.type === "todo" ? "todo" : isDirectoryItem(item) ? "folder" : "file"} state:${queryError || item.type === "error" ? "error" : "ideal"}`}>
      {htmlPreview ? null : section ? sectionHeading ? <header className="page-header"><SectionHeading scope={section} /></header> : null : <PageHeader item={item} />}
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
          <EntryList pagePath={path} rowsOf={rowsOf} />
        </>
      ) : isDirectoryItem(item) ? (
        <>
          <EntryList pagePath={path} rowsOf={rowsOf} />
        </>
      ) : (
        <Suspense fallback={<p className="page-note">Loading…</p>}><FileContents path={path} /></Suspense>
      )}
    </article>
  );
}

function SectionHeading({ scope }: { scope: DirectoryZoom }) {
  const entry = useOriStore((state) => state.directoriesByPath[scope.directoryPath]?.entries.find((candidate) => candidate.path === scope.entryPath));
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
  return (
    <div className="section-title" data-entry-path={scope.entryPath} role="heading" aria-level={scope.level}>
      {row ? <ListRowsContext.Provider value={() => [row]}><TextItemRowView row={row} identity /></ListRowsContext.Provider> : scope.text}
    </div>
  );
}
