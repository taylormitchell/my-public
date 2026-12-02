import { renderDoc, renderInline, relatedPassages, paSides, slug } from "/docs.js";
import { definitionOf, drawInspector, watchOption, componentId, onPlatform } from "/inspect.js";

const core = await import("/core.js");
window.oriMock = core;
window.oriTheme = "system";
const { dispatch, getState, subscribe, rowByKey, itemLabel, headingText, knowledge, saveDoc } = core;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const frame = $("desktop");
const address = (path) => `/${path.split("/").filter(Boolean).map(encodeURIComponent).join("/")}`;
frame.src = `${address(getState().ui.path)}?design=on`;
$("ios").src = "/ios.html";

function fit() {
  const pane = document.querySelector(".desktop-pane");
  const scale = Math.min(1, pane.clientWidth / 1240);
  $("desktop").style.transform = `scale(${scale})`;
  $("desktop-frame").style.height = `${800 * scale}px`;
  const phoneScale = Math.min(1, (800 * scale + 20) / 898);
  $("phone").style.transform = `scale(${phoneScale})`;
  const holder = document.querySelector(".phone-holder");
  holder.style.width = `${426 * phoneScale}px`;
  holder.style.height = `${898 * phoneScale}px`;
}
window.addEventListener("resize", fit);
new ResizeObserver(fit).observe(document.querySelector(".stage"));
fit();

// ---- Docs panel ----------------------------------------------------------

const panel = { open: false, tab: "component", doc: "glossary.md", editing: false };

