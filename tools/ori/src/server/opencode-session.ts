import type { OriItem, OriOpenCodeSessionSummary } from "./contracts";
import { openCodeSessionUri, parseLinkFile } from "./link";
import type { OpenCodeServerSettings } from "./settings";

const REQUEST_TIMEOUT_MS = 1_500;
const START_TIMEOUT_MS = 10_000;
const TITLE_CACHE_MS = 30_000;
/** How old an answer from OpenCode may be before a read asks again. */
const REUSE_MS = 10_000;
const MAX_REMEMBERED = 5_000;

export type OpenCodeConnect = (serverId: string, server: OpenCodeServerSettings) => Promise<OpenCodeConnection>;
export type OpenCodeServerLookup = () => Promise<Record<string, OpenCodeServerSettings>>;

const noOpenCode: OpenCodeConnect = async (serverId) => {
  throw new Error(`OpenCode is not available in this runtime: ${serverId}`);
};

/** Answers from one OpenCode server, kept so a question is not asked again while its answer is recent enough for the reader. */
class Recent<T> {
  private readonly answers = new Map<string, { at: number; answer: Promise<T> }>();

  ask(key: string, maxAgeMs: number, request: () => Promise<T>): Promise<T> {
    return this.askEach([key], maxAgeMs, request)[0]!;
  }

  /** One request answers every key that has no recent answer. */
  askEach(keys: string[], maxAgeMs: number, request: (keys: string[]) => Promise<T>): Promise<T>[] {
    const now = Date.now();
    const missing = [...new Set(keys)].filter((key) => {
      const known = this.answers.get(key);
      return !known || now - known.at > maxAgeMs;
    });
    if (missing.length > 0) {
      if (this.answers.size > MAX_REMEMBERED) this.answers.clear();
      const answer = request(missing);
      for (const key of missing) this.answers.set(key, { at: now, answer });
    }
    return keys.map((key) => this.answers.get(key)!.answer);
  }
}

class ServerAnswers {
  readonly connection = new Recent<OpenCodeConnection>();
  readonly statuses = new Recent<Record<string, { type?: string; via?: string }>>();
  readonly sessions = new Recent<OpenCodeSession>();
  readonly pending = new Recent<OpenCodePending>();
  readonly shells = new Recent<Map<string, string>>();
  readonly activity = new Recent<string | null>();
}

export type SessionDetails = { title: string | null; session: NonNullable<NonNullable<OriItem["link"]>["session"]> };
export type SessionAnswer = SessionDetails | "missing" | "unavailable";

export class OriOpenCodeSessionService {
  private readonly answers = new Map<string, ServerAnswers>();
  /** Each server's latest answer for each session, which ordinary reads show while the next answer is asked for. */
  private readonly known = new Map<string, Map<string, { at: number; answer: SessionAnswer }>>();
  private readonly knownTitles = new Map<string, string>();

  constructor(
    private readonly openCode: OpenCodeConnect = noOpenCode,
    private readonly servers: OpenCodeServerLookup = async () => ({}),
    /** Whether ordinary reads answer without waiting for OpenCode; see `hydrateLinks`. */
    private readonly background = false,
  ) {}

  private async connect(serverId: string): Promise<OpenCodeConnection> {
    const server = (await this.servers())[serverId];
    if (!server) throw new Error(`OpenCode server ${serverId} has no entry in integrations.opencode.connections in .ori/settings.json`);
    return this.openCode(serverId, server);
  }

  private answersFrom(serverId: string): ServerAnswers {
    const answers = this.answers.get(serverId) ?? new ServerAnswers();
    this.answers.set(serverId, answers);
    return answers;
  }

  /** Agent IDs a server can start a session as. */
  async agents(serverId: string): Promise<string[]> {
    const openCode = await this.connect(serverId);
    return openCode.agents(AbortSignal.timeout(REQUEST_TIMEOUT_MS));
  }

  /**
   * Create a session as `agent` in the server's own project directory and
   * admit `prompt`. The agent loop runs on the server, so this returns as soon
   * as the prompt is accepted.
   */
  async start(input: {
    serverId: string;
    agent?: string;
    prompt: string;
  }): Promise<{ sessionId: string; uri: string }> {
    const openCode = await this.connect(input.serverId);
    const sessionId = await openCode.start(
      { agent: input.agent, prompt: input.prompt },
      AbortSignal.timeout(START_TIMEOUT_MS),
    );
    this.answers.delete(input.serverId);
    return { sessionId, uri: openCodeSessionUri(sessionId) };
  }

