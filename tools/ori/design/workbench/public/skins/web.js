// Ori web's page drawn from the screen tree: the tree's parts in web's markup and class names, over web's own built CSS (loaded by skin.js).
import { Pass, childrenOf, esc, fieldText, firstOf, icon, label, pageTitle, todoBox } from "./common.js";

const indent = (depth) => `style="--indent-depth:${depth}"`;
const chipClass = { error: "chip error-state", reply: "chip reply", review: "chip review", overdue: "chip overdue", schedule: "chip", blocked: "chip blocked", waiting: "chip blocked", url: "chip url-chip", away: "chip url-chip", agent: "chip agent-link", symlink: "chip symlink-chip", result: "chip query-result" };
const chipIcon = { reply: "reply", blocked: "blocked", waiting: "later", url: "link", away: "link", symlink: "chain", result: "query", agent: "bot" };

function build(input) {
  const phone = input === "touch";
  const map = {
    gutter: (n, p) => `<span class="row-gutter" ${p.stamp(n)} data-no-select>${p.walk(n.children, n)}</span>`,
    "add-control": (n, p) => `<button type="button" class="row-add" ${p.stamp(n)} ${p.act(n.action)} tabindex="-1" title="Add below">${icon("plus", 16)}</button>`,
    "drag-handle": (n, p) => `<button type="button" class="row-handle" ${p.stamp(n)} ${p.act(n.action)} tabindex="-1" title="Drag to move, click for actions">${icon("grip", 16)}</button>`,
    glyph: (n, p, owner) => {
      const v = n.variants ?? {};
      if (v.type === "todo") return `<button type="button" class="glyph todo-box state-${v.state.replace("agent-", "")}${v.state.startsWith("agent-") ? ` agent-${v.state.slice(6)}` : ""}" ${p.stamp(n)} ${p.act(n.action)} tabindex="-1">${todoBox(v.state)}</button>`;
      const name = v.type === "folder" ? "folder" : v.type === "link" || v.type === "symlink" ? "link" : "file";
      return `<button type="button" class="glyph type-icon open-icon" ${p.stamp(n)} ${p.act(n.action)} tabindex="-1">${icon(name, 17)}</button>`;
    },
    label: (n, p, owner) => {
      const v = n.variants ?? {};
      if (v.type === "heading") return `<button type="button" class="glyph heading-marker" tabindex="-1">${"#".repeat(n.level ?? 1)}</button><div class="text-item-text" ${p.stamp(n)}>${esc(n.text)}</div>`;
      if (v.type === "text") return `<div class="text-item-text" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.text) || "&nbsp;"}</div>`;
      const cls = v.type === "todo" ? "item-title todo-title" : "item-title row-title";
      return n.action ? `<button type="button" class="${cls}" ${p.stamp(n)} ${p.act(n.action)}><span>${esc(n.text)}</span></button>` : `<span class="item-title" ${p.stamp(n)}>${esc(n.text)}</span>`;
    },
    fold: (n, p) => `<button type="button" class="glyph disclosure trailing-disclosure open" ${p.stamp(n)} ${p.act(n.action)} tabindex="-1">${icon("chevron", 16)}</button>`,
    disclosure: (n, p, owner) => {
      const row = p.row(owner);
      const labelAt = (owner.children ?? []).findIndex((c) => c.component === "label");
      const leading = labelAt > (owner.children ?? []).indexOf(n);
      return `<button type="button" class="glyph disclosure${leading ? "" : " trailing-disclosure"}${row?.expanded ? " open" : ""}${!leading ? " has-children" : ""}" ${p.stamp(n)} ${p.act(n.action)} tabindex="-1">${icon("chevron", 16)}</button>`;
    },
    chip: (n, p) => {
      const chip = n.chip;
      const body = [chipIcon[chip.kind] && icon(chipIcon[chip.kind], 12), chip.text && (chip.kind === "schedule" || chip.kind === "overdue" || chip.kind === "error" ? esc(chip.text) : `<span class="chip-text">${esc(chip.text)}</span>`)].filter(Boolean).join("");
      return `<span class="${chipClass[chip.kind] ?? "chip"}" ${p.stamp(n)} ${p.act(n.action)}>${body}</span>`;
    },
    "open-control": (n, p) => `<button type="button" class="open-pill" ${p.stamp(n)} ${p.act(n.action)} tabindex="-1">${icon("open", 14)}Open</button>`,
    item: (node, p) => {
      const row = p.row(node);
      const v = node.variants ?? {};
      const parts = node.children ?? [];
      const of = (...c) => parts.filter((x) => c.includes(x.component));
      const labelAt = parts.findIndex((x) => x.component === "label");
      const [disclosure] = of("disclosure");
      const before = parts.filter((x, i) => i < labelAt && (x.component === "glyph" || x.component === "disclosure"));
      const trailing = !disclosure || before.includes(disclosure) ? [] : [disclosure];
      const standing = of("chip").filter((x) => !x.reveal);
      const quiet = of("chip").filter((x) => x.reveal);
      const cur = p.model.ui.cursor === node.key ? " cursor" : "";
      if (v.type === "text" || v.type === "heading") {
        const heading = v.type === "heading" ? ` heading h${Math.min(parts.find((x) => x.component === "label")?.level ?? 1, 3)}` : "";
        return `<div class="row text-item${heading}${cur}" ${p.stamp(node)} ${p.act(node.action)} data-row-key="${esc(node.key)}" ${indent(row?.depth ?? 0)} tabindex="0">${p.walk(parts, node)}</div>`;
      }
      const deferred = row?.todo?.deferred ? " deferred" : "";
      const label = of("label");
      const meta = standing.length ? `<span class="item-meta">${p.walk(standing, node)}</span>` : "";
      let main;
      if (!phone) main = `<div class="item-main item-line desktop-main">${p.walk(label, node)}${standing.length || quiet.length || of("open-control").length ? `<span class="row-end">${quiet.length ? `<span class="row-hover"><span class="quiet-chips">${p.walk(quiet, node)}</span></span>` : ""}${meta}${p.walk(of("open-control"), node)}</span>` : ""}</div>`;
      else if (v.type === "todo") main = `<div class="item-main item-line todo-main"><button type="button" class="todo-open" ${p.act(label[0]?.action)}></button>${p.walk(label, node)}${meta}</div>`;
      // Web nests the label's button in this one through React; an HTML string can't (the parser closes the outer button), so it is a div.
      else main = `<div class="item-main item-line" role="button" ${p.act(label[0]?.action)}>${p.walk(label, node)}${meta}</div>`;
      return `<div class="row item type-${v.type}${deferred}${cur}${phone ? "" : " openable"}" ${p.stamp(node)} ${p.act(node.action)} data-row-key="${esc(node.key)}" ${indent(row?.depth ?? 0)} tabindex="0">${p.walk(of("gutter"), node)}${p.walk(before, node)}${main}${p.walk(trailing, node)}</div>`;
    },
    "group-heading": (n, p) => `<button type="button" class="group-label" ${p.stamp(n)} ${p.act(n.action)} aria-expanded="${!n.collapsed}"><span class="fold">${icon("chevron", 14)}</span>${esc(n.label || "(none)")}<span class="count">${n.count ?? ""}</span></button>`,
    "filtered-row": (n, p) => `<button type="button" class="row filtered-row" ${p.stamp(n)} ${p.act(n.action)}><span class="glyph"></span>${n.revealed ? "Hide" : "Show"} ${n.count} filtered</button>`,
    "ghost-row": (n, p) => `<button type="button" class="row ghost-row" ${p.stamp(n)} ${p.act(n.action)}><span class="glyph">${icon("plus", 16)}</span>${esc(n.label ?? "Add")}</button>`,
    preview: (n, p) => `<div class="row preview-row" ${p.stamp(n)}><span class="preview-line-number">${n.count ?? ""}</span><code>${esc(n.line || " ")}</code></div>`,
    comments: (n, p) => `<section class="comments" ${p.stamp(n)}><h2>Comments</h2></section>`,
  };

  function field(n, p, item) {
    const name = n.variants?.name;
    return `<div class="property todo-property" ${p.stamp(n)} ${p.act(n.action)} tabindex="0"><span class="row-gutter" data-no-select>${p.walk(firstOf(n, "gutter") ? firstOf(n, "gutter").children : [], n)}</span><dt>${esc(label(name))}</dt><dd><button type="button" tabindex="-1">${esc(fieldText(item, name))}</button></dd></div>`;
  }

  return function render(model) {
    const p = new Pass(model, input, map);
    const { screens, item, ui } = model;
    const tree = screens[input];
    if (!tree) return { html: "", acts: [] };
    const kids = tree.children ?? [];
    const drawer = kids.find((c) => c.component === "metadata-drawer");
    const glyph = kids.find((c) => c.component === "glyph");
    const fields = kids.filter((c) => c.component === "field");
    const open = drawer?.variants?.state === "open";
    const title = pageTitle(item, ui.path);
    const crumbs = ui.path === "" ? "my" : ["my", ...ui.path.split("/")].map((s, i, all) => `<span ${i === all.length - 1 ? 'class="current"' : ""}>${esc(s)}</span>`).join('<span class="sep">/</span>');
    const trail = ["my", ...ui.path.split("/").filter(Boolean)].slice(0, -1);
    const toolbar = phone
      ? `<header class="topbar phone-topbar"><nav class="phone-location"><div class="phone-pathline"><button type="button" class="icon-button phone-sidebar">${icon("sidebar", 20)}</button><button type="button" class="phone-trail" ${ui.history.length ? "data-back" : ""}>${trail.map((s, i) => `${i ? '<span class="phone-trail-separator">/</span>' : ""}<span class="phone-trail-level">${esc(s)}</span>`).join("")}</button></div><div class="phone-titleline"><span class="phone-path">${glyph ? `<button type="button" class="glyph todo-box state-${glyph.variants.state}" ${p.stamp(glyph)} ${p.act(glyph.action)}>${todoBox(glyph.variants.state)}</button>` : ""}<button type="button" class="phone-path-name"><span class="phone-path-current">${esc(title)}</span></button></span>${glyph ? `<button type="button" class="icon-button">${icon("info", 22)}</button>` : ""}</div></nav></header>`
      : `<div class="wb-top"><span class="crumbs">${crumbs}</span></div>`;
    const header = `<header class="page-header"><div class="page-title-row" ${p.stamp(tree)}>${phone ? "" : glyph ? `<button type="button" class="glyph todo-box state-${glyph.variants.state}" ${p.stamp(glyph)} ${p.act(glyph.action)}>${todoBox(glyph.variants.state)}</button>` : ""}${phone ? "" : `<h1 class="page-title">${esc(title)}</h1>`}</div>${open && fields.length ? `<dl class="properties">${fields.map((f) => field(f, p, item)).join("")}</dl>` : ""}${drawer ? `<button type="button" class="drawer-seam${open ? " open" : ""}" ${p.stamp(drawer)} ${p.act(drawer.action)}><span class="drawer-seam-line"></span>${icon("chevron", 14)}</button>` : ""}</header>`;
    const contents = kids.find((c) => c.component === "contents");
    const menu = ui.menu && ui.menu.from === (phone ? "web-phone" : "web-desktop") ? `<div class="wb-menu" data-menu>${ui.menu.commands.map((c) => `<button type="button" ${p.act({ kind: "command", id: c.id, label: c.label, verb: "menu" })}>${esc(c.label)}</button>`).join("")}</div>` : "";
    const html = `<div class="wb-web ${phone ? "wb-phone" : "wb-desktop"}">${toolbar}<div class="wb-scroll" data-scroll="main"><main class="page"><article class="item-page">${header}<div class="entry-list-host"><div class="entry-list layout-document" ${p.stamp(contents ?? { component: "contents" })}>${p.walk(contents?.children, contents)}</div></div></article></main></div>${menu}${ui.toast ? `<div class="toast">${esc(ui.toast)}</div>` : ""}</div>`;
    return { html, acts: p.acts };
  };
}

