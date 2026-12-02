import { useEffect, type MouseEvent } from "react";
import { displayTitle, type OriItem } from "../../../client/types";
import { useOriStore } from "../../../client/store";
import { inlineItemLinkLabel, parseInlineItemLinks, parseTitleLinks } from "../../../shared/directory";
import { requestLinkTarget, useLinkTargetMissing } from "../../lib/link-targets";
import { openPath } from "../../lib/location";
import { openExternalUri } from "../../lib/item";
import { ItemShape } from "../ui/ItemShape";

const GLYPH_SIZE = 14;

/** An item's glyph at text size. */
export function LinkGlyph({ item }: { item: OriItem }) {
  return (
    <span className="inline-link-glyph" aria-hidden="true">
      <ItemShape item={item} size={GLYPH_SIZE} />
    </span>
  );
}

function newTabUrl(path: string): string {
  return `/?${new URLSearchParams({ path })}`;
}

function InlineLink({ path, rawEnd }: { path: string; rawEnd: number }) {
  const target = path.replace(/\/$/, "");
  const item = useOriStore((state) => state.itemsByPath[target]);
  const unresolved = useLinkTargetMissing(target);
  useEffect(() => {
    if (!item) requestLinkTarget(target);
  }, [item, target]);
  const gone = !item && unresolved;
  const open = (event: MouseEvent) => {
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      window.open(newTabUrl(target), "_blank", "noopener");
      return;
    }
    void openPath(target, { physical: true });
  };
  return (
    <button
      type="button"
      className={`inline-link${gone ? " missing" : ""}`}
      data-raw-start={rawEnd}
      title={gone ? `Missing: ${target}` : `/${target}`}
      onClick={open}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        window.open(newTabUrl(target), "_blank", "noopener");
      }}
    >
      {item ? <LinkGlyph item={item} /> : null}
      {item ? displayTitle(item) : inlineItemLinkLabel(target)}
    </button>
  );
}

/**
 * Text item text with `[[path]]` references rendered as links. Each text span
 * records where it starts in the raw text, so a tap can place the caret.
 */
export function InlineText({ text, rawStart }: { text: string; rawStart: number }) {
  let offset = rawStart;
  return (
    <>
      {parseInlineItemLinks(text).map((part, index) => {
        const start = offset;
        offset += part.text.length;
        return part.kind === "link" ? (
          <InlineLink key={index} path={part.path} rawEnd={offset} />
        ) : (
          <span key={index} data-raw-start={start}>
            {part.text}
          </span>
        );
      })}
    </>
  );
}

/** The raw-text offset under a tap, or `fallback` when it is not on text. */
export function caretFromPoint(x: number, y: number, fallback: number): number {
  const range = document.caretRangeFromPoint?.(x, y);
  const node = range?.startContainer;
  const span = node?.parentElement?.closest<HTMLElement>("[data-raw-start]");
  if (!range || !span || node?.nodeType !== Node.TEXT_NODE || span.tagName !== "SPAN") return fallback;
  return Number(span.dataset.rawStart) + range.startOffset;
}

function TitleLink({ label, named, path, href, rawEnd }: { label: string; named: boolean; path: string | null; href: string | null; rawEnd: number }) {
  const item = useOriStore((state) => (path === null ? undefined : state.itemsByPath[path]));
  useEffect(() => {
    if (path !== null && !item) requestLinkTarget(path);
  }, [item, path]);
  const open = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    if (path !== null) void openPath(path, { physical: true });
    else if (href !== null) openExternalUri(href);
  };
  return (
    <a
      role="link"
      tabIndex={0}
      className="inline-link"
      data-raw-start={rawEnd}
      title={path !== null ? `/${path}` : (href ?? undefined)}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.stopPropagation();
        open(event as unknown as MouseEvent);
      }}
    >
      {!named && item ? displayTitle(item) : label}
    </a>
  );
}

/** A todo title with its links clickable; a tap on prose places the caret in the raw title. */
export function TitleText({ title }: { title: string }) {
  let offset = 0;
  return (
    <>
      {parseTitleLinks(title).map((part, index) => {
        const start = offset;
        offset += part.text.length;
        return part.kind === "link" ? (
          <TitleLink key={index} label={part.label} named={part.named} path={part.path} href={part.href} rawEnd={offset} />
        ) : (
          <span key={index} data-raw-start={start}>
            {part.text}
          </span>
        );
      })}
    </>
  );
}
