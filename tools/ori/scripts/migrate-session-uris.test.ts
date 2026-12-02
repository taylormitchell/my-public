import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateSessionUris } from "./migrate-session-uris";

test("migrates only assignees and review URLs through Ori without rewriting history", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-session-uri-migration-"));
  const legacy = "opencode-session://my-pc/ses_old";
  const current = "opencode://session/ses_old";
  const metadata = { type: "todo", title: "Task", status: "ready", assignee: legacy,
    review: { ask: "Read report", url: legacy }, description: legacy, links: [legacy], custom: { keep: true } };
  const log = `---\nsummary: Original\nauthor: ${legacy}\n---\n\n${legacy}\n`;
  try {
    await mkdir(join(root, "todo", "task", "log"), { recursive: true });
    await mkdir(join(root, ".ori"));
    await writeFile(join(root, "todo", "task", ".ori.json"), JSON.stringify(metadata));
    await writeFile(join(root, "todo", "task", "log", "old.md"), log);
    await symlink("task", join(root, "todo", "shortcut"));
    const planned = [{ path: "todo/task", assignee: current, reviewUrl: current }];
    expect(await migrateSessionUris(root)).toEqual(planned);
    expect(JSON.parse(await readFile(join(root, "todo", "task", ".ori.json"), "utf8"))).toEqual(metadata);
    expect(await migrateSessionUris(root, true)).toEqual(planned);
    expect(JSON.parse(await readFile(join(root, "todo", "task", ".ori.json"), "utf8"))).toEqual({
      ...metadata, assignee: current, review: { ...metadata.review, url: current },
    });
    expect(await readFile(join(root, "todo", "task", "log", "old.md"), "utf8")).toBe(log);
    expect(await readdir(join(root, "todo", "task", "log"))).toEqual(["old.md"]);
    expect(await migrateSessionUris(root, true)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
