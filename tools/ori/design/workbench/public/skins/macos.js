// The macOS app's page region drawn from the screen tree: the sizes, colours and row layout of `src/desktop/src/look.rs` and `view.rs`, in HTML and CSS.
import { Pass, esc, fieldText, firstOf, icon, label, pageTitle, todoBox } from "./common.js";

const chipText = { error: "danger", overdue: "danger", reply: "accent", review: "accent" };

const map = {
  gutter: (n, p) => `<span class="gutter" ${p.stamp(n)}>${p.walk(n.children, n)}</span>`,
  "add-control": (n, p) => `<button class="mini" ${p.stamp(n)} ${p.act(n.action)}>${icon("plus", 14)}</button>`,
  "drag-handle": (n, p) => `<button class="mini" ${p.stamp(n)} ${p.act(n.action)}>${icon("grip", 14)}</button>`,
  disclosure: (n, p, owner) => `<button class="disc${p.row(owner)?.expanded ? " open" : ""}" ${p.stamp(n)} ${p.act(n.action)}>${icon("chevron", 14)}</button>`,
  fold: (n, p) => `<button class="disc open" ${p.stamp(n)} ${p.act(n.action)}>${icon("chevron", 14)}</button>`,
  glyph: (n, p) => {
    const v = n.variants ?? {};
    if (v.type === "todo") return `<button class="glyph" ${p.stamp(n)} ${p.act(n.action)}>${todoBox(v.state, 18)}</button>`;
    return `<button class="glyph faint" ${p.stamp(n)} ${p.act(n.action)}>${icon(v.type === "folder" ? "folder" : v.type === "symlink" || v.type === "link" ? "link" : "file", 16)}</button>`;
  },
  label: (n, p) => {
    const v = n.variants ?? {};
    if (v.type === "heading") return `<span class="hmark">${"#".repeat(n.level ?? 1)}</span><span class="label h${Math.min(n.level ?? 1, 3)}" ${p.stamp(n)}>${esc(n.text)}</span>`;
    return `<span class="label ${v.type}" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.text) || "&nbsp;"}</span>`;
  },
  chip: (n, p) => `<span class="chip ${chipText[n.chip.kind] ?? ""}" ${p.stamp(n)} ${p.act(n.action)}>${n.chip.kind === "agent" ? icon("bot", 12) : n.chip.kind === "symlink" ? icon("chain", 12) : ""}${esc(n.chip.text)}</span>`,
  "open-control": (n, p) => `<button class="open" ${p.stamp(n)} ${p.act(n.action)}>${icon("open", 12)} Open</button>`,
  item: (node, p) => {
    const row = p.row(node);
    const parts = node.children ?? [];
    const lead = parts.filter((x) => ["gutter", "disclosure"].includes(x.component));
    const gutter = lead.find((x) => x.component === "gutter");
    const disc = lead.find((x) => x.component === "disclosure");
    const rest = parts.filter((x) => !["gutter", "disclosure"].includes(x.component));
    const cur = p.model.ui.cursor === node.key ? " cursor" : "";
    return `<div class="row${cur}" ${p.stamp(node)} ${p.act(node.action)} data-row-key="${esc(node.key)}" style="--d:${row?.depth ?? 0}"><span class="lead">${p.walk(gutter ? [gutter] : [], node)}<span class="disc-slot">${p.walk(disc ? [disc] : [], node)}</span></span>${p.walk(rest, node)}</div>`;
  },
  "group-heading": (n, p) => `<button class="group" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.label || "(none)")} <span class="count">${n.count ?? ""}</span></button>`,
  "filtered-row": (n, p) => `<button class="filtered" ${p.stamp(n)} ${p.act(n.action)}>${n.revealed ? "Hide" : "Show"} ${n.count} filtered</button>`,
  "ghost-row": (n, p) => `<button class="filtered" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.label ?? "Add")}</button>`,
  preview: (n, p) => `<div class="preview" ${p.stamp(n)}><span class="num">${n.count ?? ""}</span><code>${esc(n.line || " ")}</code></div>`,
  comments: (n, p) => `<div class="section" ${p.stamp(n)}>Comments</div>`,
};