const css = `
html,body{margin:0;height:100%;overflow:hidden}
.wb-web{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--bg,#fff);color:var(--text,#2f2e2b);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
.wb-top{flex:none;height:40px;display:flex;align-items:center;gap:8px;padding:0 14px;border-bottom:1px solid var(--border,#e6e4df);color:var(--muted,#8b8984);font-size:13px}
.wb-top .current{color:var(--text,#2f2e2b)} .wb-top .sep{margin:0 6px;opacity:.5}
.wb-phone .wb-top{height:48px;padding-top:0;justify-content:center;position:relative}.wb-back{position:absolute;left:8px;border:0;background:none;color:var(--accent,#2e7dd7);padding:6px}.wb-title{font-weight:600;color:var(--text,#2f2e2b)}
.wb-scroll{flex:1;overflow:auto}
.wb-menu{position:fixed;left:50%;top:40%;transform:translateX(-50%);min-width:200px;background:var(--card,#fff);border:1px solid var(--border,#e6e4df);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:6px;display:flex;flex-direction:column;z-index:50}
.wb-menu button{text-align:left;border:0;background:none;padding:6px 10px;border-radius:6px;font:inherit;color:inherit}.wb-menu button:hover{background:rgba(127,127,127,.12)}
.toast{position:fixed;left:50%;bottom:30px;transform:translateX(-50%);background:rgba(30,30,30,.9);color:#fff;padding:8px 14px;border-radius:16px;font-size:13px;z-index:60}
.row.cursor{background:var(--cursor-band,rgba(46,125,215,.09))}
`;
export const web = (id, name, input, width, height) => ({ id, name, input, width, height, webCss: true, css, render: build(input) });
