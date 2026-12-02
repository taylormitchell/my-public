import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateTodoAssignees } from "./migrate-todo-assignees";

test("migration previews, requires a choice, preserves references, and can be repeated", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-assignee-migration-"));
  const a = "opencode://session/ses_aaa";
  const b = "opencode://session/ses_bbb";
  try {
    await mkdir(join(root, "task", "sessions", "current"), { recursive: true });
    await mkdir(join(root, "task", "sessions", "history"));
    await mkdir(join(root, "view"));
    await mkdir(join(root, "empty", "sessions", "current"), { recursive: true });
    await writeFile(join(root, "empty", ".ori.json"), JSON.stringify({ type: "todo" }));
    await writeFile(join(root, "empty", "sessions", "current", ".reservation.json"), "{}");
    const metadata = JSON.stringify({ type: "todo", title: "Task", assignee: "big", order: ["sessions"], extra: "preserved" });
    await writeFile(join(root, "task", ".ori.json"), metadata);
    await writeFile(join(root, "view", ".ori.json"), JSON.stringify({ type: "query", query: "type:todo session:true" }));
    await writeFile(join(root, "task", "sessions", "current", "a.link"), a);
    await writeFile(join(root, "task", "sessions", "current", "b.link"), "opencode-session://my-pc/ses_bbb");
    await writeFile(join(root, "task", "sessions", "current", ".ori.json"), JSON.stringify({ order: ["a.link", "b.link"] }));
    await writeFile(join(root, "task", "sessions", "history", "old.link"), a);
    expect((await migrateTodoAssignees(root)).find((item) => item.path === "task")?.outcome).toBe("choose assignee");
    expect(await readFile(join(root, "task", ".ori.json"), "utf8")).toBe(metadata);
    await migrateTodoAssignees(root, true, ["task=opencode-session://my-pc/ses_bbb"]);
    expect(JSON.parse(await readFile(join(root, "task", ".ori.json"), "utf8"))).toMatchObject({ assignee: b, order: [], extra: "preserved" });
    expect(JSON.parse(await readFile(join(root, "view", ".ori.json"), "utf8")).query).toBe("type:todo assigned:true");
    expect(await readdir(join(root, "task"))).not.toContain("sessions");
    expect(await readdir(join(root, "empty"))).not.toContain("sessions");
    const logs = await readdir(join(root, "task", "log"));
    expect(logs).toHaveLength(4);
    const contents = await Promise.all(logs.map((name) => readFile(join(root, "task", "log", name), "utf8")));
    expect(contents.join("\n")).toContain(a);
    expect(contents.join("\n")).toContain(b);
    expect(contents.join("\n")).not.toContain("author:");
    expect(await migrateTodoAssignees(root, true)).toEqual([]);
    expect(await readdir(join(root, "task", "log"))).toEqual(logs);
  } finally {
    await rm(root, { recursive: true });
  }
});