  /** Admits `text` to an existing session; the reply runs on the server. */
  async send(input: { serverId: string; sessionId: string; text: string; messageId?: string }): Promise<{ uri: string }> {
    const openCode = await this.connect(input.serverId);
    await openCode.send(input.sessionId, input.text, AbortSignal.timeout(START_TIMEOUT_MS), input.messageId);
    this.answers.delete(input.serverId);
    return { uri: openCodeSessionUri(input.sessionId) };
  }

  /** Marks the reply the session went idle with at `idle` as read, so it no longer shows as replied here or in the OpenCode apps. */
  async view(input: { serverId: string; sessionId: string; idle: number }): Promise<void> {
    const openCode = await this.connect(input.serverId);
    await openCode.view(input.sessionId, input.idle, AbortSignal.timeout(START_TIMEOUT_MS));
    this.answers.delete(input.serverId);
  }

  async search(
    query: string,
    enabledServers: string[],
    limit: number,
  ): Promise<OriOpenCodeSessionSummary[]> {
    const results = await Promise.all(
      enabledServers.map(async (serverId) => {
        let openCode: OpenCodeConnection;
        try {
          openCode = await this.connect(serverId);
        } catch {
          return [];
        }
        const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        const [sessionsResult, statusesResult] =
          await Promise.allSettled([
            openCode.list({
              query: query || undefined,
              limit,
              signal,
            }),
            openCode.statuses(signal),
          ]);
        if (sessionsResult.status !== "fulfilled") return [];
        const statuses =
          statusesResult.status === "fulfilled" ? statusesResult.value : null;
        const [pending, shells] = await Promise.all([
          openCode.pending(
            sessionsResult.value.map((session) => session.id),
            AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          ).catch(() => null),
          openCode.shells(
            sessionsResult.value.map((session) => session.directory),
            AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          ).catch(() => new Map<string, string>()),
        ]);
        const toolActivity = await currentToolActivity(openCode, sessionsResult.value.map((session) => session.id), statuses, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
        return sessionsResult.value.map((session) => {
          const blocked = pendingState(pending, session.id);
          const nativeState = statuses?.[session.id]?.type;
          const providerState = repliedState(watchingState(normalizeState(nativeState, statuses !== null, session.outcome), shells, session.id), session);
          return {
            serverId,
            sessionId: session.id,
            uri: openCodeSessionUri(session.id),
            title: session.title?.trim() || "Untitled session",
            directory: session.directory,
            state: blocked?.state ?? providerState,
            activity: blocked?.activity ?? activityForState(providerState, nativeState, toolActivity.get(session.id), shells.get(session.id)),
            createdAt: session.time.created,
            updatedAt: session.time.updated,
          };
        });
      }),
    );
    return results
      .flat()
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, limit);
  }

  /**
   * The live title of each session identity in `uris` that a configured server answers for, keyed by the URI as given.
   * In the background, like `hydrateLinks`, an ordinary read answers with the titles already known and asks for the rest.
   */
  async titles(uris: Array<string | null | undefined>, enabledServers: string[], live = false): Promise<Map<string, string>> {
    const sessionIds = new Map<string, string>();
    for (const uri of uris) {
      if (!uri || sessionIds.has(uri)) continue;
      const parsed = parseLinkFile(uri);
      if (parsed?.target?.kind === "opencode-session") sessionIds.set(uri, parsed.target.sessionId);
    }
    if (sessionIds.size === 0 || enabledServers.length === 0) return new Map();
    const ids = [...new Set(sessionIds.values())];
    const asking = Promise.all(enabledServers.map(async (serverId) => {
      const answers = this.answersFrom(serverId);
      const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      await Promise.all(ids.map(async (id) => {
        const title = await answers.connection.ask("", REUSE_MS, () => this.connect(serverId))
          .then((openCode) => answers.sessions.ask(id, TITLE_CACHE_MS, () => openCode.get(id, signal)))
          .then((session) => session.title?.trim() || null, () => null);
        if (!title) return;
        if (this.knownTitles.size > MAX_REMEMBERED) this.knownTitles.clear();
        this.knownTitles.set(id, title);
      }));
    }));
    if (live || !this.background) await asking;
    const titles = new Map<string, string>();
    for (const [uri, id] of sessionIds) {
      const title = this.knownTitles.get(id);
      if (title) titles.set(uri, title);
    }
    return titles;
  }

