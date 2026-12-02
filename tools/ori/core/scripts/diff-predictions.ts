// Differential check of optimistic predictions (ASY-01): `ori-view`'s `predict` against the rules the web store and iOS had
// before they moved (src/client/store.ts `toggleTodo`, `withEntriesMoved`, `withEntryPlaced`, `withQueryOrderPlaced`, `markReplyRead`;
// iOS `OriStore.choose`), copied here, over a full copy of ~/my. Every listing and query folder is loaded into one View.
//   bun run core/scripts/diff-predictions.ts [--reuse]     (from tools/ori; uses the committed wasm build)
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createEmbeddedOriClient } from "@my/ori/sdk/runtime";
import { placeQueryOrder, queryOrderKey } from "@my/ori/shared/query-order";
import { quickSchedule, readSchedule } from "@my/ori/shared/todo";
import { sessionWithReplyRead, type OriItem } from "@my/ori/client/types";
import { initSync, View } from "@my/ori/client/view-wasm/ori_view.js";
import { viewWasmBytes } from "@my/ori/client/view-wasm/node";
import { copyWorkspace } from "./copy-workspace";

const work = "/tmp/claude-1000/ori-predictions/work";
if (!process.argv.includes("--reuse") || !existsSync(work)) copyWorkspace(join(homedir(), "my"), work);
initSync({ module: viewWasmBytes()! });
const client = createEmbeddedOriClient(work);

type Entry = OriItem & { target?: OriItem | null; hasChildren?: boolean };
type Listing = { directory: OriItem; entries: Entry[]; hiddenPaths: string[]; filteredPaths: string[] };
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
    }
    if (entry.hasChildren) found.push(entry.path);
  }
}
const itemsByPath: Record<string, OriItem> = {};
for (const listing of listings.values()) for (const entry of listing.entries) itemsByPath[entry.path] ??= entry;
for (const query of queries.values()) for (const item of query.items) itemsByPath[item.path] ??= item;
console.log(`${listings.size} listings, ${queries.size} queries, ${Object.keys(itemsByPath).length} items`);

const view = new View();
for (const [path, item] of Object.entries(itemsByPath)) view.put("item", path, JSON.stringify(item));
for (const [path, listing] of listings) view.put("listing", path, JSON.stringify(listing));
for (const [path, query] of queries) view.put("query", path, JSON.stringify(query));
type Prediction = { items: Array<{ path: string; item: OriItem }>; listings: Array<{ path: string; entries: string[]; added: OriItem[] }>; queries: Array<{ path: string; order: string[]; children: string[] }>; pending: string[]; placed: string[] };
const predict = (request: object): Prediction => JSON.parse(view.predict(JSON.stringify(request)));

const canonical = (value: unknown): string => JSON.stringify(value, (_key, inner) => inner && typeof inner === "object" && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : 1)) : inner);
const counts: Record<string, [number, number]> = {};
const differences: string[] = [];
function check(kind: string, label: string, expected: unknown, actual: unknown) {
  const count = (counts[kind] ??= [0, 0]);
  count[0]++;
  if (canonical(expected) === canonical(actual)) return;
  count[1]++;
  if (differences.length < 40) differences.push(`${kind} ${label}\n  ts:   ${canonical(expected).slice(0, 400)}\n  rust: ${canonical(actual).slice(0, 400)}`);
}
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(list: T[]): T => list[Math.floor(random() * list.length)]!;
const positions = ["top", "above", "below", "end"] as const;

// The web's rules, as store.ts had them.
const repeating = (item: OriItem) => { const schedule = item.frontmatter.schedule as { repeat?: unknown } | undefined; return typeof schedule === "object" && schedule !== null && typeof schedule.repeat === "string" && schedule.repeat.trim() !== ""; };
function webToggle(item: OriItem, beat: boolean): OriItem | null {
  const status = typeof item.frontmatter.status === "string" ? item.frontmatter.status.toLowerCase() : "ready";
  const completed = !["done", "closed", "completed"].includes(status);
  // Changed on purpose: the web predicted nothing when reopening a repeating todo; reopening is fully predictable, as iOS had it.
  if (repeating(item) && completed && !beat) return null;
  return { ...item, frontmatter: { ...item.frontmatter, status: completed ? "done" : "ready" } };
}
function withEntriesMoved(entries: string[], paths: string[], relativeTo: string | undefined, position: string): string[] {
  const moving = new Set(paths);
  const moved = entries.filter((entry) => moving.has(entry));
  const remaining = entries.filter((entry) => !moving.has(entry));
  const anchor = relativeTo === undefined ? -1 : remaining.indexOf(relativeTo);
  const index = position === "top" ? 0 : position === "end" || anchor === -1 ? remaining.length : position === "above" ? anchor : anchor + 1;
  remaining.splice(index, 0, ...moved);
  return remaining;
}
function withQueryOrderPlaced(query: Query, paths: string[], relativeTo: string | undefined, position: "top" | "above" | "below" | "end") {
  const stored = query.query.frontmatter.order;
  const entryPaths = query.children.map((entry) => entry.path);
  const order = placeQueryOrder({ entryPaths, resultPaths: query.items.map((item) => item.path), order: Array.isArray(stored) ? stored.filter((path): path is string => typeof path === "string") : [] }, paths, relativeTo, position);
  const rank = new Map(order.map((key, index) => [key, index]));
  const byRank = (left: string, right: string) => (rank.get(queryOrderKey(left, entryPaths)) ?? rank.size) - (rank.get(queryOrderKey(right, entryPaths)) ?? rank.size);
  return { order, children: [...entryPaths].sort(byRank) };
}

