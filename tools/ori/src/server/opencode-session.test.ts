import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication } from "./app";
import { OriOpenCodeSessionService, shortCommand, toolActivity, type OpenCodeConnection } from "./opencode-session";
import { connectOpenCodeServer } from "../opencode/connection";
import type { OriItem } from "./contracts";
import { parseLinkFile } from "./link";

const originalFetch = globalThis.fetch;
const serverUrl = "https://my-pc.example.ts.net:4098";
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

    const service = new OriOpenCodeSessionService(connectOpenCodeServer, servers, true);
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
    expect(sessions[0]?.uri).toBe("opencode://session/ses_v2");

    const link: OriItem = {
      path: "sessions/v2.uri",
      name: "v2.uri",
      type: "link",
      entryKind: "file",
      targetPath: null,
      title: null,
      frontmatter: {},
      link: parseLinkFile("opencode-session://my-pc/ses_v2"),
      assignee: null,
      hasChildren: false,
      editableSource: false,
    };
    // An ordinary read never waits for OpenCode: until a server has answered, the session has no details.
    expect((await service.hydrate([link], ["my-pc"]))[0]?.link?.session).toBeNull();
    const [hydrated] = await service.hydrate([link], ["my-pc"], true);
    expect((await service.hydrate([link], ["my-pc"]))[0]).toEqual(hydrated!);
    expect(hydrated?.link?.session).toMatchObject({
      availability: "available",
      state: "question",
      activity: "Question waiting",
      directory: "/home/taylormitchell/my",
      serverId: "my-pc",
      serverUrl,
      updatedAt: 4,
    });
  });

  test("looks up each authoring session's title once, by any URI form, and remembers sessions no server has", async () => {
    const requests: string[] = [];
    const connection = {
      id: "stub",
      url: "http://stub",
      async get(sessionId: string) {
        requests.push(sessionId);
        if (sessionId !== "ses_author") throw new Error("OpenCode GET failed (404)");
        return { id: sessionId, title: "Fix login", directory: "/home/taylormitchell/my", time: { created: 1, updated: 2 } };
      },
    } as unknown as OpenCodeConnection;
    const service = new OriOpenCodeSessionService(async () => connection, servers);
    const uris = ["opencode://session/ses_author", "opencode://my-pc/session/ses_author", "opencode://session/ses_gone", "someone@example.com", null];

    const titles = await service.titles(uris, ["stub"]);
    expect(Object.fromEntries(titles)).toEqual({
      "opencode://session/ses_author": "Fix login",
      "opencode://my-pc/session/ses_author": "Fix login",
    });
    expect(requests.sort()).toEqual(["ses_author", "ses_gone"]);

    await service.titles(uris, ["stub"]);
    expect(requests).toHaveLength(2);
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
    const items: OriItem[] = ["ses_primary", "ses_idle"].map((id) => ({
      path: id, name: id, type: "todo", entryKind: "directory", targetPath: null, title: "Task", frontmatter: {}, link: null,
      assignee: { uri: `opencode://session/${id}`, title: null, target: { kind: "opencode-session", sessionId: id }, session: null },
      hasChildren: false, editableSource: true,
    }));
    const hydrated = await service.hydrate(items, ["my-pc"]);
    expect(hydrated.map((item) => item.assignee?.session?.state)).toEqual(["working", "idle"]);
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
    const items: OriItem[] = Object.keys(sessions).map((id) => ({
      path: id, name: id, type: "todo", entryKind: "directory", targetPath: null, title: "Task", frontmatter: {}, link: null,
      assignee: { uri: `opencode://session/${id}`, title: null, target: { kind: "opencode-session", sessionId: id }, session: null },
      hasChildren: false, editableSource: true,
    }));
    const hydrated = await service.hydrate(items, ["my-pc"]);
    expect(hydrated.map((item) => [item.assignee?.session?.state, item.assignee?.session?.activity])).toEqual([["watching", "Watching gh pr checks --watch"], ["working", "Running bun test src/server"], ["idle", "Idle"]]);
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
    const items: OriItem[] = Object.keys(sessions).map((id) => ({
      path: id, name: id, type: "todo", entryKind: "directory", targetPath: null, title: "Task", frontmatter: {}, link: null,
      assignee: { uri: `opencode://session/${id}`, title: null, target: { kind: "opencode-session", sessionId: id }, session: null },
      hasChildren: false, editableSource: true,
    }));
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
    const hydrated = await service.hydrate(items, ["my-pc"]);
    expect(Object.fromEntries(hydrated.map((item) => [item.path, [item.assignee?.session?.state, item.assignee?.session?.activity]]))).toEqual(expected);
    expect(Object.fromEntries(hydrated.flatMap((item) => item.assignee?.session?.reply ? [[item.path, item.assignee.session.reply]] : []))).toEqual({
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
    const application = createOriApplication({ root, openCode: connectOpenCodeServer });
    const post = (route: string, body: unknown) => application.app.request(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      await mkdir(join(root, ".ori"), { recursive: true });
      await writeFile(join(root, ".ori", "settings.json"), JSON.stringify({ integrations: { opencode: { servers: ["my-pc"], connections: { "my-pc": { url: serverUrl, directory: "/repo/a" } } } } }));
      const todo = await application.dependencies.mutations.create({ parentPath: "", title: "Fix login", type: "todo" });
      await application.dependencies.mutations.updateTodo(todo.path, { assignee: "opencode://session/ses_reply" });
      const liveAssignee = async () => ((await (await post("/live", { paths: [todo.path] })).json()) as { items: OriItem[] }).items[0]!.assignee!;
      const live = async () => (await liveAssignee()).session!;
      expect(await live()).toMatchObject({ state: "replied", reply: { at: 20, state: "idle", activity: "Idle" } });
      expect((await liveAssignee()).details).toMatchObject({
        provider: "opencode",
        title: "Fix login",
        state: "idle",
        stateLabel: "Idle",
        unread: { at: 20, label: "Replied" },
        source: "opencode/my-pc",
        data: { sessionId: "ses_reply", serverId: "my-pc", serverUrl, directory: "/repo/a" },
      });

      expect((await post("/opencode/sessions/view", { serverId: "elsewhere", sessionId: "ses_reply", idle: 20 })).status).toBe(400);
      expect(views).toEqual([]);
      const response = await post("/link/mark-read", { uri: "opencode://session/ses_reply", at: 20 });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(views).toEqual([{ path: "/api/session/ses_reply/view", body: { idle: 20 } }]);
      const read = await live();
      expect(read).toMatchObject({ state: "idle", activity: "Idle" });
      expect(read.reply).toBeUndefined();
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
    const items: OriItem[] = ids.map((id) => ({
      path: id, name: id, type: "todo", entryKind: "directory", targetPath: null, title: "Task", frontmatter: {}, link: null,
      assignee: { uri: `opencode://session/${id}`, title: null, target: { kind: "opencode-session", sessionId: id }, session: null },
      hasChildren: false, editableSource: true,
    }));
    const hydrated = await service.hydrate(items, ["my-pc"]);
    for (const id of ids.slice(0, 4)) {
      expect(searched.find((entry) => entry.sessionId === id)).toMatchObject({ state: "unknown", activity: "Input state unavailable" });
      expect(hydrated.find((entry) => entry.path === id)?.assignee?.session).toMatchObject({ availability: "available", state: "unknown", activity: "Input state unavailable" });
    }
    for (const [id, state] of [["ses_empty", "working"], ["ses_known_permission", "permission"], ["ses_known_question", "question"]] as const) {
      expect(searched.find((entry) => entry.sessionId === id)?.state).toBe(state);
      expect(hydrated.find((entry) => entry.path === id)?.assignee?.session?.state).toBe(state);
    }

    const reviewed: OriItem = {
      path: "reviewed", name: "reviewed", type: "todo", entryKind: "directory", targetPath: null, title: "Reviewed", frontmatter: {}, link: null, assignee: null,
      reviewLink: { uri: "opencode://session/ses_empty", title: null, target: { kind: "opencode-session", sessionId: "ses_empty" }, session: null },
      hasChildren: false, editableSource: true,
    };
    const [reviewedHydrated] = await service.hydrate([reviewed], ["my-pc"]);
    expect(reviewedHydrated?.reviewLink?.session?.webUrl).toContain("/session/ses_empty");
    expect(reviewedHydrated?.assignee).toBeNull();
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