  /** `live` asks OpenCode again; an ordinary read reuses what it answered in the last few seconds, and in the background does not wait for it. */
  hydrate(items: OriItem[], enabledServers: string[], live = false): Promise<OriItem[]> {
    return hydrateSessionLinks(items, (links) => this.hydrateLinks(links, enabledServers, live));
  }

  /**
   * Adds live details to every item whose link names an OpenCode session.
   * In the background, only `live` waits for OpenCode, so a slow or
   * unreachable server cannot slow a view: an ordinary read answers with each
   * session's last known details, leaves a session no server has answered for
   * yet without details, and asks again for answers older than `REUSE_MS`
   * without waiting; clients pick the answers up through `ori.live`.
   */
  async hydrateLinks(items: OriItem[], enabledServers: string[], live = false): Promise<OriItem[]> {
    const sessionIds = [...new Set(items.flatMap((item) => item.link?.target?.kind === "opencode-session" ? [item.link.target.sessionId] : []))];
    if (sessionIds.length === 0) return items;
    // A session URI does not name its server, so every enabled server is asked and the one that has the session answers.
    const asking = Promise.all(enabledServers.map((serverId) => this.sessionsOnServer(serverId, sessionIds, live ? 0 : REUSE_MS)));
    if (live || !this.background) await asking;
    else asking.catch(() => undefined);
    return items.map((item) => {
      if (item.link?.target?.kind !== "opencode-session") return item;
      const answer = this.answerFor(item.link.target.sessionId, enabledServers);
      if (answer === null) return item;
      if (typeof answer === "string") return unavailableItem(item, answer);
      return { ...item, title: answer.title, link: { ...item.link, session: answer.session } };
    });
  }

  /** The latest known answer for a session across the enabled servers; null while a server has yet to answer and none has the session. */
  answerFor(sessionId: string, enabledServers: string[]): SessionAnswer | null {
    const answers = enabledServers.map((serverId) => this.known.get(serverId)?.get(sessionId)?.answer);
    const found = answers.find((answer) => typeof answer === "object");
    if (found) return found;
    if (answers.includes(undefined)) return null;
    return answers.length > 0 && answers.every((answer) => answer === "missing") ? "missing" : "unavailable";
  }

  /** `answerFor` each session after asking the enabled servers for those they have no recent answer for, so a read that already asked costs nothing. */
  async lookup(sessionIds: string[], enabledServers: string[]): Promise<Map<string, SessionAnswer | null>> {
    await Promise.all(enabledServers.map((serverId) => this.sessionsOnServer(serverId, sessionIds, REUSE_MS)));
    return new Map(sessionIds.map((id) => [id, this.answerFor(id, enabledServers)]));
  }

  /** The enabled server that last answered for the session. */
  serverFor(sessionId: string, enabledServers: string[]): string | undefined {
    return enabledServers.find((serverId) => typeof this.known.get(serverId)?.get(sessionId)?.answer === "object");
  }

  /** Records what a server answered for each session, unless a lookup that started later already answered. */
  private remember(serverId: string, askedAt: number, details: Map<string, SessionAnswer>): void {
    const known = this.known.get(serverId) ?? new Map<string, { at: number; answer: SessionAnswer }>();
    this.known.set(serverId, known);
    if (known.size > MAX_REMEMBERED) known.clear();
    for (const [sessionId, answer] of details) {
      if ((known.get(sessionId)?.at ?? -Infinity) <= askedAt) known.set(sessionId, { at: askedAt, answer });
    }
  }

