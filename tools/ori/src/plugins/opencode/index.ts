/**
 * The OpenCode integration, as a bundled plugin: sessions as links with live details, searching, messaging and marking them read,
 * starting an agent, and opening a session in a terminal. It uses only the plugin contract (src/plugin.ts).
 */
import { createHash } from "node:crypto";
import { definePlugin, type CommandOption, type LinkDetails, type LinkRef, type LinkSearchResult, type LinkState } from "../../plugin";
import { buildSessionPrompt } from "../../shared/session-prompt";
import { connectOpenCodeServer } from "./connection";
import { OriOpenCodeSessionService, type OpenCodeConnect, type SessionAnswer, type SessionState } from "./session";
import { parseOpenCodeSettings } from "./settings";
import { canonicalSessionUri, openCodeSessionUri, parseSessionRef, parseSessionUri, type SessionRef } from "./uri";

const STATES: Record<SessionState, LinkState> = {
  working: "working",
  watching: "watching",
  permission: "attention",
  blocked: "attention",
  question: "question",
  failed: "failed",
  idle: "idle",
  unknown: "unknown",
  replied: "idle",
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

export function createOpenCodePlugin(connect: OpenCodeConnect = connectOpenCodeServer) {
  return definePlugin({
    id: "opencode",
    name: "OpenCode",
    settings: {
      unread: { kind: "toggle", label: "Report unread replies", description: "Mark a session unread when its agent finishes a turn you have not viewed in OpenCode.", default: true },
    },
    async setup(ctx) {
      const settings = async () => parseOpenCodeSettings(await ctx.settings());
      let lastServers: string[] | null = null;
      const servers = async () => (lastServers = (await settings()).servers);
      await servers().catch(() => undefined);
      const service = new OriOpenCodeSessionService(connect, async () => (await settings()).connections);
      const requireServer = async (serverId: string | undefined): Promise<string> => {
        const listed = await servers();
        const found = serverId || (listed.length === 1 ? listed[0] : undefined);
        if (!found || !listed.includes(found)) throw new Error(`OpenCode server is not configured for this workspace: ${serverId ?? ""}`);
        return found;
      };

      const provider = ctx.links.provide({
        id: "opencode",
        match: (uri) => {
          const sessionId = parseSessionUri(uri);
          return sessionId ? { key: sessionId } : null;
        },
        canonicalize: canonicalSessionUri,
        peek: (ref) => (lastServers?.length === 0 ? detailsFor(ref.key, "unavailable") : null),
        fetch: async (refs) => {
          const current = await settings();
          lastServers = current.servers;
          const answers = await service.lookup(refs.map(sessionOf), current.servers);
          return new Map(refs.flatMap((ref) => {
            const answer = answers.get(ref.key);
            return answer ? [[ref.key, detailsFor(ref.key, answer, current.unread)] as const] : [];
          }));
        },
        freshMs: 3_000,
        send: async (ref, text, delivery) => {
          const enabled = await servers();
          await service.lookup([sessionOf(ref)], enabled);
          const serverId = service.serverFor(ref.key, enabled);
          if (!serverId) throw new Error(`No OpenCode server answers for session ${ref.key}`);
          await service.send({ serverId, sessionId: ref.key, text, ...(delivery ? { messageId: decisionMessageId(delivery.id, delivery.at), quiet: delivery.quiet } : {}) });
        },
        owns: async (ref) => {
          const serverId = service.serverFor(ref.key, await servers());
          const host = serverId ? (await settings()).connections[serverId]?.host : undefined;
          return host?.toLowerCase() === ctx.host;
        },
        markRead: async (ref, at) => {
          const enabled = await servers();
          await service.lookup([sessionOf(ref)], enabled);
          const serverId = service.serverFor(ref.key, enabled);
          if (!serverId) throw new Error(`No OpenCode server answers for session ${ref.key}`);
          await service.view({ serverId, sessionId: ref.key, idle: at });
        },
        search: async (query, _signal, limit = 50): Promise<LinkSearchResult[]> =>
          (await service.search(query, await servers(), limit)).map((session) => ({
            uri: session.uri,
            title: session.title,
            subtitle: session.directory,
            state: STATES[session.state],
            stateLabel: session.activity,
            data: {
              serverId: session.serverId,
              sessionId: session.sessionId,
              directory: session.directory,
              state: session.state,
              activity: session.activity,
              createdAt: String(session.createdAt),
              updatedAt: String(session.updatedAt),
            },
          })),
      });

      const serverOptions = async (): Promise<CommandOption[]> => {
        const { servers: listed, connections } = await settings();
        return listed.map((serverId) => ({ value: serverId, label: serverId, ...(connections[serverId] ? { description: connections[serverId]!.directory } : {}) }));
      };

      const startAgent = ctx.commands.add({
        id: "opencode.start-agent",
        name: "Start agent…",
        group: "Agent",
        when: { selection: "optional-todo" },
        input: [
          { name: "server", label: "Server", kind: "choice", required: true, options: serverOptions },
          {
            name: "agent",
            label: "Agent",
            kind: "choice",
            options: async (_selection, input) => (await service.agents(await requireServer(input.server))).map((agent) => ({ value: agent, label: agent })),
          },
          { name: "prompt", label: "Prompt (the todo's handoff when empty)", kind: "multiline" },
        ],
        run: async ({ selection, input }) => {
          const serverId = await requireServer(input.server);
          const todo = selection[0] ? await ctx.ori.todo.get({ path: selection[0].path }) : null;
          const prompt = input.prompt?.trim() || (todo ? buildSessionPrompt(todo) : "");
          if (!prompt) throw new Error("Prompt is required when no todo is selected");
          const started = await service.start({ serverId, agent: input.agent?.trim() || undefined, prompt });
          // A caller that assigns the todo itself, inside its own undo step, passes `assign: "false"`.
          if (todo && input.assign !== "false") await ctx.ori.todo.assign({ path: todo.path, assignee: started.uri });
          return {
            effects: [{ kind: "toast", message: todo ? `Started an agent on ${todo.title ?? todo.path}` : "Started an agent", tone: "good" }],
            data: { serverId, sessionId: started.sessionId, uri: started.uri },
            external: "The agent session and handoff remain after undo",
          };
        },
      });

      const openTerminal = ctx.commands.add({
        id: "opencode.open-terminal",
        name: "Open in terminal",
        group: "Agent",
        when: { selection: "item", provider: "opencode" },
        run: async ({ selection }) => {
          const item = selection[0]!;
          const uris = [item.assignee?.uri, item.link?.uri].flatMap((uri) => uri ? [uri] : []);
          const details = await ctx.links.details(uris);
          for (const uri of uris) {
            const found = details.get(uri);
            if (found?.provider !== "opencode") continue;
            const { serverUrl, directory, sessionId } = found.data ?? {};
            if (!serverUrl || !directory || !sessionId) throw new Error("The session's server has not answered, so there is nothing to attach to");
            return [{ kind: "terminal", argv: terminalArgv({ serverUrl, sessionId, directory }), ...(found.open ? { fallbackUrl: found.open } : {}) }];
          }
          throw new Error("This item has no OpenCode session");
        },
      });

      return () => {
        provider.dispose();
        startAgent.dispose();
        openTerminal.dispose();
      };
    },
  });
}

export default createOpenCodePlugin();

/** The session a ref names, with the service its URI records. */
function sessionOf(ref: LinkRef): SessionRef {
  return parseSessionRef(ref.uri) ?? { sessionId: ref.key };
}

function terminalArgv({ serverUrl, sessionId, directory }: { serverUrl: string; sessionId: string; directory: string }): string[] {
  return ["opencode", "--server", serverUrl, "--session", sessionId, directory];
}

function detailsFor(sessionId: string, answer: SessionAnswer, unread = true): LinkDetails {
  if (typeof answer === "string") {
    const activity = answer === "missing" ? "Session missing" : "Server unavailable";
    return {
      title: sessionId,
      state: "unknown",
      stateLabel: activity,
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
    ...(reply && unread ? { unread: { at: reply.at, label: session.activity ?? "Replied" } } : {}),
    open: openCodeSessionUri(sessionId),
    ...(session.serverUrl && session.directory ? { terminal: terminalArgv({ serverUrl: session.serverUrl, sessionId, directory: session.directory }) } : {}),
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
