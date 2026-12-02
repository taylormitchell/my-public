import { z } from "zod";
import { parseRemoteLink, type RemoteLink } from "../shared/remote-file";
import { commentDirectoryPath, isCommentPath } from "../shared/storage-paths";

const ServerIdSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
const SessionIdSchema = z.string().regex(/^ses_[A-Za-z0-9]+$/);

export interface OriParsedLink {
  uri: string;
  target:
    | {
        kind: "opencode-session";
        sessionId: string;
      }
    | {
        kind: "ori-heading";
        directoryPath: string;
        entryPath: string;
      }
    | null;
  session: null;
}

export { headingLinkUri, type OriHeadingLinkTarget } from "../shared/heading-link";

export function openCodeSessionUri(sessionId: string): string {
  return `opencode://session/${sessionId}`;
}

export function isLinkFilePath(path: string): boolean {
  return path.endsWith(".uri");
}

/** The first URI of a link file in `text/uri-list` form, and where it sits; comment and blank lines are skipped. */
export function linkFileUri(source: string): { uri: string; start: number; end: number } | null {
  let lineStart = 0;
  for (const line of source.split("\n")) {
    const uri = line.trim();
    if (uri && !line.startsWith("#")) {
      const start = lineStart + line.indexOf(uri);
      return { uri, start, end: start + uri.length };
    }
    lineStart += line.length + 1;
  }
  return null;
}

/** The remote file a link file's text points at, or null when it links somewhere else. */
export function remoteLinkOfFile(source: string): RemoteLink | null {
  return parseRemoteLink(linkFileUri(source)?.uri ?? "");
}

export function parseLinkFileText(source: string): OriParsedLink | null {
  const first = linkFileUri(source);
  return first ? parseLinkFile(first.uri) : null;
}

export function parseLinkFile(input: string): OriParsedLink | null {
  const uri = input.trim();
  if (!uri || /\s/u.test(uri)) return null;

  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }

  if (url.protocol === "ori:") {
    return parseHeadingLink(url, uri);
  }
  if (url.protocol !== "opencode-session:" && url.protocol !== "opencode:") {
    return { uri, target: null, session: null };
  }
  if (
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !ServerIdSchema.safeParse(url.hostname).success
  ) {
    return null;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const sessionId = url.protocol === "opencode-session:"
    ? segments.length === 1 ? segments[0] : undefined
    : url.hostname === "session"
      ? segments.length === 1 ? segments[0] : undefined
      : segments[0] === "session" && segments.length === 2 ? segments[1] : undefined;
  if (typeof sessionId !== "string" || !SessionIdSchema.safeParse(sessionId).success) {
    return null;
  }
  return {
    uri: openCodeSessionUri(sessionId),
    target: { kind: "opencode-session", sessionId },
    session: null,
  };
}

export function normalizeLinkUri(uri: string): string {
  return parseLinkFile(uri)?.uri ?? uri;
}

function parseHeadingLink(url: URL, uri: string): OriParsedLink | null {
  if (
    url.username ||
    url.password ||
    url.port ||
    url.hostname ||
    url.search ||
    !url.hash
  ) return null;

  const directoryPath = decodeUriComponent(url.pathname.replace(/^\//, ""));
  const entryPath = decodeUriComponent(url.hash.slice(1));
  if (
    !validItemPath(directoryPath, true) ||
    !validItemPath(entryPath) ||
    !entryPath.endsWith(".md") ||
    (parentPath(entryPath) !== directoryPath && !(isCommentPath(entryPath) && commentDirectoryPath(entryPath) === directoryPath))
  ) return null;
  return {
    uri,
    target: { kind: "ori-heading", directoryPath, entryPath },
    session: null,
  };
}

function decodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

function validItemPath(path: string, allowEmpty = false): boolean {
  if (allowEmpty && path === "") return true;
  if ((!allowEmpty && !path) || path.startsWith("/") || path.includes("\\") || path.includes("\0"))
    return false;
  return path.split("/").every((part) => part && part !== "." && part !== "..");
}

function parentPath(path: string): string {
  const separator = path.lastIndexOf("/");
  return separator === -1 ? "" : path.slice(0, separator);
}
