// The iOS app's page region drawn from the touch screen tree, in the look of the simulator references (`ref/ios/`): 44 pt rows, large glass buttons, chevrons at the right.
import { Pass, esc, fieldText, icon, label, pageTitle, todoBox } from "./common.js";

const map = {
  disclosure: (n, p, owner) => `<button class="chev${p.row(owner)?.expanded ? " open" : ""}" ${p.stamp(n)} ${p.act(n.action)}>${icon("chevron", 18)}</button>`,
  fold: (n, p) => `<button class="chev open" ${p.stamp(n)} ${p.act(n.action)}>${icon("chevron", 18)}</button>`,
  glyph: (n, p) => {
    const v = n.variants ?? {};
    if (v.type === "todo") return `<button class="glyph" ${p.stamp(n)} ${p.act(n.action)}>${todoBox(v.state, 26)}</button>`;
    const kind = v.type === "folder" ? "folder" : v.type === "link" || v.type === "symlink" ? "link" : "file";
    return `<span class="glyph ${kind}" ${p.stamp(n)}>${icon(kind, 24)}</span>`;
  },
  label: (n, p, owner) => {
    const v = n.variants ?? {};
    if (v.type === "heading") return `<span class="label heading" ${p.stamp(n)}>${esc(n.text)}</span>`;
    return `<span class="label ${v.type}" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.text) || "&nbsp;"}</span>`;
  },
  chip: (n, p) => `<span class="ichip ${n.chip.kind}" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.chip.text)}</span>`,
  item: (node, p) => {
    const row = p.row(node);
    const v = node.variants ?? {};
    const cur = p.model.ui.cursor === node.key ? " cursor" : "";
    const done = ["done", "closed"].includes(row?.todo?.display) || row?.todo?.deferred ? " dim" : "";
    return `<div class="row ${v.type}${cur}${done}" ${p.stamp(node)} ${p.act(node.action)} data-row-key="${esc(node.key)}" style="--d:${row?.depth ?? 0}">${p.walk(node.children, node)}</div>`;
  },
  "group-heading": (n, p) => `<button class="row group" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.label || "(none)")}<span class="count">${n.count ?? ""}</span></button>`,
  "filtered-row": (n, p) => `<button class="row filtered" ${p.stamp(n)} ${p.act(n.action)}>${n.revealed ? "Hide" : "Show"} ${n.count} filtered</button>`,
  "ghost-row": (n, p) => `<button class="row filtered" ${p.stamp(n)} ${p.act(n.action)}>${esc(n.label ?? "Add")}</button>`,
  preview: (n, p) => `<div class="row file-line" ${p.stamp(n)}><span class="num">${n.count ?? ""}</span><code>${esc(n.line || " ")}</code></div>`,
  comments: (n, p) => `<div class="section-head" ${p.stamp(n)}>Comments</div>`,
};

function render(model) {
  const p = new Pass(model, "touch", map);
  const { ui, item, screens } = model;
  const tree = screens.touch;
  if (!tree) return { html: "", acts: [] };
  const kids = tree.children ?? [];
  const drawer = kids.find((c) => c.component === "metadata-drawer");
  const fields = kids.filter((c) => c.component === "field");
  const glyph = kids.find((c) => c.component === "glyph");
  const contents = kids.find((c) => c.component === "contents");
  const title = pageTitle(item, ui.path);
  const route = ["my", ...ui.path.split("/").filter(Boolean).slice(0, -1)].join(" › ");
  const open = drawer?.variants?.state === "open";
  const sheet = open && fields.length ? `<div class="details">${fields.map((f) => `<div class="drow" ${p.stamp(f)}><span>${esc(label(f.variants?.name))}</span><span class="hint">${esc(fieldText(item, f.variants?.name))}</span></div>`).join("")}</div>` : "";
  const menu = ui.menu && ui.menu.from === "ios" ? `<div class="dim-layer" data-menu></div><div class="cmenu" data-menu>${ui.menu.commands.slice(0, 9).map((c) => `<button class="mitem" ${p.act({ kind: "command", id: c.id, label: c.label, verb: "menu" })}>${esc(c.label)}</button>`).join("")}</div>` : "";
  const html = `<div class="ios">
  <div class="status"><span>9:41</span><span class="icons">▂▄▆ ◔ ▭</span></div>
  <div class="nav">${ui.history.length ? `<button class="glass" data-back>${icon("back", 22)}</button>` : `<span class="glass-space"></span>`}
    <div class="titles"><div class="title">${glyph ? `<span class="tbox" ${p.stamp(glyph)} ${p.act(glyph.action)}>${todoBox(glyph.variants.state, 22)}</span>` : ""}${esc(title)}</div><div class="route">${esc(route)}</div></div>
    <div class="glass pair"><button ${drawer ? p.act(drawer.action) : ""} ${drawer ? p.stamp(drawer) : ""}>${icon("info", 22)}</button><button>${icon("more", 22)}</button></div></div>
  <div class="list" data-scroll="main">${sheet}<div class="contents" ${p.stamp(contents ?? { component: "contents" })}>${p.walk(contents?.children, contents)}</div></div>
  <button class="fab">${icon("plus", 24)}</button>${menu}${ui.toast ? `<div class="toast">${esc(ui.toast)}</div>` : ""}</div>`;
  return { html, acts: p.acts };
}

