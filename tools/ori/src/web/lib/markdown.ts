import { micromark } from "micromark";
import { parse as parseYaml } from "yaml";
import { addressUrl } from "../../shared/address";
import { inlineItemLinkLabel, parseInlineItemLinks } from "../../shared/directory";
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

const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Splits a table line on pipes outside code spans; micromark has already rendered its inline text. */
function tableCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let code = false;
  const source = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let index = 0; index < source.length; index++) {
    if (source.startsWith("<code>", index)) code = true;
    if (source.startsWith("</code>", index)) code = false;
    if (source[index] === "\\" && source[index + 1] === "|") {
      cell += "|";
      index++;
    } else if (source[index] === "|" && !code) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += source[index];
    }
  }
  return [...cells, cell.trim()];
}

function tableHtml(lines: string[]): string {
  const aligns = tableCells(lines[1]!).map((cell) => cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : cell.startsWith(":") ? "left" : null);
  const cell = (tag: string, text: string, index: number) => `<${tag}${aligns[index] ? ` style="text-align:${aligns[index]}"` : ""}>${text}</${tag}>`;
  const head = tableCells(lines[0]!).map((text, index) => cell("th", text, index)).join("");
  const body = lines.slice(2).map((line) => `<tr>${aligns.map((_, index) => cell("td", tableCells(line)[index] ?? "", index)).join("")}</tr>`).join("");
  return `<table><thead><tr>${head}</tr></thead>${body ? `<tbody>${body}</tbody>` : ""}</table>`;
}

function withTables(html: string): string {
  return html.replace(/<p>((?:(?!<\/p>)[\s\S])*)<\/p>/g, (paragraph, text: string) => {
    const lines = text.split("\n");
    if (lines.length < 2 || !lines[0]!.includes("|") || !TABLE_DELIMITER.test(lines[1]!)) return paragraph;
    return tableCells(lines[0]!).length === tableCells(lines[1]!).length ? tableHtml(lines) : paragraph;
  });
}

function withTaskLists(html: string): string {
  return html.replace(/<li>(\s*(?:<p>)?)\[( |x|X)\]\s/g, (_, lead: string, mark: string) =>
    `<li class="task-item">${lead}<input type="checkbox" disabled${mark === " " ? "" : " checked"} aria-label="${mark === " " ? "Not done" : "Done"}"> `);
}

export function rawUrl(path: string): string {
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
  return withImages(withTaskLists(withTables(micromark(text))), file)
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
