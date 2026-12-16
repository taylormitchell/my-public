import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication } from "./app";
import { BACKGROUND_FIRST_RUN_MS } from "./plugins";
import type { OriItem } from "./contracts";

test("a plugin's link provider gives link files and todos live details", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-plugins-"));
  const application = createOriApplication({ root, plugins: [{ path: join(import.meta.dir, "../plugins/example-links.ts"), options: {} }] });
  const live = async (paths: string[]) => ((await (await application.app.request("/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paths }) })).json()) as { items: OriItem[] }).items;
  try {
    await writeFile(join(root, "change.uri"), "https://example.test/2\n");
    const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Land the fix", type: "todo" });
    await application.dependencies.mutations.updateTodo(todo.path, { url: "https://example.test/1" });

    const [link, item] = await live(["change.uri", todo.path]);
    expect(link!.title).toBe("Example change #2");
    expect(link!.linkDetails).toMatchObject({ provider: "example", state: "failed", stateLabel: "CI failed", badges: [{ label: "3 checks failing", tone: "bad" }], error: null });
    expect(item!.title).toBe("Land the fix");
    expect(item!.linkDetails).toMatchObject({ provider: "example", uri: "https://example.test/1", state: "attention", stateLabel: "Changes requested" });
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

const TESTER = `
globalThis.tester = { runtimes: [], ticks: { embedded: 0, service: 0 }, completed: [] };
export default {
  id: "tester",
  setup(ctx) {
    globalThis.tester.runtimes.push(ctx.runtime);
    ctx.commands.add({
      id: "tester.finish",
      name: "Finish",
      when: { selection: "todo" },
      input: [
        { name: "note", label: "Note", kind: "text", required: true },
        { name: "pick", label: "Pick", kind: "choice", options: async (selection) => [{ value: selection[0].path, label: "this one" }] },
      ],
      async run({ selection, input }) {
        await ctx.ori.todo.complete({ path: selection[0].path, completed: true });
        await ctx.ori.comments.add({ path: selection[0].path, body: input.note });
        return [{ kind: "toast", message: "Finished" }];
      },
    });
    ctx.events.on("todo.completed", ({ item, source }) => { globalThis.tester.completed.push({ path: item.path, source }); });
    ctx.background.every(10, () => { globalThis.tester.ticks[ctx.runtime] += 1; });
  },
};
`;

test("a plugin's command writes through ctx.ori, its event handler fires, and background jobs run only in the service", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-plugins-"));
  const serviceRoot = await mkdtemp(join(tmpdir(), "ori-plugins-"));
  const pluginDirectory = await mkdtemp(join(tmpdir(), "ori-plugin-"));
  const path = join(pluginDirectory, "tester.js");
  await writeFile(path, TESTER);
  const state = (globalThis as unknown as { tester: { runtimes: string[]; ticks: Record<string, number>; completed: Array<{ path: string; source: string }> } });
  const post = async (application: ReturnType<typeof createOriApplication>, route: string, body: unknown) =>
    application.app.request(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const until = async (done: () => boolean) => {
    for (let waited = 0; !done() && waited < 5_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const embedded = createOriApplication({ root, plugins: [{ path, options: {} }] });
  const service = createOriApplication({ root: serviceRoot, runtime: "service", plugins: [{ path, options: {} }] });
  try {
    const todo = await embedded.dependencies.mutations.create({ parentPath: "", title: "Ship it", type: "todo" });

    const listed = (await (await post(embedded, "/plugins/commands", {})).json()) as { commands: Array<{ id: string; when: unknown; input: Array<{ name: string; dynamic: boolean }> }>; providers: Array<{ id: string }> };
    expect(listed.commands.filter((command) => command.id.startsWith("tester."))).toMatchObject([{ id: "tester.finish", when: { selection: "todo" }, input: [{ name: "note", dynamic: false }, { name: "pick", dynamic: true }] }]);
    expect(listed.providers.map((provider) => provider.id)).toEqual(["opencode"]);
    expect(await (await post(embedded, "/plugins/command/options", { id: "tester.finish", field: "pick", paths: [todo.path] })).json()).toEqual({ options: [{ value: todo.path, label: "this one" }] });

    expect((await post(embedded, "/plugins/command/run", { id: "tester.finish", paths: [todo.path], input: {} })).status).toBe(400);
    const run = await post(embedded, "/plugins/command/run", { id: "tester.finish", paths: [todo.path], input: { note: "All done" } });
    expect(await run.json()).toEqual({ effects: [{ kind: "toast", message: "Finished" }], data: {} });

    const finished = (await (await post(embedded, "/todo/get", { path: todo.path })).json()) as { status: string };
    expect(finished.status).toBe("done");
    const comments = (await (await post(embedded, "/comments/list", { path: todo.path })).json()) as { entries: Array<{ body: string; author: string }> };
    expect(comments.entries).toMatchObject([{ body: "All done", author: "plugin:tester" }]);
    await until(() => state.tester.completed.length > 0);
    expect(state.tester.completed).toEqual([{ path: todo.path, source: "plugin:tester" }]);

    const second = await embedded.dependencies.mutations.create({ parentPath: "", title: "Undo me", type: "todo" });
    const asClient = (route: string, body: unknown) =>
      embedded.app.request(route, { method: "POST", headers: { "Content-Type": "application/json", "x-ori-client": "tester-client" }, body: JSON.stringify(body) });
    expect((await asClient("/history/open", {})).status).toBe(200);
    const undoable = await asClient("/plugins/command/run", { id: "tester.finish", paths: [second.path], input: { note: "Gone soon" } });
    expect(await undoable.json()).toEqual({ effects: [{ kind: "toast", message: "Finished" }], data: {} });
    const receipt = undoable.headers.get("x-ori-history-receipt");
    expect(receipt).toBeTruthy();
    await until(() => state.tester.completed.length > 1);
    expect(state.tester.completed[1]).toEqual({ path: second.path, source: "plugin:tester" });
    expect(((await (await post(embedded, "/todo/get", { path: second.path })).json()) as { status: string }).status).toBe("done");
    expect((await asClient("/history/undo", { receiptId: receipt })).status).toBe(200);
    expect(((await (await post(embedded, "/todo/get", { path: second.path })).json()) as { status: string }).status).not.toBe("done");
    const undone = (await (await post(embedded, "/comments/list", { path: second.path })).json()) as { entries: unknown[] };
    expect(undone.entries).toEqual([]);

    await service.dependencies.plugins.commandList();
    await new Promise((resolve) => setTimeout(resolve, BACKGROUND_FIRST_RUN_MS + 200));
    expect(state.tester.runtimes.sort()).toEqual(["embedded", "service"]);
    expect(state.tester.ticks.embedded).toBe(0);
    expect(state.tester.ticks.service).toBeGreaterThan(0);
    await service.dispose();
    const stopped = state.tester.ticks.service;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(state.tester.ticks.service).toBe(stopped);
  } finally {
    await embedded.dispose();
    await service.dispose();
    await Promise.all([root, serviceRoot, pluginDirectory].map((directory) => rm(directory, { recursive: true, force: true })));
  }
});
