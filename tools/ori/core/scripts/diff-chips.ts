// Differential check of row chips (PRE-04): the chips `ori-view` puts on each item row against the web's `useItemChips`
// (src/web/components/entries/ItemRowView.tsx before the rules moved), ported here as a pure function, over a full copy of ~/my.
// Every directory and query folder is built at several todays; items with an assignee or a session link also run with injected live
// session states, and a synthetic listing covers every combination of schedule, status, blocked, review, URL and error.
//   bun run core/scripts/diff-chips.ts [--reuse]     (from tools/ori; uses the committed wasm build)
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createEmbeddedOriClient, disposeOriClient } from "@my/ori/sdk/runtime";
import { readSchedule, scheduleState } from "@my/ori/shared/todo";
import { displayTitle, isSessionTarget, itemSession, parentLabel, sessionLink, todoBlockedBy, todoBlockedReason, todoBlocker, todoReviewAsk, type OriItem } from "@my/ori/client/types";
import type { Chip } from "@my/ori/client/rows";
import { initSync, itemStates, View } from "@my/ori/client/view-wasm/ori_view.js";
import { viewWasmBytes } from "@my/ori/client/view-wasm/node";
import { copyWorkspace } from "./copy-workspace";

const work = "/tmp/claude-1000/ori-chips/work";
if (!process.argv.includes("--reuse") || !existsSync(work)) copyWorkspace(join(homedir(), "my"), work);
initSync({ module: viewWasmBytes()! });
const client = createEmbeddedOriClient(work);

type Listing = { directory: OriItem; entries: Array<OriItem & { target?: OriItem | null; hasChildren?: boolean }>; hiddenPaths: string[]; filteredPaths: string[] };
type Query = { query: OriItem; children: OriItem[]; items: OriItem[] };
const listings = new Map<string, Listing>();
const queries = new Map<string, Query>();
const found = [""];
for (let index = 0; index < found.length; index++) {
  const path = found[index]!;
  const listing = (await client.ori.list({ path, includeHidden: true })) as unknown as Listing;
  listings.set(path, listing);
  for (const entry of listing.entries) {
    if (entry.entryKind !== "directory") continue;
    if (typeof entry.frontmatter.query === "string") {
      const query = await client.ori.query.get({ path: entry.path }).catch(() => null);
      if (query && "query" in (query as object)) queries.set(entry.path, query as unknown as Query);
    } else if (entry.hasChildren) found.push(entry.path);
  }
}
const itemsByPath: Record<string, OriItem> = {};
for (const listing of listings.values()) for (const entry of listing.entries) itemsByPath[entry.path] ??= entry;
for (const query of queries.values()) for (const item of query.items) itemsByPath[item.path] ??= item;