// Complete (toggle), with and without the completion beat; iOS's status chooser.
const todos = Object.values(itemsByPath).filter((item) => item.type === "todo");
for (const item of todos) for (const beat of [false, true]) {
  const expected = webToggle(item, beat);
  const actual = predict({ kind: "complete", paths: [item.path], beat });
  check("complete", item.path, expected ? [{ path: item.path, item: expected }] : { pending: [item.path] }, expected ? actual.items : { pending: actual.pending });
}
for (const item of todos.filter((_, index) => index % 4 === 0)) for (const status of ["ready", "active", "backlog", "done", "closed"]) {
  const current = typeof item.frontmatter.status === "string" ? item.frontmatter.status.toLowerCase() : "ready";
  const actual = predict({ kind: "status", paths: [item.path], status });
  const expected = status === current ? [] : status === "done" && repeating(item) ? "pending" : [{ path: item.path, item: { ...item, frontmatter: { ...item.frontmatter, status } } }];
  check("status (iOS)", `${item.path} ${status}`, expected, expected === "pending" ? (actual.pending.length ? "pending" : actual.items) : actual.items);
}

// Quick schedule against the shared rule the server and the web's sheets use.
for (const item of todos) for (const today of ["2026-11-29", "2026-12-04", "2027-02-27"]) for (const action of ["today", "tomorrow", "this-weekend", "next-week", "later"] as const) {
  const actual = predict({ kind: "schedule", paths: [item.path], action, today });
  let expected: unknown;
  try {
    expected = [{ path: item.path, item: { ...item, frontmatter: { ...item.frontmatter, schedule: quickSchedule(readSchedule(item.frontmatter.schedule) ?? undefined, action, today) } } }];
  } catch { expected = "pending"; }
  check("schedule", `${item.path} ${action} ${today}`, expected, expected === "pending" ? (actual.pending.length ? "pending" : actual.items) : actual.items);
}

// Reorder in a listing: one and two entries, every position, anchors among the entries.
for (const [path, listing] of listings) {
  const entries = listing.entries.map((entry) => entry.path);
  if (entries.length < 2) continue;
  for (let round = 0; round < Math.min(12, entries.length * 2); round++) {
    const paths = [...new Set([pick(entries), ...(round % 3 === 0 ? [pick(entries)] : [])])];
    const position = positions[round % 4]!;
    const relativeTo = position === "above" || position === "below" ? pick(entries) : round % 5 === 0 ? pick(entries) : undefined;
    const actual = predict({ kind: "reorder", hostKind: "listing", hostPath: path, paths, relativeTo, position });
    check("reorder listing", `${path} ${paths} ${position} ${relativeTo}`, withEntriesMoved(entries, paths, relativeTo, position), actual.listings[0]?.entries);
  }
}
// Reorder in a query: own entries and results, every position.
for (const [path, query] of queries) {
  const rows = [...query.children.map((entry) => entry.path), ...query.items.map((item) => item.path)];
  if (rows.length < 2) continue;
  for (let round = 0; round < 40; round++) {
    const paths = [...new Set([pick(rows), ...(round % 3 === 0 ? [pick(rows)] : [])])];
    const position = positions[round % 4]!;
    const relativeTo = position === "above" || position === "below" ? pick(rows) : undefined;
    const actual = predict({ kind: "reorder", hostKind: "query", hostPath: path, paths, relativeTo, position });
    const { path: _, ...rest } = actual.queries[0] ?? { path: "" };
    check("reorder query", `${path} ${paths} ${position} ${relativeTo}`, withQueryOrderPlaced(query, paths, relativeTo, position), rest);
  }
}

