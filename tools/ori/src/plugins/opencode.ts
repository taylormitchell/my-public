/**
 * Built-in link provider for OpenCode sessions: any link whose URI names a session shows that session's live state.
 * It answers from the session service's own request cache, so a session is never asked for twice per read.
 */
import { definePlugin, type LinkDetails, type LinkState } from "../plugin";
import type { OriItem } from "../server/contracts";
import { parseLinkFile } from "../server/link";
import type { OriOpenCodeSessionService, SessionAnswer } from "../server/opencode-session";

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
  };
}
