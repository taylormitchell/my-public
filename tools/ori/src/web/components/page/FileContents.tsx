import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { addressUrl, pageLinkTarget } from "../../../shared/address";
import { openPath } from "../../lib/location";
import { fileUrl, imageUrl, pageUrl, renderMarkdown, workspacePath } from "../../lib/markdown";
import { autosize } from "../entries/list";
import { Icon } from "../ui/Icon";
import { ItemImage } from "../ui/ItemImage";
import { pendingFileLine } from "../../lib/file-line";
import { clearRecovery, readRecovery, registerEditorLeaveGuard, writeRecovery } from "../../lib/editor-recovery";
import { saveDialogOnKeyDown } from "../../lib/dialog";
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

/**
 * Edits a whole text file. Saves send the hash the edit started from, so a
 * file changed elsewhere in the meantime is reported rather than overwritten.
 */
function FileEditor({
  path,
  kind,
  body,
  hash,
}: {
  path: string;
  kind: FileKind;
  body: string;
  hash: string;
}) {
  const [value, setValue] = useState(body.replace(/\r\n/g, "\n"));
  const [base, setBase] = useState({ body, hash });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(() => readRecovery(`file:${path}`));
  const [leaving, setLeaving] = useState(false);
  const markdown = kind.viewer === "markdown";
  const html = kind.viewer === "html";
  // A link to a remote file shows that file, or for a database its tables; Edit shows the link itself.
  const remote = path.endsWith(".uri") ? parseRemoteLink(base.body.split("\n").find((line) => line.trim() && !line.startsWith("#"))?.trim() ?? "") : null;
  const [previewing, setPreviewing] = useState(!recovery);
  const caret = useRef(0);
  const leave = useRef<((ok: boolean) => void) | null>(null);
  const leaveSave = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const inFlight = useRef(false);
  const hadRecovery = useRef(!!recovery);
  const dirty = value !== base.body.replace(/\r\n/g, "\n");

  // A new file version becomes the base when nothing is unsaved or when it is
  // what this editor just saved; typing since then is kept.
  useEffect(() => {
    if (dirty || recovery || inFlight.current) return;
    setBase({ body, hash });
    setValue(body.replace(/\r\n/g, "\n"));
  }, [hash]);

  useLayoutEffect(() => {
    if (hadRecovery.current && !recovery) field.current?.focus();
    hadRecovery.current = !!recovery;
  }, [recovery]);

  const showPreview = previewing && !recovery;

  useLayoutEffect(() => {
    if (field.current) autosize(field.current);
  }, [value, showPreview]);

  useEffect(() => {
    const resize = () => { if (field.current) autosize(field.current); };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useLayoutEffect(() => {
    if (showPreview) return;
    const element = field.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(caret.current, caret.current);
  }, [showPreview]);

  const edit = (at = 0) => {
    caret.current = at;
    setPreviewing(false);
  };
  // Leaving the editor saves it; a save that fails, such as a conflict, keeps the editor open with the draft (EDT-10).
  const leaveEditor = async () => {
    if (await saveOnLeave.current()) setPreviewing(true);
  };
  const toggle = () => {
    if (recovery) return;
    if (showPreview) edit();
    else void leaveEditor();
  };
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
    if (recovery || remote !== null) return;
    useFileMode.setState({ path, previewing: showPreview, html, toggle: () => toggleOnKey.current() });
    return () => useFileMode.setState({ path: null, previewing: true, html: false, toggle: () => {} });
  }, [html, showPreview, path, !!recovery, remote !== null]);

  useEffect(() => {
    if (remote === null || !showPreview) return;
    useRemoteLink.setState({ path, edit: () => edit() });
    return () => useRemoteLink.setState({ path: null, edit: () => {} });
  }, [remote?.path, showPreview, path]);

  // A tap on a preview line opens the file with the caret at the start of that line.
  useLayoutEffect(() => {
    if (pendingFileLine.path !== path) return;
    const lines = value.split("\n");
    const at = lines.slice(0, Math.max(0, pendingFileLine.line - 1)).reduce((sum, line) => sum + line.length + 1, 0);
    pendingFileLine.path = null;
    edit(at);
  }, [path]);

  useLayoutEffect(() => {
    if (leaving) leaveSave.current?.focus();
  }, [leaving]);

  const save = async (replace = false): Promise<boolean> => {
    if (inFlight.current || recovery) return false;
    if (!dirty) return true;
    inFlight.current = true;
    setSaving(true);
    const current = replace ? await store.getState().readTextVersion(path) : null;
    if (replace && !current?.contentHash) {
      inFlight.current = false;
      setSaving(false);
      setError(store.getState().error ?? "The current file version is unavailable.");
      return false;
    }
    const source = current?.body ?? base.body;
    const text = restoreLineEndings(source, value);
    const outcome = await store.getState().saveText({ path, body: text, expectedHash: current?.contentHash ?? base.hash, kind: "file" });
    inFlight.current = false;
    setSaving(false);
    if (!outcome.ok) {
      if (outcome.kind === "conflict") await store.getState().readTextVersion(path);
      setError(outcome.message);
      return false;
    }
    const savedContent = store.getState().contentByPath[path];
    if (savedContent?.contentHash) setBase({ body: savedContent.body ?? text, hash: savedContent.contentHash });
    clearRecovery(`file:${path}`);
    setError(null);
    return true;
  };

  const discard = () => {
    setValue(body.replace(/\r\n/g, "\n"));
    setBase({ body, hash });
    setRecovery(null);
    setError(null);
    clearRecovery(`file:${path}`);
  };

  const saveOnLeave = useRef(save);
  saveOnLeave.current = save;

  // Leaving saves; only a recovered draft not yet taken back asks first.
  useEffect(() => registerEditorLeaveGuard(`file:${path}`, async () => {
    if (!recovery) return !dirty || saveOnLeave.current();
    if (leave.current) return false;
    setLeaving(true);
    return new Promise<boolean>((resolve) => { leave.current = resolve; });
  }), [path, dirty, recovery]);

  // Closing the tab starts the save; the draft is also kept for recovery in case the page goes before it lands.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (recovery) { event.preventDefault(); event.returnValue = ""; }
      else if (dirty) void saveOnLeave.current();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, recovery]);

  const resolveLeave = (ok: boolean) => { leave.current?.(ok); leave.current = null; setLeaving(false); };

  return (
    <div className="file-editor">
      {dirty || saving || (remote !== null && !showPreview) ? (
        <div className="file-toolbar">
          <span className={`file-type${remote !== null && !dirty && !saving ? " remote" : ""}`} role="status">{dirty || saving ? (hash !== base.hash ? "File changed elsewhere" : "Unsaved changes") : remote !== null ? <><Icon name="cloud" size={14} /> {remote.path}</> : ""}</span>
          {remote !== null && !showPreview && !recovery ? (
            <button type="button" className="secondary" onClick={toggle}>{commandName("file.toggle-preview", true)}</button>
          ) : null}
          {dirty || saving ? (
            <>
              <button type="button" className="secondary" disabled={saving} onClick={discard}>Discard</button>
              <button type="button" className="primary" disabled={saving} onClick={() => void save()}>
                Save
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {recovery ? <div role="status">Unsaved file text is available.<button type="button" onClick={() => {
        setValue(recovery.text);
        setBase({ body: recovery.baseText, hash: recovery.baseVersion ?? hash });
        if (recovery.text === recovery.baseText.replace(/\r\n/g, "\n")) clearRecovery(`file:${path}`);
        setRecovery(null);
      }}>Recover draft</button><button type="button" onClick={discard}>Discard recovery</button></div> : null}
      {error ? <div role="alert">{error}<button type="button" onClick={() => void save()}>Retry</button><button type="button" onClick={discard}>Reload</button><button type="button" onClick={() => void save(true)}>Replace with mine</button><button type="button" onClick={() => void navigator.clipboard.writeText(value)}>Copy my text</button></div> : null}
      {leaving ? <div role="dialog" aria-label="Unsaved changes" onKeyDown={saveDialogOnKeyDown}><p>Save changes before leaving?</p><button ref={leaveSave} type="button" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={saving || !!recovery} onClick={async () => { if (await save()) resolveLeave(true); }}>Save</button><button type="button" disabled={saving} onClick={() => { discard(); resolveLeave(true); }}>Discard</button><button type="button" onClick={() => resolveLeave(false)}>Stay</button></div> : null}
      {showPreview ? html ? <HtmlView path={path} version={base.hash} onToggleKey={() => toggleOnKey.current()} /> : remote !== null ? remote.kind === "sqlite" ? <DatabaseView key={path} path={path} /> : <RemoteView key={remote.path} path={path} remote={remote.path} /> : <TextPreview path={path} kind={kind} text={value} onEdit={edit} /> : !markdown ? (
        <Suspense fallback={<div className="file-view">{value}</div>}>
          <CodeEditor
            text={value}
            language={kind.language}
            readOnly={!!recovery}
            caret={caret.current}
            label="File source"
            onChange={(text) => {
              setValue(text);
              if (text === base.body.replace(/\r\n/g, "\n")) clearRecovery(`file:${path}`);
              else writeRecovery(`file:${path}`, { text, baseText: base.body, baseVersion: base.hash, context: path });
            }}
            onSave={() => void save()}
            onEscape={() => void leaveEditor()}
          />
        </Suspense>
      ) : <textarea
        ref={field}
        className={`file-field${markdown ? " prose" : ""}`}
        value={value}
        aria-label="File source"
        disabled={saving || !!recovery}
        spellCheck={markdown}
        onChange={(event) => {
          setValue(event.target.value);
          if (event.target.value === base.body.replace(/\r\n/g, "\n")) clearRecovery(`file:${path}`);
          else writeRecovery(`file:${path}`, { text: event.target.value, baseText: base.body, baseVersion: base.hash, context: path });
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "s") {
            event.preventDefault();
            void save();
          } else if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
            event.preventDefault();
            void leaveEditor();
          }
        }}
      />}
    </div>
  );
}

/** Keeps a file that used CRLF throughout on CRLF, since editors work with LF. */
export function restoreLineEndings(source: string, value: string): string {
  return source.includes("\r\n") && !source.replace(/\r\n/g, "").includes("\n") ? value.replace(/\n/g, "\r\n") : value;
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