  private async sessionsOnServer(serverId: string, sessionIds: string[], maxAgeMs: number): Promise<void> {
    const askedAt = Date.now();
    const details = new Map<string, SessionAnswer>();
    const answers = this.answersFrom(serverId);
    let openCode: OpenCodeConnection;
    try {
      openCode = await answers.connection.ask("", REUSE_MS, () => this.connect(serverId));
    } catch {
      this.remember(serverId, askedAt, new Map(sessionIds.map((id) => [id, "unavailable"])));
      return;
    }
    // One window for every call, so a server that never answers costs one timeout, not one per stage.
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const [statuses, sessionResults, pendingResults] = await Promise.all([
      answers.statuses.ask("", maxAgeMs, () => openCode.statuses(signal)).catch(() => null),
      Promise.allSettled(sessionIds.map((id) => answers.sessions.ask(id, maxAgeMs, () => openCode.get(id, signal)))),
      Promise.all(answers.pending.askEach(sessionIds, maxAgeMs, (ids) => openCode.pending(ids, signal)).map((pending) => pending.catch(() => null))),
    ]);
    const directories = sessionResults.flatMap((result) => result.status === "fulfilled" ? [result.value.directory] : []);
    const shells = new Map((await Promise.all(
      answers.shells.askEach(directories, maxAgeMs, (missing) => openCode.shells(missing, signal))
        .map((running) => running.then((map) => [...map], () => [])),
    )).flat());
    const working = sessionIds.filter((id, index) => sessionResults[index]!.status === "fulfilled" && statuses?.[id]);
    const toolActivity = new Map(await Promise.all(working.map(async (id) => {
      const from = statuses?.[id]?.via ?? id;
      return [id, await answers.activity.ask(from, maxAgeMs, () => openCode.activity(from, signal)).catch(() => null)] as const;
    })));

    sessionIds.forEach((sessionId, index) => {
      const result = sessionResults[index]!;
      if (result.status === "rejected") {
        details.set(sessionId, isNotFound(result.reason) ? "missing" : "unavailable");
        return;
      }
      const session = result.value;
      const blocked = pendingState(pendingResults[index]!, sessionId);
      const nativeState = statuses?.[sessionId]?.type;
      const liveState = watchingState(normalizeState(nativeState, statuses !== null, session.outcome), shells, sessionId);
      const providerState = repliedState(liveState, session);
      const state = blocked?.state ?? providerState;
      const reply = unreadReply(state, liveState, session, shells.get(sessionId));
      details.set(sessionId, {
        title: session.title?.trim() || null,
        session: {
          availability: "available",
          state,
          activity: blocked?.activity ?? activityForState(providerState, nativeState, toolActivity.get(sessionId) ?? undefined, shells.get(sessionId)),
          directory: session.directory,
          serverId,
          serverUrl: openCode.url,
          webUrl: sessionWebUrl(openCode.url, session.directory, sessionId),
          updatedAt: session.time.updated,
          ...(reply ? { reply } : {}),
        },
      });
    });
    this.remember(serverId, askedAt, details);
  }
}

/** Whether a link names an agent session. */
export function isSessionLink(link: OriItem["link"] | undefined): boolean {
  return link?.target?.kind === "opencode-session";
}

/**
 * Hydrates the session links of `items` with `hydrateLinks`: each item's own
 * link, and a todo's assignee, review link, and session links, which are
 * hydrated as links of their own and put back where they came from.
 */
export async function hydrateSessionLinks(items: OriItem[], hydrateLinks: (items: OriItem[]) => Promise<OriItem[]>): Promise<OriItem[]> {
  const sessionItems = items.flatMap((item) => [
    ...(item.assignee ? [{ ...item, path: `${item.path}/.ori.assignee`, title: null, link: item.assignee, assignee: null }] : []),
    ...(isSessionLink(item.reviewLink) ? [{ ...item, path: `${item.path}/.ori.review`, title: null, link: item.reviewLink!, assignee: null }] : []),
    ...(item.sessionLinks ?? []).map((link, index) => ({ ...item, path: `${item.path}/.ori.link.${index}`, title: null, link, assignee: null })),
  ]);
  const hydratedLinks = await hydrateLinks([...items, ...sessionItems]);
  const byPath = new Map(hydratedLinks.map((item) => [item.path, item]));
  return items.map((item) => {
    const hydrated = byPath.get(item.path) ?? item;
    const hydratedAssignee = byPath.get(`${item.path}/.ori.assignee`);
    const hydratedReview = byPath.get(`${item.path}/.ori.review`);
    return {
      ...hydrated,
      ...(item.assignee ? { assignee: hydratedAssignee?.link ? { ...hydratedAssignee.link, title: hydratedAssignee.title } : item.assignee } : {}),
      ...(hydratedReview?.link ? { reviewLink: { ...hydratedReview.link, title: hydratedReview.title } } : {}),
      ...(item.sessionLinks ? { sessionLinks: item.sessionLinks.map((link, index) => {
        const hydratedLink = byPath.get(`${item.path}/.ori.link.${index}`);
        return hydratedLink?.link ? { ...hydratedLink.link, title: hydratedLink.title } : link;
      }) } : {}),
    };
  });
}

