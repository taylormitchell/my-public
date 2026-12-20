import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication } from "../../server/app";
import type { OriItem } from "../../server/contracts";
import { createOpenCodePlugin } from "./index";
import { connectOpenCodeServer } from "./connection";
import { OriOpenCodeSessionService, shortCommand, toolActivity, type OpenCodeConnection, type SessionInfo } from "./session";

const originalFetch = globalThis.fetch;
const serverUrl = "https://my-pc.example.ts.net:4098";

/** What each session's server answered. */
async function sessionsOf(service: OriOpenCodeSessionService, ids: string[]): Promise<Map<string, SessionInfo | null>> {
  const answers = await service.lookup(ids.map((sessionId) => ({ sessionId })), ["my-pc"]);
  return new Map(ids.map((id) => {
    const answer = answers.get(id);
    return [id, answer && typeof answer === "object" ? answer.session : null];
  }));
}

const servers = async () => ({
  "my-pc": { url: serverUrl, directory: "/home/taylormitchell/my", runtime: "v2" as const },
  stub: { url: "http://stub", directory: "/tmp", runtime: "v2" as const },
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("OriOpenCodeSessionService", () => {
  test("searches and hydrates the canonical v2 host service", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);
      const path = url.pathname;

      if (url.origin === serverUrl) {
        expect(url.searchParams.get("directory")).toBeNull();
        expect(url.searchParams.get("location[directory]")).toBeNull();
        if (path === "/api/session") {
          return Response.json({
            data: [{
              id: "ses_v2",
              title: "V2 session",
              location: { directory: "/home/taylormitchell/my" },
              time: { created: 3, updated: 4 },
            }],
            cursor: {},
          });
        }
        if (path === "/api/session/active") {
          return Response.json({ data: { ses_v2: { type: "running" } } });
        }
        if (path === "/api/session/ses_v2/form") {
          return Response.json({ data: [{ sessionID: "ses_v2" }] });
        }
        if (path === "/api/session/ses_v2/permission") {
          return Response.json({ data: [] });
        }
        if (path === "/api/session/ses_v2") {
          return Response.json({
            data: {
              id: "ses_v2",
              title: "V2 session",
              location: { directory: "/home/taylormitchell/my" },
              time: { created: 3, updated: 4 },
            },
          });
        }
      }

      throw new Error(`Unexpected fetch: ${request.method} ${url}`);
    }) as typeof fetch;

    const service = new OriOpenCodeSessionService(connectOpenCodeServer, servers);
    const sessions = await service.search(
      "migration",
      ["my-pc"],
      10,
    );

    expect(sessions.map(({ serverId, sessionId, state, activity }) => ({
      serverId,
      sessionId,
      state,
      activity,
    }))).toEqual([
      {
        serverId: "my-pc",
        sessionId: "ses_v2",
        state: "question",
        activity: "Question waiting",
      },
    ]);
    expect(sessions[0]?.uri).toBe("opencode://session/ses_v2?service=my-pc");

    const answer = (await service.lookup([{ sessionId: "ses_v2" }], ["my-pc"])).get("ses_v2");
    expect(answer).toMatchObject({
      title: "V2 session",
      session: {
        availability: "available",
        state: "question",
        activity: "Question waiting",
        directory: "/home/taylormitchell/my",
        serverId: "my-pc",
        serverUrl,
        updatedAt: 4,
      },
    });
  });

  test("a session that records its service asks that service first, and the others only when it lacks the session", async () => {
    const asked: string[] = [];
    const connect = async (serverId: string): Promise<OpenCodeConnection> => ({
      id: serverId,
      url: `http://${serverId}`,
      get: async (id: string) => {
        asked.push(`${serverId}:${id}`);
        if (serverId !== "service-b" || id === "ses_nowhere") throw Object.assign(new Error("not found"), { status: 404 });
        return { id, title: "On b", directory: "/b", time: { created: 1, updated: 2 } };
      },
      statuses: async () => ({}),
      pending: async () => ({ permissions: [], questions: [], unavailableSessions: [] }),
      shells: async () => new Map(),
      activity: async () => null,
    }) as unknown as OpenCodeConnection;
    const connections = async () => ({
      "service-a": { url: "http://service-a", directory: "/a", runtime: "v2" as const },
      "service-b": { url: "http://service-b", directory: "/b", runtime: "v2" as const },
    });
    const service = new OriOpenCodeSessionService(connect, connections);
    const enabled = ["service-a", "service-b"];

    const named = await service.lookup([{ sessionId: "ses_b", service: "service-b" }], enabled);
    expect(asked).toEqual(["service-b:ses_b"]);
    expect(service.serverFor("ses_b", enabled)).toBe("service-b");
    expect(typeof named.get("ses_b")).toBe("object");

    asked.length = 0;
    await service.lookup([{ sessionId: "ses_moved", service: "service-a" }], enabled);
    expect(asked.sort()).toEqual(["service-a:ses_moved", "service-b:ses_moved"]);
    expect(service.serverFor("ses_moved", enabled)).toBe("service-b");

    asked.length = 0;
    await service.lookup([{ sessionId: "ses_unnamed" }, { sessionId: "ses_gone", service: "elsewhere" }], enabled);
    expect(asked.sort()).toEqual(["service-a:ses_gone", "service-a:ses_unnamed", "service-b:ses_gone", "service-b:ses_unnamed"]);
  });

  test("a session is working while one of its subagents runs", async () => {
    const session = (id: string, parentID?: string) => ({ id, title: id, location: { directory: "/home/taylormitchell/my" }, time: { created: 1, updated: 2 }, ...(parentID ? { parentID } : {}) });
    const sessions: Record<string, ReturnType<typeof session>> = {
      ses_primary: session("ses_primary"),
      ses_child: session("ses_child", "ses_primary"),
      ses_grandchild: session("ses_grandchild", "ses_child"),
      ses_idle: session("ses_idle"),
    };
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const path = new URL(request.url).pathname;
      if (path === "/api/session/active") return Response.json({ data: { ses_grandchild: { type: "running" } } });
      const match = /^\/api\/session\/(ses_\w+)(?:\/(permission|form))?$/.exec(path);
      const id = match?.[1];
      if (!id || !sessions[id]) throw new Error(`Unexpected fetch: ${path}`);
      return Response.json({ data: match?.[2] ? [] : sessions[id] });
    }, { preconnect: originalFetch.preconnect });
    const service = new OriOpenCodeSessionService(connectOpenCodeServer, servers);
    const found = await sessionsOf(service, ["ses_primary", "ses_idle"]);
    expect([...found.values()].map((session) => session?.state)).toEqual(["working", "idle"]);
  });

  test("describes what a session is doing: its running tool, or the command it is watching", async () => {
    const session = (id: string, directory: string) => ({ id, title: id, location: { directory }, time: { created: 1, updated: 2 } });
    const sessions: Record<string, ReturnType<typeof session>> = {
      ses_watching: session("ses_watching", "/repo/a"),
      ses_running: session("ses_running", "/repo/a"),
      ses_idle: session("ses_idle", "/repo/b"),
    };
    const shellDirectories: string[] = [];
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);
      if (url.pathname === "/api/session") return Response.json({ data: Object.values(sessions), cursor: {} });
      if (url.pathname === "/api/session/active") return Response.json({ data: { ses_running: { type: "running" } } });
      if (url.pathname === "/api/shell") {
        const directory = url.searchParams.get("location[directory]")!;
        shellDirectories.push(directory);
        return Response.json({
          location: { directory },
          data: directory === "/repo/a"
            ? [{ id: "sh_1", status: "running", command: "gh pr checks --watch", metadata: { sessionID: "ses_watching" } }, { id: "sh_2", status: "running", command: "sleep 9", metadata: { sessionID: "ses_running" } }]
            : [],
        });
      }
      if (url.pathname === "/api/session/ses_running/message") {
        return Response.json({ data: [{ type: "assistant", content: [{ type: "text", text: "Checking" }, { type: "tool", name: "shell", state: { status: "running", input: { command: "cd ~/my/code/ori; bun test src/server" } } }] }] });
      }
      const match = /^\/api\/session\/(ses_\w+)(?:\/(permission|form))?$/.exec(url.pathname);
      const id = match?.[1];
      if (!id || !sessions[id]) throw new Error(`Unexpected fetch: ${url.pathname}`);
      return Response.json({ data: match?.[2] ? [] : sessions[id] });
    }, { preconnect: originalFetch.preconnect });
    const service = new OriOpenCodeSessionService(connectOpenCodeServer, servers);
    const hydrated = await sessionsOf(service, Object.keys(sessions));
    expect([...hydrated.values()].map((session) => [session?.state, session?.activity])).toEqual([["watching", "Watching gh pr checks --watch"], ["working", "Running bun test src/server"], ["idle", "Idle"]]);
    expect(shellDirectories.sort()).toEqual(["/repo/a", "/repo/b"]);
    const searched = await service.search("", ["my-pc"], 10);
    expect(Object.fromEntries(searched.map((entry) => [entry.sessionId, entry.state]))).toEqual({ ses_watching: "watching", ses_running: "working", ses_idle: "idle" });
  });

  test("a primary session that finished a turn nobody has viewed has replied", async () => {
    const session = (id: string, time: { idle?: number; viewed?: number }, extra: Record<string, unknown> = {}) => ({ id, title: id, location: { directory: "/repo/a" }, time: { created: 1, updated: 2, ...time }, ...extra });
    const sessions: Record<string, ReturnType<typeof session>> = {
      ses_unread: session("ses_unread", { idle: 20, viewed: 10 }),
      ses_never_viewed: session("ses_never_viewed", { idle: 20 }),
      ses_read: session("ses_read", { idle: 20, viewed: 20 }),
      ses_never_idle: session("ses_never_idle", {}),
      ses_watching: session("ses_watching", { idle: 20, viewed: 10 }),
      ses_working: session("ses_working", { idle: 20, viewed: 10 }),
      ses_asking: session("ses_asking", { idle: 20, viewed: 10 }),
      ses_failed: session("ses_failed", { idle: 20, viewed: 10 }, { outcome: "failed" }),
      ses_subagent: session("ses_subagent", { idle: 20 }, { parentID: "ses_read" }),
    };
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);
      if (url.pathname === "/api/session") return Response.json({ data: Object.values(sessions), cursor: {} });
      if (url.pathname === "/api/session/active") return Response.json({ data: { ses_working: { type: "running" } } });
      if (url.pathname === "/api/shell") return Response.json({ data: [{ id: "sh_1", status: "running", command: "gh pr checks --watch", metadata: { sessionID: "ses_watching" } }] });
      if (url.pathname === "/api/session/ses_working/message") return Response.json({ data: [] });
      const match = /^\/api\/session\/(ses_\w+)(?:\/(permission|form))?$/.exec(url.pathname);
      const id = match?.[1];
      if (!id || !sessions[id]) throw new Error(`Unexpected fetch: ${url.pathname}`);
      if (match?.[2] === "form" && id === "ses_asking") return Response.json({ data: [{ sessionID: id }] });
      return Response.json({ data: match?.[2] ? [] : sessions[id] });
    }, { preconnect: originalFetch.preconnect });
    const service = new OriOpenCodeSessionService(connectOpenCodeServer, servers);
    const expected = {
      ses_unread: ["replied", "Replied"],
      ses_never_viewed: ["replied", "Replied"],
      ses_read: ["idle", "Idle"],
      ses_never_idle: ["idle", "Idle"],
      ses_watching: ["replied", "Replied while watching gh pr checks --watch"],
      ses_working: ["working", "Working"],
      ses_asking: ["question", "Question waiting"],
      ses_failed: ["failed", "Failed"],
      ses_subagent: ["idle", "Idle"],
    };
    const hydrated = await sessionsOf(service, Object.keys(sessions));
    expect(Object.fromEntries([...hydrated].map(([id, session]) => [id, [session?.state, session?.activity]]))).toEqual(expected);
    expect(Object.fromEntries([...hydrated].flatMap(([id, session]) => session?.reply ? [[id, session.reply]] : []))).toEqual({
      ses_unread: { at: 20, state: "idle", activity: "Idle" },
      ses_never_viewed: { at: 20, state: "idle", activity: "Idle" },
      ses_watching: { at: 20, state: "watching", activity: "Watching gh pr checks --watch" },
    });
    const searched = await service.search("", ["my-pc"], 20);
    expect(Object.fromEntries(searched.map((entry) => [entry.sessionId, [entry.state, entry.activity]]))).toEqual(expected);
  });

  test("marking a reply read records the reply's idle time as viewed in OpenCode, and the session stops showing replied", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-opencode-view-"));
    const time = { created: 1, updated: 2, idle: 20, viewed: 10 };
    const views: Array<{ path: string; body: unknown }> = [];
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== serverUrl) throw new Error(`Unexpected fetch: ${url}`);
      if (url.pathname === "/api/session/ses_reply/view" && request.method === "POST") {
        const body = await request.json() as { idle: number };
        views.push({ path: url.pathname, body });
        time.viewed = body.idle;
        return new Response(null, { status: 204 });
      }
      if (url.pathname === "/api/session/active") return Response.json({ data: {} });
      if (url.pathname === "/api/shell") return Response.json({ data: [] });
      const match = /^\/api\/session\/(ses_reply)(?:\/(permission|form))?$/.exec(url.pathname);
      if (!match) throw new Error(`Unexpected fetch: ${request.method} ${url.pathname}`);
      return Response.json({ data: match[2] ? [] : { id: "ses_reply", title: "Fix login", location: { directory: "/repo/a" }, time: { ...time } } });
    }, { preconnect: originalFetch.preconnect });
    const application = createOriApplication({ root });
    const post = (route: string, body: unknown) => application.app.request(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      await mkdir(join(root, ".ori"), { recursive: true });
      await writeFile(join(root, ".ori", "settings.json"), JSON.stringify({ integrations: { opencode: { servers: ["my-pc"], connections: { "my-pc": { url: serverUrl, directory: "/repo/a" } } } } }));
      const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Fix login", type: "todo" });
      await application.dependencies.mutations.updateTodo(todo.path, { assignee: "opencode://session/ses_reply" });
      const liveAssignee = async () => ((await (await post("/live", { paths: [todo.path] })).json()) as { items: OriItem[] }).items[0]!.assignee!;
      expect((await liveAssignee()).details).toMatchObject({
        provider: "opencode",
        title: "Fix login",
        state: "idle",
        stateLabel: "Idle",
        unread: { at: 20, label: "Replied" },
        source: "opencode/my-pc",
        data: { sessionId: "ses_reply", serverId: "my-pc", serverUrl, directory: "/repo/a" },
      });

      expect(views).toEqual([]);
      const response = await post("/link/mark-read", { uri: "opencode://session/ses_reply", at: 20 });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(views).toEqual([{ path: "/api/session/ses_reply/view", body: { idle: 20 } }]);
      expect((await liveAssignee()).details).toMatchObject({ state: "idle", stateLabel: "Idle" });
      expect((await liveAssignee()).details?.unread).toBeUndefined();
    } finally {
      await application.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps failed pending observations separate from empty queues for each session", async () => {
    const ids = ["ses_permission_failure", "ses_form_failure", "ses_invalid", "ses_timeout", "ses_empty", "ses_known_permission", "ses_known_question"];
    const session = (id: string) => ({ id, title: id, location: { directory: "/home/taylormitchell/my" }, time: { created: 1, updated: 2 } });
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const path = new URL(request.url).pathname;
      if (path === "/api/session") return Response.json({ data: ids.map(session), cursor: {} });
      if (path === "/api/session/active") return Response.json({ data: Object.fromEntries(ids.map((id) => [id, { type: "running" }])) });
      const match = /^\/api\/session\/(ses_\w+)(?:\/(permission|form))?$/.exec(path);
      const id = match?.[1];
      if (!id) throw new Error(`Unexpected fetch: ${path}`);
      const kind = match?.[2];
      if (!kind) return Response.json({ data: session(id) });
      if ((id === "ses_permission_failure" && kind === "permission") || (id === "ses_form_failure" && kind === "form")) return new Response("Unavailable", { status: 503 });
      if (id === "ses_invalid" && kind === "permission") return Response.json({ data: [{ sessionID: "ses_other" }] });
      if (id === "ses_invalid" && kind === "form") return Response.json({ data: {} });
      if (id === "ses_timeout") throw new DOMException("Timed out", "TimeoutError");
      if (id === "ses_known_permission") return kind === "permission" ? Response.json({ data: [{ sessionID: id }] }) : new Response("Unavailable", { status: 503 });
      if (id === "ses_known_question") return kind === "form" ? Response.json({ data: [{ sessionID: id }] }) : new Response("Unavailable", { status: 503 });
      return Response.json({ data: [] });
    }, { preconnect: originalFetch.preconnect });
    const service = new OriOpenCodeSessionService(connectOpenCodeServer, servers);
    const searched = await service.search("", ["my-pc"], 10);
    const hydrated = await sessionsOf(service, ids);
    for (const id of ids.slice(0, 4)) {
      expect(searched.find((entry) => entry.sessionId === id)).toMatchObject({ state: "unknown", activity: "Input state unavailable" });
      expect(hydrated.get(id)).toMatchObject({ availability: "available", state: "unknown", activity: "Input state unavailable" });
    }
    for (const [id, state] of [["ses_empty", "working"], ["ses_known_permission", "permission"], ["ses_known_question", "question"]] as const) {
      expect(searched.find((entry) => entry.sessionId === id)?.state).toBe(state);
      expect(hydrated.get(id)?.state).toBe(state);
    }

  });

  test("the plugin lists its commands, starts an agent on a todo, searches sessions and opens one in a terminal", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-opencode-commands-"));
    const prompts: unknown[] = [];
    const session = (id: string) => ({ id, title: `Session ${id}`, location: { directory: "/repo/a" }, time: { created: 1, updated: 5 } });
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== serverUrl) throw new Error(`Unexpected fetch: ${url}`);
      if (url.pathname === "/api/agent") return Response.json({ data: [{ id: "build" }, { id: "plan" }] });
      if (url.pathname === "/api/session" && request.method === "POST") return Response.json({ data: session("ses_new") });
      if (url.pathname === "/api/session") return Response.json({ data: [session("ses_old")], cursor: {} });
      if (url.pathname === "/api/session/active") return Response.json({ data: {} });
      if (url.pathname === "/api/shell") return Response.json({ data: [] });
      const match = /^\/api\/session\/(ses_\w+)(\/prompt|\/permission|\/form)?$/.exec(url.pathname);
      if (!match) throw new Error(`Unexpected fetch: ${request.method} ${url.pathname}`);
      if (match[2] === "/prompt") {
        prompts.push(await request.json());
        return new Response(null, { status: 204 });
      }
      return Response.json({ data: match[2] ? [] : session(match[1]!) });
    }, { preconnect: originalFetch.preconnect });
    const application = createOriApplication({ root });
    const post = async (route: string, body: unknown) => {
      const response = await application.app.request(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() as any };
    };
    try {
      await mkdir(join(root, ".ori"), { recursive: true });
      await writeFile(join(root, ".ori", "settings.json"), JSON.stringify({ integrations: { opencode: { servers: ["my-pc"], connections: { "my-pc": { url: serverUrl, directory: "/repo/a" } } } } }));
      const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Fix login", type: "todo" });

      const listed = (await post("/plugins/commands", {})).body;
      expect(listed.providers).toMatchObject([{ id: "opencode", search: true, send: true, markRead: true }]);
      expect(listed.commands.map((command: { id: string; when: unknown }) => [command.id, command.when])).toEqual([
        ["opencode.start-agent", { selection: "optional-todo" }],
        ["opencode.open-terminal", { selection: "item", provider: "opencode" }],
      ]);
      expect((await post("/plugins/command/options", { id: "opencode.start-agent", field: "server" })).body).toEqual({ options: [{ value: "my-pc", label: "my-pc", description: "/repo/a" }] });
      expect((await post("/plugins/command/options", { id: "opencode.start-agent", field: "agent", input: { server: "my-pc" } })).body.options.map((option: { value: string }) => option.value)).toEqual(["build", "plan"]);
      expect((await post("/plugins/command/options", { id: "opencode.start-agent", field: "agent", input: { server: "elsewhere" } })).status).toBe(400);

      expect((await post("/plugins/command/run", { id: "opencode.start-agent", paths: [], input: { server: "my-pc" } })).status).toBe(400);
      const run = await post("/plugins/command/run", { id: "opencode.start-agent", paths: [todo.path], input: { server: "my-pc", agent: "plan" } });
      expect(run.body).toMatchObject({ effects: [{ kind: "toast", tone: "good" }], data: { serverId: "my-pc", sessionId: "ses_new", uri: "opencode://session/ses_new?service=my-pc" } });
      expect(prompts).toEqual([{ text: `Sent from Ori. You've been assigned the todo \`${todo.path}\` (Fix login).` }]);
      expect((await application.dependencies.repository.getItem(todo.path))?.assignee?.uri).toBe("opencode://session/ses_new?service=my-pc");

      expect((await post("/link/search", { provider: "opencode", query: "" })).body.results).toMatchObject([{ provider: "opencode", uri: "opencode://session/ses_old?service=my-pc", title: "Session ses_old", state: "idle", data: { serverId: "my-pc", sessionId: "ses_old" } }]);

      const terminal = await post("/plugins/command/run", { id: "opencode.open-terminal", paths: [todo.path], input: {} });
      expect(terminal.body.effects).toEqual([{ kind: "terminal", argv: ["opencode", "--server", serverUrl, "--session", "ses_new", "/repo/a"], fallbackUrl: "opencode://session/ses_new" }]);
      expect((await post("/plugins/command/run", { id: "opencode.open-terminal", paths: ["missing"], input: {} })).status).toBe(404);
    } finally {
      await application.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("tool calls read as short phrases", () => {
    expect(toolActivity("read", { path: "/repo/src/web/styles.css" })).toBe("Reading styles.css");
    expect(toolActivity("edit", { path: "src/a.ts" })).toBe("Editing a.ts");
    expect(toolActivity("subagent", { description: "Research progress updates" })).toBe("Delegating: Research progress updates");
    expect(toolActivity("webfetch", { url: "https://opencode.ai/docs" })).toBe("Reading opencode.ai");
    expect(toolActivity("mystery", {})).toBe("Using mystery");
    expect(shortCommand("cd ~/x && cd y; gh pr checks 123 --watch\necho done")).toBe("gh pr checks 123 --watch");
    expect(shortCommand("x".repeat(200))).toHaveLength(80);
    expect(shortCommand("/Users/me/work/bin/pr-watch https://github.com/a/b/pull/1")).toBe("pr-watch https://github.com/a/b/pull/1");
  });
});
