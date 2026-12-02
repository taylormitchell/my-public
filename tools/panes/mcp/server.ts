#!/usr/bin/env bun
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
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
} from "../lib/client";

const Spec = z.object({
  info: z.object({ description: z.string() }),
  paths: z.record(z.string(), z.record(z.string(), z.object({ operationId: z.string(), summary: z.string() }))),
  components: z.object({ schemas: z.object({ ActionName: z.object({ enum: z.array(z.string()) }) }) }),
});

const spec = Spec.parse(await Bun.file(new URL("../api/openapi.json", import.meta.url)).json());
const operations = Object.values(spec.paths).flatMap((methods) => Object.values(methods));

function summary(operationId: string) {
  const operation = operations.find((candidate) => candidate.operationId === operationId);
  if (operation === undefined) throw new Error(`openapi.json has no operation ${operationId}`);
  return operation.summary;
}

function oneOf(values: string[]): [string, ...string[]] {
  const [first, ...rest] = values;
  if (first === undefined) throw new Error("openapi.json lists no ActionName values");
  return [first, ...rest];
}

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

const paneId = z.number().int().min(0).describe("Pane id from get_state.");
const workspaceId = z.number().int().min(0).describe("Workspace id from get_state.");
const windowId = z.number().int().describe("Window id (CGWindowID) from get_state.");

const server = new McpServer({ name: "panes", version: "0.2.0" }, { instructions: spec.info.description });

server.registerTool("get_state", { description: summary("getState") }, async () => json(await getState()));

server.registerTool("list_actions", { description: summary("listActions") }, async () => json(await listActions()));

server.registerTool(
  "run_action",
  {
    description: summary("runAction"),
    inputSchema: { name: z.enum(oneOf(spec.components.schemas.ActionName.enum)).describe("Action name, as listed by list_actions.") },
  },
  async ({ name }) => json(await runAction(name)),
);

server.registerTool(
  "split_pane",
  {
    description: summary("splitPane"),
    inputSchema: { pane: paneId, axis: Axis.describe("horizontal: new pane to the right. vertical: new pane below.") },
  },
  async ({ pane, axis }) => json(await splitPane(pane, axis)),
);

server.registerTool("remove_pane", { description: summary("removePane"), inputSchema: { pane: paneId } }, async ({ pane }) =>
  json(await removePane(pane)),
);

server.registerTool(
  "assign_windows",
  {
    description: summary("assignWindows"),
    inputSchema: { pane: paneId, windows: z.array(windowId).describe("Window ids in stacking order, first on top.") },
  },
  async ({ pane, windows }) => json(await assignWindows(pane, windows)),
);

server.registerTool(
  "unassign_windows",
  {
    description: summary("unassignWindows"),
    inputSchema: {
      windows: z.array(windowId).optional().describe("Windows to unassign."),
      all: z.boolean().optional().describe("Unassign every assigned window."),
    },
  },
  async (target) => json(await unassignWindows(target)),
);

server.registerTool(
  "set_fractions",
  {
    description: summary("setFractions"),
    inputSchema: {
      path: z.array(z.number().int().min(0)).describe("Child indexes from the root to the split. Empty for the root split."),
      fractions: z.array(z.number().gt(0)).describe("One share per child of the split, in order; scaled to sum to 1."),
    },
  },
  async ({ path, fractions }) => json(await setFractions(path, fractions)),
);

server.registerTool("focus_window", { description: summary("focusWindow"), inputSchema: { id: windowId } }, async ({ id }) =>
  json(await focusWindow(id)),
);

server.registerTool("set_layout", { description: summary("setLayout"), inputSchema: LayoutRequest.shape }, async (layout) =>
  json(await setLayout(layout)),
);

server.registerTool(
  "create_workspace",
  {
    description: summary("createWorkspace"),
    inputSchema: { name: z.string().min(1), root: NodeSpec.optional().describe("Pane tree to build, as for set_layout. Default: one empty pane.") },
  },
  async ({ name, root }) => json(await createWorkspace({ name, root })),
);

server.registerTool("switch_workspace", { description: summary("switchWorkspace"), inputSchema: { id: workspaceId } }, async ({ id }) =>
  json(await switchWorkspace(id)),
);

server.registerTool(
  "update_workspace",
  {
    description: summary("updateWorkspace"),
    inputSchema: {
      id: workspaceId,
      name: z.string().min(1).optional().describe("New name."),
      index: z.number().int().min(0).optional().describe("New position in the workspace list, 0 first."),
    },
  },
  async ({ id, ...update }) => json(await updateWorkspace(id, update)),
);

server.registerTool("delete_workspace", { description: summary("deleteWorkspace"), inputSchema: { id: workspaceId } }, async ({ id }) =>
  json(await deleteWorkspace(id)),
);

server.registerTool("list_commands", { description: summary("listCommands") }, async () => json(await listCommands()));

server.registerTool(
  "run_command",
  {
    description: summary("runCommand"),
    inputSchema: {
      name: z.string().describe("Command name, as listed by list_commands."),
      input: z.string().optional().describe("Value passed to the script as its first argument; needed when the command has an input label."),
    },
  },
  async ({ name, input }) => json(await runCommand(name, input)),
);

await server.connect(new StdioServerTransport());
