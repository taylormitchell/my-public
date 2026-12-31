import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useOriStore } from "../../../client/store";
import { addressUrl, pageLinkTarget } from "../../../shared/address";
import { openPath } from "../../lib/location";
import { fileUrl, imageUrl, pageUrl, renderMarkdown, workspacePath } from "../../lib/markdown";
import { Icon } from "../ui/Icon";
import { ItemImage } from "../ui/ItemImage";
import { pendingFileLine } from "../../lib/file-line";
import { registerEditorLeaveGuard } from "../../lib/editor-recovery";
import { editFile, editorText, followFile, leaveFile, saveFile, typeInFile, useFileDrafts } from "../../lib/file-drafts";
import { DraftText } from "../ui/DraftText";
import { DraftNotice } from "./DraftNotice";
import { useFileMode } from "../../lib/file-mode";
import { useRemoteLink } from "../../lib/remote-link";
import { parseRemoteLink } from "../../../shared/remote-file";
import { DatabaseView } from "./DatabaseView";
import { fileKind, type FileKind } from "../../../client/view";
import { JsonView, MediaView, TableView, formatBytes } from "./viewers/Viewers";
import { commandName } from "../../../client/commands";
import { pressesCommand } from "../../lib/commands";

const togglesPreview = (event: globalThis.KeyboardEvent) => pressesCommand(event, "file.toggle-preview");

const CodeEditor = lazy(() => import("./viewers/CodeEditor"));

/**
 * A file's page body, by the viewer `ori-view` gives its name: a file Ori reads as text opens in its preview with
 * Edit, anything else as its media (a picture, a PDF, a player, a font) or its type and size. HEIC is sent as it is:
 * Safari and iOS decode it, and where a browser cannot, it falls back to the file's type and size with a link to open it.
 */
export function FileContents({ path }: { path: string }) {
  const content = useOriStore((state) => state.contentByPath[path]);
  const kind = fileKind(path);
  if (!kind.text) {
    const heic = kind.mediaType === "image/heic" || kind.mediaType === "image/heif";
    return <div className="file-editor"><MediaView key={path} kind={kind} url={fileUrl(path)} imageSrc={heic ? undefined : imageUrl(path)} name={path.slice(path.lastIndexOf("/") + 1)} size={content?.size ?? null} /></div>;
  }
  if (!content) return <p className="page-note">Loading…</p>;
  if (content.body === null || content.truncated || content.contentHash === null) {
    return <p className="page-note">{content.mediaType} · {formatBytes(content.size)} · {content.truncated ? "This file exceeds the edit limit." : "Ori cannot show or edit this file type."}</p>;
  }
  return <FileEditor key={path} path={path} kind={kind} body={content.body} hash={content.contentHash} />;
}

