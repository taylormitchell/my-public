import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createEmbeddedOriClient, disposeOriClient } from "../src/sdk/runtime";
import { todayLocalDate } from "../src/shared/todo";

/**
 * Builds the sample workspace the web e2e tests run against, through the
 * same API the apps use: `bun scripts/web-e2e-workspace.ts <dir>`.
 */
const root = resolve(process.argv[2] ?? ".e2e/workspace");
if ((await readdir(root).catch(() => [])).length) throw new Error(`${root} is not empty; give a new folder`);
await mkdir(join(root, ".ori"), { recursive: true });
await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
await writeFile(
  join(root, ".ori/settings.json"),
  `${JSON.stringify({ defaultParent: "notes", todoParent: "todo", viewParent: "views" }, null, 2)}\n`,
);

const client = createEmbeddedOriClient(root);
const ori = client.ori;
const options = { throwOnError: true as const };
try {
  for (const title of ["notes", "todo", "views"]) {
    await ori.directory.create({ parentPath: "", title, position: "end" }, options);
  }
  await ori.file.createMany(
    { parentPath: "", texts: ["# Welcome", "This workspace is for the web e2e tests."], position: "end" },
    options,
  );

  await ori.file.createMany(
    { parentPath: "notes", texts: ["# Groceries", "Oat milk", "Coffee beans", "# Ideas", "Paint the fence"], position: "end" },
    options,
  );
  await ori.directory.create({ parentPath: "notes", title: "archive", position: "end" }, options);
  await ori.file.createMany({ parentPath: "notes/archive", texts: ["Old note"], position: "end" }, options);
  await ori.file.create({ parentPath: "notes", name: "readme.md", body: "# Readme\n\nHello from a file.\n", position: "end" }, options);

  const today = todayLocalDate();
  await ori.todo.create({ parentPath: "todo", title: "Water the plants", schedule: { from: today, by: today }, position: "end" }, options);
  await ori.todo.create({ parentPath: "todo", title: "Call the bank", position: "end" }, options);
  const trip = await ori.todo.create({ parentPath: "todo", title: "Plan the trip", position: "end" }, options);
  await ori.todo.create({ parentPath: trip.path, title: "Book flights", position: "end" }, options);
  await ori.todo.create({ parentPath: "todo", title: "Filed taxes", status: "done", position: "end" }, options);

  await ori.query.create(
    { parentPath: "views", title: "Open todos", fields: { query: "type:todo" }, position: "end" },
    options,
  );
} finally {
  await disposeOriClient(client);
}
console.log(root);
