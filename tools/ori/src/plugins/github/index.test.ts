import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication } from "../../server/app";
import { BACKGROUND_FIRST_RUN_MS } from "../../server/plugins";
import type { OriItem } from "../../server/contracts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("a todo linked to a pull request shows its state, and is completed with a comment when the pull request merges", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-github-"));
  let state: "OPEN" | "MERGED" = "OPEN";
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.origin !== "https://api.github.com" || url.pathname !== "/graphql") throw new Error(`Unexpected fetch: ${url}`);
    return Response.json({ data: { p0: { pullRequest: {
      title: "Add the thing", state, isDraft: false, updatedAt: "2026-12-01T00:00:00Z", mergeable: "MERGEABLE", reviewDecision: "APPROVED", isInMergeQueue: false,
      commits: { nodes: [{ commit: { statusCheckRollup: { state: "PENDING" } } }] },
    } } } });
  }, { preconnect: originalFetch.preconnect });
  const application = createOriApplication({ root, runtime: "service", plugins: [{ path: join(import.meta.dir, "index.ts"), options: { token: "test-token" } }] });
  const post = async (route: string, body: unknown) =>
    (await application.app.request(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  const until = async (done: () => Promise<boolean>) => {
    for (let waited = 0; waited < 5_000 && !(await done()); waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  };
  try {
    const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Land the thing", type: "todo" });
    await application.dependencies.mutations.updateTodo(todo.path, { url: "https://github.com/acme/widgets/pull/7/files?diff=split" });

    const { items } = (await post("/live", { paths: [todo.path] })) as { items: OriItem[] };
    expect(items[0]!.linkDetails).toMatchObject({
      provider: "github", state: "working", stateLabel: "CI running", title: "Add the thing", subtitle: "acme/widgets#7",
      badges: [{ label: "Approved", tone: "good" }, { label: "CI running" }], actions: [{ label: "Files" }, { label: "Checks" }],
    });

    state = "MERGED";
    await new Promise((resolve) => setTimeout(resolve, BACKGROUND_FIRST_RUN_MS + 100));
    await until(async () => ((await post("/todo/get", { path: todo.path })) as { status: string }).status === "done");
    expect(((await post("/todo/get", { path: todo.path })) as { status: string }).status).toBe("done");
    const comments = (await post("/comments/list", { path: todo.path })) as { entries: Array<{ body: string; author: string }> };
    expect(comments.entries).toMatchObject([{ body: "Pull request merged: Add the thing", author: "plugin:github" }]);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);