/** A text file's preview, and its editor, which saves by itself (EDT-10). Both show the draft while there is one, so what was typed never disappears while it is being saved. */
function FileEditor({ path, kind, body, hash }: { path: string; kind: FileKind; body: string; hash: string }) {
  const draft = useFileDrafts((drafts) => drafts[path]);
  const text = draft?.text ?? editorText(body);
  const html = kind.viewer === "html";
  // A link to a remote file shows that file, or for a database its tables; Edit shows the link itself.
  const remote = path.endsWith(".uri") ? parseRemoteLink(text.split("\n").find((line) => line.trim() && !line.startsWith("#"))?.trim() ?? "") : null;
  const [caret, setCaret] = useState<number | null>(null);
  const showPreview = caret === null;

  useEffect(() => followFile(path, { body, hash }), [path, hash]);
  // A page that runs its file shows it as stored, so the editor stays until the file is.
  const saving = html && draft !== undefined && draft.text !== editorText(draft.base.body);
  const stored = useRef({ body, hash });
  stored.current = { body, hash };
  useLayoutEffect(() => {
    if (!showPreview) return editFile(path, stored.current);
  }, [path, showPreview]);
  useEffect(() => registerEditorLeaveGuard(`file:${path}`, () => leaveFile(path)), [path]);

  const toggle = () => setCaret((at) => (at === null ? 0 : null));
  const toggleOnKey = useRef(toggle);
  toggleOnKey.current = toggle;

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!togglesPreview(event)) return;
      event.preventDefault();
      toggleOnKey.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A link to a remote file keeps its own controls: Edit link… in the page menu, and Preview beside the link text.
  useEffect(() => {
    if (remote !== null) return;
    useFileMode.setState({ path, previewing: showPreview, html, toggle: () => toggleOnKey.current() });
    return () => useFileMode.setState({ path: null, previewing: true, html: false, toggle: () => {} });
  }, [html, showPreview, path, remote !== null]);

  useEffect(() => {
    if (remote === null || !showPreview) return;
    useRemoteLink.setState({ path, edit: () => setCaret(0) });
    return () => useRemoteLink.setState({ path: null, edit: () => {} });
  }, [remote?.path, showPreview, path]);

  // A tap on a preview line opens the file with the caret at the start of that line.
  useLayoutEffect(() => {
    if (pendingFileLine.path !== path) return;
    const lines = text.split("\n");
    const at = lines.slice(0, Math.max(0, pendingFileLine.line - 1)).reduce((sum, line) => sum + line.length + 1, 0);
    pendingFileLine.path = null;
    setCaret(at);
  }, [path]);

  const preview = () => {
    if (saving) return draft.failure ? <div className="file-view">{text}</div> : <p className="page-note">Loading…</p>;
    if (html) return <HtmlView path={path} version={draft?.base.hash || hash} onToggleKey={() => toggleOnKey.current()} />;
    if (remote?.kind === "sqlite") return <DatabaseView key={path} path={path} />;
    if (remote !== null) return <RemoteView key={remote.path} path={path} remote={remote.path} />;
    return <TextPreview path={path} kind={kind} text={text} onEdit={(at = 0) => setCaret(at)} />;
  };

  return (
    <div className="file-editor">
      {remote !== null && !showPreview ? (
        <div className="file-toolbar">
          <span className="file-type remote"><Icon name="cloud" size={14} /> {remote.path}</span>
          <button type="button" className="secondary" onClick={toggle}>{commandName("file.toggle-preview", true)}</button>
        </div>
      ) : null}
      <DraftNotice path={path} draft={draft} />
      {showPreview ? preview() : !draft ? null : kind.viewer === "markdown" ? (
        <DraftText
          path={path}
          draft={draft}
          caret={caret ?? 0}
          className="file-field prose"
          aria-label="File source"
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "s") {
              event.preventDefault();
              void saveFile(path);
            } else if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
              event.preventDefault();
              setCaret(null);
            }
          }}
          onBlur={() => void saveFile(path)}
        />
      ) : (
        <Suspense fallback={<div className="file-view">{text}</div>}>
          <CodeEditor
            text={text}
            merged={draft.merged}
            language={kind.language}
            readOnly={false}
            caret={caret ?? 0}
            label="File source"
            onChange={(next) => typeInFile(path, next)}
            onSave={() => void saveFile(path)}
            onBlur={() => void saveFile(path)}
            onEscape={() => setCaret(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

/** Follows a link inside rendered Markdown; reports whether `event` was one Ori handles. */
export function followMarkdownLink(event: MouseEvent, file: string): boolean {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a") : null;
  if (!link) return false;
  const target = link.dataset.oriPath?.replace(/\/$/, "") ?? workspacePath(file, link.getAttribute("href") ?? "");
  if (target === null || target === undefined) return link.getAttribute("href") !== null;
  event.preventDefault();
  if (event.metaKey || event.ctrlKey) window.open(addressUrl(target), "_blank", "noopener");
  else void openPath(target, { physical: true });
  return true;
}

function MarkdownView({ path, text, onEdit }: { path: string; text: string; onEdit: (caret?: number) => void }) {
  const view = useRef<HTMLDivElement>(null);
  const html = renderMarkdown(text, path);

  useLayoutEffect(() => {
    if (document.activeElement === document.body) view.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={view}
      className="md-view"
      tabIndex={0}
      aria-label="Rendered file"
      onClick={(event) => void followMarkdownLink(event, path)}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("a")) return;
        const word = window.getSelection()?.toString().trim() ?? "";
        const at = word ? text.indexOf(word) : -1;
        onEdit(at < 0 ? 0 : at);
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "e" || event.key === "Enter") {
          event.preventDefault();
          onEdit();
        }
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** A text file's preview by its viewer (FIL-05); `onEdit` opens the editor with the caret at an offset. */
function TextPreview({ path, kind, text, onEdit }: { path: string; kind: FileKind; text: string; onEdit?: (caret?: number) => void }) {
  const edit = onEdit ?? (() => {});
  const code = <Suspense fallback={<TextView text={text} onEdit={edit} />}><CodeEditor text={text} language={kind.language} readOnly label="File text" onEdit={onEdit} /></Suspense>;
  switch (kind.viewer) {
    case "markdown": return <MarkdownView path={path} text={text} onEdit={edit} />;
    case "table": return <TableView text={text} tabs={kind.mediaType === "text/tab-separated-values"} onEdit={() => edit()} />;
    case "json": return <JsonView text={text} onEdit={() => edit()} fallback={code} />;
    case "code": return code;
    default: return <TextView text={text} onEdit={edit} />;
  }
}

/** A plain text file as it reads, wrapped; Edit, e or Enter opens the editor. */
function TextView({ text, onEdit }: { text: string; onEdit: (caret?: number) => void }) {
  const view = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (document.activeElement === document.body) view.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={view}
      className="file-view"
      tabIndex={0}
      aria-label="File text"
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "e" || event.key === "Enter") {
          event.preventDefault();
          onEdit();
        }
      }}
    >{text}</div>
  );
}

