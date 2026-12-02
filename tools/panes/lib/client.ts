import { z } from "zod";

export const panesUrl = process.env.PANES_URL ?? "http://127.0.0.1:7383";

const Window = z.object({
  id: z.number().int(),
  app: z.string(),
  title: z.string(),
});

export const Axis = z.enum(["horizontal", "vertical"]);
export type Axis = z.infer<typeof Axis>;

type Window = z.infer<typeof Window>;
export type Node =
  | { type: "pane"; id: number; windows: Window[] }
  | { type: "split"; axis: Axis; children: { fraction: number; node: Node }[] };

const Node: z.ZodType<Node> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal("pane"), id: z.number().int(), windows: z.array(Window) }),
    z.object({
      type: z.literal("split"),
      axis: Axis,
      children: z.array(z.object({ fraction: z.number(), node: Node })),
    }),
  ]),
);

const Pane = z.object({
  id: z.number().int(),
  frame: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  windows: z.array(Window),
});

const Workspace = z.object({
  id: z.number().int(),
  name: z.string(),
  current: z.boolean(),
  panes: z.number().int(),
  windows: z.array(Window),
});

const ElsewhereWindow = Window.extend({ workspaces: z.array(z.string()) });

export const State = z.object({
  focusedPane: z.number().int(),
  zoomedPane: z.number().int().nullable(),
  focusedWindow: z.number().int().nullable(),
  root: Node,
  panes: z.array(Pane),
  unassigned: z.array(Window),
  floating: z.array(Window),
  currentWorkspace: z.number().int(),
  workspaces: z.array(Workspace),
  elsewhere: z.array(ElsewhereWindow),
  newPane: z.number().int().optional(),
  newWorkspace: z.number().int().optional(),
});
export type State = z.infer<typeof State>;

export const Command = z.object({
  name: z.string(),
  input: z.string().nullable(),
  description: z.string().nullable(),
  file: z.string(),
});
export type Command = z.infer<typeof Command>;

export const Action = z.object({
  name: z.string(),
  title: z.string(),
  shortcut: z.string().nullable(),
  description: z.string(),
});
export type Action = z.infer<typeof Action>;

export type NodeSpec =
  | { pane: { apps?: string[]; windows?: number[]; rest?: boolean } }
  | { split: Axis; children: { fraction?: number; node: NodeSpec }[] };

export const NodeSpec: z.ZodType<NodeSpec> = z.lazy(() =>
  z.union([
    z.object({
      pane: z.object({
        apps: z.array(z.string()).optional().describe("App names whose windows go into this pane, such as Safari."),
        windows: z.array(z.number().int()).optional().describe("Window ids that go into this pane, first on top. These win over apps."),
        rest: z.boolean().optional().describe("Assigned windows that match no pane go here."),
      }),
    }),
    z.object({
      split: Axis.describe("horizontal: children left to right. vertical: children top to bottom."),
      children: z
        .array(
          z.object({
            fraction: z.number().gt(0).lt(1).optional().describe("Share of the split's space. Omit to share what is left evenly."),
            node: NodeSpec,
          }),
        )
        .min(1),
    }),
  ]),
);

export const LayoutRequest = z.object({
  root: NodeSpec.describe("The whole pane tree to build."),
  workspace: z.number().int().min(0).optional().describe("Workspace id to arrange, without switching to it. Default: the current workspace."),
});
export type LayoutRequest = z.infer<typeof LayoutRequest>;

export class PanesError extends Error {}

const ErrorBody = z.object({ error: z.string() });

function isConnectionRefused(error: unknown) {
  return error instanceof Error && "code" in error && (error.code === "ConnectionRefused" || error.code === "ECONNREFUSED");
}

async function request(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(new URL(path, panesUrl), {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    if (isConnectionRefused(error)) throw new PanesError("Panes is not running on this Mac");
    if (error instanceof Error && error.name === "TimeoutError") throw new PanesError("Panes did not answer on this Mac within 5 seconds");
    throw error;
  }
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new PanesError(ErrorBody.safeParse(json).data?.error ?? `Panes returned HTTP ${response.status}`);
  return json;
}

export async function getState(): Promise<State> {
  return State.parse(await request("GET", "/state"));
}

export async function listActions(): Promise<Action[]> {
  return z.array(Action).parse(await request("GET", "/actions"));
}

export async function runAction(name: string): Promise<State> {
  return State.parse(await request("POST", `/actions/${encodeURIComponent(name)}`));
}

export async function splitPane(pane: number, axis: Axis): Promise<State> {
  return State.parse(await request("POST", `/panes/${pane}/split`, { axis }));
}

export async function removePane(pane: number): Promise<State> {
  return State.parse(await request("DELETE", `/panes/${pane}`));
}

export async function assignWindows(pane: number, windows: number[]): Promise<State> {
  return State.parse(await request("POST", `/panes/${pane}/windows`, { windows }));
}

export async function unassignWindows(target: { windows?: number[]; all?: boolean }): Promise<State> {
  return State.parse(await request("POST", "/unassign", target));
}

export async function setFractions(path: number[], fractions: number[]): Promise<State> {
  return State.parse(await request("POST", "/splits/fractions", { path, fractions }));
}

export async function focusWindow(id: number): Promise<State> {
  return State.parse(await request("POST", `/windows/${id}/focus`));
}

export async function createWorkspace({ name, root }: { name: string; root?: NodeSpec }): Promise<State> {
  return State.parse(await request("POST", "/workspaces", { name, root }));
}

export async function switchWorkspace(idOrName: number | string): Promise<State> {
  let id = idOrName;
  if (typeof idOrName === "string") {
    const found = (await getState()).workspaces.find((workspace) => workspace.name === idOrName);
    if (found === undefined) throw new PanesError(`No workspace named ${idOrName}`);
    id = found.id;
  }
  return State.parse(await request("POST", `/workspaces/${id}/switch`));
}

export async function updateWorkspace(id: number, update: { name?: string; index?: number }): Promise<State> {
  return State.parse(await request("PATCH", `/workspaces/${id}`, update));
}

export async function deleteWorkspace(id: number): Promise<State> {
  return State.parse(await request("DELETE", `/workspaces/${id}`));
}

export async function setLayout(layout: LayoutRequest): Promise<State> {
  return State.parse(await request("POST", "/layout", layout));
}

export async function listCommands(): Promise<Command[]> {
  return z.array(Command).parse(await request("GET", "/commands"));
}

export async function runCommand(name: string, input?: string): Promise<{ started: string }> {
  return z.object({ started: z.string() }).parse(await request("POST", "/commands/run", { name, input }));
}

export const panes = {
  state: getState,
  actions: listActions,
  runAction,
  split: splitPane,
  remove: removePane,
  assign: assignWindows,
  unassign: unassignWindows,
  setFractions,
  focus: focusWindow,
  createWorkspace,
  switchWorkspace,
  updateWorkspace,
  deleteWorkspace,
  setLayout,
  commands: listCommands,
  runCommand,
};