function render(model) {
  const p = new Pass(model, "pointer", map);
  const { ui, item, screens } = model;
  const tree = screens.pointer;
  if (!tree) return { html: "", acts: [] };
  const kids = tree.children ?? [];
  const drawer = kids.find((c) => c.component === "metadata-drawer");
  const glyph = kids.find((c) => c.component === "glyph");
  const fields = kids.filter((c) => c.component === "field");
  const open = drawer?.variants?.state === "open";
  const title = pageTitle(item, ui.path);
  const crumbs = ["my", ...ui.path.split("/").filter(Boolean)].map((s, i, all) => `<span${i === all.length - 1 ? ' class="now"' : ""}>${esc(s)}</span>`).join('<span class="sep">/</span>');
  const contents = kids.find((c) => c.component === "contents");
  const fieldRows = fields.map((f) => `<div class="field" ${p.stamp(f)} ${p.act(f.action)}><span class="fl">${esc(label(f.variants?.name))}</span><span>${esc(fieldText(item, f.variants?.name))}</span></div>`).join("");
  const menu = ui.menu && ui.menu.from === "macos" ? `<div class="menu" data-menu>${ui.menu.commands.map((c) => `<button ${p.act({ kind: "command", id: c.id, label: c.label, verb: "menu" })}>${esc(c.label)}</button>`).join("")}</div>` : "";
  const html = `<div class="win">
  <aside class="side"><div class="side-top"><span>${icon("sidebar", 16)}</span></div><div class="s-item">Search<kbd>⌘F</kbd></div><div class="s-item">New item</div><div class="s-head">Favourites</div>
    <button class="s-item${ui.path === "areas/home" ? " current" : ""}" data-goto="areas/home">${icon("folder", 14)} home</button><button class="s-item${ui.path === "views/today" ? " current" : ""}" data-goto="views/today">${icon("folder", 14)} Today</button><div class="grow"></div><div class="s-item dim">Trash</div><div class="s-item dim">Settings</div></aside>
  <section class="main"><div class="strip"><span class="tab">${esc(title)} <span class="x">×</span></span><span class="plus">+</span></div>
    <div class="bar"><span class="crumbs">${crumbs}</span><span class="more">•••</span></div>
    <div class="scroll" data-scroll="main"><div class="col">
      <div class="title-row" ${p.stamp(tree)}>${glyph ? `<button class="glyph big" ${p.stamp(glyph)} ${p.act(glyph.action)}>${todoBox(glyph.variants.state, 22)}</button>` : ""}<h1>${esc(title)}</h1></div>
      ${open ? `<div class="fields">${fieldRows}</div>` : ""}
      ${drawer ? `<button class="seam${open ? " open" : ""}" ${p.stamp(drawer)} ${p.act(drawer.action)}>${icon("chevron", 12)}</button>` : ""}
      <div class="contents" ${p.stamp(contents ?? { component: "contents" })}>${p.walk(contents?.children, contents)}</div>
    </div></div></section>${menu}${ui.toast ? `<div class="toast">${esc(ui.toast)}</div>` : ""}</div>`;
  return { html, acts: p.acts };
}

