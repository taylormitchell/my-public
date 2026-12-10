import { renderDoc, renderInline, relatedPassages, paSides, slug } from "./docs.js";
import { model, subscribe, dispatch, back, goto, setCursor, closeMenu, resetData, knowledge, saveDoc, colorOf, componentId } from "./core.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** What each skin cannot match; shown under its frame and kept in README.md. */
const SKINS = [
  { id: "macos", name: "macOS app", on: true, gaps: "Native menus, window chrome, the system font's exact metrics and text editing (caret, IME) are not reproduced. Sidebar, tabs and toolbar are static sketches; only the page region follows the app." },
  { id: "web-desktop", name: "Ori web · desktop", on: true, gaps: "Markup and class names follow Ori web's rows over its built CSS, but the components are redrawn from the tree, not Ori web's React. The shell (sidebar, tabs, command bar), editing, drag and the comments section are missing." },
  { id: "web-phone", name: "Ori web · phone", on: false, gaps: "As web desktop, in a 390 px frame with touch media rules forced on. Sheets, swipe and long-press are missing; a right click opens the row menu." },
  { id: "ios", name: "iOS app", on: false, gaps: "Plain HTML and CSS in the look of the simulator references: no SF Symbols, Dynamic Type, glass blur, haptics, swipe or drag. The row menu is a plain list from the core's commands." },
];
const PAGES = [["areas/home", "home"], ["views/today", "views/today"], ["areas/home/fix-the-leaky-tap", "a todo (Fix the leaky tap)"], ["areas/home/receipts", "a folder (receipts)"], ["areas/health", "health"], ["views/by-status", "views/by-status (grouped)"], ["", "my (root)"]];

const frames = new Map();
const overlay = { toggled: false, option: false };
window.workbench = { host: {
  ready(id, win) { frames.get(id).win = win; paint(); win.setOverlay(overlay.toggled || overlay.option); },
  press: (action, skin) => dispatch(action, skin),
  cursor: setCursor, closeMenu, back, goto,
  option(on) { overlay.option = on; applyOverlay(); },
  openComponent: (id) => openComponent(id),
} };

const stored = JSON.parse(localStorage.getItem("workbench:skins") ?? "null");
for (const skin of SKINS) if (stored) skin.on = stored.includes(skin.id);
$("skins").innerHTML = SKINS.map((s) => `<label><input type="checkbox" data-skin="${s.id}" ${s.on ? "checked" : ""}> ${esc(s.name)}</label>`).join("");
$("goto").innerHTML = PAGES.map(([path, name]) => `<option value="${esc(path)}">${esc(name)}</option>`).join("");

const SIZES = { macos: [1100, 720], "web-desktop": [1280, 900], "web-phone": [390, 844], ios: [390, 844] };
function layout() {
  const stage = $("stage");
  stage.innerHTML = "";
  frames.clear();
  const on = SKINS.filter((s) => s.on);
  const gap = 20;
  const avail = stage.clientWidth - 72;
  const total = on.reduce((sum, s) => sum + SIZES[s.id][0], 0) + gap * Math.max(0, on.length - 1);
  const scale = Math.max(0.3, Math.min(1, (avail) / total));
  for (const skin of on) {
    const [w, h] = SIZES[skin.id];
    const card = document.createElement("div");
    card.className = "skin-card";
    card.innerHTML = `<div class="caption">${esc(skin.name)}</div><div class="skin-box" style="width:${w * scale}px;height:${h * scale}px"><iframe title="${esc(skin.name)}" src="./skin.html?skin=${skin.id}" style="width:${w}px;height:${h}px;transform:scale(${scale})"></iframe></div><details class="gaps"><summary>Gaps</summary>${esc(skin.gaps)}</details>`;
    stage.append(card);
    frames.set(skin.id, { card, iframe: card.querySelector("iframe"), win: null });
  }
}
function paint() { for (const f of frames.values()) f.win?.update?.(model); }
function applyOverlay() { const on = overlay.toggled || overlay.option; $("overlay-toggle").classList.toggle("on", on); for (const f of frames.values()) f.win?.setOverlay?.(on); }

$("skins").addEventListener("change", (e) => { SKINS.find((s) => s.id === e.target.dataset.skin).on = e.target.checked; localStorage.setItem("workbench:skins", JSON.stringify(SKINS.filter((s) => s.on).map((s) => s.id))); layout(); });
$("goto").addEventListener("change", () => goto($("goto").value));
$("overlay-toggle").addEventListener("click", () => { overlay.toggled = !overlay.toggled; applyOverlay(); });
$("reset").addEventListener("click", () => resetData());
for (const type of ["keydown", "keyup"]) document.addEventListener(type, (e) => { if (e.key === "Alt") { overlay.option = type === "keydown"; applyOverlay(); } });
window.addEventListener("resize", layout);
subscribe(() => { paint(); if ($("goto").value !== model.ui.path && [...$("goto").options].some((o) => o.value === model.ui.path)) $("goto").value = model.ui.path; });

// ---- Docs panel ----------------------------------------------------------

const panel = { open: false, tab: "component", doc: "glossary.md", editing: false };

