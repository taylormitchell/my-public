// The component inspector over one side's document. On desktop (Ori web in the frame) a component's elements carry its kebab-case name in
// `data-component`, inside unfocused panes' shadow roots too; on iOS they match the component's selectors in components.json.
const plainText = (s) => String(s ?? "").replace(/\*\*|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
const escHtml = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The glossary definition of a component, or the mapping's own definition when no term fits. */
export function definitionOf(component, index) {
  if (component.term) return plainText(index?.terms.get(component.term.toLowerCase())?.meaning ?? `(“${component.term}” is not in glossary.md)`);
  return component.definition ?? "";
}

export const componentId = (name) => name.toLowerCase().replaceAll(" ", "-");
/** Whether a component exists on a platform: web stamps it on desktop (`"web": true`), selectors find it in the iPhone skin (`skin`). */
export const onPlatform = (component, platform) => platform === "desktop" ? component.web === true : (component.skin ?? []).length > 0;

/** Web's `data-variant` tokens (`dimension:value`, space-separated) as a map. */
export const variantsOf = (value) => Object.fromEntries((value ?? "").split(" ").filter((token) => token.includes(":")).map((token) => [token.slice(0, token.indexOf(":")), token.slice(token.indexOf(":") + 1)]));

/** The inspected element's variants (components.json "variants": dimension -> values and the skin's data attribute; web stamps `data-variant`), read from it or the nearest element that carries them. */
export function detailsOf(el, component, platform) {
  const out = {};
  for (const [dimension, variant] of Object.entries(component.variants ?? {})) {
    const value = platform === "desktop"
      ? variantsOf(el.closest(`[data-variant*="${dimension}:"]`)?.getAttribute("data-variant"))[dimension]
      : variant.skin && el.closest(`[${variant.skin}]`)?.getAttribute(variant.skin);
    if (value) out[dimension] = value;
  }
  return out;
}

/** The trees to search: the document, plus on desktop each unfocused pane's open shadow root. */
function roots(doc, platform) {
  if (platform !== "desktop") return [doc];
  return [doc, ...Array.from(doc.querySelectorAll(".pane .mirror"), (host) => host.shadowRoot).filter(Boolean)];
}
function elementsOf(root, name, component, platform) {
  if (platform === "desktop") return component.web === true ? root.querySelectorAll(`[data-component~="${componentId(name)}"]`) : [];
  return (component.skin ?? []).flatMap((selector) => Array.from(root.querySelectorAll(selector)));
}
const typeWord = (t) => t === "heading" ? "text (heading)" : t;

export function drawInspector(doc, core, platform) {
  const { ui } = core.getState();
  const { components } = core.knowledge.mapping;
  let layer = doc.getElementById("inspector-layer");
  if (!layer) {
    layer = doc.createElement("div");
    layer.id = "inspector-layer";
    layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:99999;";
    doc.body.appendChild(layer);
  }
  layer.innerHTML = "";
  if (!ui.inspector && !ui.component) return;
  const other = platform === "desktop" ? "ios" : "desktop";
  const width = doc.documentElement.clientWidth;
  const height = doc.documentElement.clientHeight;
  const boxes = [];
  for (const [name, component] of Object.entries(components)) {
    const chosen = ui.component === name;
    if (!ui.inspector && !chosen) continue;
    if (component.via || component.kind === "action") continue;
    const only = !onPlatform(component, other);
    for (const root of roots(doc, platform)) {
      for (const el of elementsOf(root, name, component, platform)) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0 || rect.bottom < 0 || rect.top > height) continue;
        const style = doc.defaultView.getComputedStyle(el);
        if (style.visibility === "hidden" || Number(style.opacity) < 0.05) continue;
        const top = root.elementFromPoint(Math.min(rect.left + rect.width / 2, width - 1), rect.top + Math.min(rect.height / 2, 10));
        if (top && !el.contains(top) && !top.contains(el)) continue;
        boxes.push({ name, component, rect, only, chosen, detail: detailsOf(el, component, platform) });
      }
    }
  }
  boxes.sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height);
  const labelled = new Set();
  const tip = doc.createElement("div");
  tip.className = "inspector-tip";
  tip.style.cssText = "position:fixed;display:none;max-width:300px;z-index:2;font:12px/1.4 -apple-system,system-ui,sans-serif;color:#1d1d1f;background:rgba(255,255,255,.97);border:1px solid rgba(0,0,0,.12);border-radius:8px;padding:8px 10px;box-shadow:0 8px 30px rgba(0,0,0,.18);pointer-events:none;";
  for (const { name, component, rect, only, chosen, detail } of boxes) {
    const box = doc.createElement("div");
    box.className = "inspector-box";
    box.dataset.component = name;
    if (detail.type) box.dataset.type = detail.type;
    if (detail.kind) box.dataset.kind = detail.kind;
    box.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;border:${chosen ? 2.5 : 1.5}px ${only ? "dashed" : "solid"} ${component.color};border-radius:4px;background:${component.color}${chosen ? "2a" : "14"};box-sizing:border-box;${ui.inspector ? "pointer-events:auto;cursor:help;" : ""}${chosen ? `box-shadow:0 0 0 3px ${component.color}55;` : ""}`;
    if (!labelled.has(name)) {
      const label = doc.createElement("span");
      const right = rect.left + 140 > width;
      label.textContent = only ? `${name} · ${platform === "desktop" ? "desktop" : "iOS"} only` : name;
      label.style.cssText = `position:absolute;${right ? "right:-1px" : "left:-1px"};top:-1px;transform:translateY(${rect.top < 14 ? "0" : "-100%"});font:600 9.5px/1.25 -apple-system,system-ui,sans-serif;color:#fff;background:${component.color};padding:1px 4px;border-radius:3px;white-space:nowrap;`;
      box.appendChild(label);
      labelled.add(name);
    }
    if (ui.inspector) {
      box.addEventListener("mousemove", (event) => {
        const pa = (component.pa ?? []).join(", ");
        tip.innerHTML = `<div style="font-weight:700;color:${component.color}">${escHtml(name)}${component.term && component.term !== name ? ` <span style="color:#86868b;font-weight:500">· glossary: ${escHtml(component.term)}</span>` : ""}${component.term ? "" : ' <span style="color:#86868b;font-weight:500">· no glossary term</span>'}</div>${Object.keys(detail).length ? `<div style="margin-top:3px;font-weight:600">${Object.entries(detail).map(([k, v]) => `${escHtml(k)}: ${escHtml(k === "type" ? typeWord(v) : v)}`).join(" · ")}</div>` : ""}<div style="margin-top:3px">${escHtml(definitionOf(component, core.knowledge.index))}</div>${pa ? `<div style="margin-top:4px;color:#86868b">${pa}</div>` : ""}<div style="margin-top:4px;color:#0a84ff">Click for contracts</div>`;
        tip.style.display = "block";
        tip.style.left = `${Math.min(event.clientX + 12, width - 310)}px`;
        tip.style.top = `${Math.min(event.clientY + 14, height - tip.offsetHeight - 8)}px`;
      });
      box.addEventListener("mouseleave", () => { tip.style.display = "none"; });
      box.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        core.dispatch("inspect component", { name, detail: { ...detail, platform: platform === "desktop" ? "Ori web" : "iOS" } }, `${platform === "desktop" ? "desktop" : "iOS"} · inspector click`);
      });
    }
    layer.appendChild(box);
  }
  layer.appendChild(tip);
}

