import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication } from "./app";
import type { OriItem } from "./contracts";

test("a plugin's link provider gives link files and todos live details", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-plugins-"));
  const application = createOriApplication({ root, plugins: [{ path: join(import.meta.dir, "../plugins/example-links.ts"), options: {} }] });
  const live = async (paths: string[]) => ((await (await application.app.request("/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paths }) })).json()) as { items: OriItem[] }).items;
  try {
    await writeFile(join(root, "change.uri"), "https://example.test/6\n");
    const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Land the fix", type: "todo" });
    await application.dependencies.mutations.updateTodo(todo.path, { url: "https://example.test/5" });

    const [link, item] = await live(["change.uri", todo.path]);
    expect(link!.title).toBe("Example change #6");
    expect(link!.linkDetails).toMatchObject({ provider: "example", state: "failed", stateLabel: "CI failed", badges: [{ label: "3 checks failing", tone: "bad" }], error: null });
    expect(item!.title).toBe("Land the fix");
    expect(item!.linkDetails).toMatchObject({ provider: "example", uri: "https://example.test/5", state: "attention", stateLabel: "Changes requested" });
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
