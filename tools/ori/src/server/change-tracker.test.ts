import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { Hono } from "hono";
import { createOriClient } from "../sdk/client";
import { createOriStore } from "../client/store";
import { createOriApplication } from "./app";
import { OriChangeTracker } from "./change-tracker";
import { ORI_CLIENT_HEADER } from "../shared/changes";

test("reports only changes from other clients", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-change-tracker-"));
  try {
    const changes = new OriChangeTracker(join(root, "index.sqlite"));
    const initial = changes.status(undefined, "first");

    await changes.withClient("first", () => changes.publish());

    expect(changes.status(initial.revision, "first")).toEqual({
      revision: 1,
      changed: false,
    });
    expect(changes.status(initial.revision, "second")).toEqual({
      revision: 1,
      changed: true,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a store pulls a file changed through another backend on the same workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-change-tracker-"));
  await mkdir(join(root, ".ori"));
  await writeFile(join(root, "note.md"), "before\n");
  const applications = [createOriApplication({ root }), createOriApplication({ root })];
  const client = (index: number, id: string) => {
    const app = new Hono().route("/api", applications[index]!.app);
    return createOriClient({
      baseUrl: "http://ori.local/api",
      fetch: Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) =>
          app.fetch(new Request(input, init)),
        { preconnect: fetch.preconnect },
      ),
      headers: { [ORI_CLIENT_HEADER]: id },
    });
  };

  try {
    const first = client(0, "first");
    const second = createOriStore(client(1, "second"));
    await second.getState().hydrate({ path: "note.md", explicit: true });
    expect(second.getState().contentByPath["note.md"]?.body).toBe("before\n");
    const firstCursor = await first.ori.changes.poll();

    await first.ori.fs.write({ path: "note.md", content: "after\n" });
    const afterWrite = await first.ori.changes.poll({ after: firstCursor.revision });
    expect(afterWrite.changed).toBe(false);
    await second.getState().pollChanges();

    expect(second.getState().contentByPath["note.md"]?.body).toBe("after\n");
  } finally {
    await Promise.all(applications.map((application) => application.dispose()));
    await rm(root, { recursive: true, force: true });
  }
});
