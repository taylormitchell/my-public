// @name OpenCode workspace
// @description New workspace whose single pane holds the OpenCode window, opened on a new session
import { $ } from "bun";
import { panes } from "../lib/client";

const names = new Set((await panes.state()).workspaces.map((workspace) => workspace.name));
let number = names.size + 1;
while (names.has(`Workspace ${number}`)) number++;
const name = `Workspace ${number}`;

await panes.createWorkspace({ name, root: { pane: { apps: ["OpenCode"] } } });
await panes.switchWorkspace(name);

const body = JSON.stringify({ location: { directory: "/home/taylormitchell/my" } });
const created = await $`ssh -o BatchMode=yes -o ConnectTimeout=5 my-pc ${`/home/taylormitchell/.bun/bin/opencode api POST /api/session -d '${body}'`}`.json();
await $`open ${`opencode://session/${created.data.id}`}`;
