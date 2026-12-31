import { openCodeEndpointUrl, resolveOpenCodeEndpoint, type OpenCodeEndpoint } from "./endpoint";
import { createOpencodeClient as createV1Client } from "@opencode-ai/sdk";
import { createOpencodeClient as createV2Client } from "@opencode-ai/sdk/v2/client";
import { z } from "zod";
import { toolActivity, type OpenCodeConnection, type OpenCodePending, type OpenCodeSession } from "./session";
import type { OpenCodeServerSettings } from "./settings";

const MAX_SUBAGENT_DEPTH = 4;
/** Each session's parent, null for a primary session. A session never changes parent, so it is asked once. */
const parents = new Map<string, string | null>();

export async function connectOpenCodeServer(serverId: string, service: OpenCodeServerSettings): Promise<OpenCodeConnection> {
  const endpoint = await resolveOpenCodeEndpoint(service);

  if (service.runtime === "v2") {
    // Session links span projects, so do not scope this client to one directory.
    const client = createV2Client({
      baseUrl: endpoint.url,
      headers: endpoint.headers,
      throwOnError: true,
    });
    return {
      id: serverId,
      url: endpoint.url,
      async list({ query, limit, signal }) {
        const response = await client.v2.session.list<true>(
          { search: query, limit, order: "desc" },
          { signal },
        );
        return response.data.data.map(v2Session);
      },
      async get(sessionId, signal) {
        const response = await client.v2.session.get<true>(
          { sessionID: sessionId },
          { signal },
        );
        return v2Session(response.data.data);
      },
      async statuses(signal) {
        const response = await client.v2.session.active<true>({ signal });
        const statuses: Record<string, { type?: string; via?: string }> = Object.fromEntries(
          Object.entries(response.data.data)
            .filter((entry): entry is [string, { type: "running" }] =>
              Boolean(entry[1] && typeof entry[1] === "object" && "type" in entry[1]),
            )
            .map(([sessionId, status]) => [sessionId, { type: status.type }]),
        );
        await Promise.all(Object.keys(statuses).map(async (sessionId) => {
          let current = sessionId;
          for (let depth = 0; depth < MAX_SUBAGENT_DEPTH; depth++) {
            const parentId = parents.has(current)
              ? parents.get(current)
              : await v2Request(endpoint, "GET", `/api/session/${encodeURIComponent(current)}`, undefined, signal)
                .then((body) => z.string().optional().catch(undefined).parse(readKey(readKey(body, "data"), "parentID")) ?? null)
                .catch(() => undefined);
            if (parentId !== undefined) parents.set(current, parentId);
            if (!parentId) return;
            statuses[parentId] ??= { type: "running", via: sessionId };
            current = parentId;
          }
        }));
        return statuses;
      },
      async shells(directories, signal) {
        const lists = await Promise.all([...new Set(directories)].map((directory) =>
          v2Request(endpoint, "GET", `/api/shell?${new URLSearchParams({ "location[directory]": directory })}`, undefined, signal)
            .then((body) => z.array(z.object({ status: z.string(), command: z.string(), time: z.object({ started: z.number() }).partial().optional(), metadata: z.object({ sessionID: z.string() }).partial().optional() })).catch([]).parse(readKey(body, "data")))
            .catch(() => []),
        ));
        const running = lists.flat()
          .filter((shell) => shell.status === "running" && shell.metadata?.sessionID)
          .sort((left, right) => (left.time?.started ?? 0) - (right.time?.started ?? 0));
        return new Map(running.map((shell) => [shell.metadata!.sessionID!, shell.command]));
      },
      async activity(sessionId, signal) {
        const body = await v2Request(endpoint, "GET", `/api/session/${encodeURIComponent(sessionId)}/message?limit=1&order=desc&type=assistant`, undefined, signal);
        const message = z.array(z.object({ content: z.array(z.object({ type: z.string(), name: z.string().optional(), state: z.object({ status: z.string(), input: z.record(z.string(), z.unknown()).optional() }).optional() })).catch([]) })).catch([]).parse(readKey(body, "data"))[0];
        const tool = message?.content.filter((part) => part.type === "tool" && part.name && part.state && ["running", "streaming"].includes(part.state.status)).at(-1);
        return tool?.name ? toolActivity(tool.name, tool.state?.input ?? {}) : null;
      },
      async agents(signal) {
        const body = await v2Request(endpoint, "GET", "/api/agent", undefined, signal);
        return readArray(readKey(body, "data"), "agent list").map((entry) =>
          readString(readKey(entry, "id"), "agent id"),
        );
      },
      async start({ agent, prompt }, signal) {
        const created = await v2Request(
          endpoint,
          "POST",
          "/api/session",
          { agent, location: { directory: service.directory } },
          signal,
        );
        const sessionId = readString(
          readKey(readKey(created, "data"), "id"),
          "session id",
        );
        await v2Request(
          endpoint,
          "POST",
          `/api/session/${sessionId}/prompt`,
          { text: prompt },
          signal,
        );
        return sessionId;
      },
      async send(sessionId, text, signal, id, quiet) {
        await v2Request(
          endpoint,
          "POST",
          `/api/session/${encodeURIComponent(sessionId)}/prompt`,
          { text, ...(id ? { id } : {}), ...(quiet ? { resume: false } : {}) },
          signal,
        );
      },
      async view(sessionId, idle, signal) {
        await v2Request(
          endpoint,
          "POST",
          `/api/session/${encodeURIComponent(sessionId)}/view`,
          { idle },
          signal,
        );
      },
      async pending(sessionIds, signal) {
        const results = await Promise.all([...new Set(sessionIds)].map(async (sessionID) => {
          const [permissions, questions] = await Promise.allSettled(
            ["permission", "form"].map(async (kind) => {
              const body = await v2Request(endpoint, "GET", `/api/session/${encodeURIComponent(sessionID)}/${kind}`, undefined, signal);
              return z.array(z.object({ sessionID: z.string() }))
                .refine((requests) => requests.every((request) => request.sessionID === sessionID))
                .parse(readKey(body, "data"));
            }),
          );
          return {
            permissions: permissions.status === "fulfilled" ? permissions.value : [],
            questions: questions.status === "fulfilled" ? questions.value : [],
            unavailableSessions: permissions.status === "rejected" || questions.status === "rejected" ? [sessionID] : [],
          };
        }));
        return {
          permissions: results.flatMap((result) => result.permissions),
          questions: results.flatMap((result) => result.questions),
          unavailableSessions: results.flatMap((result) => result.unavailableSessions),
        };
      },
    };
  }

  const client = createV1Client({
    baseUrl: endpoint.url,
    directory: service.directory,
    throwOnError: true,
  });
  return {
    id: serverId,
    url: endpoint.url,
    async list({ query, limit, signal }) {
      return (await client.session.list<true>({
        query: { search: query, limit } as { directory?: string },
        signal,
      })).data;
    },
    async get(sessionId, signal) {
      return (await client.session.get<true>({
        path: { id: sessionId },
        signal,
      })).data;
    },
    async statuses(signal) {
      return (await client.session.status<true>({ signal })).data;
    },
    pending(_sessionIds, signal) {
      return getV1Pending(service.url, service.directory, signal);
    },
    async shells() {
      return new Map<string, string>();
    },
    async activity() {
      return null;
    },
    async agents() {
      throw new Error(`Starting sessions needs an OpenCode v2 server: ${serverId}`);
    },
    async start() {
      throw new Error(`Starting sessions needs an OpenCode v2 server: ${serverId}`);
    },
    async send() {
      throw new Error(`Messaging sessions needs an OpenCode v2 server: ${serverId}`);
    },
    async view() {
      throw new Error(`Marking replies read needs an OpenCode v2 server: ${serverId}`);
    },
  };
}

