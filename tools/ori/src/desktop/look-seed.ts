// The look seed: one workspace that the look pass's snapshot pairs (`look-server.ts`) and the parity stories
// (`scripts/parity-components.ts`) draw in each client. `withSessions` puts a fake live session on the `agents` page's todos.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEmbeddedOriClient, disposeOriClient } from "@my/ori/sdk/runtime";
import { fakeSessionDetails } from "@my/ori/shared/fake-session-details";
import { todayLocalDate } from "@my/ori/shared/todo";

const day = (offset: number) => {
  const date = new Date(`${todayLocalDate()}T12:00:00`);
  date.setDate(date.getDate() + offset);
  return date.toISOString().slice(0, 10);
};

export const agentSessions: Record<string, [string, string]> = {
  "Agent is working": ["working", "Running bun test"],
  "Agent is watching": ["watching", "Watching gh pr checks --watch"],
  "Agent needs permission": ["permission", "Permission required"],
  "Agent has a question": ["question", "Which branch should I use?"],
  "Agent failed": ["failed", "Build failed"],
  "Agent is done": ["idle", "Idle"],
};

export type Answered = Record<string, unknown> & { title?: string };
const linkedSessions: Record<string, string> = { ses_look: "Look session", ses_venue: "Review the venue quotes" };
export const withSessions = (items: Answered[]) => {
  for (const item of items) {
    const links = ((item.frontmatter as { links?: string[] } | undefined)?.links ?? []).flatMap((uri) => {
      const id = /^opencode:\/\/session\/(ses_\w+)$/.exec(uri)?.[1];
      return id && linkedSessions[id] ? [{ uri, target: { kind: "opencode-session", sessionId: id }, title: linkedSessions[id], session: { availability: "available", state: "idle", activity: "Idle", serverId: "look" }, details: fakeSessionDetails(uri, linkedSessions[id], { state: "idle", activity: "Idle", serverId: "look" }) }] : [];
    });
    if (links.length) item.sessionLinks = links;
    const found = agentSessions[item.title ?? ""];
    if (!found) continue;
    const [state, activity] = found;
    item.assignee = { uri: "opencode://session/ses_look", target: { kind: "opencode-session", sessionId: "ses_look" }, title: "Look session", session: { availability: "available", state, activity, serverId: "look" }, details: fakeSessionDetails("opencode://session/ses_look", "Look session", { state, activity, serverId: "look" }) };
  }
};

