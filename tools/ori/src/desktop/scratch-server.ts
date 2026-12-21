// A scratch Ori service for the desktop spike: `bun src/desktop/scratch-server.ts [port]` builds a fresh workspace in /tmp/ori-rune-spike-<port>/my
// and serves Ori's API over it on 127.0.0.1, so the desktop client never writes to ~/my.
import { readdirSync, statSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRunningClients } from "@my/ori/server/clients";
import { createOriServer } from "@my/ori/server/http";
import { createEmbeddedOriClient, disposeOriClient } from "@my/ori/sdk/runtime";

const port = Number(process.argv[2] ?? 4795);
const run = `/tmp/ori-rune-spike-${port}`;
const root = join(run, "my");
process.env.ORI_HOST ??= "ori-rune-spike";
process.env.ORI_DB_HOST ??= process.env.ORI_HOST;
process.env.ORI_DB_ROOT ??= join(run, "db");

await rm(run, { recursive: true, force: true });
await mkdir(join(root, ".ori"), { recursive: true });
await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
await writeFile(join(root, ".ori/settings.json"), `${JSON.stringify({ defaultParent: "drawer", todoParent: "drawer" }, null, 2)}\n`);

const client = createEmbeddedOriClient(root);
const ori = client.ori;
const options = { throwOnError: true as const };
await ori.directory.create({ parentPath: "", name: "drawer" }, options);
const page = (await ori.directory.create({ parentPath: "drawer", name: "rune-spike" }, options)).path;
await ori.file.createMany({ parentPath: page, texts: [
  "Plan the desktop client",
  "A longer text item that wraps onto a second line when the window is narrow, so the arrow keys have to move within it before they leave for the next row, and in the page's column it still takes three lines or more to say all of this",
  "Short note",
], position: "end" }, options);
const groceries = (await ori.todo.create({ parentPath: page, title: "Buy groceries" }, options)).path;
await ori.file.createMany({ parentPath: groceries, texts: ["Milk", "Eggs"], position: "end" }, options);
await ori.todo.create({ parentPath: page, title: "Call the bank" }, options);
await ori.todo.create({ parentPath: page, title: "Plan the trip", status: "active" }, options);
await ori.file.createMany({ parentPath: page, texts: ["Last line"], position: "end" }, options);
// A saved query whose own entries are texts, as Today is: a heading, a text and a blank spacer above its results.
const today = (await ori.query.create({ parentPath: "drawer", title: "Today", fields: { query: "type:todo status:active" }, position: "end" }, options)).path;
await ori.file.createMany({ parentPath: today, texts: ["## Maybe", "Christmas shopping", ""], position: "end" }, options);
// An HTML page that loads a script and a style beside it and calls Ori's API, as a page runs on the web (FIL-05). Its script
// writes what it saw into ran.txt, which shows that a real web view ran it.
await ori.directory.create({ parentPath: "drawer", name: "html-demo" }, options);
await writeFile(join(root, "drawer/html-demo/index.html"), `<!doctype html>
<html><head><meta charset="utf-8"><title>Demo page</title><link rel="stylesheet" href="style.css"></head>
<body><h1 id="heading">Static heading</h1><p><a href="https://example.com" target="_blank">Example</a></p><script src="app.js"></script></body></html>
`);
await writeFile(join(root, "drawer/html-demo/style.css"), "h1 { color: rgb(200, 30, 30); }\n");
await writeFile(join(root, "drawer/html-demo/app.js"), `document.getElementById("heading").textContent = "Ran app.js";
fetch("/api/list", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "drawer/html-demo" }) })
  .then((response) => response.json())
  .then((listing) => fetch("/api/fs/write", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "drawer/html-demo/ran.txt", content: JSON.stringify({
    heading: document.getElementById("heading").textContent,
    color: getComputedStyle(document.getElementById("heading")).color,
    entries: listing.entries.map((entry) => entry.name),
    size: [innerWidth, innerHeight],
    location: location.href,
  }) + "\\n" }) }));
`);
await writeFile(join(root, "drawer/html-demo/ran.txt"), "not yet\n");
// A page for the row commands that need a kind of row of their own: a heading's section (Select section, Add to section), a
// link (Reveal target), a Markdown file (Show as content), a todo with an agent (the session commands) and a comment (Copy link).
const commands = (await ori.directory.create({ parentPath: "drawer", name: "commands" }, options)).path;
await ori.file.createMany({ parentPath: commands, texts: ["## Errands", "Post the letter", "Return the books"], position: "end" }, options);
await ori.symlink.create({ parentPath: commands, targetPath: "drawer/html-demo", name: "html-demo", position: "end" }, options);
await ori.file.create({ parentPath: commands, name: "notes.md", body: "# Notes\n\nSome notes.\n", position: "end" }, options);
// A page of todos with hover chips: one whose long title fits a line at rest, with a schedule, a blocker, an agent and an open decision,
// and one whose title wraps at rest.
const hovers = (await ori.directory.create({ parentPath: "drawer", name: "hover-chips" }, options)).path;
const publish = await ori.todo.create({ parentPath: hovers, title: "Publish A trip around memory island at island.taylors.tech", position: "end" }, options);
const letter = await ori.todo.create({
  parentPath: hovers, title: "Print a letter introducing the game, with its QR code", schedule: { by: "2099-12-23" }, blocked: { by: publish.id ?? undefined },
  assignee: "opencode://session/ses_scratch", position: "end",
}, options);
await ori.decisions.create({ parentPath: letter.path, title: "Which paper?", questions: [{ title: "Paper", options: ["Matte", "Gloss"] }] }, options);
await ori.todo.create({
  parentPath: hovers, title: "Write the letter that goes in the box with the game, explaining in a few warm sentences what it is, who made it, how long it takes, why the QR code matters, and what to do when you get stuck partway", schedule: { by: "2099-12-23" }, assignee: "opencode://session/ses_scratch", position: "end",
}, options);
// A page of headings and cards for the Kanban layout: a column per heading, its cards under it.
const board = (await ori.directory.create({ parentPath: "drawer", name: "kanban-board" }, options)).path;
await ori.file.createMany({ parentPath: board, texts: ["## Next", "Plan the sprint", "Write the parser", "## Doing", "Test the board"], position: "end" }, options);
await ori.file.create({ parentPath: board, name: "parser-notes.md", body: "Handles nested lists.\nFirst pass only.\n", position: "end" }, options);
const agent = (await ori.todo.create({ parentPath: commands, title: "Fix the build" }, options)).path;
await ori.todo.assign({ path: agent, assignee: "opencode://session/ses_scratch" }, options);
const waiting = (await ori.todo.create({ parentPath: commands, title: "Print the letter", blocked: { reason: "Waiting on the build" } }, options)).path;
await ori.todo.assign({ path: waiting, assignee: "opencode://session/ses_scratch" }, options);
await ori.comments.add({ path: commands, summary: "Looks good" }, options);
await disposeOriClient(client);

