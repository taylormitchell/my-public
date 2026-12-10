import { createHash } from "node:crypto";
import { hostname } from "node:os";
import type { OriItem } from "./contracts";
import { parseLinkFile } from "./link";
import type { OpenCodeConnect, OpenCodeConnection } from "./opencode-session";
import { readWorkspaceSettings } from "./settings";

/** How often the host that runs an OpenCode server looks for answered decisions to deliver. */
export const DECISION_DELIVERY_INTERVAL_MS = 15_000;
/** Answers older than this are not retried; a decision that waited this long needs a person. */
const RETRY_DAYS = 14;
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export interface DecisionDelivery {
  /** Answered decisions that may still be undelivered, as the index has them. */
  answered: (expression: string) => Promise<OriItem[]>;
  get: (path: string) => Promise<OriItem | null>;
  /** Records the outcome in the decision's file. */
  record: (path: string, change: { action: "delivered"; at: string } | { action: "delivery-failed"; error: string }) => Promise<void>;
  /** The prompt the engine writes for a decision (`ori_view::decision::prompt`). */
  prompt: (path: string) => Promise<string>;
}

/**
 * The OpenCode message ID a decision's answer is sent with (DCN-04): the same for one `answeredAt`, so a retry after a crash is
 * the message OpenCode already has, and new for a reopened decision sent again. It has OpenCode's own shape (`msg_`, twelve hex
 * digits of time, fourteen base-62 characters), with the answer's time, so the message sorts where it was sent.
 */
export function decisionMessageId(id: string, answeredAt: string): string {
  const time = Date.parse(answeredAt);
  const stamp = (BigInt(Number.isFinite(time) ? time : 0) * 0x1000n).toString(16).padStart(12, "0").slice(-12);
  const digest = createHash("sha256").update(`ori-decision:${id}:${answeredAt}`).digest();
  return `msg_${stamp}${Array.from(digest.subarray(0, 14), (byte) => BASE62[byte % 62]).join("")}`;
}

function sessionOf(uri: unknown): string | null {
  if (typeof uri !== "string") return null;
  const target = parseLinkFile(uri)?.target;
  return target?.kind === "opencode-session" ? target.sessionId : null;
}

/** The parent todo's assignee session when the asking session is gone (DCN-04). */
async function fallbackSession(decision: OriItem, store: DecisionDelivery): Promise<string | null> {
  const about = typeof decision.frontmatter.about === "string" ? decision.frontmatter.about : decision.path.split("/").slice(0, -1).join("/");
  const todo = await store.get(about).catch(() => null);
  return todo?.type === "todo" ? sessionOf(todo.assignee?.uri) : null;
}

async function exists(connection: OpenCodeConnection, sessionId: string): Promise<boolean | "unknown"> {
  try {
    await connection.get(sessionId, AbortSignal.timeout(10_000));
    return true;
  } catch (error) {
    return /not ?found|404/i.test(String(error)) ? false : "unknown";
  }
}

/**
 * Sends each answered, undelivered decision to the session that asked it, from the host whose OpenCode server holds that session
 * (DCN-04). Only this host writes delivery fields for its servers' sessions, so hosts never race on one file.
 */
export async function deliverDecisions(input: { root: string; openCode: OpenCodeConnect; store: DecisionDelivery; host?: string; now?: () => Date }): Promise<void> {
  const host = (input.host ?? hostname()).replace(/\.local$/, "").toLowerCase();
  const connections = (await readWorkspaceSettings(input.root)).integrations.opencode.connections;
  const servers = Object.entries(connections).filter(([, server]) => server.host?.toLowerCase() === host);
  if (servers.length === 0) return;
  const pending = (await input.store.answered(`type:decision status:answered answeredAt>=today-${RETRY_DAYS}d`))
    .filter((decision) => sessionOf(decision.frontmatter.author) && !decision.frontmatter.deliveredAt && !decision.frontmatter.deliveryError);
  if (pending.length === 0) return;
  const connected = await Promise.all(servers.map(async ([serverId, server]) => input.openCode(serverId, server).catch(() => null)));
  const local = connected.filter((connection): connection is OpenCodeConnection => connection !== null);
  for (const decision of pending) {
    const answeredAt = String(decision.frontmatter.answeredAt ?? "");
    const id = String(decision.frontmatter.id ?? decision.path);
    let target: { connection: OpenCodeConnection; sessionId: string } | null = null;
    let unknown = false;
    for (const sessionId of [sessionOf(decision.frontmatter.author), await fallbackSession(decision, input.store)]) {
      if (!sessionId) continue;
      for (const connection of local) {
        const found = await exists(connection, sessionId);
        if (found === true) target = { connection, sessionId };
        if (found === "unknown") unknown = true;
        if (target) break;
      }
      if (target) break;
    }
    try {
      if (!target) {
        // A server that did not answer may hold the session; try again on the next pass.
        if (!unknown) await input.store.record(decision.path, { action: "delivery-failed", error: "The asking session is gone and the todo has no agent assigned; send it to a session yourself" });
        continue;
      }
      const text = await input.store.prompt(decision.path);
      await target.connection.send(target.sessionId, text, AbortSignal.timeout(10_000), decisionMessageId(id, answeredAt));
      await input.store.record(decision.path, { action: "delivered", at: (input.now?.() ?? new Date()).toISOString() });
    } catch (error) {
      console.error(`ori: delivering ${decision.path} failed`, error);
    }
  }
}