/** Fills an empty directory with the look seed. */
export async function buildLookSeed(root: string) {
  await mkdir(join(root, ".ori"), { recursive: true });
  await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
  await writeFile(join(root, ".ori/settings.json"), `${JSON.stringify({ defaultParent: "drawer", todoParent: "drawer", viewParent: "views", favourites: ["home", "views/Open todos"] }, null, 2)}\n`);

  const client = createEmbeddedOriClient(root);
  const ori = client.ori;
  const options = { throwOnError: true as const };
  try {
    for (const name of ["drawer", "home", "views"]) await ori.directory.create({ parentPath: "", name, position: "end" }, options);
    await ori.file.createMany({ parentPath: "home", texts: ["# Kitchen renovation", "Quotes are due by Friday; compare tile and labour separately."], position: "end" }, options);
    await ori.todo.create({ parentPath: "home", title: "Call the plumber", schedule: { from: day(0), by: day(0) }, position: "end" }, options);
    await ori.todo.create({ parentPath: "home", title: "Pick the tiles", status: "active", position: "end" }, options);
    await ori.todo.create({ parentPath: "home", title: "Order the cabinets", schedule: { by: day(-2) }, position: "end" }, options);
    const trip = await ori.todo.create({ parentPath: "home", title: "Plan the trip", position: "end" }, options);
    await ori.todo.create({ parentPath: trip.path, title: "Book flights", position: "end" }, options);
    await ori.file.createMany({ parentPath: trip.path, texts: ["Check the passport dates"], position: "end" }, options);
    await ori.todo.create({ parentPath: "home", title: "Book the electrician", status: "done", position: "end" }, options);
    const receipts = await ori.directory.create({ parentPath: "home", name: "receipts", position: "end" }, options);
    await ori.file.create({ parentPath: receipts.path, name: "plumber-quote.txt", body: "Plumber quote\nLabour: 4 hours\nParts: 120\n", position: "end" }, options);
    await ori.file.create({ parentPath: receipts.path, name: "tiles.md", body: "# Tiles\n\nTwo boxes of the grey ones.\n", position: "end" }, options);
    await ori.file.create({ parentPath: "home", name: "notes.md", body: "# Notes\n\nThe **contractor** prefers mornings. See [[home/receipts]].\n\n- Measure the window\n- Ask about permits\n", position: "end" }, options);
    await ori.file.createMany({ parentPath: "home", texts: ["## Later", "Repaint the hallway once the dust settles"], position: "end" }, options);
    const open = await ori.query.create({ parentPath: "views", title: "Open todos", fields: { query: "type:todo -status:done" }, position: "end" }, options);
    await ori.query.create({ parentPath: "views", title: "By status", fields: { query: "type:todo", group: "status" }, position: "end" }, options);
    // A page of chips (PRE-04): overdue, a repeating schedule, blocked with a URL, a review ask the checkbox shows and one it does not, and a symlink.
    await ori.directory.create({ parentPath: "", name: "errands", position: "end" }, options);
    await ori.todo.create({ parentPath: "errands", title: "Return the drill", schedule: { by: day(-3) }, position: "end" }, options);
    await ori.todo.create({ parentPath: "errands", title: "Renew the permit", schedule: { from: day(2), by: day(2), repeat: "weekly" }, blocked: { reason: "Waiting for the inspector" }, url: "https://example.com/permit", position: "end" }, options);
    await ori.todo.create({ parentPath: "errands", title: "Approve the quote", review: { ask: "Check the totals" }, position: "end" }, options);
    await ori.todo.create({ parentPath: "errands", title: "Sign the contract", blocked: { reason: "Lawyer is reading it" }, review: { ask: "Sign page 3" }, position: "end" }, options);
    // A page of agent states (TDO-02, AGT-02): `agentSessions` above puts a live session on each of these when the API answers.
    await ori.directory.create({ parentPath: "", name: "agents", position: "end" }, options);
    for (const title of Object.keys(agentSessions)) await ori.todo.create({ parentPath: "agents", title, assignee: "opencode://session/ses_look", ...(title === "Agent is done" ? { review: { ask: "Approve the draft" } } : {}), position: "end" }, options);
    await ori.symlink.create({ parentPath: "errands", targetPath: "home/notes.md", name: "notes.md", position: "end" }, options);
    // An open decision and an answered one in a folder of their own (DCN-05); the folder is no story's page and holds no todo, so no list of todos changes.
    await ori.directory.create({ parentPath: "", name: "asks", position: "end" }, options);
    await ori.decisions.create({
      parentPath: "asks", title: "Fun money fund setup", links: ["https://example.com/budget"], context: "A monthly fund you can spend without checking.",
      questions: [
        { title: "Start month", options: ["January", "December"] },
        { title: "Amount per month", options: [{ label: "$200", description: "What November's review suggested." }, "$150", "$300"] },
        { title: "Which accounts can it draw from?", options: ["Chequing", "Visa"], multiple: true },
        { title: "Anything else the review should watch?" },
      ],
    }, options);
    const account = await ori.decisions.create({ parentPath: "asks", title: "Which account holds the fund?", context: "One account keeps it simple.", questions: [{ title: "Account", options: ["EQ Bank", "Chequing"] }] }, options);
    await ori.decisions.update({ path: account.path, change: { action: "accept-recommendations" } }, options);
    // A page shared from Safari with text selected and a note, its metadata as comments in the link file (LNK-12).
    await ori.directory.create({ parentPath: "", name: "reading", position: "end" }, options);
    await ori.file.create({
      parentPath: "reading", name: "Quote Leap | Andy Matuschak on Patreon.uri", position: "end",
      body: "https://www.patreon.com/posts/quote-leap-12345\n# title: Quote Leap | Andy Matuschak on Patreon\n# description: A note on quoting a passage to think with it\n# selection: Quoting is a way of leaping\n# selection: into someone else's frame.\n# note: Read before Friday\n# shared: 2026-12-05T15:06:21Z\n",
    }, options);
    await ori.file.createMany({ parentPath: open.path, texts: ["## Maybe", "Christmas shopping", ""], position: "end" }, options);
    // A todo with every field set and two comments, and two views of the weekly todos with texts: one with a heading to fold, one grouped by status.
    await ori.directory.create({ parentPath: "", name: "showcase", position: "end" }, options);
    const venue = await ori.todo.create({
      parentPath: "showcase", title: "Book the venue", status: "active", description: "Three quotes in, the lakeside hall is the favourite.\nConfirm capacity before paying a deposit.",
      schedule: { from: day(1), by: day(5), repeat: "weekly" }, reminder: { at: `${day(1)}T14:00:00Z` }, assignee: "opencode://session/ses_look",
      review: { ask: "Check the deposit terms", url: "https://example.com/terms" }, blocked: { reason: "Waiting for the council permit" },
      url: "https://example.com/venue", links: ["https://example.com/pr/7", "home/notes.md"], next: "Phone the hall on Monday", position: "end",
    }, options);
    await ori.todo.create({ parentPath: "showcase", title: "Plan the offsite", links: ["opencode://session/ses_look", "opencode://session/ses_venue", "https://example.com/pr/7"], position: "end" }, options);
    await ori.comments.add({ path: venue.path, summary: "Deposit is refundable", body: "Until 30 days before the date." }, options);
    await ori.comments.add({ path: venue.path, summary: "Go with the lakeside hall", body: "", tag: "decision" }, options);
    // A Markdown file with a wide table (FIL-10, the `markdown-table` story), and a comment on its folder with a table of its own.
    const table = "| Item | Venue | Notes | Deposit | Due |\n|:-----|:-----:|:------|--------:|:---:|\n| Hall | **Lakeside** | Capacity 120, parking for 40, `cash only` | $1,200 | Jan 4 |\n| Food | [Caterer](https://example.com/caterer) | Vegetarian option and a cake for the evening | $850 | Jan 10 |\n| Music | Town hall | Band until 11, `PA` included | $400 | Feb 1 |\n";
    await ori.file.create({ parentPath: "showcase", name: "Budget.md", body: `# Budget\n\nWhat each part costs.\n\n${table}\nDeposits are refundable until 30 days before.\n`, position: "end" }, options);
    await ori.comments.add({ path: "showcase", summary: "Compared the quotes", body: `Two quotes per part:\n\n${table}` }, options);
    const parked = await ori.query.create({ parentPath: "views", title: "Parked", fields: { query: "type:todo schedule.repeat:weekly" }, position: "end" }, options);
    await ori.file.createMany({ parentPath: parked.path, texts: ["", "Venue shortlist\nLakeside hall\nTown hall", "## Parked", "Hidden under the fold"], position: "end" }, options);
    const sorted = await ori.query.create({ parentPath: "views", title: "Parked by status", fields: { query: "type:todo schedule.repeat:weekly", group: "status" }, position: "end" }, options);
    await ori.file.createMany({ parentPath: sorted.path, texts: ["", "Venue shortlist\nLakeside hall\nTown hall"], position: "end" }, options);
    // A Today-like view (the `today-chips` story): query results with an overdue `by` chip and an overdue repeating chip, both
    // standing after the title, beside a text and a heading.
    await ori.directory.create({ parentPath: "", name: "chores", position: "end" }, options);
    await ori.todo.create({ parentPath: "chores", title: "Fix the drawer", schedule: { by: day(-1) }, position: "end" }, options);
    await ori.todo.create({ parentPath: "chores", title: "Water the plants", schedule: { from: day(-1), by: day(-1), repeat: "daily" }, position: "end" }, options);
    const today = await ori.query.create({ parentPath: "views", title: "Today", fields: { query: "type:todo directory:chores due<=today -status:done", sort: "due" }, position: "end" }, options);
    await ori.file.createMany({ parentPath: today.path, texts: ["Work on the puzzle", "## Maybe"], position: "end" }, options);
    // A view whose query cannot run, for the error state.
    await mkdir(join(root, "views/broken"), { recursive: true });
    await writeFile(join(root, "views/broken/.ori.json"), JSON.stringify({ query: "type:todo tags:errand", order: [] }));
    // Comments on a todo, and what the Trash page lists: a folder deleted with its file, two notes deleted together, and a cut todo.
    await ori.comments.add({ path: trip.path, summary: "Flights are cheaper on Tuesdays", body: "Checked three sites; the 9 am one is best." }, options);
    await ori.comments.add({ path: trip.path, summary: "Use the travel card", body: "", tag: "decision" }, options);
    const old = await ori.directory.create({ parentPath: "home", name: "old plans", position: "end" }, options);
    await ori.file.create({ parentPath: old.path, name: "layout.md", body: "# Layout\n\nThe first kitchen layout.\n", position: "end" }, options);
    const scraps = await ori.file.createMany({ parentPath: "drawer", texts: ["Paint colours to try", "Skip tile option B"], position: "end" }, options);
    const cut = await ori.todo.create({ parentPath: "errands", title: "Return the ladder", position: "end" }, options);
    await ori.remove({ paths: [old.path] }, options);
    await ori.remove({ paths: scraps.items.map((item) => item.path) }, options);
    await ori.remove({ paths: [cut.path], command: "Cut" }, options);
  } finally {
    await disposeOriClient(client);
  }
}