function setPanel(open) {
  panel.open = open;
  $("docs-panel").hidden = !open;
  $("docs-toggle").classList.toggle("on", open);
  fit();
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
$("docs-close").addEventListener("click", () => { setPanel(false); if (getState().ui.component) dispatch("inspect component", { name: null }, "host · close panel"); });
$("docs-toggle").addEventListener("click", () => setPanel(!panel.open));

document.querySelector(".docs-panel").addEventListener("click", (event) => {
  const el = event.target.closest("[data-doc],[data-contract],[data-line-open],[data-term],[data-scene],[data-component-open]");
  if (!el) return;
  event.preventDefault();
  if (el.dataset.scene) return dispatch("show scene", { name: el.dataset.scene }, `host · show me ${el.dataset.pa}`);
  if (el.dataset.contract) return openContract(el.dataset.contract);
  if (el.dataset.term) return openDoc("glossary.md", { term: el.dataset.term });
  if (el.dataset.componentOpen) return dispatch("inspect component", { name: el.dataset.componentOpen }, "host · component list");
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

const selectorList = (list) => list.length ? list.map((s) => `<code>${esc(s)}</code>`).join(" ") : "";

function renderComponent() {
  const name = getState().ui.component;
  const view = $("component-view");
  const { components, scenes } = knowledge.mapping;
  const component = components[name];
  if (!component) {
    view.innerHTML = `<p class="empty">Hold Option (or press Inspect) and click any element on either platform to see its glossary term, its contracts and its platform adaptations.</p>
      <div class="section-title">All components (components.json)</div><ul class="hits">${Object.entries(components).map(([n, c]) => `<li data-component-open="${esc(n)}"><span class="swatch" style="background:${c.color}"></span> ${esc(n)} <span class="where">${c.term ? `glossary: ${esc(c.term)}` : "no glossary term"}${c.kind === "action" ? " · action" : c.via ? ` · via ${esc(c.via)}` : !c.web ? " · iOS only" : !c.skin?.length ? " · desktop only" : ""}</span></li>`).join("")}</ul>`;
    return;
  }
  const index = knowledge.index;
  const termRow = component.term && index.terms.get(component.term.toLowerCase());
  const definition = termRow ? renderInline(termRow.meaning, index) : esc(definitionOf(component, index));
  const { governs, mentions } = relatedPassages(component, index);
  const pas = paRowsFor(component);
  const side = (platform, label) => {
    const list = platform === "desktop" ? (onPlatform(component, "desktop") ? [`[data-component~="${componentId(name)}"]`] : []) : component.skin ?? [];
    if (component.kind === "action") return `<div class="side"><h4>${label}</h4>${esc(component.triggers?.[platform] ?? "Not on " + label)}</div>`;
    if (component.via) return `<div class="side"><h4>${label}</h4>Shown as <a class="term-link" data-component-open="${esc(component.via)}">${esc(component.via)}</a></div>`;
    return `<div class="side${list.length ? "" : " missing"}"><h4>${label}</h4>${list.length ? selectorList(list) : `Not on ${label}`}</div>`;
  };
  const hit = (p) => {
    const id = p.defines;
    const text = p.text.length > 180 ? `${p.text.slice(0, 180)}…` : p.text;
    return `<li data-line-open="${p.line}" data-path="${esc(p.path)}">${id ? `<span class="id">${id}</span>` : ""}${esc(id ? text.replace(/^\S+\s/, "") : text)}<div class="where">${esc(p.path)}</div></li>`;
  };
  view.innerHTML = `<div class="component-title"><span class="swatch" style="background:${component.color}"></span>${esc(name)}</div>
    <div class="term">${component.term ? `Glossary term: <a data-term="${esc(component.term)}">${esc(component.term)}</a>` : "No glossary term fits; definition from components.json"}</div>
    <div class="definition">${definition}</div>
    ${clickedDetail(getState().ui.componentDetail)}
    ${component.note ? `<div class="term">${esc(component.note)}</div>` : ""}
    <div class="sides">${side("desktop", "Ori web")}${side("ios", "iOS")}</div>
    <div class="section-title">Platform adaptations</div>
    ${pas.length ? pas.map((row) => {
      const s = paSides(row);
      const scene = scenes[row.id];
      return `<div class="pa-card"><div class="head"><a data-contract="${row.id}">${row.id}</a><span class="term">${row.contracts.map((c) => esc(c)).join(", ")}</span><span class="spacer"></span>${scene ? `<button data-scene="${scene}" data-pa="${row.id}">Show me</button>` : ""}</div>
        <div class="sides"><div class="side"><h4>Desktop</h4>${renderInline(s.desktop, index)}</div><div class="side"><h4>Phone / touch</h4>${renderInline(s.ios, index)}</div></div>
        <div class="why">Reason: ${renderInline(row.reason ?? "", index)}${s.why ? ` · Why: ${renderInline(s.why, index)}` : ""}</div></div>`;
    }).join("") : !onPlatform(component, "desktop") || !onPlatform(component, "ios") ? `<p class="empty">No PA row: this component exists on ${onPlatform(component, "desktop") ? "desktop" : "iOS"} only, and platform-adaptations.md does not register it.</p>` : `<p class="empty">No PA row involves this component: both platforms should behave the same.</p>`}
    <div class="section-title">Governing contracts (${governs.length})</div>
    ${(component.contracts ?? []).filter((id) => !index.contracts.has(id)).length ? `<p class="term">Also ${(component.contracts ?? []).filter((id) => !index.contracts.has(id)).map(esc).join(", ")}, which design/behavior does not define.</p>` : ""}
    ${governs.length ? `<ul class="hits">${governs.map(hit).join("")}</ul>` : `<p class="empty">None mapped in components.json.</p>`}
    <div class="section-title">Mentions in the behavior docs (${mentions.length})</div>
    <ul class="hits">${mentions.slice(0, 40).map(hit).join("")}</ul>
    <p class="term">Mapping: tools/ori/design/workbench/components.json</p>`;
}

function renderStrips() {
  const component = knowledge.mapping.components[getState().ui.component];
  const strip = (platform) => {
    if (!component) return "";
    const rows = paRowsFor(component);
    const head = `<div class="pa"><span class="swatch" style="background:${component.color}"></span> <b style="color:inherit">${esc(getState().ui.component)}</b>${onPlatform(component, platform) ? "" : ` <span class="muted">· not on this platform${component.note ? `. ${esc(component.note)}` : ""}</span>`}</div>`;
    return head + rows.map((row) => {
      const s = paSides(row);
      return `<div class="pa"><b>${row.id}</b> ${renderInline(platform === "desktop" ? s.desktop : s.ios, knowledge.index)} <span class="muted">· ${esc(row.reason ?? "")}</span></div>`;
    }).join("");
  };
  $("pa-desktop").innerHTML = strip("desktop");
  $("pa-ios").innerHTML = strip("ios");
}
document.querySelector(".stage").addEventListener("click", (e) => { const c = e.target.closest("[data-contract]"); if (c) { e.preventDefault(); openContract(c.dataset.contract); } });

// ---- Last action line -------------------------------------------------------

/** The component an action belongs to: an action component listing it (arrange:indent for arrange with kind indent), or an element component from actionComponents. */
function actionComponent(action) {
  const keys = [action.kind ? `${action.name}:${action.kind}` : null, action.name].filter(Boolean);
  const { components, actionComponents = {} } = knowledge.mapping;
  for (const key of keys) {
    const hit = Object.entries(components).find(([, c]) => c.actions?.includes(key));
    if (hit) return hit[0];
    const element = Object.entries(actionComponents).find(([, names]) => names.includes(key));
    if (element) return element[0];
  }
  return null;
}
let shownAction = null;
function renderActionLine(state) {
  const action = state.lastAction;
  if (!action || action === shownAction?.action) return;
  const fromBar = action.origin.includes("command bar");
  const component = action.name === "not in prototype" ? (fromBar ? "Command search" : null) : actionComponent(action);
  if (!component) return;
  const [platform, ...rest] = action.origin.split(" · ");
  const trigger = rest.join(" · ");
  let label = component;
  if (action.name === "toggle expanded") label = state.ui.expanded.some((e) => e.key === action.key) ? "Expand" : "Collapse";
  if (action.name === "complete") label = rowByKey(action.key)?.todo?.display === "done" ? "Reopen" : "Complete";
  if (action.name === "navigate") label = "Open";
  if (action.command) label = action.command;
  if (action.name === "open command bar") label = "Command search";
  shownAction = { action, component, platform, trigger };
  const line = $("action-line");
  line.hidden = false;
  line.innerHTML = `<b>${esc(label)}</b> · ${esc(platform === "iOS" ? "iOS" : platform)}${trigger ? `: ${esc(trigger)}` : ""}${action.name === "not in prototype" ? " · not wired" : ""}`;
}
$("action-line").addEventListener("click", () => {
  if (!shownAction) return;
  const platform = shownAction.platform === "iOS" ? "iOS" : shownAction.platform === "desktop" ? "Ori web" : shownAction.platform;
  dispatch("inspect component", { name: shownAction.component, detail: { platform, trigger: shownAction.trigger } }, "host · action line");
});

// ---- Shared state ---------------------------------------------------------

const describe = (key) => {
  const row = key && rowByKey(key);
  return row ? `${row.kind}${row.item ? ` “${itemLabel(row.item)}”` : row.rawText ? ` “${headingText(row.rawText)}”` : ""}` : null;
};

let lastComponent = null;
const renderedFor = { component: undefined, index: null };
let knownDocs = null;
function render(state) {
  const { ui } = state;
  $("inspect").classList.toggle("on", ui.inspector);
  if (knowledge.docs !== knownDocs) { knownDocs = knowledge.docs; renderDocsList(); if (panel.tab === "docs" && !panel.editing) showDoc(); }
  if (ui.component !== lastComponent) {
    lastComponent = ui.component;
    if (ui.component) { setPanel(true); setTab("component"); $("component-view").scrollTop = 0; }
  }
  renderActionLine(state);
  if (renderedFor.component !== ui.component || renderedFor.index !== knowledge.index || renderedFor.detail !== ui.componentDetail) {
    renderedFor.component = ui.component;
    renderedFor.detail = ui.componentDetail;
    renderedFor.index = knowledge.index;
    renderComponent();
    renderStrips();
  }
  if ($("debug").hidden) return;
  $("state").textContent = JSON.stringify({
    page: ui.iosHome ? "(iOS Home; desktop keeps the page)" : ui.path, history: ui.history, "selected row": describe(ui.cursor),
    "row menu": ui.menu ? describe(ui.menu.key) : null, "more commands": ui.submenu === "more", expanded: ui.expanded.map((e) => e.path),
    drag: ui.drag ? { row: describe(ui.drag.key), mode: ui.drag.mode, gap: ui.drag.gap, depth: ui.drag.depth } : null,
    "swiped row (iOS only)": ui.swipe ? describe(ui.swipe.key) : null,
    inspector: ui.inspector, component: ui.component, rows: state.rows.length,
  }, null, 2);
  $("log").innerHTML = state.log.map((e) => {
    const platform = e.origin.startsWith("desktop") ? "desktop" : e.origin.startsWith("iOS") ? "ios" : "";
    return `<li><span class="${platform}">${esc(e.origin)}</span> → <strong>${esc(e.name)}</strong> <span class="origin">${esc(e.detail ?? "")}</span></li>`;
  }).join("");
}
subscribe(render);
render(getState());

// ---- Bar --------------------------------------------------------------------

function applyTheme(theme) {
  window.oriTheme = theme;
  for (const b of $("theme").children) b.classList.toggle("on", b.dataset.theme === theme);
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}
$("theme").addEventListener("click", (e) => { const t = e.target.closest("[data-theme]")?.dataset.theme; if (t) applyTheme(t); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(window.oriTheme));
applyTheme("system");

$("inspect").addEventListener("click", () => dispatch("toggle inspector", {}, "host · button"));
$("reset").addEventListener("click", () => dispatch("reset", {}, "host · button"));
$("debug-toggle").addEventListener("click", () => { $("debug").hidden = !$("debug").hidden; $("debug-toggle").classList.toggle("on", !$("debug").hidden); render(getState()); });
window.addEventListener("keydown", (e) => { if (e.key === "Alt") dispatch("set inspector", { on: true }, "hold ⌥"); if (e.key === "Escape" && getState().ui.component) dispatch("inspect component", { name: null }, "host · Esc"); });
window.addEventListener("keyup", (e) => { if (e.key === "Alt") dispatch("set inspector", { on: false }, "release ⌥"); });

// ---- Ori web in the desktop frame -------------------------------------------
// Web posts its UI actions and page changes as { source: "ori-web", action, payload } and applies { target: "ori-web", … }
// (README, "Ori web in the frame"). Rows cross by entry path; data changes reach both sides through the shared workspace.

const webDoc = () => frame.contentDocument;
let postedAt = 0;
const toWeb = (action, payload = {}) => { postedAt = Date.now(); frame.contentWindow?.postMessage({ target: "ori-web", action, payload }, "*"); };
const coreExpanded = (key) => getState().ui.expanded.some((e) => e.key === key);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Whether web shows this row of its focused page expanded, or null when the row is not there. */
function webExpanded(path) {
  const wrapper = webDoc()?.querySelector(`.row-with-actions[data-entry-path="${CSS.escape(path)}"]`);
  const button = wrapper?.querySelector(":scope > .row-with-actions-main [aria-expanded]");
  return button ? button.getAttribute("aria-expanded") === "true" : null;
}

/** Web keeps expansions in the workspace, so a page can open with rows expanded; the iPhone skin takes them over, nested ones too. */
async function syncExpansions() {
  for (let pass = 0; pass < 4; pass++) {
    await sleep(pass ? 150 : 400);
    const paths = Array.from(webDoc()?.querySelectorAll(".row-with-actions") ?? []).filter((el) => !el.closest(".mirror")).map((el) => el.dataset.entryPath).filter((path) => path && webExpanded(path));
    const known = getState().ui.expanded.map((e) => e.path).sort().join("\n");
    if (paths.slice().sort().join("\n") === known && pass) return;
    await dispatch("set expanded", { paths }, "desktop · sync");
  }
}

const WEB = "desktop · Ori web";
async function fromWeb(action, payload) {
  const { ui } = getState();
  const path = payload.path;
  const key = path === undefined ? null : core.rowKeyForPath(path);
  switch (action) {
    case "ready":
    case "navigate":
      if (path !== undefined && (path !== ui.path || ui.iosHome)) await dispatch("navigate", { path }, action === "ready" ? "desktop · page load" : WEB);
      return syncExpansions();
    // Web moves focus itself after an action sent to it (Back returns to the row it came from); follow that without naming it the last action.
    case "set cursor": return key && key !== ui.cursor ? dispatch(Date.now() - postedAt < 1000 ? "follow cursor" : "set cursor", { key }, WEB) : undefined;
    case "open row menu": return key ? dispatch("open row menu", { key }, WEB) : undefined;
    case "close row menu": return ui.menu ? dispatch("close row menu", {}, WEB) : undefined;
    case "open command bar": return ui.palette ? undefined : dispatch("open command bar", {}, WEB);
    case "close command bar": return ui.palette ? dispatch("close command bar", {}, WEB) : undefined;
    case "toggle expanded": return key ? dispatch("toggle expanded", { key }, WEB) : undefined;
    case "toggle metadata": return dispatch("toggle metadata", { path }, WEB);
    case "toggle sidebar": return dispatch("toggle sidebar", {}, WEB);
  }
}
let queue = Promise.resolve();
window.addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow || event.data?.source !== "ori-web") return;
  const { action, payload = {} } = event.data;
  queue = queue.then(() => fromWeb(action, payload)).catch((error) => console.error(error));
});

const TO_WEB = new Set(["navigate", "open row", "back", "set cursor", "open row menu", "close row menu", "open command bar", "close command bar", "toggle metadata", "toggle sidebar"]);
core.onAction((name, payload, origin) => {
  if (origin.startsWith("desktop") || origin.startsWith("host · inspector")) return;
  if (name === "reset") { frame.src = `${address(getState().ui.path)}?design=on`; return; }
  if (name === "toggle expanded") {
    if (payload.path !== undefined && webExpanded(payload.path) !== null && webExpanded(payload.path) !== coreExpanded(payload.key)) toWeb(name, { path: payload.path });
    return;
  }
  if (TO_WEB.has(name)) toWeb(name, payload.path !== undefined ? { path: payload.path } : {});
});

let drawQueued = false;
function drawDesktop() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    if (webDoc()?.body) drawInspector(webDoc(), core, "desktop");
  });
}
subscribe(drawDesktop);
frame.addEventListener("load", () => {
  const win = frame.contentWindow;
  watchOption(win, core);
  win.addEventListener("keydown", (e) => { if (e.key === "Escape" && getState().ui.component) dispatch("inspect component", { name: null }, "host · Esc"); });
  win.addEventListener("scroll", drawDesktop, true);
  win.addEventListener("resize", drawDesktop);
  const inLayer = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest?.("#inspector-layer");
  new win.MutationObserver((records) => {
    const { ui } = getState();
    if ((ui.inspector || ui.component) && records.some((record) => !inLayer(record.target))) drawDesktop();
  }).observe(win.document.body, { subtree: true, childList: true, attributes: true, characterData: true });
});
