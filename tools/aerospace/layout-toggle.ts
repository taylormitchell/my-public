#!/usr/bin/env bun
// Toggles the focused workspace between every window stacked full screen (h_accordion)
// and OpenCode on the left at 25% with every other window stacked on the right.
import { $ } from "bun";

const leftFraction = 0.25;

type Window = {
  "window-id": number;
  "app-name": string;
  "window-parent-container-layout": string;
  "workspace-root-container-layout": string;
};

const ws = (await $`aerospace list-workspaces --focused`.text()).trim();
const windows: Window[] = await $`aerospace list-windows --workspace ${ws} --json --format ${"%{window-id} %{app-name} %{window-parent-container-layout} %{workspace-root-container-layout}"}`.json();
const tiled = windows.filter((w) => /^[hv]_(tiles|accordion)$/.test(w["window-parent-container-layout"]));
if (tiled.length < 2) process.exit(0);

const focusedId = Number((await $`aerospace list-windows --focused --format %{window-id}`.nothrow().text()).trim());
const anchor = tiled.find((w) => w["window-id"] === focusedId) ?? tiled[0];

if (tiled[0]["workspace-root-container-layout"].endsWith("accordion")) {
  const main = (tiled.find((w) => w["app-name"] === "OpenCode") ?? anchor)["window-id"];
  const screen = Number((await $`aerospace list-monitors --focused --format %{monitor-appkit-nsscreen-screens-id}`.text()).trim());
  const total = Number(
    (await $`osascript -l JavaScript -e ${`ObjC.import("AppKit"); ObjC.unwrap($.NSScreen.screens)[${screen - 1}].visibleFrame.size.width`}`.text()).trim(),
  );

  await $`aerospace flatten-workspace-tree --workspace ${ws}`;
  await $`aerospace layout --window-id ${main} v_accordion`;
  await $`aerospace move --window-id ${main} --boundaries-action create-implicit-container left`;
  await $`aerospace resize --window-id ${main} width ${Math.round(total * leftFraction)}`;
} else {
  await $`aerospace flatten-workspace-tree --workspace ${ws}`;
  await $`aerospace layout --window-id ${anchor["window-id"]} h_accordion`;
}

await $`aerospace focus --window-id ${anchor["window-id"]}`;
