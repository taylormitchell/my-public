#!/usr/bin/env bun
// Prints the AeroSpace tree for a workspace. AeroSpace exposes only each window's parent layout,
// so containers are inferred from window frames: one level of nesting under the root.
import { $ } from "bun";

type Window = {
  "window-id": number;
  "app-name": string;
  "window-title": string;
  "window-parent-container-layout": string;
  "workspace-root-container-layout": string;
};
type Frame = { X: number; Y: number; Width: number; Height: number };
type Node = { layout: string; start: number; windows: Window[] } | { window: Window; start: number };

const workspace = process.argv[2] ?? "focused";
const windows: Window[] = await $`aerospace list-windows --workspace ${workspace} --json --format ${"%{window-id} %{app-name} %{window-title} %{window-parent-container-layout} %{workspace-root-container-layout}"}`.json();
if (windows.length === 0) {
  console.log(`workspace ${workspace}: empty`);
  process.exit(0);
}
const focusedId = Number((await $`aerospace list-windows --focused --format %{window-id}`.nothrow().text()).trim());
const frames: Record<string, Frame> = JSON.parse(
  await $`osascript -l JavaScript -e ${'ObjC.import("CoreGraphics"); const l = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(0, 0))); JSON.stringify(Object.fromEntries(l.map(w => [w.kCGWindowNumber, w.kCGWindowBounds])))'}`.text(),
);

const isTiled = (layout: string) => /^[hv]_(tiles|accordion)$/.test(layout);
const rootLayout = windows[0]["workspace-root-container-layout"];
const rootAxis = rootLayout.startsWith("h") ? "X" : "Y";
const frame = (w: Window) => frames[w["window-id"]];
const label = (w: Window) =>
  [w["app-name"], w["window-title"] && `: ${w["window-title"].slice(0, 60)}`, w["window-id"] === focusedId && "  *"]
    .filter(Boolean)
    .join("");

const rootChildren: Node[] = [];
const containers = new Map<string, { layout: string; start: number; windows: Window[] }>();
for (const w of windows.filter((w) => isTiled(w["window-parent-container-layout"]))) {
  const layout = w["window-parent-container-layout"];
  const start = frame(w)[rootAxis];
  if (layout === rootLayout) {
    rootChildren.push({ window: w, start });
    continue;
  }
  const key = `${layout}@${start}`;
  if (!containers.has(key)) {
    const container = { layout, start, windows: [] };
    containers.set(key, container);
    rootChildren.push(container);
  }
  containers.get(key)!.windows.push(w);
}
rootChildren.sort((a, b) => a.start - b.start);

console.log(`workspace ${workspace === "focused" ? (await $`aerospace list-workspaces --focused`.text()).trim() : workspace}  ${rootLayout}`);
rootChildren.forEach((node, i) => {
  const last = i === rootChildren.length - 1;
  const branch = last ? "└── " : "├── ";
  if ("window" in node) {
    console.log(branch + label(node.window));
    return;
  }
  console.log(branch + node.layout);
  const axis = node.layout.startsWith("h") ? "X" : "Y";
  const children = [...node.windows].sort((a, b) => frame(a)[axis] - frame(b)[axis]);
  children.forEach((w, j) => {
    console.log(`${last ? "    " : "│   "}${j === children.length - 1 ? "└── " : "├── "}${label(w)}`);
  });
});

const untiled = windows.filter((w) => !isTiled(w["window-parent-container-layout"]));
for (const w of untiled) console.log(`(${w["window-parent-container-layout"]}) ${label(w)}`);
