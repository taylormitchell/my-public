import { watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import type { OpenCodeToolCatalog } from "./tools";

/**
 * Expose the Ori API to OpenCode Code Mode as `tools.ori.*`.
 *
 * Each OpenAPI operation `ori.<group>.<name>` becomes a tool named `<name>` in
 * namespace `ori.<group>`, so `tools.ori.todo.create(input)` takes the same
 * request object as the script client's `ori.todo.create(input)`.
 *
 * OpenCode loads this file once per server, so it stays a thin shim: every call
 * runs `ori opencode-tools` (./tools.ts) in a new process, and the catalog is
 * re-read whenever the spec, the guide or the workspace's schema version
 * changes. Ori changes apply without restarting OpenCode; only edits to this
 * file need a restart.
 */

const ORI_MAIN = fileURLToPath(new URL("../../tui/main.tsx", import.meta.url));
const WATCHED = ["../../sdk/", "../../agent/", "../../agent/guide/", "../../agent/guide/without-todos/", "./"].map((path) => fileURLToPath(new URL(path, import.meta.url)));
const BUN = Bun.which("bun") ?? join(homedir(), ".bun", "bin", "bun");

const NAMESPACE_DESCRIPTION =
  "Ori filesystem workspaces and todos. Before first use in a session, `return await tools.ori.guide()` from execute and follow it.";

export default Plugin.define({
  id: "my.ori",
  setup: async (ctx) => {
    const cwd = ctx.location.directory;
    const ori = async (args: string[], stdin?: string, signal?: AbortSignal): Promise<string> => {
      const child = Bun.spawn([BUN, ORI_MAIN, "opencode-tools", ...args], {
        cwd,
        stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
        signal,
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      if (code !== 0) throw new Error(stderr.trim() || `ori opencode-tools ${args[0]} exited with ${code}`);
      return stdout;
    };

    let registration: { dispose(): Promise<void> } | undefined;
    let schemaWatcher: FSWatcher | undefined;
    let registered = "";
    const register = async () => {
      const text = await ori(["catalog"]);
      if (text === registered) return;
      const catalog: OpenCodeToolCatalog = JSON.parse(text);
      await registration?.dispose();
      registered = text;
      schemaWatcher ??= watch(join(catalog.workspaceRoot, ".ori"), (_event, file) => {
        if (file === "schema.json") reregister();
      });
      registration = await ctx.tool.transform((tools) => {
        tools.namespace({ name: "ori", description: catalog.description ?? NAMESPACE_DESCRIPTION });
        tools.add({
          name: "guide",
          description: "How to use tools.ori. Without a topic, returns the rules and the topic list.",
          input: {
            type: "object",
            properties: { topic: { type: "string", enum: catalog.topics } },
            additionalProperties: false,
          },
          output: { type: "string" },
          options: { namespace: "ori", pinned: true },
          execute: async (input) => {
            const topic = typeof input === "object" && input !== null && "topic" in input && typeof input.topic === "string" ? input.topic : undefined;
            return { output: await ori(["guide", ...(topic ? [topic] : [])]) };
          },
        });
        for (const operation of catalog.operations) {
          const segments = operation.operationId.split(".");
          const name = segments.pop() ?? operation.operationId;
          tools.add({
            name,
            description: operation.description,
            input: operation.input,
            ...(operation.output === undefined ? {} : { output: operation.output }),
            options: { namespace: segments.join(".") },
            execute: async (input, context) => {
              const text = await ori(["call", operation.operationId, "--session", context.sessionID], JSON.stringify(input ?? {}), context.signal);
              if (operation.output === undefined) return { content: JSON.stringify(JSON.parse(text), null, 2) };
              return { output: JSON.parse(text) };
            },
          });
        }
      });
    };

    // A half-written checkout can fail to load; the next change retries.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const reregister = () => {
      clearTimeout(pending);
      pending = setTimeout(() => register().catch((error) => console.error("ori: tool catalog reload failed", error)), 1_000);
    };
    const watchers: FSWatcher[] = WATCHED.map((directory) => watch(directory, reregister));
    await register().catch((error) => console.error("ori: tool catalog load failed", error));

    return async () => {
      clearTimeout(pending);
      for (const watcher of watchers) watcher.close();
      schemaWatcher?.close();
      await registration?.dispose();
    };
  },
});