// The workspace's change feed, as `tide changes` reports Tide's writes, so a check can change a file as another device does.
// It diffs the tree on each ask: a recursive `fs.watch` on macOS reports a new folder but not the file written in it.
const scan = () => {
  const seen = new Map<string, string>();
  for (const name of readdirSync(root, { recursive: true }) as string[]) {
    if (name.startsWith(".ori/cache")) continue;
    try {
      const stat = statSync(join(root, name));
      seen.set(name, `${stat.mtimeMs}:${stat.size}`);
    } catch {}
  }
  return seen;
};
const journal: string[] = [];
let known = scan();
const changeFeed = async (cursor: number) => {
  const now = scan();
  for (const [name, mark] of now) if (known.get(name) !== mark) journal.push(name);
  for (const name of known.keys()) if (!now.has(name)) journal.push(name);
  known = now;
  return {
    deviceId: "scratch",
    cursor: journal.length,
    reset: cursor === 0 || cursor > journal.length,
    paths: cursor === 0 ? [] : [...new Set(journal.slice(cursor))],
  };
};

const app = createOriServer({ root, runningClients: createRunningClients(), changeFeed });
// ORI_SCRATCH_DELAY_MS slows every answer but the change feed's, as a far server is, so a check sees what the window draws while it waits.
const delay = Number(process.env.ORI_SCRATCH_DELAY_MS ?? 0);
const fetch = async (request: Request) => {
  if (delay && !new URL(request.url).pathname.endsWith("/changes/poll")) await Bun.sleep(delay);
  return app.fetch(request);
};
const server = Bun.serve({ hostname: "127.0.0.1", port, fetch });
console.log(`READY ${server.port} ${page}`);