/** Hold Option (Alt) in either skin to show the inspector while held. It waits 350 ms, so Option-click and Option-keys don't trigger it. */
export function watchOption(win, core) {
  let timer = null;
  let shown = false;
  const cancel = () => { clearTimeout(timer); timer = null; };
  win.addEventListener("keydown", (event) => {
    if (event.key !== "Alt") return cancel();
    if (timer || shown) return;
    timer = setTimeout(() => { timer = null; shown = true; core.dispatch("set inspector", { on: true }, "hold ⌥"); }, 350);
  });
  win.addEventListener("pointerdown", () => { if (!shown) cancel(); }, true);
  const release = () => { cancel(); if (shown) { shown = false; core.dispatch("set inspector", { on: false }, "release ⌥"); } };
  win.addEventListener("keyup", (event) => { if (event.key === "Alt") release(); });
  win.addEventListener("blur", release);
}

/** Which gap among `keys` (rows other than the dragged one) the pointer is in, from each row element's midpoint. */
export function gapAt(doc, keys, y) {
  let gap = 0;
  for (const key of keys) {
    const el = doc.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.top + rect.height / 2 < y) gap++;
  }
  return gap;
}

/** Where to draw the drop line for the drag's current gap: under the row above it, or over the row below, at the drop depth. */
export function indicatorRect(doc, drag, rowDepth, indent, glyphSelector) {
  if (!drag || drag.gap === null) return null;
  const above = drag.keys[drag.gap - 1];
  const below = drag.keys[drag.gap];
  const key = above ?? below;
  if (!key) return null;
  const el = doc.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const glyph = el.querySelector(glyphSelector);
  const glyphLeft = glyph ? glyph.getBoundingClientRect().left : rect.left + 20;
  const left = glyphLeft + (drag.depth - rowDepth(key)) * indent;
  return { left, top: above ? rect.bottom - 1 : rect.top - 2, width: Math.max(40, rect.right - left - 8) };
}
