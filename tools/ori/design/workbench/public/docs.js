// The behavior docs (design/behavior): a small Markdown renderer and an index of contracts, glossary terms and platform-adaptation rows.
const ID = /\b((?:J-)?[A-Z]{2,4}-R?\d+[a-z]?)\b/g;
const ID_AT_START = /^((?:J-)?[A-Z]{2,4}-R?\d+[a-z]?)\b/;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const plain = (s) => s.replace(/\*\*|`|_(?=\S)|(?<=\S)_/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

function resolvePath(from, href) {
  const parts = from.split("/").slice(0, -1);
  for (const part of href.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** Splits a doc into blocks, each with the line it starts on: headings, paragraphs, list items, table rows, code. */
export function blocks(content) {
  const lines = content.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const start = i;
      const body = [];
      while (++i < lines.length && !lines[i].startsWith("```")) body.push(lines[i]);
      out.push({ kind: "code", line: start, text: body.join("\n") });
    } else if (/^#{1,6} /.test(line)) out.push({ kind: "heading", line: i, level: line.match(/^#+/)[0].length, text: line.replace(/^#+ /, "") });
    else if (line.startsWith("|")) {
      const start = i;
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) rows.push({ line: i, cells: lines[i].replace(/^\||\|\s*$/g, "").split(/(?<!\\)\|/).map((c) => c.trim()) });
      i--;
      out.push({ kind: "table", line: start, rows: rows.filter((r) => !r.cells.every((c) => /^:?-+:?$/.test(c))) });
    } else if (/^\s*([-*]|\d+\.) /.test(line)) out.push({ kind: "item", line: i, ordered: /^\s*\d+\./.test(line), depth: line.match(/^\s*/)[0].length >> 1, text: line.replace(/^\s*([-*]|\d+\.) /, "") });
    else if (line.trim()) {
      const start = i;
      const text = [line];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(#{1,6} |\||```|\s*([-*]|\d+\.) )/.test(lines[i + 1])) text.push(lines[++i]);
      out.push({ kind: "para", line: start, text: text.join(" ") });
    }
  }
  return out;
}

/** Everything the panel and the inspector look up: contract definitions, glossary terms, PA rows, and every block as searchable text. */
export function buildIndex(files) {
  const contracts = new Map();
  const terms = new Map();
  const pa = new Map();
  const passages = [];
  for (const { path, content } of files) {
    for (const block of blocks(content)) {
      const decision = block.kind === "heading" && path.startsWith("decisions/") ? block.text.match(ID_AT_START)?.[1] : null;
      if (decision) contracts.set(decision, { id: decision, title: block.text.slice(decision.length + 1), path, line: block.line, text: plain(block.text) });
      if (block.kind === "para" || block.kind === "item") {
        const m = block.text.match(/^\*\*((?:J-)?[A-Z]{2,4}-R?\d+[a-z]?) ([^*]+?)\.?\*\*/);
        if (m) contracts.set(m[1], { id: m[1], title: m[2], path, line: block.line, text: plain(block.text) });
        passages.push({ path, line: block.line, text: plain(block.text), defines: m?.[1] ?? null });
      }
      if (block.kind === "table") {
        const header = block.rows[0]?.cells ?? [];
        for (const row of block.rows.slice(1)) {
          const first = row.cells[0] ?? "";
          const id = first.match(ID_AT_START)?.[1];
          const text = plain(row.cells.join(" · "));
          if (id && first === id) contracts.set(id, { id, title: plain(row.cells[1] ?? ""), path, line: row.line, text });
          if (header[0] === "Term" && path === "glossary.md") terms.set(first.toLowerCase(), { term: first, meaning: row.cells[1], path, line: row.line });
          if (header[0] === "ID" && path === "platform-adaptations.md" && id) pa.set(id, { id, contracts: row.cells[1].match(ID) ?? [], difference: row.cells[2], reason: row.cells[3], path, line: row.line });
          passages.push({ path, line: row.line, text, defines: id && first === id ? id : null });
        }
      }
    }
  }
  return { files: new Map(files.map((f) => [f.path, f.content])), contracts, terms, pa, passages };
}

