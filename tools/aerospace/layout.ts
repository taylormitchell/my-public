#!/usr/bin/env bun
// Arranges the focused workspace into a named layout. Run by the Raycast script commands in raycast-scripts/.
//   opencode  OpenCode on the left, every other window stacked on the right
//   ori       Ori narrow on the far left, OpenCode next, every other window stacked on the right
//   stacked   every window stacked full screen
import { $ } from "bun";

const oriWidth = 336;
const openCodeFraction = 0.25;

type Window = {
  "window-id": number;
  "app-name": string;
  "window-parent-container-layout": string;
};

const mode = process.argv[2];
if (!["opencode", "ori", "stacked"].includes(mode)) {
  console.error("usage: layout.ts opencode|ori|stacked");
  process.exit(1);
}

const ws = (await $`aerospace list-workspaces --focused`.text()).trim();
const windows: Window[] = await $`aerospace list-windows --workspace ${ws} --json --format ${"%{window-id} %{app-name} %{window-parent-container-layout}"}`.json();
const tiled = windows.filter((w) => /^[hv]_(tiles|accordion)$/.test(w["window-parent-container-layout"]));
if (tiled.length < 2) process.exit(0);

const focusedId = Number((await $`aerospace list-windows --focused --format %{window-id}`.nothrow().text()).trim());
const anchor = tiled.find((w) => w["window-id"] === focusedId) ?? tiled[0];
const openCode = tiled.find((w) => w["app-name"] === "OpenCode");
const ori = tiled.find((w) => w["app-name"] === "Ori");

async function screenWidth() {
  const screen = Number((await $`aerospace list-monitors --focused --format %{monitor-appkit-nsscreen-screens-id}`.text()).trim());
  return Number(
    (await $`osascript -l JavaScript -e ${`ObjC.import("AppKit"); ObjC.unwrap($.NSScreen.screens)[${screen - 1}].visibleFrame.size.width`}`.text()).trim(),
  );
}

await $`aerospace flatten-workspace-tree --workspace ${ws}`;

if (mode === "stacked") {
  await $`aerospace layout --window-id ${anchor["window-id"]} h_accordion`;
} else {
  const main = (openCode ?? anchor)["window-id"];
  const total = await screenWidth();
  await $`aerospace layout --window-id ${main} v_accordion`;
  await $`aerospace move --window-id ${main} --boundaries-action create-implicit-container left`;
  await $`aerospace resize --window-id ${main} width ${Math.round(total * openCodeFraction)}`;
  if (mode === "ori" && ori && ori["window-id"] !== main) {
    await $`aerospace move --window-id ${ori["window-id"]} left`;
    await $`aerospace move --window-id ${ori["window-id"]} left`;
    await $`aerospace resize --window-id ${main} width ${Math.round(total * openCodeFraction)}`;
    await $`aerospace resize --window-id ${ori["window-id"]} width ${oriWidth}`;
  }
}

await $`aerospace focus --window-id ${anchor["window-id"]}`;