const V2SessionTimeSchema = z.object({ idle: z.number().optional(), viewed: z.number().optional() }).catch({});

function v2Session(session: { id: string; title: string; parentID?: string; location: { directory: string }; time: { created: number; updated: number } }): OpenCodeSession {
  return {
    id: session.id,
    title: session.title,
    directory: session.location.directory,
    parentId: session.parentID,
    outcome: z.enum(["succeeded", "failed", "interrupted"]).optional().parse(readKey(session, "outcome")),
    time: { created: session.time.created, updated: session.time.updated, ...V2SessionTimeSchema.parse(session.time) },
  };
}

/**
 * The v2 client pinned in this workspace disagrees with the deployed server
 * about the prompt body, so session creation talks to the HTTP API directly.
 */
async function v2Request(
  endpoint: OpenCodeEndpoint,
  method: "GET" | "POST",
  path: string,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await fetch(openCodeEndpointUrl(endpoint.url, path), {
    method,
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...endpoint.headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `OpenCode ${method} ${path} failed (${response.status}): ${text.slice(0, 200)}`,
    );
  }
  if (response.status === 204 || text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`OpenCode ${method} ${path} returned non-JSON: ${text.slice(0, 200)}`);
  }
}

function readKey(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`OpenCode response is missing an object at ${key}`);
  }
  return Object.fromEntries(Object.entries(value))[key];
}

function readArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`OpenCode ${what} is not an array`);
  return value;
}

function readString(value: unknown, what: string): string {
  if (typeof value !== "string" || !value) {
    throw new Error(`OpenCode ${what} is not a string`);
  }
  return value;
}

async function getV1Pending(
  serverUrl: string,
  directory: string,
  signal: AbortSignal,
): Promise<OpenCodePending> {
  const request = async (path: string) => {
    const url = new URL(path, serverUrl);
    url.searchParams.set("directory", directory);
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal });
    if (!response.ok) throw new Error(`OpenCode request failed (${response.status})`);
    return response.json() as Promise<Array<{ sessionID: string }>>;
  };
  const [permissions, questions] = await Promise.all([
    request("/permission"),
    request("/question"),
  ]);
  return { permissions, questions, unavailableSessions: [] };
}