/**
 * Runs a saved HTML file at its page URL, so its scripts and the files beside it load as they would on any site. The page
 * shares Ori's origin, so the Edit key works while it has focus, and Ori decides where its links go (FIL-12): a click on a
 * link the page leaves alone is followed here, and a navigation that landed on another workspace file opens it as Ori's page.
 * A new version of the file reloads the page, unless the page has posted `"ori:follows-file"`: it takes changes in itself, as
 * an editor of its own file does, and a reload would drop its place and what is being typed. It is a message because the
 * page is on another origin when the chosen backend is, where Ori cannot look inside it.
 */
function HtmlView({ path, version, onToggleKey }: { path: string; version: string; onToggleKey: () => void }) {
  const page = useRef<HTMLIFrameElement>(null);
  const followsFile = useRef(false);
  const [running, setRunning] = useState(version);
  useEffect(() => {
    if (!followsFile.current) setRunning(version);
  }, [version]);
  useEffect(() => {
    followsFile.current = false;
    const listen = (event: MessageEvent) => {
      if (event.data === "ori:follows-file" && event.source === page.current?.contentWindow) followsFile.current = true;
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [running]);

  return (
    <iframe
      key={running}
      ref={page}
      className="html-view"
      title={path}
      src={pageUrl(path)}
      onLoad={(event) => {
        const frame = event.currentTarget.contentWindow;
        if (!frame) return;
        const page = new URL(pageUrl(path), location.href);
        let landed: URL;
        try { landed = new URL(frame.location.href); } catch { return; }
        const target = pageLinkTarget(landed, page);
        if (target.kind === "path") return void openPath(target.path, { physical: true });
        frame.addEventListener("keydown", (key) => {
          if (!togglesPreview(key)) return;
          key.preventDefault();
          onToggleKey();
        });
        frame.addEventListener("click", (click) => followPageLink(click, frame));
      }}
      allow="fullscreen"
      sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
    />
  );
}

/** Follows a link clicked in a running HTML page that the page's own scripts left alone (FIL-12). */
function followPageLink(click: globalThis.MouseEvent, frame: Window) {
  if (click.defaultPrevented || click.button !== 0) return;
  const link = (click.target as Element | null)?.closest?.("a[href]");
  const href = link?.getAttribute("href");
  if (!link || href === null || href === undefined || link.hasAttribute("download")) return;
  const url = new URL(href, frame.document.baseURI);
  const target = pageLinkTarget(url, new URL(frame.location.href));
  if (target.kind === "stay") return;
  click.preventDefault();
  if (target.kind === "outside") window.open(url.href, "_blank", "noopener");
  else if (click.metaKey || click.ctrlKey || link.getAttribute("target") === "_blank") window.open(addressUrl(target.path), "_blank", "noopener");
  else void openPath(target.path, { physical: true });
}

/** Shows the Dropbox file a link file points at, read through the files API, as the page's content. */
function RemoteView({ path, remote }: { path: string; remote: string }) {
  const url = fileUrl(path);
  const name = remote.slice(remote.lastIndexOf("/") + 1);
  const kind = fileKind(name);
  const text = kind.text;
  const [loaded, setLoaded] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!text) return;
    void fetch(url).then(async (response) => {
      if (!response.ok) return setStatus(await response.text());
      setLoaded(await response.text());
    }).catch((error) => setStatus(String(error)));
  }, [url]);

  if (text) return loaded === null ? <p className="page-note">{status ?? "Loading…"}</p> : <TextPreview path={path} kind={kind} text={loaded} />;
  if (kind.viewer === "none") return <div className="remote-view"><a className="remote-open" href={url} target="_blank" rel="noreferrer">Open {name}</a></div>;
  return <MediaView kind={kind} url={url} name={name} size={null} image={kind.viewer === "image" && !kind.mediaType.startsWith("image/hei") ? <ItemImage path={path} remote={remote} sizes="(max-width: 760px) 100vw, 760px" alt={name} /> : undefined} />;
}
