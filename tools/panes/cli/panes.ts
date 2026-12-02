#!/usr/bin/env bun
import { Argument, Command } from "commander";
import { z } from "zod";
import {
  Axis,
  LayoutRequest,
  NodeSpec,
  assignWindows,
  createWorkspace,
  deleteWorkspace,
  focusWindow,
  getState,
  listActions,
  listCommands,
  removePane,
  runAction,
  runCommand,
  setFractions,
  setLayout,
  splitPane,
  switchWorkspace,
  unassignWindows,
  updateWorkspace,
  type Node,
  type State,
} from "../lib/client";

const intSchema = z.coerce.number().int();
const idSchema = z.coerce.number().int().min(0);
type Window = State["floating"][number];

function printWindow(window: Window, state: State, indent: string) {
  const marker = window.id === state.focusedWindow ? "*" : " ";
  console.log(`${indent}${marker} ${window.id}  ${window.app}  ${window.title}`);
}

function printNode(node: Node, state: State, indent: string, path: number[], fraction?: number) {
  const share = fraction === undefined ? "" : `${Math.round(fraction * 100)}%  `;
  if (node.type === "pane") {
    const focused = node.id === state.focusedPane ? " (focused)" : "";
    console.log(`${indent}${share}pane ${node.id}${focused}`);
    for (const window of node.windows) printWindow(window, state, `${indent}  `);
    return;
  }
  console.log(`${indent}${share}split ${node.axis}  path [${path.join(",")}]`);
  node.children.forEach((child, index) => printNode(child.node, state, `${indent}  `, [...path, index], child.fraction));
}

function printWorkspaces(state: State) {
  for (const [position, workspace] of state.workspaces.entries()) {
    const marker = workspace.current ? "*" : " ";
    console.log(`${marker} ${position + 1}  ${workspace.name}  (id ${workspace.id}, ${workspace.panes} panes, ${workspace.windows.length} windows)`);
  }
}

function printState(state: State) {
  const current = state.workspaces.find((workspace) => workspace.id === state.currentWorkspace);
  console.log(`workspace ${state.currentWorkspace}  ${current?.name ?? ""}  (${state.workspaces.length} total)`);
  printNode(state.root, state, "", []);
  if (state.elsewhere.length > 0) {
    console.log("Elsewhere");
    for (const window of state.elsewhere) console.log(`    ${window.id}  ${window.app}  ${window.title}  [${window.workspaces.join(", ")}]`);
  }
  if (state.unassigned.length > 0) {
    console.log("Unassigned");
    for (const window of state.unassigned) printWindow(window, state, "  ");
  }
  if (state.floating.length > 0) {
    console.log("Floating");
    for (const window of state.floating) printWindow(window, state, "  ");
  }
  if (state.newPane !== undefined) console.log(`new pane ${state.newPane}`);
  if (state.newWorkspace !== undefined) console.log(`new workspace ${state.newWorkspace}`);
}

function parsePath(path: string) {
  return path.split("/").filter((part) => part !== "").map((part) => idSchema.parse(part));
}

const program = new Command().name("panes").description("Control the Panes window manager on the Mac");

program
  .command("state")
  .description("Show the pane tree, unassigned and floating windows")
  .option("--json", "print the raw state")
  .action(async (options: { json?: boolean }) => {
    const state = await getState();
    if (options.json) console.log(JSON.stringify(state, null, 2));
    else printState(state);
  });

program
  .command("actions")
  .description("List actions with their shortcuts")
  .action(async () => {
    for (const action of await listActions()) {
      console.log(`${action.name.padEnd(22)} ${(action.shortcut ?? "").padEnd(4)} ${action.title}`);
    }
  });

program
  .command("run")
  .description("Run an action on the focused window or pane")
  .argument("<action>")
  .action(async (action: string) => printState(await runAction(action)));

program
  .command("commands")
  .description("List scripted commands from tools/panes/commands")
  .action(async () => {
    for (const command of await listCommands()) {
      console.log(`${command.name.padEnd(28)} ${(command.input ?? "").padEnd(20)} ${command.description ?? ""}`);
    }
  });

program
  .command("run-command")
  .description("Run a scripted command by name")
  .argument("<name>")
  .argument("[input]", "value for commands that ask for input")
  .action(async (name: string, input?: string) => console.log(JSON.stringify(await runCommand(name, input))));

