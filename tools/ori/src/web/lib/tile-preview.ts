import type { OriStoreState } from "../../client/store";
import { isDirectoryItem, type OriItem } from "../../client/types";
import { hasQuerySource } from "../../shared/directory";
import { displayKind } from "../../shared/item-display";
import { remoteFilePath } from "../../shared/remote-file";
import { renderMarkdown } from "./markdown";

const PREVIEW_ENTRIES = 4;
const PREVIEW_SOURCE = 1200;
const PREVIEW_LENGTH = 400;

type PreviewState = Pick<OriStoreState, "contentByPath" | "directoriesByPath" | "showHidden">;

function fieldText(item: OriItem, field: string): string | null {
  const value = item.frontmatter[field];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const plainTexts = new WeakMap<object, string>();

/** Markdown as the words a reader sees. Each tile asks on every store update, so `owner`, which changes with the text, caches it. */
function plainMarkdown(owner: object, markdown: string): string {
  const cached = plainTexts.get(owner);
  if (cached !== undefined) return cached;
  const html = renderMarkdown(markdown.slice(0, PREVIEW_SOURCE), "").replace(/<\/t[hd]>/g, " </td>").replace(/<\/tr>/g, "\n</tr>");
  const text = (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "").replace(/[ \t]*\n\s*/g, "\n").trim().slice(0, PREVIEW_LENGTH);
  plainTexts.set(owner, text);
  return text;
}

function withoutFrontmatter(body: string): string {
  return body.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "");
}

/** A card's short preview, or null until what it shows has loaded or when there is nothing to show. Without `entries`, a folder or todo shows no first entries, so nothing loads for it. */
export function tilePreview(state: PreviewState, item: OriItem, entries = true): string | null {
  if (item.type === "todo") {
    const field = fieldText(item, "description") ?? fieldText(item, "next");
    if (field) return plainMarkdown(item.frontmatter, field);
  }
  if (hasQuerySource(item)) return fieldText(item, "query");
  if (item.link) return remoteFilePath(item.link.uri) !== null ? "" : item.link.details?.stateLabel ?? item.link.uri;
  if (isDirectoryItem(item)) {
    if (!entries) return "";
    const directory = state.directoriesByPath[item.path];
    if (!directory) return null;
    const hidden = new Set(state.showHidden ? [] : directory.hiddenPaths);
    const names = directory.entries.filter((entry) => !hidden.has(entry.path)).map((entry) => entry.renderedText.split("\n")[0]!.trim()).filter(Boolean);
    return names.length ? names.slice(0, PREVIEW_ENTRIES).join(" · ") + (names.length > PREVIEW_ENTRIES ? ` · ${names.length - PREVIEW_ENTRIES} more` : "") : "";
  }
  const content = state.contentByPath[item.path];
  if (!content) return null;
  if (content.body === null) return content.mediaType;
  return displayKind(item) === "markdown" ? plainMarkdown(content, withoutFrontmatter(content.body)) : content.body.trim().slice(0, PREVIEW_LENGTH);
}