export interface OpenCodeSession {
  id: string;
  title: string;
  directory: string;
  parentId?: string;
  outcome?: "succeeded" | "failed" | "interrupted";
  time: {
    created: number;
    updated: number;
    idle?: number;
    viewed?: number;
  };
}

export interface OpenCodePending {
  permissions: Array<{ sessionID: string }>;
  questions: Array<{ sessionID: string }>;
  unavailableSessions: string[];
}

export interface OpenCodeConnection {
  id: string;
  url: string;
  list(input: {
    query?: string;
    limit: number;
    signal: AbortSignal;
  }): Promise<OpenCodeSession[]>;
  get(sessionId: string, signal: AbortSignal): Promise<OpenCodeSession>;
  /** Running sessions; `via` names the running subagent that makes an ancestor count as running. */
  statuses(signal: AbortSignal): Promise<Record<string, { type?: string; via?: string }>>;
  pending(sessionIds: string[], signal: AbortSignal): Promise<OpenCodePending>;
  /** Each session with a shell command still running in these directories' projects, with its latest such command. */
  shells(directories: string[], signal: AbortSignal): Promise<Map<string, string>>;
  /** What the session's running tool is doing, in a few words; null when no tool is running. */
  activity(sessionId: string, signal: AbortSignal): Promise<string | null>;
  agents(signal: AbortSignal): Promise<string[]>;
  /** Without an agent, the server's default agent runs the session. */
  start(input: { agent?: string; prompt: string }, signal: AbortSignal): Promise<string>;
  /** Admits a message to an existing session without waiting for the reply; OpenCode answers a repeated `id` with the message it already has. */
  send(sessionId: string, text: string, signal: AbortSignal, id?: string): Promise<void>;
  /** Records that the owner has seen the reply the session went idle with at `idle`, as the OpenCode apps do when it is on screen. */
  view(sessionId: string, idle: number, signal: AbortSignal): Promise<void>;
}

function normalizeState(
  state: string | undefined,
  statusesAvailable: boolean,
  outcome?: OpenCodeSession["outcome"],
): "working" | "idle" | "unknown" | "failed" {
  if (!statusesAvailable) return "unknown";
  if (!state) return outcome === "failed" ? "failed" : "idle";
  const normalized = state.toLowerCase();
  if (["active", "busy", "pending", "retry", "running", "streaming", "working"].includes(normalized)) {
    return "working";
  }
  if (normalized === "idle") return "idle";
  return "unknown";
}

/** An idle session with a shell command still running is watching it. */
function watchingState(
  state: "working" | "idle" | "unknown" | "failed",
  shells: Map<string, string>,
  sessionId: string,
): "working" | "watching" | "idle" | "unknown" | "failed" {
  return state === "idle" && shells.has(sessionId) ? "watching" : state;
}

function repliedState(
  state: "working" | "watching" | "idle" | "unknown" | "failed",
  session: OpenCodeSession,
): "working" | "watching" | "replied" | "idle" | "unknown" | "failed" {
  if ((state !== "idle" && state !== "watching") || session.parentId) return state;
  const { idle, viewed } = session.time;
  return idle !== undefined && (viewed === undefined || idle > viewed) ? "replied" : state;
}

/** A replied session's unread reply: when it went idle, which marking it read sends back, and how the session shows once it is read. */
function unreadReply(
  state: string,
  liveState: "working" | "watching" | "idle" | "unknown" | "failed",
  session: OpenCodeSession,
  shellCommand: string | undefined,
): { at: number; state: "idle" | "watching"; activity: string } | null {
  const at = session.time.idle;
  if (state !== "replied" || at === undefined || (liveState !== "idle" && liveState !== "watching")) return null;
  return { at, state: liveState, activity: activityForState(liveState, undefined, undefined, shellCommand) };
}

/** The running tool of each working session, read from the subagent doing the work when there is one. */
async function currentToolActivity(
  openCode: OpenCodeConnection,
  sessionIds: string[],
  statuses: Record<string, { type?: string; via?: string }> | null,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const working = sessionIds.filter((id) => statuses?.[id]);
  const entries = await Promise.all(working.map(async (id) => {
    const activity = await openCode.activity(statuses?.[id]?.via ?? id, signal).catch(() => null);
    return activity ? [[id, activity] as const] : [];
  }));
  return new Map(entries.flat());
}

