// iOS skin: the native SwiftUI app, recreated in HTML at iPhone 17 Pro size (402 × 874 pt).
import { drawInspector, watchOption, gapAt, indicatorRect } from "/inspect.js";

const core = window.parent.oriMock;
const { dispatch, getState, rowByKey, pageItem, isTodo, itemLabel, routeOf, headingText, rowAttrs, contentsTree, pageContentsKind } = core;
const send = (name, payload, trigger) => dispatch(name, payload, `iOS · ${trigger}`);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const svg = (body, size = 22, extra = "") => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;
const SF = {
  back: svg('<path d="M15 4.5L7.5 12l7.5 7.5" stroke-width="2.2"/>', 24),
  more: svg('<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>', 24),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.2" stroke-width="2"/>', 24),
  plus: svg('<path d="M12 5v14M5 12h14" stroke-width="2"/>', 24),
  chevron: svg('<path d="M9 5.5l6.5 6.5L9 18.5" stroke-width="2.2"/>', 15),
  folder: svg('<path d="M2.5 6.5a2 2 0 0 1 2-2h4.6l2 2h8.4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z" fill="currentColor" stroke="none"/>', 24),
  doc: svg('<path d="M6.5 3h7.5l4.5 4.5V21h-12zM14 3v4.5h4.5M9 12h6M9 15.5h6"/>', 22),
  link: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 14l5-5M11 9h4v4"/>', 22),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>', 17),
  sun: svg('<circle cx="12" cy="12" r="3.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>', 22),
  sunrise: svg('<path d="M5 17a7 7 0 0 1 14 0M12 4v5M9.5 6.5L12 4l2.5 2.5M3 17h2M19 17h2M3 20h18"/>', 22),
  later: svg('<path d="M4 12h15M13 6l6 6-6 6"/>', 22),
  calendar: svg('<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 9.5h16M8 3v4M16 3v4M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01"/>', 22),
  message: svg('<path d="M4 6a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3.2A2 2 0 0 1 4 12z"/><path d="M20 9v7a2 2 0 0 1-1 1.7V21l-3-2.5h-5"/>', 22),
  select: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12.2l2.8 2.8L16 9.5"/>', 22),
  rename: svg('<path d="M4 20h4M5 19l10.5-10.5 2.5 2.5L7.5 21.5"/>', 22),
  copy: svg('<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2"/>', 22),
  move: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', 22),
  ellipsisCircle: svg('<circle cx="12" cy="12" r="9"/><circle cx="8" cy="12" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/><circle cx="16" cy="12" r=".9" fill="currentColor"/>', 22),
  trash: svg('<path d="M4 6.5h16M9.5 6.5V4h5v2.5M6 6.5l1 14h10l1-14M10 10.5v6M14 10.5v6"/>', 22),
  up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>', 22),
  down: svg('<path d="M12 5v14M6 13l6 6 6-6"/>', 22),
  indent: svg('<path d="M10 6h10M10 12h10M10 18h10M3 9l3 3-3 3"/>', 22),
  outdent: svg('<path d="M10 6h10M10 12h10M10 18h10M6 9l-3 3 3 3"/>', 22),
  complete: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="M8 12.3l2.8 2.8L16 9.5"/>', 22),
};

