import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { invokeOriOperation } from "../sdk/operation";
import { workspaceConnection } from "./tools";

test("each location resolves its own workspace, falling back to the global default", async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "ori-agent-tools-")));
  const previous = process.env.XDG_CONFIG_HOME;
  const defaultRoot = join(parent, "work");
  const projectRoot = join(parent, "project");
  const outside = join(parent, "world", "src");
  await Promise.all([
    mkdir(join(defaultRoot, ".ori"), { recursive: true }),
    mkdir(join(projectRoot, ".ori"), { recursive: true }),
    mkdir(join(projectRoot, "nested", ".ori"), { recursive: true }),
    mkdir(outside, { recursive: true }),
  ]);
  await Bun.write(join(projectRoot, ".ori/settings.json"), "{}\n");
  process.env.XDG_CONFIG_HOME = join(parent, "config");
  await Bun.write(join(parent, "config", "ori", "config.json"), JSON.stringify({ defaultWorkspace: defaultRoot }));
  const connections = [outside, join(projectRoot, "nested"), outside].map(workspaceConnection);
  try {
    const roots = [];
    for (const connection of connections) {
      const config = await invokeOriOperation(await connection.connect(), "ori.config.get", {});
      roots.push(typeof config === "object" && config !== null && "workspaceRoot" in config ? config.workspaceRoot : null);
    }
    expect(roots).toEqual([defaultRoot, projectRoot, defaultRoot]);
  } finally {
    await Promise.all(connections.map((connection) => connection.dispose()));
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previous;
    await rm(parent, { recursive: true, force: true });
  }
});