// Move one entry into another loaded listing (moveItem), and into a listing the client does not hold.
const directories = [...listings.keys()];
for (const [source, listing] of listings) {
  const own = listing.entries.filter((entry) => entry.path.split("/").slice(0, -1).join("/") === source);
  if (!own.length) continue;
  for (let round = 0; round < 3; round++) {
    const entry = pick(own);
    const destination = round === 2 ? source : pick(directories);
    if (destination === entry.path || destination.startsWith(`${entry.path}/`)) continue;
    const position = positions[Math.floor(random() * 4)]!;
    const targetEntries = listings.get(destination)!.entries.map((other) => other.path);
    const relativeTo = targetEntries.length && position !== "top" && position !== "end" ? pick(targetEntries) : undefined;
    const afterSource = source === destination ? targetEntries.filter((path) => path !== entry.path) : targetEntries;
    const expected: Record<string, string[]> = {};
    if (source !== destination) expected[source] = listing.entries.map((other) => other.path).filter((path) => path !== entry.path);
    expected[destination] = withEntriesMoved([...afterSource, entry.path], [entry.path], relativeTo, position);
    const actual = predict({ kind: "move", paths: [entry.path], parentPath: destination, relativeTo, position });
    check("move", `${entry.path} -> ${destination} ${position} ${relativeTo}`, expected, Object.fromEntries(actual.listings.map((predicted) => [predicted.path, predicted.entries])));
    const added = actual.listings.find((predicted) => predicted.path === destination)?.added ?? [];
    check("move added entry", entry.path, source === destination ? [] : [entry], added);
  }
}
{
  const entry = listings.get("drawer")?.entries[0] ?? listings.get("")!.entries[0]!;
  const actual = predict({ kind: "move", paths: [entry.path], parentPath: "not/loaded" });
  check("move to unloaded", entry.path, [entry.path.split("/").slice(0, -1).join("/")], actual.listings.map((predicted) => predicted.path));
}

// Mark a reply read: injected replied sessions on links, assignees, review links and session links, with older and newer replies.
const linked = Object.values(itemsByPath).filter((item) => item.link || item.assignee || item.type === "todo").slice(0, 400);
const sessionFor = (id: string, at: number) => ({ state: "replied", activity: "Replied", serverId: "s", reply: { at, state: "idle", activity: "Idle" } });
const marked: Record<string, OriItem> = {};
linked.forEach((item, index) => {
  const id = `ses_${index % 7}`;
  const link = { uri: `opencode://session/${id}`, target: { kind: "opencode-session", sessionId: id }, session: sessionFor(id, 1000 + (index % 5) * 10) };
  marked[item.path] = index % 3 === 0 ? { ...item, link: link as never } : index % 3 === 1 ? { ...item, assignee: link as never } : { ...item, sessionLinks: [link as never, { ...link, target: { kind: "opencode-session", sessionId: "other" } } as never] };
});
for (const [path, item] of Object.entries(marked)) view.put("item", path, JSON.stringify(item));
for (let session = 0; session < 7; session++) for (const at of [1010, 1030, undefined]) {
  const id = `ses_${session}`;
  const link = { uri: `opencode://session/${id}`, target: { kind: "opencode-session", sessionId: id }, session: { ...sessionFor(id, at ?? 0), reply: at === undefined ? null : { at, state: "idle", activity: "Idle" } } } as unknown as NonNullable<OriItem["link"]>;
  const readAt = link.session?.reply?.at ?? Number.POSITIVE_INFINITY;
  const same = (other: OriItem["link"] | undefined) => other?.target?.kind === link.target!.kind && (other.target as { sessionId?: string }).sessionId === (link.target as { sessionId?: string }).sessionId && other.session?.state === "replied" && (other.session.reply?.at ?? readAt) <= readAt;
  const read = <Link extends NonNullable<OriItem["link"]>>(other: Link): Link => same(other) ? { ...other, session: sessionWithReplyRead(other.session!) } : other;
  const expected: Record<string, OriItem> = {};
  for (const [path, item] of Object.entries({ ...itemsByPath, ...marked })) {
    if (!same(item.link) && !same(item.assignee) && !same(item.reviewLink) && !item.sessionLinks?.some(same)) continue;
    expected[path] = { ...item, link: item.link ? read(item.link) : item.link, assignee: item.assignee ? read(item.assignee) : item.assignee, ...(item.reviewLink ? { reviewLink: read(item.reviewLink) } : {}), ...(item.sessionLinks ? { sessionLinks: item.sessionLinks.map(read) } : {}) };
  }
  const actual = predict({ kind: "mark-read", link });
  check("mark read", `${id} ${at}`, expected, Object.fromEntries(actual.items.map((predicted) => [predicted.path, predicted.item])));
}

for (const [kind, [total, failed]] of Object.entries(counts)) console.log(`${kind}: ${total - failed} of ${total} agree`);
for (const difference of differences) console.log(difference);
process.exit(differences.length ? 1 : 0);
