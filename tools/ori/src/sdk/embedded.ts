import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { createOriApplication } from "../server/app";
import { ensureNativeLibrary } from "../server/rust/native-library";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { createOriClient as createSdkClient, type OriClient } from "./client";
import type { OpenCodeConnect } from "../server/opencode-session";
import type { OriRunningClients } from "../server/clients";

const EMBEDDED_BASE_URL = "http://ori.local/api";
const localSourceResolvers = new WeakMap<
  OriClient,
  (path: string) => Promise<string | null>
>();
const localSettingsPaths = new WeakMap<OriClient, string>();
const clientDisposers = new WeakMap<OriClient, () => Promise<void>>();

export interface EmbeddedOriClientOptions {
  interactive?: boolean;
  openCode?: OpenCodeConnect;
  onRequest?: (response: Promise<Response>) => void;
  runningClients?: OriRunningClients;
}

export async function connectEmbeddedOriClient(
  root: string,
  options: EmbeddedOriClientOptions = {},
): Promise<OriClient> {
  await ensureNativeLibrary();
  return createEmbeddedOriClient(await realpath(root), options);
}

export function createEmbeddedOriClient(
  root: string,
  options: EmbeddedOriClientOptions = {},
): OriClient {
  const application = createOriApplication({ root, backgroundLiveDetails: options.interactive, openCode: options.openCode, runningClients: options.runningClients });
  const app = new Hono().route("/api", application.app);
  const stalls = options.interactive ? watchStalls(join(root, ".ori/cache/stalls.log")) : null;
  const respond = async (request: Request): Promise<Response> => {
    if (!stalls) return app.fetch(request);
    const body: unknown = await request.clone().json().catch(() => null);
    const path = typeof body === "object" && body !== null ? Reflect.get(body, "path") : undefined;
    return stalls.track(`${new URL(request.url).pathname.replace("/api", "")}${typeof path === "string" ? ` ${path}` : ""}`, () => app.fetch(request));
  };
  const client = createSdkClient({
    baseUrl: EMBEDDED_BASE_URL,
    fetch: Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) => {
        const response = respond(new Request(input, init));
        options.onRequest?.(response);
        return response;
      },
      { preconnect: fetch.preconnect },
    ),
    headers: { [ORI_CLIENT_HEADER]: randomUUID() },
  });
  localSettingsPaths.set(client, join(root, ".ori/settings.json"));
  const { repository } = application.dependencies;
  localSourceResolvers.set(client, async (path) => {
    const storage = await repository.getStorage(path);
    if (!storage || storage.item.entryKind !== "file") return null;
    const content = await repository.getContent(path);
    return content.body === null ? null : storage.absolutePath;
  });
  clientDisposers.set(client, async () => {
    stalls?.stop();
    await application.dispose();
  });
  return client;
}

/**
 * Interactive clients run the service in-process, so slow service work freezes
 * the UI. This records every event-loop stall over a second, and every request
 * over a second, with what was in flight, to a device-local log.
 */
const REQUEST_STALL_MS = Number(process.env.ORI_REQUEST_STALL_MS ?? 1_000);

function watchStalls(logPath: string) {
  const inFlight = new Map<number, { label: string; startedAt: number }>();
  let nextId = 0;
  const log = (line: string) => {
    try {
      appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`);
    } catch {
      // Diagnostics must never break the client.
    }
  };
  const describe = (now: number) =>
    [...inFlight.values()].map(({ label, startedAt }) => `${label} (${Math.round(now - startedAt)}ms)`).join(", ") || "no requests";
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const stalled = now - last - 100;
    if (stalled > 1_000) log(`event loop blocked ${Math.round(stalled)}ms; in flight: ${describe(now)}`);
    last = now;
  }, 100);
  timer.unref?.();
  return {
    async track(label: string, run: () => Response | Promise<Response>): Promise<Response> {
      const id = nextId++;
      const startedAt = performance.now();
      inFlight.set(id, { label, startedAt });
      try {
        return await run();
      } finally {
        inFlight.delete(id);
        const took = performance.now() - startedAt;
        if (took > REQUEST_STALL_MS) log(`request ${label} took ${Math.round(took)}ms; still in flight: ${describe(performance.now())}`);
      }
    },
    stop: () => clearInterval(timer),
  };
}

export async function disposeOriClient(client: OriClient): Promise<void> {
  await clientDisposers.get(client)?.();
  clientDisposers.delete(client);
}

export function localSourceResolver(client: OriClient) {
  return localSourceResolvers.get(client) ?? null;
}

export function localWorkspaceSettingsPath(client: OriClient) {
  return localSettingsPaths.get(client) ?? null;
}
