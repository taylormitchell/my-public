import { z } from "zod";

const ServerIdSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
const SessionIdSchema = z.string().regex(/^ses_[A-Za-z0-9]+$/);

/** A session and, when the reference records it, the OpenCode service (an id in `integrations.opencode.connections`) it lives on. */
export interface SessionRef {
  sessionId: string;
  service?: string;
}

/** The stored identity of a session: `opencode://session/<id>`, with `?service=<service>` when the service is known. */
export function openCodeSessionUri(sessionId: string, service?: string): string {
  return `opencode://session/${sessionId}${service ? `?service=${service}` : ""}`;
}

/**
 * The session an `opencode://session/<id>[?service=<service>]` link names, or an older `opencode://<server>/session/<id>` or
 * `opencode-session://<server>/<id>` link, whose server is the service.
 */
export function parseSessionRef(input: string): SessionRef | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "opencode-session:" && url.protocol !== "opencode:") return null;
  if (url.username || url.password || url.port || url.hash || !ServerIdSchema.safeParse(url.hostname).success) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const current = url.protocol === "opencode:" && url.hostname === "session";
  const sessionId = url.protocol === "opencode-session:"
    ? segments.length === 1 ? segments[0] : undefined
    : current
      ? segments.length === 1 ? segments[0] : undefined
      : segments[0] === "session" && segments.length === 2 ? segments[1] : undefined;
  if (sessionId === undefined || !SessionIdSchema.safeParse(sessionId).success) return null;
  if (!current) return { sessionId, service: url.hostname };
  if (!url.search) return { sessionId };
  const service = url.searchParams.get("service");
  return service !== null && url.search === `?service=${service}` && ServerIdSchema.safeParse(service).success ? { sessionId, service } : null;
}

export function parseSessionUri(input: string): string | null {
  return parseSessionRef(input)?.sessionId ?? null;
}

export function canonicalSessionUri(uri: string): string {
  const ref = parseSessionRef(uri);
  return ref ? openCodeSessionUri(ref.sessionId, ref.service) : uri.trim();
}