const AGENT_MARK = {
  working: '<circle cx="12" cy="12" r="5.2" stroke="#4f8a5b" stroke-width="2" stroke-dasharray="23 9"/>',
  watching: '<circle cx="12" cy="12" r="5.2" stroke="#4f8a5b" stroke-width="2" stroke-dasharray="23 9"/>',
  permission: '<path d="M12 6.7v6.2M12 17v.1" stroke="#007aff" stroke-width="2.4" stroke-linecap="round"/>',
  question: '<path d="M9.5 9.1a2.6 2.6 0 1 1 3.7 2.4c-.7.4-1.2 1-1.2 1.8v.5M12 17v.1" stroke="#007aff" stroke-width="2" stroke-linecap="round"/>',
  failed: '<path d="M8.4 8.4l7.2 7.2M15.6 8.4l-7.2 7.2" stroke="#ff3b30" stroke-width="2" stroke-linecap="round"/>',
};
/** A todo's glyph: its state's shape, or an assigned agent's state inside a plain box, as the iOS app's TodoGlyph (TDO-02, AGT-02). */
function todoGlyph(display, agent = null) {
  const state = agent ? null : display;
  const filled = state === "done" || state === "closed";
  return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">
    <rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5" ${state === "backlog" ? 'stroke-dasharray="3.4 2.6"' : ""} fill="${filled ? "currentColor" : "none"}"/>
    ${state === "done" ? '<path d="M7.5 12.3l3 3 6-6.6" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>' : ""}
    ${state === "active" ? '<path d="M12 4.1h3.9a4.1 4.1 0 0 1 4.1 4.1v7.6a4.1 4.1 0 0 1-4.1 4.1H12z" fill="currentColor" stroke="none"/>' : ""}
    ${agent ? AGENT_MARK[agent] ?? "" : ""}
  </svg>`;
}

const FAVOURITES = [
  { path: "views/today", label: "today", icon: SF.sun },
  { path: "views/by-status", label: "by-status", icon: SF.folder, folder: true },
  { path: "views/folders", label: "folders", icon: SF.folder, folder: true },
  { path: "areas/home", label: "home", icon: SF.folder, folder: true },
  { path: "areas/health", label: "health", icon: SF.folder, folder: true },
];

const statusBar = `<div class="status"><span>9:41</span><span class="icons">${svg('<path d="M3 18h2v-3H3zM8 18h2v-6H8zM13 18h2V9h-2zM18 18h2V6h-2z" fill="currentColor" stroke="none"/>', 18)}${svg('<path d="M2.5 9a14 14 0 0 1 19 0M6 12.5a9 9 0 0 1 12 0M9.3 16a4 4 0 0 1 5.4 0" stroke-width="2"/>', 18)}<svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="#999"/><rect x="2" y="2" width="20" height="9" rx="2" fill="#000"/><rect x="24.5" y="4" width="2" height="5" rx="1" fill="#999"/></svg></span></div>`;

function home() {
  return `${statusBar}<div class="nav" style="justify-content:flex-end"><button class="glass more-btn">${SF.more}</button></div>
    <div style="position:absolute;top:114px;left:0;right:0;bottom:0">
    <div class="home-title">Ori</div>
    <div class="search">${SF.search}Search</div>
    <div class="home-favs"><div class="section-head">Favourites</div>
    ${FAVOURITES.map((f) => `<div class="row" data-tap="navigate" data-path="${f.path}"><span class="glyph ${f.folder ? "folder" : ""}">${f.icon}</span><span class="label">${f.label}</span><span class="chev">${SF.chevron}</span></div>`).join("")}</div>
    <div class="section-head">Workspace</div>
    <div class="row" data-tap="not in prototype" data-label="Workspace root"><span class="glyph folder">${SF.folder}</span><span class="label">my <span class="sub">my-pc</span></span><span class="chev">${SF.chevron}</span></div>
    </div><button class="glass fab" data-tap="not in prototype" data-label="New item">${SF.plus}</button>`;
}

function nav(ui) {
  const item = pageItem();
  const route = routeOf(ui.path).slice(0, -1).map((c) => c.label).join(" › ");
  return `${statusBar}<div class="nav"><button class="glass back-btn" data-tap="back">${SF.back}</button>
    <div class="titles"><div class="title">${esc(itemLabel(item))}</div><div class="route">${esc(route)}</div></div>
    ${isTodo(item) ? `<button class="glass pair"><span class="info-btn" data-tap="toggle metadata" data-path="${esc(item.path)}">${SF.info}</span><span class="more-btn" data-tap="not in prototype" data-label="··· menu">${SF.more}</span></button>` : `<button class="glass more-btn" data-tap="not in prototype" data-label="··· menu">${SF.more}</button>`}</div>`;
}

function rowGlyph(row) {
  const item = row.item;
  if (row.todo) return `<span class="glyph" data-complete="${esc(row.key)}" data-state="${esc(row.todo.agent ? `agent ${row.todo.agentLabel ?? row.todo.agent}` : row.todo.label)}">${todoGlyph(row.todo.display, row.todo.agent)}</span>`;
  if (item.type === "folder" || item.targetPath) return `<span class="glyph folder">${SF.folder}</span>`;
  if (item.type === "uri") return `<span class="glyph link">${SF.link}</span>`;
  return `<span class="glyph file">${SF.doc}</span>`;
}

function rowView(row, ui) {
  const base = `data-key="${esc(row.key)}" style="--d:${row.depth}"${row.kind === "item" || row.kind === "text-item" ? ` ${rowAttrs(row)}` : ""}`;
  const dragging = ui.drag?.key === row.key ? " drag-source" : "";
  if (row.kind === "group") return `<div class="row group" ${base}>${esc(row.label || "(none)")}<span class="count">${row.count}</span><span style="flex:1"></span><span class="chev">${SF.chevron}</span></div>`;
  if (row.kind === "preview") return `<div class="row file-line" ${base}><span class="num">${row.number}</span><code>${esc(row.line) || "&nbsp;"}</code></div>`;
  if (row.kind === "show-more") return `<div class="row filtered" ${base}>${row.count} more lines<span class="show">Show</span></div>`;
  if (row.kind === "filtered") return `<div class="row filtered" ${base} data-tap="not in prototype" data-label="Show filtered">${row.count} filtered<span class="show">Show</span></div>`;
  if (row.kind === "text-item") {
    if (row.headingLevel) return `<div class="row-wrap"><div class="row heading${dragging}" ${base} data-press="${esc(row.key)}"><span class="label">${esc(headingText(row.rawText))}</span><span class="chev">${SF.chevron}</span></div></div>`;
    return `<div class="row-wrap"><div class="row text${dragging}" ${base} data-press="${esc(row.key)}"><span class="label" style="white-space:normal">${esc(row.rawText)}</span></div></div>`;
  }
  if (row.kind !== "item" || !row.item) return "";
  const swiped = ui.swipe?.key === row.key;
  return `<div class="row-wrap">${swiped ? `<div class="swipe-actions">${row.todo ? '<button style="background:#ff9500" data-tap="not in prototype" data-label="Schedule">Schedule</button>' : ""}<button style="background:#0a84ff" data-tap="not in prototype" data-label="Move">Move</button><button style="background:#ff3b30" data-tap="not in prototype" data-label="Delete">Delete</button></div>` : ""}
    <div class="row ${row.resultOf ? "result" : "entry"}${row.todo?.deferred ? " deferred" : ""}${row.todo?.display === "done" ? " done" : ""}${dragging}" ${base} data-press="${esc(row.key)}" ${swiped ? `style="--d:${row.depth};transform:translateX(-${row.todo ? 222 : 148}px)"` : ""}>
    ${rowGlyph(row)}<span class="label">${esc(itemLabel(row.item))}</span>${row.reply ? `<span class="ios-chip reply" data-chip="reply">Replied</span>` : ""}
    ${row.expandable ? `<span class="chev${row.expanded ? " open" : ""}" data-expand="${esc(row.key)}">${SF.chevron}</span>` : ""}</div></div>`;
}

const contentsView = (nodes, ui) => nodes.map((n) => rowView(n.row, ui) + (n.contents ? `<div class="contents" data-contents="${n.kind}">${contentsView(n.contents, ui)}</div>` : "")).join("");

function contextMenu(ui, appRect) {
  if (!ui.menu || ui.submenu === "more") return "";
  const row = rowByKey(ui.menu.key);
  if (!row) return "";
  const el = document.querySelector(`.list [data-key="${CSS.escape(ui.menu.key)}"]`);
  const rect = el?.getBoundingClientRect() ?? { top: 200 };
  const todo = isTodo(row.item);
  const items = [
    ...(todo ? [["calendar", "Schedule…"], "sep", ["message", "Message Agent…", "New session"]] : row.kind === "text-item" ? [["rename", "Edit Text"]] : [["move", "Open", null, "open row"]]),
    ["select", "Select"], ["rename", "Rename"], ["copy", "Copy"], ["move", "Move To…"], ["ellipsisCircle", "More…", null, "open command bar"], "sep", ["trash", "Delete", null, null, true],
  ];
  const menuHeight = (todo ? 92 : 0) + items.length * 42 + 20;
  const previewTop = Math.max(120, Math.min(rect.top - appRect.top - 6, appRect.height - 30 - menuHeight - 66));
  const label = row.item ? itemLabel(row.item) : headingText(row.rawText);
  return `<div class="dim" data-tap="close row menu"></div>
    <div class="preview" style="top:${previewTop}px">${row.todo ? todoGlyph(row.todo.display) : ""}<span>${esc(label)}</span></div>
    <div class="cmenu" style="top:${previewTop + 66}px">
      ${todo ? `<div class="tiles"><div class="tile" data-tap="not in prototype" data-label="Today">${SF.sun}Today</div><div class="tile" data-tap="not in prototype" data-label="Tomorrow">${SF.sunrise}Tomorrow</div><div class="tile" data-tap="not in prototype" data-label="Later">${SF.later}Later</div></div>` : ""}
      ${items.map((i) => i === "sep" ? '<div class="sep"></div>' : `<div class="item${i[4] ? " destructive" : ""}" data-tap="${i[3] ?? "not in prototype"}" data-label="${i[1]}" data-key="${esc(row.key)}" >${SF[i[0]]}<span>${i[1]}${i[2] ? `<div class="sub">${i[2]}</div>` : ""}</span></div>`).join("")}
    </div>`;
}

function moreSheet(ui) {
  if (!ui.menu || ui.submenu !== "more") return "";
  const row = rowByKey(ui.menu.key);
  const label = row?.item ? itemLabel(row.item) : headingText(row?.rawText ?? "");
  const entry = (icon, text, tap, kind) => `<div class="item" data-tap="${tap}" data-key="${esc(ui.menu.key)}" ${kind ? `data-kind="${kind}"` : ""} data-label="${text}">${SF[icon]}<span>${text}</span></div>`;
  return `<div class="dim" data-tap="close row menu"></div><div class="sheet"><div class="grab"></div><div class="sheet-title">More</div><div class="sheet-sub">${esc(label)}</div>
    ${isTodo(row?.item) ? `<div class="group-title">Todo</div><div class="grouped">${entry("complete", row.todo?.display === "done" ? "Reopen" : "Complete", "complete")}</div>` : ""}
    <div class="group-title">Organize</div><div class="grouped">${entry("up", "Move Up", "arrange", "up")}${entry("down", "Move Down", "arrange", "down")}${entry("indent", "Indent", "arrange", "indent")}${entry("outdent", "Outdent", "arrange", "outdent")}</div></div>`;
}

/** More…: the row's commands, grouped and searchable (OriCommandSheet). It shows whenever the shared command bar is open, so ⌘K on desktop opens it here too. */
function commandSheet(ui) {
  if (!ui.palette) return "";
  const row = ui.palette.target ? rowByKey(ui.palette.target) : null;
  const title = row ? (row.item ? itemLabel(row.item) : headingText(row.rawText ?? "")) : "Page";
  const groups = core.paletteSections("ios");
  return `<div class="dim" data-tap="close command bar"></div><div class="sheet cmd-sheet"><div class="grab"></div>
    <div class="cmd-head"><span class="cmd-title">${esc(title)}</span><button class="cmd-done" data-tap="close command bar">Done</button></div>
    <div class="search cmd-search">${SF.search}${ui.palette.query ? `<span style="color:#000">${esc(ui.palette.query)}</span>` : "Search Commands"}</div>
    <div class="cmd-groups">${groups.map((g) => `<div class="group-title">${esc(g.title.replace(/^Actions on .*/, "Actions"))}</div><div class="grouped">${g.commands.map((c) => `<div class="item${c.id === "item.remove" ? " destructive" : ""}" data-command="${c.id}"><span>${esc(c.label)}</span></div>`).join("")}</div>`).join("") || '<div class="sheet-sub">No commands</div>'}</div></div>`;
}

function dragLayer(ui, appRect, mine) {
  const drag = ui.drag;
  if (!drag) return "";
  const line = indicatorRect(document, drag, (key) => rowByKey(key)?.depth ?? 0, 28, ".glyph, .label");
  const row = rowByKey(drag.key);
  const label = row?.item ? itemLabel(row.item) : headingText(row?.rawText ?? "");
  const at = mine && drag.point ? { x: drag.point.x - appRect.left, y: drag.point.y - appRect.top } : line ? { x: line.left - appRect.left + 40, y: line.top - appRect.top } : null;
  return `${line ? `<div class="indicator" style="left:${line.left - appRect.left}px;top:${line.top - appRect.top}px;width:${line.width}px"></div>` : ""}
    ${at ? `<div class="lifted" style="left:${Math.max(8, at.x - 60)}px;top:${at.y - 22}px">${row?.todo ? todoGlyph(row.todo.display) : ""}<span>${esc(label)}</span></div>` : ""}`;
}

let dragOrigin = false;
/** The Details sheet: a todo's metadata drawer on iOS, opened by ⓘ; it is the desktop drawer's open state (DIS-09, PA-49). */
function detailsSheet() {
  const item = pageItem();
  if (!isTodo(item) || !core.detailsSheetOpen(item.path)) return "";
  const fm = item.frontmatter ?? {};
  const field = (name, value) => `<div class="item"><span>${name}</span><span style="flex:1"></span><span class="hint">${esc(value)}</span></div>`;
  return `<div class="dim" data-tap="toggle metadata" data-path="${esc(item.path)}"></div><div class="sheet details-sheet"><div class="grab"></div><div class="sheet-title">Details</div><div class="sheet-sub">${esc(itemLabel(item))}</div>
    <div class="grouped">${field("Location", item.path.split("/").slice(0, -1).join(" › "))}${field("Status", fm.status ?? "ready")}${fm.schedule?.by ? field("Schedule", fm.schedule.by) : ""}<div class="item" style="color:#007aff">+ Add field</div></div></div>`;
}

function render(state) {
  const { ui, rows } = state;
  const app = document.getElementById("app");
  const scroll = document.querySelector(".list")?.scrollTop ?? 0;
  if (ui.iosHome) app.innerHTML = home();
  else app.innerHTML = `<div class="ios-page">${nav(ui)}<div class="list" data-contents="${pageContentsKind()}">${contentsView(contentsTree(rows), ui)}</div></div>
    <button class="glass fab" data-tap="not in prototype" data-label="New item">${SF.plus}</button>`;
  const list = document.querySelector(".list");
  if (list) list.scrollTop = scroll;
  const appRect = app.getBoundingClientRect();
  const overlay = document.createElement("div");
  overlay.innerHTML = ui.iosHome ? "" : contextMenu(ui, appRect) + moreSheet(ui) + commandSheet(ui) + detailsSheet() + dragLayer(ui, appRect, dragOrigin) +
    (ui.toast && Date.now() - ui.toast.at < 2500 ? `<div class="toast">${esc(ui.toast.text)}</div>` : "");
  app.append(...overlay.childNodes);
  drawInspector(document, core, "ios");
}

let press = null;
document.addEventListener("pointerdown", (event) => {
  const target = event.target.closest("[data-press]");
  if (!target || getState().ui.menu) return;
  const key = target.dataset.press;
  press = { key, x: event.clientX, y: event.clientY, long: false, dragging: false, moved: false, target: event.target };
  target.classList.add("pressing");
  press.timer = setTimeout(() => {
    if (!press || press.moved) return;
    press.long = true;
    send("open row menu", { key }, "press and hold");
  }, 450);
});
document.addEventListener("pointermove", (event) => {
  if (!press) return;
  const dx = event.clientX - press.x;
  const dy = event.clientY - press.y;
  if (!press.long) {
    if (Math.hypot(dx, dy) > 8) { press.moved = true; clearTimeout(press.timer); }
    if (dx < -40 && Math.abs(dx) > Math.abs(dy) * 1.5 && !press.swiped) { press.swiped = true; send("swipe row", { key: press.key }, "swipe left"); }
    return;
  }
  if (!press.dragging && Math.hypot(dx, dy) > 8) {
    press.dragging = true;
    dragOrigin = true;
    send("drag start", { key: press.key }, "press and hold, then drag");
  }
  const drag = getState().ui.drag;
  if (!press.dragging || !drag) return;
  const depth = Math.round((event.clientX - 20) / 28 - 0.6);
  dispatch("drag over", { gap: gapAt(document, drag.keys, event.clientY), depth, point: { x: event.clientX, y: event.clientY } }, "iOS · drag");
});
document.addEventListener("pointerup", (event) => {
  if (!press) return;
  clearTimeout(press.timer);
  const p = press;
  press = null;
  dragOrigin = false;
  document.querySelectorAll(".pressing").forEach((el) => el.classList.remove("pressing"));
  if (p.dragging) return send("drop", {}, "lift finger");
  if (p.long || p.moved || p.swiped) return;
  if (getState().ui.swipe) return send("swipe row", { key: null }, "tap");
  const complete = p.target.closest("[data-complete]");
  const expand = p.target.closest("[data-expand]");
  if (complete) return send("complete", { key: complete.dataset.complete }, "tap glyph");
  if (expand) return send("toggle expanded", { key: expand.dataset.expand }, "tap chevron");
  if (rowByKey(p.key)?.item) send("open row", { key: p.key }, "tap row");
});

document.addEventListener("click", (event) => {
  const command = event.target.closest("[data-command]");
  if (command) return core.runCommand(command.dataset.command, "ios");
  const el = event.target.closest("[data-tap]");
  if (!el) return;
  const tap = el.dataset.tap;
  if (tap === "navigate") return send("navigate", { path: el.dataset.path }, "tap");
  if (tap === "toggle metadata") return send(tap, { path: el.dataset.path }, el.classList.contains("dim") ? "close Details sheet" : "tap ⓘ");
  if (tap === "arrange") return send("arrange", { key: el.dataset.key, kind: el.dataset.kind }, `More… ${el.dataset.label}`);
  if (tap === "not in prototype") return send(tap, { label: el.dataset.label }, "tap");
  send(tap, { key: el.dataset.key }, tap === "close row menu" ? "tap outside" : "tap");
});

watchOption(window, core);
core.subscribe(render);
render(getState());
document.addEventListener("scroll", () => drawInspector(document, core, "ios"), true);
