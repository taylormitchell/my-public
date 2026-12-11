import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { OpenCodeServerSettings } from "../server/settings";

const run = promisify(execFile);
/** How long a credential read from another host is used before it is read again, which is how long a rotated one takes to be noticed. */
const REMOTE_CREDENTIAL_MS = 5 * 60_000;
const remoteCredentials = new Map<string, { at: number; password: Promise<string> }>();

export interface OpenCodeEndpoint {
  url: string;
  headers?: Record<string, string>;
}

export function openCodeEndpointUrl(baseUrl: string, path: string): URL {
  const base = new URL(baseUrl);
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return new URL(path.replace(/^\/+/, ""), base);
}

/**
 * Resolve the URL and credentials for talking to an OpenCode server.
 *
 * A v2 server always authenticates itself, so its managed credential is
 * discovered from the service registration: the local one over loopback, and
 * the one on the server's `host`, read over SSH, from anywhere else. A v1 URL,
 * or a remote one with no `host`, is used as configured. A local v2 server with
 * no live registration is unavailable, never tried without its credential.
 *
 * A caller running on the server's own `host` always goes over loopback, even
 * when the server is also published at an authenticated public URL: reaching
 * your own server through its proxy's sign-in would fail.
 */
export async function resolveOpenCodeEndpoint(
  server: OpenCodeServerSettings,
): Promise<OpenCodeEndpoint> {
  const loopbackOnly = ["127.0.0.1", "localhost", "[::1]"].includes(new URL(server.url).hostname);
  const onHost = server.host !== undefined && hostname().trim().replace(/\.local$/, "") === server.host;
  if (server.runtime !== "v2") return { url: server.url };
  if (!loopbackOnly && !onHost) return server.host ? remoteEndpoint(server.url, server.host) : { url: server.url };

  const endpoint = await discoverLocalEndpoint();
  if (endpoint) {
    return endpoint;
  }
  throw new Error("OpenCode service is unavailable");
}

/** Reads the host's current credential into memory, so rotating it needs no copied secret. */
async function remoteEndpoint(url: string, host: string): Promise<OpenCodeEndpoint> {
  let known = remoteCredentials.get(host);
  if (!known || Date.now() - known.at > REMOTE_CREDENTIAL_MS) {
    const password = run("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", host, "cat ~/.local/state/opencode/service.json"], { timeout: 7_000 })
      .then(({ stdout }) => {
        const password: unknown = JSON.parse(stdout).password;
        if (typeof password !== "string" || !password) throw new Error("its service registration has no password");
        return password;
      })
      .catch((error: unknown) => {
        if (remoteCredentials.get(host)?.password === password) remoteCredentials.delete(host);
        throw new Error(`Cannot read ${host}'s OpenCode credential over SSH`, { cause: error });
      });
    known = { at: Date.now(), password };
    remoteCredentials.set(host, known);
  }
  return { url, headers: basicAuthorization(await known.password) };
}

function basicAuthorization(password: string): Record<string, string> {
  return { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` };
}

async function discoverLocalEndpoint(): Promise<OpenCodeEndpoint | undefined> {
  const stateHome = process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state");
  const text = await readFile(join(stateHome, "opencode", "service.json"), "utf8")
    .catch(() => undefined);
  if (!text) return undefined;

  let registration: unknown;
  try {
    registration = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!registration || typeof registration !== "object") return undefined;
  const url = Reflect.get(registration, "url");
  const password = Reflect.get(registration, "password");
  const pid = Reflect.get(registration, "pid");
  if (
    typeof url !== "string" ||
    typeof password !== "string" ||
    typeof pid !== "number"
  ) return undefined;

  const headers = basicAuthorization(password);
  try {
    const response = await fetch(new URL("/api/info", url), {
      headers,
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return undefined;
    const info: unknown = await response.json();
    if (
      !info ||
      typeof info !== "object" ||
      Reflect.get(info, "pid") !== pid ||
      typeof Reflect.get(info, "version") !== "string"
    ) return undefined;
    return { url, headers };
  } catch {
    return undefined;
  }
}