function activityForState(
  state: "working" | "watching" | "replied" | "idle" | "unknown" | "failed",
  nativeState: string | undefined,
  toolActivity?: string,
  shellCommand?: string,
): string {
  if (nativeState?.toLowerCase() === "retry") return "Retrying";
  if (state === "working") return toolActivity ?? "Working";
  if (state === "watching") return shellCommand ? `Watching ${shortCommand(shellCommand)}` : "Watching";
  if (state === "replied") return shellCommand ? `Replied while watching ${shortCommand(shellCommand)}` : "Replied";
  if (state === "idle") return "Idle";
  if (state === "failed") return "Failed";
  return "State unavailable";
}

function pendingState(
  pending: OpenCodePending | null,
  sessionId: string,
): { state: "permission" | "question" | "unknown"; activity: string } | null {
  if (pending?.permissions.some((request) => request.sessionID === sessionId)) {
    return { state: "permission", activity: "Permission required" };
  }
  if (pending?.questions.some((request) => request.sessionID === sessionId)) {
    return { state: "question", activity: "Question waiting" };
  }
  if (!pending || pending.unavailableSessions.includes(sessionId)) {
    return { state: "unknown", activity: "Input state unavailable" };
  }
  return null;
}

function unavailableItem(
  item: OriItem,
  availability: "unavailable" | "missing" = "unavailable",
): OriItem {
  if (!item.link) return item;
  return {
    ...item,
    link: {
      ...item.link,
      session: {
        availability,
        state: "unknown",
        activity: availability === "missing" ? "Session missing" : "Server unavailable",
        directory: null,
        serverId: null,
        serverUrl: null,
        webUrl: null,
        updatedAt: null,
      },
    },
  };
}

function sessionWebUrl(serverUrl: string, directory: string, sessionId: string): string {
  const base = new URL(serverUrl);
  base.pathname = "/";
  base.search = "";
  base.hash = "";
  const directoryPath = Buffer.from(directory).toString("base64url");
  return new URL(
    `${directoryPath}/session/${encodeURIComponent(sessionId)}`,
    base,
  ).toString();
}

function isNotFound(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const cause = error.cause;
  return error.message.includes("(404)") || (
    cause !== null &&
    typeof cause === "object" &&
    "status" in cause &&
    cause.status === 404
  );
}

const ACTIVITY_LENGTH = 80;

/** A shell command's first line without a leading `cd`, cut to a short label. */
export function shortCommand(command: string): string {
  const line = command.trim().split("\n")[0]!.replace(/^(?:cd\s+\S+\s*(?:;|&&)\s*)+/, "").replace(/\s+/g, " ").replace(/^(?:\S*\/)([^\s/]+)/, "$1");
  return line.length > ACTIVITY_LENGTH ? `${line.slice(0, ACTIVITY_LENGTH - 1)}…` : line;
}

function fileName(path: unknown): string | null {
  return typeof path === "string" && path ? path.split("/").filter(Boolean).at(-1) ?? path : null;
}

/** A running tool call as a short phrase: the command it runs or the thing it touches. */
export function toolActivity(name: string, input: Record<string, unknown>): string {
  const text = (key: string) => typeof input[key] === "string" && input[key] ? input[key] as string : null;
  const file = fileName(text("path") ?? text("filePath") ?? text("file_path"));
  switch (name) {
    case "shell":
    case "bash":
      return text("command") ? `Running ${shortCommand(text("command")!)}` : "Running a command";
    case "read":
      return file ? `Reading ${file}` : "Reading files";
    case "edit":
    case "write":
    case "apply_patch":
      return file ? `Editing ${file}` : "Editing files";
    case "grep":
      return text("pattern") ? `Searching for ${shortCommand(text("pattern")!)}` : "Searching code";
    case "glob":
      return "Finding files";
    case "subagent":
    case "task":
      return text("description") ? `Delegating: ${shortCommand(text("description")!)}` : "Delegating";
    case "webfetch":
      return text("url") ? `Reading ${(() => { try { return new URL(text("url")!).host; } catch { return "a web page"; } })()}` : "Reading a web page";
    case "websearch":
      return "Searching the web";
    case "question":
      return "Asking a question";
    case "skill":
      return text("id") ? `Loading the ${text("id")} skill` : "Loading a skill";
    default:
      return `Using ${name}`;
  }
}