program
  .command("split")
  .description("Split a pane; the new empty pane goes right (horizontal) or below (vertical)")
  .argument("<pane>")
  .addArgument(new Argument("<axis>").choices(Axis.options))
  .action(async (pane: string, axis: z.infer<typeof Axis>) => printState(await splitPane(idSchema.parse(pane), axis)));

program
  .command("remove")
  .description("Remove a pane; its windows go to the nearest sibling pane")
  .argument("<pane>")
  .action(async (pane: string) => printState(await removePane(idSchema.parse(pane))));

program
  .command("assign")
  .description("Put windows into a pane, first on top; unassigned windows are restored")
  .argument("<pane>")
  .argument("<windowIds...>")
  .action(async (pane: string, ids: string[]) => printState(await assignWindows(idSchema.parse(pane), ids.map((id) => intSchema.parse(id)))));

program
  .command("unassign")
  .description("Park windows off-screen and take them out of their panes")
  .argument("[windowIds...]")
  .option("--all", "unassign every assigned window")
  .action(async (ids: string[], options: { all?: boolean }) =>
    printState(await unassignWindows(options.all ? { all: true } : { windows: ids.map((id) => intSchema.parse(id)) })),
  );

program
  .command("fractions")
  .description("Set how a split divides its space, such as: panes fractions / 1 3 (root split) or panes fractions 1/0 2 1")
  .argument("<path>", "child indexes from the root separated by /, or / for the root split")
  .argument("<fractions...>", "one number per child")
  .action(async (path: string, fractions: string[]) =>
    printState(await setFractions(parsePath(path), fractions.map((fraction) => z.coerce.number().gt(0).parse(fraction)))),
  );

program
  .command("focus")
  .description("Focus a window and bring it to the top of its pane")
  .argument("<windowId>")
  .action(async (id: string) => printState(await focusWindow(intSchema.parse(id))));

program
  .command("layout")
  .description("Declare the pane tree")
  .argument(
    "<root>",
    'pane tree as JSON, such as \'{"split":"horizontal","children":[{"fraction":0.25,"node":{"pane":{"apps":["OpenCode"]}}},{"node":{"pane":{"rest":true}}}]}\'',
  )
  .option("--workspace <id>", "arrange this workspace without switching to it")
  .action(async (root: string, options: { workspace?: string }) =>
    printState(await setLayout(LayoutRequest.parse({ root: JSON.parse(root), workspace: options.workspace && idSchema.parse(options.workspace) }))),
  );

program
  .command("workspaces")
  .description("List workspaces; * marks the current one")
  .action(async () => printWorkspaces(await getState()));

program
  .command("log")
  .description("Print the last lines of ~/Library/Logs/Panes/panes.log (run on the Mac)")
  .option("-n <lines>", "Number of lines", "50")
  .action(async (options: { n: string }) => {
    const file = Bun.file(`${process.env.HOME}/Library/Logs/Panes/panes.log`);
    if (!(await file.exists())) throw new Error("No log file yet");
    const lines = (await file.text()).trimEnd().split("\n");
    console.log(lines.slice(-idSchema.parse(options.n)).join("\n"));
  });

const workspace = program.command("ws").description("Create, switch, rename, reorder and delete workspaces");

workspace
  .command("new")
  .description("Add a workspace (not switched to), optionally with a pane tree as JSON like the layout command")
  .argument("<name>")
  .argument("[root]", "pane tree as JSON")
  .action(async (name: string, root?: string) => printState(await createWorkspace({ name, root: root === undefined ? undefined : NodeSpec.parse(JSON.parse(root)) })));

workspace
  .command("switch")
  .description("Make a workspace current")
  .argument("<id>")
  .action(async (id: string) => printState(await switchWorkspace(idSchema.parse(id))));

workspace
  .command("rename")
  .argument("<id>")
  .argument("<name>")
  .action(async (id: string, name: string) => printState(await updateWorkspace(idSchema.parse(id), { name })));

workspace
  .command("move")
  .description("Move a workspace to a position in the list, 0 first")
  .argument("<id>")
  .argument("<index>")
  .action(async (id: string, index: string) => printState(await updateWorkspace(idSchema.parse(id), { index: idSchema.parse(index) })));

workspace
  .command("rm")
  .description("Delete a workspace; its windows that are in no other workspace become unassigned")
  .argument("<id>")
  .action(async (id: string) => printState(await deleteWorkspace(idSchema.parse(id))));

await program.parseAsync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
