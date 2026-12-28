import { micromark } from "micromark";
import { parse as parseYaml } from "yaml";
import { addressUrl } from "../../shared/address";
import { inlineItemLinkLabel, parseInlineItemLinks } from "../../shared/directory";
import { markdownBlocks, type MarkdownBlock } from "../../client/view";
import { activeBackend } from "./backend";

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function frontmatterHtml(source: string): string {
  const raw = `<pre class="md-props-raw"><code>${escapeHtml(source)}</code></pre>`;
  let data: unknown;
  try {
    data = parseYaml(source);
  } catch {
    return raw;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return raw;
  const rows = Object.entries(data).map(([key, value]) => {
    const text = typeof value === "object" && value !== null
      ? Array.isArray(value) && value.every((v) => typeof v !== "object" || v === null) ? value.join(", ") : JSON.stringify(value)
      : String(value ?? "");
    return `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(text)}</td></tr>`;
  });
  return `<table class="md-props"><tbody>${rows.join("")}</tbody></table>`;
}

/** A cell's inline Markdown as HTML, without the paragraph micromark puts it in. */
function inlineHtml(text: string): string {
  return micromark(text).replace(/^<p>([\s\S]*)<\/p>\n?$/, "$1");
}

/** A table the core found (`markdownBlocks`), in a box that scrolls sideways when it is wider than the page. */
function tableHtml(table: Extract<MarkdownBlock, { kind: "table" }>): string {
  const cell = (tag: string, text: string, index: number) => `<${tag}${table.align[index] ? ` style="text-align:${table.align[index]}"` : ""}>${inlineHtml(text)}</${tag}>`;
  const head = table.header.map((text, index) => cell("th", text, index)).join("");
  const body = table.rows.map((row) => `<tr>${row.map((text, index) => cell("td", text, index)).join("")}</tr>`).join("");
  return `<div class="md-table"><table><thead><tr>${head}</tr></thead>${body ? `<tbody>${body}</tbody>` : ""}</table></div>`;
}

function withTaskLists(html: string): string {
  return html.replace(/<li>(\s*(?:<p>)?)\[( |x|X)\]\s/g, (_, lead: string, mark: string) =>
    `<li class="task-item">${lead}<input type="checkbox" disabled${mark === " " ? "" : " checked"} aria-label="${mark === " " ? "Not done" : "Done"}"> `);
}

/** Where a file's bytes are, in the files API. */
export function fileUrl(path: string): string {
  return `${activeBackend.url}/files/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Where an HTML file runs as a page. Pages find their own file from this address, which the native apps serve them at too. */
export function pageUrl(path: string): string {
  return `${activeBackend.url}/fs/raw/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function imageUrl(path: string): string {
  return `${activeBackend.url}/fs/image?${new URLSearchParams({ path })}`;
}

/** The workspace path a relative link or image in `file` means, or null for one that leaves Ori. */
export function workspacePath(file: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//") || href.startsWith("#")) return null;
  const target = decodeURIComponent(href.split(/[?#]/)[0] ?? "");
  const segments = target.startsWith("/") ? [] : file.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") segments.pop();
    else if (segment !== "" && segment !== ".") segments.push(segment);
  }
  return segments.join("/");
}

function withImages(html: string, file: string): string {
  return html.replace(/<img src="([^"]*)"/g, (tag, src: string) => {
    const path = workspacePath(file, src.replace(/&amp;/g, "&"));
    return path === null ? tag : `<img src="${escapeHtml(imageUrl(path))}"`;
  });
}

/** Markdown as HTML, without raw HTML, with tables, task lists, and images in the workspace; `file` is the path links are relative to. */
export function renderMarkdown(text: string, file: string): string {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (match) return frontmatterHtml(match[1]!) + renderMarkdown(text.slice(match[0].length), file);
  return withImages(withTaskLists(markdownBlocks(text).map((block) => block.kind === "text" ? micromark(block.text) : tableHtml(block)).join("")), file)
    .split(/(<pre[\s\S]*?<\/pre>|<code>[\s\S]*?<\/code>|<[^>]+>)/)
    .map((part) => {
      if (part.startsWith("<")) return part.replace(/^<a href="(https?:)/, '<a target="_blank" rel="noopener noreferrer" href="$1');
      return parseInlineItemLinks(part)
        .map((piece) => piece.kind === "link"
          ? `<a href="${escapeHtml(addressUrl(piece.path))}" class="md-ori-link" data-ori-path="${escapeHtml(piece.path)}">${escapeHtml(inlineItemLinkLabel(piece.path))}</a>`
          : piece.text)
        .join("");
    })
    .join("");
}