// The web's rules, as useItemChips had them.
function pillUrl(link: OriItem["link"] | undefined): string | null {
  if (!link) return null;
  if (isSessionTarget(link.target)) return link.uri;
  return link.target === null && /^https?:\/\//i.test(link.uri) ? link.uri : null;
}
const linksAway = (item: OriItem) => isSessionTarget(item.link?.target) || (item.type === "link" && /^https?:\/\//.test(item.link?.uri ?? ""));
function webChips(item: OriItem, symlink: boolean, resultParent: string | undefined, items: Record<string, OriItem>, today: string): Chip[] {
  const state = (JSON.parse(itemStates(JSON.stringify([item]), today)) as Array<{ todo?: { display: string }; reply: boolean }>)[0]!;
  const todo = item.type === "todo";
  const schedule = todo ? readSchedule(item.frontmatter.schedule) ?? null : null;
  const scheduled = scheduleState(schedule, today);
  const blocked = todo ? todoBlockedReason(item) : null;
  const blockerId = todo ? todoBlockedBy(item) : null;
  const blocker = todoBlocker(item, items)?.title ?? null;
  const displayState = state.todo?.display ?? null;
  const done = displayState === "done" || displayState === "closed";
  const review = todo && !done ? todoReviewAsk(item) : null;
  const reviewUrl = review ? pillUrl(item.reviewLink) : null;
  const itemError = typeof item.frontmatter.error === "string" ? item.frontmatter.error : null;
  const url = todo && typeof item.frontmatter.url === "string" && /^https?:\/\//i.test(item.frontmatter.url.trim()) ? item.frontmatter.url.trim() : null;
  const waitingOn = blockerId && !blocked && item.frontmatter.__oriComputedBlocked !== false ? blocker ?? "another todo" : null;
  const symlinkParent = symlink && !todo ? item.path === "" ? displayTitle(item) : parentLabel(item.path, items) : null;
  const chips: Chip[] = [];
  if (itemError) chips.push({ kind: "error", text: `Error: ${itemError}`, standing: true });
  const replyLink = state.reply ? itemSession(item) : null;
  if (replyLink) {
    const name = (todo ? item.assignee?.title : item.title)?.trim() || replyLink.uri;
    chips.push({ kind: "reply", text: "Replied", title: replyLink.session?.activity || "Replied", standing: true, label: `Open session ${name}`, action: { kind: "session", field: sessionLink(item) ? "link" : "assignee" } });
  }
  if (review) {
    const title = `Your move: ${review}`;
    chips.push({ kind: "review", text: "Review", title, standing: displayState !== "review", ...(reviewUrl ? { label: `Open ${title}`, action: { kind: "url", url: reviewUrl } } : {}) });
  }
  if (scheduled.label) {
    const overdue = !done && scheduled.overdue;
    chips.push({ kind: overdue ? "overdue" : "schedule", text: scheduled.label, standing: overdue, ...(schedule?.repeat ? { title: `${scheduled.label}, repeats ${schedule.repeat}`, repeat: true } : {}) });
  }
  if (blocked) chips.push({ kind: "blocked", text: blocked, title: `Blocked: ${blocked}`, standing: false });
  if (waitingOn) chips.push({ kind: "waiting", text: waitingOn, title: `Waiting on: ${waitingOn}`, standing: false });
  if (url) chips.push({ kind: "url", text: "", title: url, standing: false, label: `Open ${url}`, action: { kind: "url", url } });
  if (linksAway(item)) {
    const title = displayTitle(item);
    chips.push({ kind: "away", text: "", title, standing: false, label: `Open ${title}`, action: isSessionTarget(item.link?.target) ? { kind: "session", field: "link" } : { kind: "url", url: item.link!.uri } });
  }
  if (todo && item.assignee) {
    const assignee = item.assignee;
    const link = itemSession(item);
    const name = assignee.title?.trim() || assignee.uri;
    const away = assignee.session && assignee.session.availability !== "available" ? ` (${(assignee.session.activity ?? "unavailable").toLowerCase()})` : "";
    chips.push({ kind: "agent", text: "", title: `Agent: ${name}${away}`, standing: false, label: `Open agent ${name}${away}`, action: { kind: "agent", url: link ? link.uri : assignee.uri }, ...(away ? { unavailable: true as const } : {}) });
  }
  if (symlinkParent !== null) chips.push({ kind: "symlink", text: symlinkParent, title: `Reveal target in ${symlinkParent}`, standing: false, label: `Reveal target in ${symlinkParent}`, action: { kind: "reveal", path: item.path } });
  if (resultParent !== undefined && !todo) chips.push({ kind: "result", text: resultParent, title: "Query result", standing: false });
  return chips;
}

type Ref = { src: string; host: string; path: string; rename?: string };
type RawRow = { kind: string; key: string; item?: Ref; symlink?: boolean; resultParent?: string; chips?: Chip[] };
function resolve(ref: Ref, listingOf: (path: string) => Listing | undefined, items: Record<string, OriItem>): OriItem {
  const found = (() => {
    switch (ref.src) {
      case "store": return items[ref.path];
      case "entry": return listingOf(ref.host)?.entries.find((entry) => entry.path === ref.path);
      case "child": return queries.get(ref.host)?.children.find((entry) => entry.path === ref.path);
      case "target": return (listingOf(ref.host)?.entries.find((entry) => entry.path === ref.path) ?? queries.get(ref.host)?.children.find((entry) => entry.path === ref.path) as Listing["entries"][number] | undefined)?.target ?? undefined;
      case "result": return queries.get(ref.host)?.items.find((item) => item.path === ref.path);
    }
  })();
  if (!found) throw new Error(`unresolved ${JSON.stringify(ref)}`);
  return ref.rename === undefined ? found : { ...found, name: ref.rename, title: null };
}

const todays = ["2026-11-29", "2026-11-01", "2027-01-15", "2025-06-01"];
const stats = { builds: 0, rows: 0, itemRows: 0, chips: 0, differing: 0, kinds: {} as Record<string, number>, standing: 0 };
const show: string[] = [];

function compare(view: View, path: string, mode: string, today: string, listingOf: (path: string) => Listing | undefined, items: Record<string, OriItem>, label: string) {
  const { rows } = JSON.parse(view.rows(JSON.stringify({ mode, path, today, layout: "document" }))) as { rows: RawRow[] };
  stats.builds++;
  stats.rows += rows.length;
  for (const row of rows) {
    if (row.kind !== "item" || !row.item || row.item.src === "comment") continue;
    stats.itemRows++;
    const item = resolve(row.item, listingOf, items);
    // The web draws comments with their own row (COM-12), never with chips.
    if (item.type === "comment") continue;
    const expected = webChips(item, row.symlink ?? false, row.resultParent, items, today);
    const actual = row.chips ?? [];
    stats.chips += actual.length;
    for (const chip of actual) {
      stats.kinds[chip.kind] = (stats.kinds[chip.kind] ?? 0) + 1;
      if (chip.standing) stats.standing++;
    }
    const canonical = (chips: Chip[]) => JSON.stringify(chips.map((chip) => Object.fromEntries(Object.entries(chip).sort(([a], [b]) => (a < b ? -1 : 1)))));
    if (canonical(expected) !== canonical(actual)) {
      stats.differing++;
      if (show.length < 8) show.push(`${label} ${today} ${row.key}\n  web:  ${JSON.stringify(expected)}\n  rust: ${JSON.stringify(actual)}`);
    }
  }
}

// Every directory and query folder, as the store holds them.
const view = new View();
for (const [path, item] of Object.entries(itemsByPath)) view.put("item", path, JSON.stringify(item));
for (const [path, listing] of listings) view.put("listing", path, JSON.stringify(listing));
for (const [path, query] of queries) view.put("query", path, JSON.stringify(query));
for (const today of todays) {
  for (const path of listings.keys()) compare(view, path, "directory", today, (p) => listings.get(p), itemsByPath, "dir");
  for (const path of queries.keys()) compare(view, path, "query", today, (p) => listings.get(p), itemsByPath, "query");
}

// Live session states on every item with an assignee or a session link.
const sessions = [
  { availability: "available", state: "replied", activity: "Finished the review", reply: { state: "idle", activity: "Idle" } },
  { availability: "available", state: "replied", activity: "", reply: null },
  { availability: "available", state: "working", activity: "Running tests" },
  { availability: "unavailable", state: "unknown", activity: "Offline" },
  { availability: "unavailable", state: "unknown" },
];
const live = [...listings].filter(([, listing]) => listing.entries.some((entry) => entry.assignee || isSessionTarget(entry.link?.target) || isSessionTarget(entry.target?.link?.target)));
for (const session of sessions) {
  const withSession = (item: OriItem): OriItem => ({
    ...item,
    ...(item.assignee ? { assignee: { ...item.assignee, session } } : {}),
    ...(item.link && isSessionTarget(item.link.target) ? { link: { ...item.link, session } } : {}),
  } as OriItem);
  const changed = new Map(live.map(([path, listing]) => [path, { ...listing, entries: listing.entries.map((entry) => ({ ...withSession(entry), ...(entry.target ? { target: withSession(entry.target) } : {}) })) }]));
  const items = { ...itemsByPath };
  for (const listing of changed.values()) for (const entry of listing.entries) items[entry.path] = entry;
  const sessionView = new View();
  for (const [path, item] of Object.entries(items)) sessionView.put("item", path, JSON.stringify(item));
  for (const [path, listing] of changed) sessionView.put("listing", path, JSON.stringify(listing));
  for (const path of changed.keys()) compare(sessionView, path, "directory", todays[0]!, (p) => changed.get(p), items, `session ${session.state}/${session.availability}`);
}

// A synthetic listing with every combination the rules read.
const schedules = [undefined, { by: "2026-11-20" }, { by: "2026-11-29" }, { by: "2026-11-30" }, { from: "2026-12-03" }, { from: "2026-12-05", by: "2026-12-04" }, { from: "2026-12-01", by: "2026-12-10" }, { from: "2026-11-02", by: "2026-11-02", repeat: "weekly" }, { from: "2026-10-01", by: "2027-02-02", repeat: "" }, { from: "", by: "2028-01-01" }];
const statuses = ["ready", "done", "closed", "backlog", "active"];
const blockeds = [undefined, { reason: "Waiting for parts" }, { by: "missing-id" }, { by: String(Object.values(itemsByPath).find((item) => item.type === "todo" && item.frontmatter.id)?.frontmatter.id) }, { reason: " ", by: "missing-id" }];
const reviews = [undefined, { ask: "Approve the plan" }];
const extras = [{}, { url: " https://example.com/x " }, { url: "ftp://nope" }, { error: "Bad YAML" }, { error: "" }, { __oriComputedBlocked: false }];
const entries: OriItem[] = [];
let n = 0;
for (const schedule of schedules) for (const status of statuses) for (const blocked of blockeds) for (const review of reviews) for (const extra of extras) {
  const path = `synthetic-chips/t${n++}`;
  entries.push({ path, name: `t${n}`, title: `Todo ${n}`, type: "todo", entryKind: "directory", hasChildren: false, frontmatter: { id: `syn-${n}`, status, ...(schedule ? { schedule } : {}), ...(blocked ? { blocked } : {}), ...(review ? { review } : {}), ...extra } } as unknown as OriItem);
}
const synthetic: Listing = { directory: { path: "synthetic-chips", name: "synthetic-chips", type: "folder", entryKind: "directory", frontmatter: {} } as unknown as OriItem, entries, hiddenPaths: [], filteredPaths: [] };
const syntheticView = new View();
for (const [path, item] of Object.entries(itemsByPath)) syntheticView.put("item", path, JSON.stringify(item));
syntheticView.put("listing", "synthetic-chips", JSON.stringify(synthetic));
for (const today of todays) compare(syntheticView, "synthetic-chips", "directory", today, () => synthetic, itemsByPath, "synthetic");

// A query whose results are of every type, so results other than todos show their parent.
const mixed = Object.values(itemsByPath).filter((_, index) => index % 40 === 0);
const mixedQuery = { query: { path: "synthetic-query", name: "synthetic-query", type: "folder", entryKind: "directory", frontmatter: { query: "type:any" } }, children: [], items: mixed } as unknown as Query;
queries.set("synthetic-query", mixedQuery);
syntheticView.put("item", "synthetic-query", JSON.stringify(mixedQuery.query));
syntheticView.put("query", "synthetic-query", JSON.stringify(mixedQuery));
compare(syntheticView, "synthetic-query", "query", todays[0]!, (p) => listings.get(p), itemsByPath, "mixed query");

console.log(show.join("\n"));
console.log(JSON.stringify({ listings: listings.size, queries: queries.size, items: Object.keys(itemsByPath).length, synthetic: entries.length, ...stats }, null, 1));
await disposeOriClient(client);