function inline(text, path, index) {
  const slots = [];
  const hold = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, (_, code) => hold(`<code>${code}</code>`));
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const inner = inline(label.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"), path, index);
    if (/^https?:/.test(href)) return hold(`<a href="${href}" target="_blank" rel="noreferrer">${inner}</a>`);
    const [file, anchor] = href.split("#");
    const target = file ? resolvePath(path, file) : path;
    if (index.files.has(target)) return hold(`<a href="#" data-doc="${esc(target)}" data-anchor="${esc(anchor ?? "")}">${inner}</a>`);
    return hold(`<span class="doc-missing" title="${esc(target)} is not in design/behavior">${inner}</span>`);
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])_([^_]+)_(?=[\s.,;:)]|$)/g, "$1<em>$2</em>").replace(/(^|[\s(])\*([^*]+)\*(?=[\s.,;:)]|$)/g, "$1<em>$2</em>");
  s = s.replace(ID, (id) => index.contracts.has(id) ? `<a href="#" class="cid" data-contract="${id}">${id}</a>` : `<span class="cid-missing" title="Not defined in design/behavior">${id}</span>`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[Number(n)]);
}

/** HTML for one doc; every block carries data-line, contract definitions carry id="c-ID", glossary rows id="t-term". */
export function renderDoc(path, content, index) {
  let html = "";
  let list = null;
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const block of blocks(content)) {
    if (block.kind !== "item") close();
    if (block.kind === "heading") html += `<h${block.level} id="${block.text.match(ID_AT_START) ? `c-${block.text.match(ID_AT_START)[1]}` : `h-${slug(block.text)}`}" data-line="${block.line}">${inline(block.text, path, index)}</h${block.level}>`;
    else if (block.kind === "code") html += `<pre data-line="${block.line}"><code>${esc(block.text)}</code></pre>`;
    else if (block.kind === "para") {
      const id = block.text.match(/^\*\*((?:J-)?[A-Z]{2,4}-R?\d+[a-z]?) /)?.[1];
      html += `<p data-line="${block.line}"${id ? ` id="c-${id}" class="contract"` : ""}>${inline(block.text, path, index)}</p>`;
    } else if (block.kind === "item") {
      const tag = block.ordered ? "ol" : "ul";
      if (list !== tag) { close(); html += `<${tag}>`; list = tag; }
      const id = block.text.match(/^\*\*((?:J-)?[A-Z]{2,4}-R?\d+[a-z]?) /)?.[1];
      html += `<li data-line="${block.line}"${id ? ` id="c-${id}" class="contract"` : ""} style="margin-left:${block.depth * 18}px">${inline(block.text, path, index)}</li>`;
    } else if (block.kind === "table") {
      const [head, ...rows] = block.rows;
      html += `<div class="table-wrap"><table><thead><tr>${head.cells.map((c) => `<th>${inline(c, path, index)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => {
        const first = r.cells[0] ?? "";
        const id = first.match(ID_AT_START)?.[1] === first ? first : null;
        const anchor = id ? `c-${id}` : head.cells[0] === "Term" ? `t-${slug(first)}` : "";
        return `<tr data-line="${r.line}"${anchor ? ` id="${anchor}"` : ""}>${r.cells.map((c) => `<td>${inline(c, path, index)}</td>`).join("")}</tr>`;
      }).join("")}</tbody></table></div>`;
    }
  }
  close();
  return html;
}

export const renderInline = (text, index) => inline(text, "glossary.md", index);

/** The passages that govern or mention a component: definitions of its mapped contracts first, then any passage naming the term or citing one of those IDs. */
export function relatedPassages(component, index) {
  const ids = new Set(component.contracts ?? []);
  const words = [component.term, ...(component.aliases ?? [])].filter(Boolean).map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`, "i"));
  const governs = [];
  const mentions = [];
  for (const p of index.passages) {
    if (p.defines && ids.has(p.defines)) governs.push(p);
    else if (words.some((w) => w.test(p.text)) || [...ids].some((id) => p.text.includes(id))) mentions.push(p);
  }
  return { governs, mentions };
}

/** A PA row's difference split into what applies to each side: web desktop for desktop, web phone (touch) for iOS. */
export function paSides(row) {
  const text = row.difference.replace(/ Why: .*$/, "").replace(/\.$/, "");
  const subject = "(?:the TUI|web desktop|web phone|the web|desktop|phone|touch)\\b";
  const clauses = text.split(new RegExp(`(?:,? while |; |,? and (?=${subject})|, (?=${subject}))`, "i")).map((c) => c.trim()).filter(Boolean);
  const pick = (re) => clauses.filter((c) => re.test(c)).map((c) => c[0].toUpperCase() + c.slice(1)).join("; ");
  return {
    desktop: pick(/^(web desktop|the web|desktop)\b/i) || text,
    ios: pick(/^(web phone|the web|phone|touch)\b/i) || text,
    why: row.difference.match(/Why: (.*)$/)?.[1] ?? "",
  };
}