const css = `
*{box-sizing:border-box}:root{--d:0}html,body{margin:0;height:100%;overflow:hidden;background:#fff}
body{font:17px/1.25 -apple-system,"SF Pro Text",system-ui,"Segoe UI",sans-serif;color:#000;-webkit-font-smoothing:antialiased;user-select:none}
button{font:inherit;color:inherit;background:none;border:0;padding:0;text-align:left}
.ios{position:absolute;inset:0;overflow:hidden;--box-bg:#fff;--accent:#007aff;--agent:#34c759}
.status{height:54px;display:flex;align-items:flex-end;justify-content:space-between;padding:0 30px 6px 52px;font-weight:600;font-size:16px}.status .icons{font-size:11px;letter-spacing:1px}
.nav{height:60px;display:flex;align-items:center;padding:0 16px;gap:10px}
.glass{width:44px;height:44px;border-radius:22px;display:grid;place-items:center;background:rgba(255,255,255,.8);box-shadow:0 1px 8px rgba(0,0,0,.10),inset 0 0 0 .5px rgba(0,0,0,.06);flex:none}.glass-space{width:6px}.glass.pair{width:auto;display:flex;padding:0 4px}.glass.pair button{width:42px;height:44px;display:grid;place-items:center}
.titles{flex:1;min-width:0}.title{font-weight:700;font-size:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:8px}.route{font-size:11px;color:#8a8a8e}.tbox{display:grid}
.list{position:absolute;top:114px;bottom:0;left:0;right:0;overflow-y:auto;padding-bottom:120px}
.row{display:flex;align-items:center;min-height:44px;padding-left:calc(20px + var(--d)*28px);padding-right:16px;background:#fff;width:100%}.row.cursor{background:#f1f1f3}
.glyph{width:28px;height:28px;display:grid;place-items:center;margin-right:10px;flex:none;margin-left:-3px}.glyph.folder,.glyph.link{color:#1a8cff}.glyph.file{color:#8a8a8e}
.label{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label.text{white-space:normal;padding:6px 0}.label.heading{font-size:20px;font-weight:700;padding-top:6px}
.row.dim .label,.row.dim .glyph{color:#b3b3b8}.row.heading,.row.text{min-height:36px}
.chev{width:28px;height:44px;display:grid;place-items:center;color:#c4c4c7;flex:none;margin-right:-6px;margin-left:auto}.chev svg{transition:transform .15s}.chev.open svg{transform:rotate(90deg)}
.ichip{flex:none;font-size:13px;padding:1px 7px;border-radius:6px;background:rgba(118,118,128,.12);color:#007aff;margin-left:6px}.ichip.overdue,.ichip.error{color:#ff3b30}
.group{font-weight:600;padding-top:6px}.count{color:#8a8a8e;font-weight:400;margin-left:6px}.filtered{color:#8a8a8e;font-size:15px;min-height:36px}
.file-line{min-height:22px;gap:10px;font:12px ui-monospace,"SF Mono",Menlo,monospace;color:#6e6e73}.num{color:#b0b0b5;width:16px;text-align:right}
.section-head{font-size:15px;font-weight:600;color:#8a8a8e;padding:14px 20px 4px}
.details{margin:6px 16px 10px;background:#f2f2f7;border-radius:12px}.drow{display:flex;justify-content:space-between;padding:10px 16px;border-bottom:.5px solid rgba(60,60,67,.18)}.drow:last-child{border:0}.hint{color:rgba(60,60,67,.6)}
.fab{position:absolute;right:30px;bottom:30px;width:50px;height:50px;border-radius:25px;display:grid;place-items:center;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.18)}
.dim-layer{position:absolute;inset:0;background:rgba(120,120,128,.45);backdrop-filter:blur(6px);z-index:20}
.cmenu{position:absolute;left:30px;top:200px;width:250px;border-radius:30px;background:rgba(246,246,248,.96);box-shadow:0 10px 40px rgba(0,0,0,.18);z-index:21;padding:10px 0;display:flex;flex-direction:column}.mitem{padding:10px 26px}
.toast{position:absolute;left:50%;transform:translateX(-50%);bottom:100px;background:rgba(30,30,30,.9);color:#fff;padding:9px 16px;border-radius:18px;font-size:14px;z-index:40;white-space:nowrap}
.spin{animation:s .9s linear infinite;transform-origin:10px 10px}@keyframes s{to{transform:rotate(360deg)}}
`;
export default { id: "ios", name: "iOS app", input: "touch", width: 390, height: 844, css, render };
