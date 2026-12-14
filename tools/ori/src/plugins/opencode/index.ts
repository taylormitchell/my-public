/**
 * Built-in link provider for OpenCode sessions: any link whose URI names a session shows that session's live state.
 * It answers from the session service's own request cache, so a session is never asked for twice per read.
 */
import { createHash } from "node:crypto";
import { definePlugin, type LinkDetails, type LinkState } from "../../plugin";
import type { OriItem } from "../../server/contracts";
import { parseLinkFile } from "../../server/link";
import type { OriOpenCodeSessionService, SessionAnswer } from "../../server/opencode-session";
import { localHostName } from "../../server/plugin-jobs";

type Session = NonNullable<NonNullable<OriItem["link"]>["session"]>;

const STATES: Record<Exclude<Session["state"], "replied">, LinkState> = {
  working: "working",
  watching: "watching",
  permission: "attention",
  blocked: "attention",
  question: "question",
  failed: "failed",
  idle: "idle",
  unknown: "unknown",
};

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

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

export function openCodePlugin(service: OriOpenCodeSessionService, servers: () => Promise<string[]>) {
  return definePlugin({
    id: "opencode",
    setup(ctx) {
      const registration = ctx.links.provide({
        id: "opencode",
        match: (uri) => {
          const target = parseLinkFile(uri)?.target;
          return target?.kind === "opencode-session" ? { key: target.sessionId } : null;
        },
        fetch: async (refs) => {
          const answers = await service.lookup(refs.map((ref) => ref.key), await servers());
          return new Map(refs.flatMap((ref) => {
            const answer = answers.get(ref.key);
            return answer ? [[ref.key, detailsFor(ref.key, answer)] as const] : [];
          }));
        },
        freshMs: 3_000,
        send: async (ref, text, delivery) => {
          const enabled = await servers();
          await service.lookup([ref.key], enabled);
          const serverId = service.serverFor(ref.key, enabled);
          if (!serverId) throw new Error(`No OpenCode server answers for session ${ref.key}`);
          await service.send({ serverId, sessionId: ref.key, text, ...(delivery ? { messageId: decisionMessageId(delivery.id, delivery.at) } : {}) });
        },
        owns: async (ref) => {
          const serverId = service.serverFor(ref.key, await servers());
          const connection: unknown = serverId ? Reflect.get(Reflect.get(await ctx.settings(), "connections") ?? {}, serverId) : undefined;
          const host = typeof connection === "object" && connection !== null ? Reflect.get(connection, "host") : undefined;
          return typeof host === "string" && host.toLowerCase() === localHostName();
        },
        markRead: async (ref, at) => {
          const enabled = await servers();
          const serverId = service.serverFor(ref.key, enabled);
          if (!serverId) throw new Error(`No OpenCode server answers for session ${ref.key}`);
          await service.view({ serverId, sessionId: ref.key, idle: at });
        },
      });
      return () => registration.dispose();
    },
  });
}

function detailsFor(sessionId: string, answer: SessionAnswer): LinkDetails {
  if (typeof answer === "string") {
    return {
      title: sessionId,
      state: "unknown",
      stateLabel: answer === "missing" ? "Session missing" : "Server unavailable",
      unavailable: answer === "missing" ? "missing" : "unreachable",
      data: { sessionId },
    };
  }
  const { session } = answer;
  const reply = session.state === "replied" ? session.reply : null;
  return {
    title: answer.title ?? "Untitled session",
    state: session.state === "replied" ? STATES[reply?.state ?? "idle"] : STATES[session.state],
    ...(session.activity ? { stateLabel: reply?.activity ?? session.activity } : {}),
    ...(reply ? { unread: { at: reply.at, label: session.activity ?? "Replied" } } : {}),
    ...(session.webUrl ? { open: session.webUrl } : {}),
    ...(session.serverId ? { source: `opencode/${session.serverId}` } : {}),
    data: {
      sessionId,
      ...(session.serverId ? { serverId: session.serverId } : {}),
      ...(session.serverUrl ? { serverUrl: session.serverUrl } : {}),
      ...(session.directory ? { directory: session.directory } : {}),
      ...(session.updatedAt !== null ? { updatedAt: String(session.updatedAt) } : {}),
    },
    ...(session.updatedAt !== null ? { activityAt: session.updatedAt } : {}),
  };
}