function setPanel(open) {
  panel.open = open;
  $("docs-panel").hidden = !open;
  $("docs-toggle").classList.toggle("on", open);
}
function setTab(tab) {
  panel.tab = tab;
  for (const b of $("docs-tabs").children) b.classList.toggle("on", b.dataset.tab === tab);
  $("component-view").hidden = tab !== "component";
  $("docs-view").hidden = tab !== "docs";
}

function renderDocsList() {
  const current = $("doc-select").value || panel.doc;
  $("doc-select").innerHTML = knowledge.docs.map((d) => `<option value="${esc(d.path)}">${esc(d.path)}</option>`).join("");
  $("doc-select").value = current;
}

function showDoc() {
  const content = knowledge.index.files.get(panel.doc) ?? "";
  $("doc-select").value = panel.doc;
  $("doc").innerHTML = renderDoc(panel.doc, content, knowledge.index);
}

/** Opens a doc in the panel and scrolls to a block: by contract ID, glossary term, heading anchor, or line. */
function openDoc(path, { contract, term, anchor, line } = {}) {
  if (panel.editing) stopEditing();
  setPanel(true);
  setTab("docs");
  panel.doc = path;
  showDoc();
  const doc = $("doc");
  const target = contract ? doc.querySelector(`#c-${CSS.escape(contract)}`)
    : term ? doc.querySelector(`#t-${CSS.escape(slug(term))}`)
    : anchor ? doc.querySelector(`#h-${CSS.escape(anchor)}`)
    : line !== undefined ? doc.querySelector(`[data-line="${line}"]`) : null;
  const body = $("docs-view");
  if (!target) { body.scrollTop = 0; return; }
  body.scrollTop = target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 60;
  target.classList.remove("flash");
  void target.offsetWidth;
  target.classList.add("flash");
}

function openContract(id) {
  const c = knowledge.index.contracts.get(id);
  if (c) openDoc(c.path, { contract: id, line: c.line });
}