const css = `
:root{--bg:#fff;--sidebar:#f7f6f3;--text:#2f2e2b;--sec:#8b8984;--faint:#b9b7b1;--border:#e6e4df;--accent:#2e7dd7;--danger:#d1453b;--hover:#f5f5f4;--band:#ecf3fb;--current:#e5e4e1;--agent:#4f8a5b;--box-bg:#fff}
*{box-sizing:border-box}:root{--d:0}html,body{margin:0;height:100%;overflow:hidden;font:14px/21px -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;color:var(--text);background:var(--bg);-webkit-font-smoothing:antialiased}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:default;text-align:left}
.win{position:absolute;inset:0;display:flex}.side{width:208px;flex:none;background:var(--sidebar);display:flex;flex-direction:column;padding:8px;gap:1px;border-right:1px solid var(--border)}
.side-top{height:34px;display:flex;justify-content:flex-end;align-items:center;padding-right:6px;color:var(--sec)}
.s-item{display:flex;align-items:center;gap:8px;height:28px;padding:0 10px;border-radius:6px;color:var(--text);font-size:13.5px}.s-item kbd{margin-left:auto;font:11px/1 inherit;color:var(--faint)}.s-item.current{background:var(--current)}.s-item.dim{color:var(--sec)}
.s-head{font-size:12px;font-weight:500;color:var(--sec);padding:14px 10px 4px}.grow{flex:1}
.main{flex:1;min-width:0;display:flex;flex-direction:column}.strip{height:34px;display:flex;align-items:center;gap:8px;padding:0 10px;background:var(--sidebar)}
.tab{border:1.5px solid var(--accent);border-radius:7px;padding:0 8px;font-size:13px;line-height:22px;background:var(--bg)}.tab .x{color:var(--sec);margin-left:6px}.plus{color:var(--sec)}
.bar{height:40px;display:flex;align-items:center;justify-content:space-between;padding:0 16px;color:var(--sec);font-size:13px}.crumbs .now{color:var(--text)}.sep{margin:0 7px;opacity:.5}
.scroll{flex:1;overflow:auto}.col{width:720px;max-width:100%;margin:0 auto;padding:6px 0 80px;position:relative}
.title-row{display:flex;align-items:center;gap:10px;padding:14px 64px 10px}h1{margin:0;font-size:24px;line-height:32px;font-weight:700}
.fields{padding:0 64px 6px}.field{display:flex;height:27px;align-items:center}.fl{width:104px;color:var(--sec);font-size:13px}
.seam{display:block;margin:0 64px;color:var(--faint);transition:transform .1s}.seam.open{transform:rotate(90deg);transform-origin:0 50%;margin-left:70px}
.row{display:flex;align-items:center;height:27px;position:relative;padding-left:calc(var(--d)*22px);border-radius:4px}.row:hover{background:var(--hover)}.row.cursor{background:var(--band)}
.lead{width:64px;flex:none;display:flex;align-items:center;justify-content:flex-end}.gutter{display:flex;opacity:0}.row:hover .gutter,.row.cursor .gutter{opacity:1}.mini{width:20px;height:20px;display:grid;place-items:center;color:var(--faint)}
.disc-slot{width:24px;display:grid;place-items:center}.disc{width:22px;height:22px;display:grid;place-items:center;color:var(--faint);transition:transform .1s;opacity:0}.row:hover .disc,.row.cursor .disc,.disc.open{opacity:1}.disc.open{transform:rotate(90deg)}
.glyph{width:22px;height:22px;display:grid;place-items:center;margin-right:6px;flex:none}.glyph.faint{color:var(--faint)}.glyph.big{margin:0}
.label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label.folder{font-weight:550}.hmark{color:var(--faint);margin-right:8px;font-size:13px}.label.h1{font-size:19px;font-weight:650;line-height:24px}.label.h2{font-size:16.5px;font-weight:650}.label.h3{font-size:15px;font-weight:650}
.row:has(.label.h1){height:36px}.row:has(.label.h2){height:30px}
.chip{margin-left:6px;font-size:11.5px;line-height:18px;padding:0 6px;border-radius:5px;background:rgba(127,127,127,.1);color:var(--sec);display:inline-flex;gap:3px;align-items:center;white-space:nowrap}.chip.danger{color:var(--danger);background:rgba(209,69,59,.1)}.chip.accent{color:var(--accent);background:rgba(46,125,215,.1)}
.row [data-reveal="hover"]{display:none}.row:hover [data-reveal="hover"],.row.cursor [data-reveal="hover"]{display:inline-flex}
.open{margin-left:auto;color:var(--faint);font-size:12px;display:none;align-items:center;gap:3px;padding-right:8px}.row:hover .open,.row.cursor .open{display:inline-flex}
.group{display:flex;gap:6px;font-weight:600;padding:12px 0 2px 64px}.count{color:var(--sec);font-weight:400}.filtered{padding-left:98px;color:var(--sec);font-size:13px;height:27px}
.preview{display:flex;gap:10px;padding-left:98px;font:12px/20px ui-monospace,"SF Mono",Menlo,monospace;color:var(--sec)}.num{width:16px;text-align:right;color:var(--faint)}
.menu{position:fixed;left:50%;top:38%;transform:translateX(-50%);min-width:220px;background:#fff;border:1px solid var(--border);border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.2);padding:4px;display:flex;flex-direction:column;z-index:50}.menu button{padding:3px 10px;border-radius:5px;font-size:13px}.menu button:hover{background:var(--accent);color:#fff}
.toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:#2f2e2b;color:#fff;padding:7px 14px;border-radius:8px;font-size:13px;z-index:60}
.spin{animation:s .9s linear infinite;transform-origin:10px 10px}@keyframes s{to{transform:rotate(360deg)}}
`;
export default { id: "macos", name: "macOS app", input: "pointer", width: 1100, height: 720, css, render };
