import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createEmbeddedOriClient, disposeOriClient } from "../src/sdk/runtime";
import { addDays, todayLocalDate } from "../src/shared/todo";

/**
 * Builds a disposable workspace for trying views that fill empty fields
 * (QRY-13, QRY-14): `bun scripts/prototype-workspace.ts <dir>`. The Todos
 * destination is `todo/inbox`, which does not exist until a todo first fits a
 * view. Nothing here comes from live data.
 */
const root = resolve(process.argv[2] ?? ".e2e/prototype-workspace");
if ((await readdir(root).catch(() => [])).length) throw new Error(`${root} is not empty; give a new folder`);
await mkdir(join(root, ".ori"), { recursive: true });
await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
await writeFile(
  join(root, ".ori/settings.json"),
  `${JSON.stringify({ defaultParent: "notes", todoParent: "todo/inbox", viewParent: "views", notesParent: "notes" }, null, 2)}\n`,
);

const client = createEmbeddedOriClient(root);
const ori = client.ori;
const options = { throwOnError: true as const };
const today = todayLocalDate();
const day = (offset: number) => addDays(today, offset);

try {
  for (const title of ["notes", "todo", "views", "projects"]) {
    await ori.directory.create({ parentPath: "", title, position: "end" }, options);
  }

  const query = (title: string, expression: string, extra: { sort?: string; group?: string; textItems?: string[] } = {}) =>
    ori.query.create(
      { parentPath: "views", title, fields: { query: expression, ...(extra.sort ? { sort: extra.sort } : {}), ...(extra.group ? { group: extra.group } : {}) }, position: "end" },
      options,
    );

  await query("Upcoming", "type:todo schedule.next>=today -status:done -status:closed", { sort: "schedule.next", group: "schedule.next" });
  const dueToday = await query("Due today", "type:todo due<=today -status:done -status:closed", { sort: "schedule.by" });
  await ori.file.createMany({ parentPath: dueToday.path, texts: ["Notes on this view live here"], position: "end" }, options);
  await query("Agents", "type:todo assigned:true -status:done -status:closed", { group: "status" });
  await query("Blocked", "type:todo blocked:true -status:done -status:closed");
  await query("Backlog", "type:todo status:backlog", { sort: "title" });
  await query("Created", "type:todo", { sort: "-createdAt", group: "createdAt" });

  const todo = (title: string, extra: Record<string, unknown> = {}, parentPath = "todo") =>
    ori.todo.create({ parentPath, title, position: "end", ...extra }, options);

  await todo("Renew passport", { schedule: { by: day(-3) } });
  await todo("Pay rent", { schedule: { by: today } });
  await todo("Water the plants", { schedule: { by: today } });
  await todo("Send the invoice", { schedule: { by: day(1) } });
  await todo("Book the dentist", { schedule: { by: day(1) } });
  await todo("Plan the offsite", { schedule: { by: day(3) } });
  await todo("Review the budget", { schedule: { from: day(5), by: day(7) } });
  await todo("Order new laptop", { schedule: { by: day(14) } });
  await todo("Wait for the contractor", { blocked: { reason: "Waiting for a quote" } });
  await todo("Wait on legal", { blocked: { reason: "Contract is with legal" } });
  await todo("Draft the release notes", { assignee: "opencode://session/ses_prototype1" });
  await todo("Sketch the landing page", { status: "backlog" });
  await todo("Learn to juggle", { status: "backlog" });
  await todo("File last year's taxes", { status: "done" });

  await ori.directory.create({ parentPath: "projects", title: "garden", position: "end" }, options);
  await todo("Prune the roses", {}, "projects/garden");
  await todo("Buy compost", { status: "backlog" }, "projects/garden");
  await todo("Fix the fence", { status: "done" }, "projects/garden");
  await ori.file.createMany({ parentPath: "projects/garden", texts: ["# Garden", "Spring planting starts in April"], position: "top" }, options);

  await ori.file.createMany(
    { parentPath: "notes", texts: ["# Groceries", "Oat milk", "Coffee beans", "# Ideas", "Paint the fence"], position: "end" },
    options,
  );
} finally {
  await disposeOriClient(client);
}
console.log(root);
