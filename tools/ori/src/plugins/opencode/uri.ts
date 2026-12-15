import { z } from "zod";

const ServerIdSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
const SessionIdSchema = z.string().regex(/^ses_[A-Za-z0-9]+$/);

export function openCodeSessionUri(sessionId: string): string {
  return `opencode://session/${sessionId}`;
}

/** The session an `opencode://session/<id>` link or an older `opencode://<server>/session/<id>` or `opencode-session://<server>/<id>` link names. */
export function parseSessionUri(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "opencode-session:" && url.protocol !== "opencode:") return null;
  if (url.username || url.password || url.port || url.search || url.hash || !ServerIdSchema.safeParse(url.hostname).success) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const sessionId = url.protocol === "opencode-session:"
    ? segments.length === 1 ? segments[0] : undefined
    : url.hostname === "session"
      ? segments.length === 1 ? segments[0] : undefined
      : segments[0] === "session" && segments.length === 2 ? segments[1] : undefined;
  return sessionId !== undefined && SessionIdSchema.safeParse(sessionId).success ? sessionId : null;
}

export function canonicalSessionUri(uri: string): string {
  const sessionId = parseSessionUri(uri);
  return sessionId ? openCodeSessionUri(sessionId) : uri.trim();
}
