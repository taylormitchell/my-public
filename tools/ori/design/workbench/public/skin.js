// The page every skin frame loads: `?skin=<id>` picks a skin module, `update(model, host)` draws it, and a press anywhere sends the node's Action to the host.
import { colorOf } from "/core.js";
const params = new URLSearchParams(location.search);
const skin = (await import(`/skins/${params.get("skin")}.js`)).default;
const { host } = window.parent.workbench;
document.title = skin.name;

const style = document.createElement("style");
style.textContent = skin.css ?? "";
const links = [];
if (skin.webCss) {
  const { href } = await (await fetch("/wb/web-css")).json();
  const text = await (await fetch(href)).text();
  const media = text.replace(/@media not all and \(hover: hover\) and \(pointer: fine\)/g, skin.input === "touch" ? "@media all" : "@media not all").replace(/@media \(hover: hover\) and \(pointer: fine\)/g, skin.input === "touch" ? "@media not all" : "@media all");
  const sheet = document.createElement("style");
  sheet.textContent = media;
  document.head.append(sheet);
}
document.head.append(style);

let acts = [];
let overlayOn = false;
let latest;
const root = document.getElementById("skin");

export function update(model) {
  latest = model;
  const scrollers = [...document.querySelectorAll("[data-scroll]")].map((el) => [el.dataset.scroll, el.scrollTop]);
  const pass = skin.render(model);
  root.innerHTML = pass.html;
  acts = pass.acts;
  for (const [name, top] of scrollers) { const el = document.querySelector(`[data-scroll="${name}"]`); if (el) el.scrollTop = top; }
  drawOverlay();
}
window.update = update;

root.addEventListener("click", (event) => {
  if (event.target.closest("[data-back]")) return host.back();
  const goto = event.target.closest("[data-goto]");
  if (goto) return host.goto(goto.dataset.goto);
  const act = event.target.closest("[data-act]");
  const row = event.target.closest("[data-row-key]");
  if (act) host.press(acts[Number(act.dataset.act)], skin.id, row?.dataset.rowKey);
  else if (row) host.cursor(row.dataset.rowKey);
});
root.addEventListener("contextmenu", (event) => {
  const row = event.target.closest("[data-row-key]");
  if (!row) return;
  event.preventDefault();
  host.press({ kind: "row-menu", key: row.dataset.rowKey, verb: "menu" }, skin.id);
});
document.addEventListener("click", (event) => { if (!event.target.closest("[data-menu]")) host.closeMenu(); }, true);
for (const type of ["keydown", "keyup"]) document.addEventListener(type, (event) => { if (event.key === "Alt") host.option(type === "keydown"); });

const layer = document.getElementById("overlay");
export function setOverlay(on) { overlayOn = on; drawOverlay(); }
window.setOverlay = setOverlay;
function drawOverlay() {
  layer.innerHTML = "";
  if (!overlayOn) return;
  const seen = new Set();
  for (const el of document.querySelectorAll("#skin [data-component]")) {
    const id = el.dataset.component;
    if (!id) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const color = colorOf(id);
    const box = document.createElement("div");
    box.className = "ov-box";
    box.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;border-color:${color}`;
    const tag = document.createElement("span");
    tag.className = "ov-tag";
    tag.textContent = id;
    tag.style.background = color;
    tag.addEventListener("click", (event) => { event.stopPropagation(); host.openComponent(id); });
    box.append(tag);
    layer.append(box);
  }
}
document.addEventListener("scroll", () => overlayOn && drawOverlay(), true);
window.addEventListener("resize", drawOverlay);
const overlayStyle = document.createElement("style");
overlayStyle.textContent = "#overlay{position:fixed;inset:0;pointer-events:none;z-index:9999}.ov-box{position:fixed;border:1.5px solid;border-radius:2px;background:rgba(255,255,255,.04)}.ov-tag{position:absolute;left:-1px;top:-1px;transform:translateY(-100%);font:600 9px/1.3 ui-monospace,Menlo,monospace;color:#fff;padding:0 3px;border-radius:2px 2px 2px 0;pointer-events:auto;cursor:pointer;white-space:nowrap}";
document.head.append(overlayStyle);
host.ready(skin.id, window);