function stopEditing() {
  panel.editing = false;
  $("doc-editor").hidden = true;
  $("doc").hidden = false;
  $("doc-edit").hidden = false;
  $("doc-save").hidden = true;
  $("doc-cancel").hidden = true;
  $("doc-select").disabled = false;
}
$("doc-edit").addEventListener("click", () => {
  panel.editing = true;
  $("doc-editor").value = knowledge.index.files.get(panel.doc) ?? "";
  $("doc-editor").hidden = false;
  $("doc").hidden = true;
  $("doc-edit").hidden = true;
  $("doc-save").hidden = false;
  $("doc-cancel").hidden = false;
  $("doc-select").disabled = true;
  $("doc-status").textContent = `Editing design/behavior/${panel.doc}`;
  $("doc-editor").focus();
});
$("doc-cancel").addEventListener("click", () => { stopEditing(); $("doc-status").textContent = ""; showDoc(); });
$("doc-save").addEventListener("click", async () => {
  $("doc-status").textContent = "Saving…";
  try {
    const result = await saveDoc(panel.doc, $("doc-editor").value);
    stopEditing();
    showDoc();
    renderComponent();
    $("doc-status").textContent = `Saved design/behavior/${result.path} (${result.bytes} characters) at ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    $("doc-status").textContent = `Save failed: ${error.message}`;
  }
});
$("doc-editor").addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); $("doc-save").click(); } });
$("doc-select").addEventListener("change", () => { panel.doc = $("doc-select").value; showDoc(); $("docs-view").scrollTop = 0; });
$("docs-tabs").addEventListener("click", (e) => { const tab = e.target.closest("[data-tab]")?.dataset.tab; if (tab) setTab(tab); });
$("docs-close").addEventListener("click", () => setPanel(false));
$("docs-toggle").addEventListener("click", () => setPanel(!panel.open));

document.querySelector(".docs-panel").addEventListener("click", (event) => {
  const el = event.target.closest("[data-doc],[data-contract],[data-line-open],[data-term],[data-scene],[data-component-open]");
  if (!el) return;
  event.preventDefault();
  if (el.dataset.contract) return openContract(el.dataset.contract);
  if (el.dataset.term) return openDoc("glossary.md", { term: el.dataset.term });
  if (el.dataset.componentOpen) return openComponent(componentId(el.dataset.componentOpen));
  if (el.dataset.lineOpen) return openDoc(el.dataset.path, { line: Number(el.dataset.lineOpen) });
  if (el.dataset.doc) return openDoc(el.dataset.doc, { anchor: el.dataset.anchor });
});


// ---- Component view ----------------------------------------------------------

function paRowsFor(component) {
  const ids = new Set(component.pa ?? []);
  for (const [id, row] of knowledge.index.pa) if (row.contracts.some((c) => (component.contracts ?? []).includes(c))) ids.add(id);
  return [...ids].map((id) => knowledge.index.pa.get(id)).filter(Boolean);
}

/** What the inspected element was: its platform, its item's type (linked to the type's glossary term) and its placement. */
function clickedDetail(detail) {
  if (!detail || !Object.keys(detail).some((k) => k !== "platform")) return "";
  if (detail.trigger !== undefined) return `<div class="side" style="margin:6px 0"><h4>Last done on ${esc(detail.platform ?? "")}</h4>${esc(detail.trigger || "(no trigger recorded)")}</div>`;
  if (detail.kind) {
    const link = knowledge.mapping.contentsKinds?.[detail.kind] ?? {};
    return `<div class="side" style="margin:6px 0"><h4>Inspected on ${esc(detail.platform ?? "")}</h4>Kind: <b>${esc(detail.kind)}</b>${link.component ? ` · component <a class="term-link" data-component-open="${esc(link.component)}">${esc(link.component)}</a>` : ""}${link.term ? ` · glossary <a class="term-link" data-term="${esc(link.term)}">${esc(link.term)}</a>` : ""}</div>`;
  }
  const term = detail.type && knowledge.mapping.types?.[detail.type]?.term;
  const type = detail.type === "heading" ? "text (heading)" : detail.type;
  return `<div class="side" style="margin:6px 0"><h4>Inspected on ${esc(detail.platform ?? "")}</h4>${type ? `Type: <b>${esc(type)}</b>${term ? ` · glossary <a class="term-link" data-term="${esc(term)}">${esc(term)}</a>` : ""}` : ""}${detail.placement ? ` · ${esc(detail.placement)}` : ""}</div>`;
}


const selectorList = (list) => list.map((s) => `<code>${esc(s)}</code>`).join(" ");
let component = null;

function openComponent(id) {
  component = id;
  setPanel(true);
  setTab("component");
  renderComponent();
}

function renderComponent() {
  const view = $("component-view");
  const { components } = knowledge.mapping;
  const name = Object.keys(components).find((n) => componentId(n) === component);
  const c = components[name];
  if (!c) {
    view.innerHTML = `<p class="empty">Turn on Components (or hold Option) and click a label on any skin to see its glossary term, contracts and platform adaptations.</p><div class="section-title">All components (components.json)</div><ul class="hits">${Object.entries(components).map(([n, x]) => `<li data-component-open="${esc(n)}"><span class="swatch" style="background:${x.color}"></span> ${esc(n)} <span class="where">${x.term ? `glossary: ${esc(x.term)}` : "no glossary term"}</span></li>`).join("")}</ul>`;
    return;
  }
  const index = knowledge.index;
  const termRow = c.term && index.terms.get(c.term.toLowerCase());
  const definition = termRow ? renderInline(termRow.meaning, index) : esc(c.definition ?? "");
  const { governs, mentions } = relatedPassages(c, index);
  const pas = paRowsFor(c);
  const present = SKINS.filter((s) => s.on && frames.get(s.id)?.win?.document.querySelector(`[data-component~="${component}"]`)).map((s) => s.name);
  const hit = (p) => { const id = p.defines; const text = p.text.length > 180 ? `${p.text.slice(0, 180)}…` : p.text; return `<li data-line-open="${p.line}" data-path="${esc(p.path)}">${id ? `<span class="id">${id}</span>` : ""}${esc(id ? text.replace(/^\S+\s/, "") : text)}<div class="where">${esc(p.path)}</div></li>`; };
  view.innerHTML = `<div class="component-title"><span class="swatch" style="background:${c.color}"></span>${esc(name)} <span class="term">data-component="${esc(component)}"</span></div>
    <div class="term">${c.term ? `Glossary term: <a data-term="${esc(c.term)}">${esc(c.term)}</a>` : "No glossary term fits; definition from components.json"}</div>
    <div class="definition">${definition}</div>
    <div class="term">Drawn in the open skins: ${present.length ? present.map(esc).join(", ") : "none of them right now"}</div>
    ${c.note ? `<div class="term">${esc(c.note)}</div>` : ""}
    <div class="section-title">Platform adaptations</div>
    ${pas.length ? pas.map((row) => { const s = paSides(row); return `<div class="pa-card"><div class="head"><a data-contract="${row.id}">${row.id}</a><span class="term">${row.contracts.map((x) => esc(x)).join(", ")}</span></div><div class="sides"><div class="side"><h4>Desktop</h4>${renderInline(s.desktop, index)}</div><div class="side"><h4>Phone / touch</h4>${renderInline(s.ios, index)}</div></div><div class="why">Reason: ${renderInline(row.reason ?? "", index)}${s.why ? ` · Why: ${renderInline(s.why, index)}` : ""}</div></div>`; }).join("") : `<p class="empty">No PA row involves this component.</p>`}
    <div class="section-title">Governing contracts (${governs.length})</div>
    ${governs.length ? `<ul class="hits">${governs.map(hit).join("")}</ul>` : `<p class="empty">None mapped in components.json.</p>`}
    <div class="section-title">Mentions in the behavior docs (${mentions.length})</div>
    <ul class="hits">${mentions.slice(0, 40).map(hit).join("")}</ul>`;
}

function renderDocsPanelList() { renderDocsList(); showDoc(); }
await new Promise((resolve) => { const t = setInterval(() => knowledge.index && (clearInterval(t), resolve()), 30); });
renderDocsPanelList();
renderComponent();
layout();
