import { mkdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { OriClient } from "../sdk/client";
import { isTodoTerminalStatus } from "../shared/todo";
import type { OriLinkDetails } from "./contracts";

/** How often the service looks for answered decisions to deliver. */
export const DECISION_DELIVERY_INTERVAL_MS = 15_000;
/** How often the service records when each agent a todo is assigned to was last active; a todo's `touchedAt` lags agent activity by up to this much. */
export const AGENT_ACTIVITY_INTERVAL_MS = 5 * 60_000;
/** Answers older than this are not retried; a decision that waited this long needs a person. */
const RETRY_DAYS = 14;

/** What the jobs ask of the link providers. */
export interface JobLinks {
  details(uris: string[], fresh: boolean): Promise<Map<string, OriLinkDetails>>;
  canSend(uri: string): boolean;
  owns(uri: string): Promise<boolean>;
  send(uri: string, text: string, delivery?: { id: string; at: string }): Promise<void>;
}

/** This machine's name as `host` fields give it. */
export function localHostName(): string {
  return hostname().replace(/\.local$/, "").toLowerCase();
}

/**
 * Sends each answered, undelivered decision to the agent that asked it, through that agent's link provider, from the host the
 * provider says owns it (DCN-04), so hosts never race on one decision's file. When the asking agent is gone, the answer goes to the
 * agent assigned to the todo the decision is about.
 */
export async function deliverDecisions(input: { ori: OriClient; links: JobLinks; now?: () => Date }): Promise<void> {
  const { ori, links } = input;
  const answered = (await ori.ori.query.evaluate({ expression: `type:decision status:answered answeredAt>=today-${RETRY_DAYS}d` })).items;
  const pending = answered.filter((decision) => {
    const author = decision.frontmatter.author;
    return typeof author === "string" && links.canSend(author) && !decision.frontmatter.deliveredAt && !decision.frontmatter.deliveryError;
  });
  for (const decision of pending) {
    const answeredAt = String(decision.frontmatter.answeredAt ?? "");
    const id = String(decision.frontmatter.id ?? decision.path);
    const about = typeof decision.frontmatter.about === "string" ? decision.frontmatter.about : decision.path.split("/").slice(0, -1).join("/");
    try {
      const author = String(decision.frontmatter.author);
      const todo = await ori.ori.get({ path: about }).catch(() => null);
      const fallback = todo?.type === "todo" ? todo.assignee?.uri : undefined;
      let target: string | null = null;
      let unknown = false;
      let foreign = false;
      for (const uri of [author, fallback]) {
        if (!uri || !links.canSend(uri)) continue;
        const found = (await links.details([uri], true)).get(uri);
        if (!found || found.unavailable === "missing") continue;
        if (found.unavailable === "unreachable") unknown = true;
        else if (await links.owns(uri)) target = uri;
        else foreign = true;
        if (target) break;
      }
      if (!target) {
        // A provider that did not answer may hold the thing, and another host may own it; try again on the next pass.
        if (!unknown && !foreign) await ori.ori.decisions.update({ path: decision.path, change: { action: "delivery-failed", error: "The asking session is gone and the todo has no agent assigned; send it to a session yourself" } });
        continue;
      }
      const text = (await ori.ori.decisions.get({ path: decision.path })).answer ?? "";
      await links.send(target, text, { id, at: answeredAt });
      await ori.ori.decisions.update({ path: decision.path, change: { action: "delivered", at: (input.now?.() ?? new Date()).toISOString() } });
    } catch (error) {
      console.error(`ori: delivering ${decision.path} failed`, error);
    }
  }
}

/**
 * Records in `.ori/agent-activity/<host>.json` when each agent that an open todo is assigned to was last active (the details'
 * `activityAt`), for the agents this host owns, so every engine can sort and filter on `touchedAt` (docs/QUERIES.md). Only current
 * assignees are kept, and the file is written only when a time moved, so an idle workspace writes nothing.
 */
export async function recordAgentActivity(input: { root: string; ori: OriClient; links: JobLinks; host?: string }): Promise<void> {
  const { items } = await input.ori.ori.query.evaluate({ expression: "type:todo" });
  const assignees = new Set(items.flatMap((todo) => (todo.assignee?.uri && !isTodoTerminalStatus(String(todo.frontmatter.status ?? "")) ? [todo.assignee.uri] : [])));
  const file = join(input.root, ".ori/agent-activity", `${input.host ?? localHostName()}.json`);
  const before = await readFile(file, "utf8").catch(() => "");
  const recorded: Record<string, string> = before ? JSON.parse(before).assignees ?? {} : {};
  const times = new Map(Object.entries(recorded).filter(([uri]) => assignees.has(uri)));
  for (const [uri, details] of await input.links.details([...assignees], true)) {
    if (details.activityAt === undefined || !(await input.links.owns(uri))) continue;
    const at = new Date(details.activityAt).toISOString();
    if ((times.get(uri) ?? "") < at) times.set(uri, at);
  }
  if (times.size === 0 && !before) return;
  const text = `${JSON.stringify({ assignees: Object.fromEntries([...times].sort(([left], [right]) => (left < right ? -1 : 1))) }, null, 2)}\n`;
  if (text === before) return;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}
