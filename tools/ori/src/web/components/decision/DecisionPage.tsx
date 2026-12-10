import { useEffect, useState } from "react";
import type { OriItem } from "../../../client/types";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { renderMarkdown } from "../../lib/markdown";
import { openPath } from "../../lib/location";
import { useDesktop } from "../../lib/desktop";
import { followMarkdownLink } from "../page/FileContents";
import { DecisionGlyph } from "./DecisionGlyph";
import "./decision.css";

type Decision = NonNullable<OriItem["decision"]>;
type Question = Decision["questions"][number];
type Status = "open" | "answered" | "withdrawn";

function statusOf(item: OriItem): Status {
  const status = item.frontmatter.status;
  return status === "answered" || status === "withdrawn" ? status : "open";
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function answered(question: Question): boolean {
  return question.options.some((option) => option.chosen) || Boolean(question.note);
}

function clock(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? `today ${time}` : `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

function ago(iso: string | null): string {
  const time = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(time)) return "";
  const minutes = Math.max(0, Math.round((Date.now() - time) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

function linkLabel(link: string): string {
  if (link.startsWith("opencode://session/")) return "Session";
  try {
    const url = new URL(link);
    if (url.protocol === "http:" || url.protocol === "https:") return url.hostname.replace(/^www\./, "") + (url.pathname.length > 1 ? url.pathname.replace(/\/$/, "").split("/").slice(-1).map((part) => `/${decodeURIComponent(part)}`)[0] : "");
  } catch {
    // A workspace path reads as its name.
  }
  return link.split("/").filter(Boolean).at(-1) ?? link;
}

function openLink(link: string) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(link)) window.open(link, "_blank", "noopener");
  else void openPath(link.replace(/^\//, ""));
}

/**
 * A decision opened as its own page (DCN-05): a form drawn from its Markdown. Each choice and note is written to the file as it
 * is made (DCN-03); Send and Accept recommendations answer it, and an answered or withdrawn decision reads only until Reopen.
 */
export function DecisionPage({ path }: { path: string }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const about = text(item?.frontmatter.about) ?? parentPath;
  const aboutItem = useOriStore((state) => state.itemsByPath[about]);
  const desktop = useDesktop();
  const [source, setSource] = useState(false);
  useEffect(() => {
    if (about && !aboutItem) void store.getState().loadItems([about]);
  }, [about, aboutItem]);
  if (!item) return null;
  const decision: Decision = item.decision ?? { context: "", questions: [] };
  const status = statusOf(item);
  const author = text(item.frontmatter.author);
  const asker = item.authorTitle ?? (author?.startsWith("opencode://session/") ? "agent" : author);
  const links = Array.isArray(item.frontmatter.links) ? item.frontmatter.links.filter((link): link is string => typeof link === "string") : [];
  const done = decision.questions.filter(answered).length;
  const decide = (change: Parameters<ReturnType<typeof store.getState>["decide"]>[1]) => store.getState().decide(path, change);
  const title = item.title ?? item.name;
  if (source) {
    return <SourceView path={path} close={() => setSource(false)} />;
  }
  return (
    <article className={`item-page decision-page decision-${status}`} data-component="page" data-variant={`kind:decision state:ideal`}>
      <header className="page-header decision-header">
        <div className="page-title-row" data-title="">
          <span className="glyph decision-page-glyph" data-component="glyph" data-variant={`type:decision state:${status}`} aria-hidden="true"><DecisionGlyph status={status} size={22} /></span>
          <h1 className="page-title">{title}</h1>
          <span className="decision-header-commands">
            {status !== "open" ? <button type="button" className="secondary" onClick={() => void decide({ action: "reopen" })}>Reopen</button> : null}
            <button type="button" className="ghost" onClick={() => setSource(true)}>Edit source</button>
          </span>
        </div>
        <div className="decision-meta">
          {status === "open" ? <span className="chip decision-questions">Open</span> : null}
          {author && asker ? <a className="assignee-pill" href={author} title={author}><span className="assignee-pill-text">{asker}</span></a> : null}
          {text(item.frontmatter.createdAt) ? <span className="decision-dim">asked {ago(text(item.frontmatter.createdAt))}</span> : null}
          {about ? <span className="decision-dim">· about <button type="button" className="decision-about" onClick={() => void openPath(about)}>{aboutItem?.title ?? aboutItem?.name ?? about.split("/").at(-1)}</button></span> : null}
        </div>
        {links.length ? <div className="decision-links">{links.map((link) => <button key={link} type="button" className="decision-link" title={link} onClick={() => openLink(link)}>{linkLabel(link)}</button>)}</div> : null}
      </header>
      <div className="decision-content">
      {status === "answered" ? (
        <div className="decision-banner answered" role="status">
          <span>✓ Answered {clock(text(item.frontmatter.answeredAt))}{text(item.frontmatter.deliveredAt) ? ` · delivered to ${asker ?? "the agent"} ${clock(text(item.frontmatter.deliveredAt))}` : author ? " · not delivered yet" : ""}</span>
          {text(item.frontmatter.deliveryError) ? <span className="decision-error">Not delivered: {String(item.frontmatter.deliveryError)}</span> : null}
          {author ? <a className="decision-banner-link" href={author}>Open session</a> : null}
        </div>
      ) : status === "withdrawn" ? (
        <div className="decision-banner withdrawn" role="status">
          <span>Withdrawn{asker ? ` by ${asker}` : ""}{text(item.frontmatter.withdrawnReason) ? `: ${String(item.frontmatter.withdrawnReason)}` : ""}</span>
          {text(item.frontmatter.supersededBy) ? <button type="button" className="decision-banner-link" onClick={() => void openPath(String(item.frontmatter.supersededBy))}>Open the replacement</button> : null}
        </div>
      ) : null}
      {decision.context ? (
        <div
          className="md-view decision-context"
          onClick={(event) => void followMarkdownLink(event, path)}
          dangerouslySetInnerHTML={{ __html: renderMarkdown(decision.context, path) }}
        />
      ) : null}
      <ol className="decision-questions-list">
        {decision.questions.map((question, index) => (
          <QuestionView key={`${index}:${question.title}`} question={question} index={index} status={status} desktop={desktop} decide={decide} path={path} />
        ))}
      </ol>
      {status === "open" ? (
        <footer className="decision-footer">
          <button type="button" className="primary" onClick={() => void decide({ action: "send" })}>{asker ? `Send to ${asker}` : "Send"}</button>
          <button type="button" className="secondary" onClick={() => void decide({ action: "accept-recommendations" })}>Accept recommendations</button>
          <span className="decision-dim decision-progress">{done} of {decision.questions.length} · ticks save to the file as you go</span>
        </footer>
      ) : null}
      </div>
    </article>
  );
}

function QuestionView({ question, index, status, desktop, decide, path }: {
  question: Question;
  index: number;
  status: Status;
  desktop: boolean;
  decide: (change: Parameters<ReturnType<typeof store.getState>["decide"]>[1]) => Promise<unknown>;
  path: string;
}) {
  const open = status === "open";
  const [note, setNote] = useState(question.note ?? "");
  const [alternatives, setAlternatives] = useState(false);
  useEffect(() => setNote(question.note ?? ""), [question.note]);
  const skipped = !answered(question);
  // The phone hides an answered decision's alternatives until the question is tapped.
  const showAll = open || desktop || alternatives;
  const options = open || !skipped || alternatives ? question.options.map((option, optionIndex) => ({ option, optionIndex })).filter(({ option }) => showAll || option.chosen) : [];
  const saveNote = () => {
    if (note.trim() === (question.note ?? "").trim()) return;
    void decide({ action: "note", question: index, text: note });
  };
  return (
    <li className="decision-question">
      <h2 className="decision-question-title" onClick={() => setAlternatives((shown) => !shown)}>
        <span className="decision-question-number">{index + 1}</span>{question.title}{question.multiple ? <span className="decision-dim"> · choose any</span> : null}
      </h2>
      {question.prose ? <div className="md-view decision-prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(question.prose, path) }} /> : null}
      {options.length ? (
        <div className="decision-options" role={question.multiple ? "group" : "radiogroup"} aria-label={question.title}>
          {options.map(({ option, optionIndex }) => (
            <label key={optionIndex} className={`decision-option${option.chosen ? " chosen" : ""}${!open && !option.chosen ? " dimmed" : ""}`}>
              <input
                type={question.multiple ? "checkbox" : "radio"}
                name={`decision-${index}`}
                checked={option.chosen}
                disabled={!open}
                onChange={() => void decide({ action: "choose", question: index, option: optionIndex, ...(question.multiple ? {} : { chosen: true }) })}
              />
              <span className="decision-option-text">
                <span className="decision-option-label">{option.label}{option.recommended ? <span className="decision-recommended">recommended</span> : null}</span>
                {option.description ? <span className="decision-option-description">{option.description}</span> : null}
              </span>
            </label>
          ))}
        </div>
      ) : null}
      {open ? (
        <textarea
          className="decision-note"
          rows={1}
          value={note}
          placeholder={question.options.length ? "Add a note or write your own answer" : "Your answer"}
          aria-label={`Note for ${question.title}`}
          onChange={(event) => setNote(event.target.value)}
          onBlur={saveNote}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      ) : question.note ? (
        <blockquote className="decision-quote">{question.note}</blockquote>
      ) : skipped ? (
        <div className="decision-skipped">Skipped</div>
      ) : null}
    </li>
  );
}

function SourceView({ path, close }: { path: string; close: () => void }) {
  const [body, setBody] = useState<string | null>(null);
  const [hash, setHash] = useState<string | undefined>();
  useEffect(() => {
    let active = true;
    void store.getState().readTextVersion(path).then((read) => {
      if (!active || !read) return;
      setBody(read.body ?? "");
      setHash(read.contentHash ?? undefined);
    });
    return () => { active = false; };
  }, [path]);
  return (
    <article className="item-page decision-page decision-source">
      <header className="page-header">
        <div className="page-title-row">
          <h1 className="page-title">{path.split("/").at(-1)}</h1>
          <span className="decision-header-commands">
            <button type="button" className="secondary" onClick={close}>Cancel</button>
            <button type="button" className="primary" disabled={body === null} onClick={() => void store.getState().updateFileContent(path, body ?? "", hash).then((saved) => { if (saved) close(); })}>Save</button>
          </span>
        </div>
      </header>
      <textarea className="decision-source-editor" value={body ?? ""} spellCheck={false} aria-label="Decision source" onChange={(event) => setBody(event.target.value)} />
    </article>
  );
}
