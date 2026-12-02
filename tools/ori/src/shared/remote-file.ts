/** The only Dropbox folder Ori writes to; an attachment lands at the same path as its link file's folder. */
export const REMOTE_ROOT = "/Ori";

/** What a link file's URI stands for: a Dropbox file, or a SQLite database file on one of Taylor's hosts. */
export type RemoteLink = { kind: "dropbox"; path: string } | { kind: "sqlite"; host: string; path: string };

const SQLITE_URI = /^sqlite:\/\/([^/?#]+)(\/.*)$/;

/** The remote file a `dropbox:/...` or `sqlite://<host>/...` link URI names, or null for any other URI. */
export function parseRemoteLink(uri: string): RemoteLink | null {
  const sqlite = SQLITE_URI.exec(uri);
  const path = uri.startsWith("dropbox:/") ? uri.slice("dropbox:".length) : sqlite?.[2];
  if (path === undefined) return null;
  try {
    return sqlite ? { kind: "sqlite", host: sqlite[1]!, path: decodeURIComponent(path) } : { kind: "dropbox", path: decodeURIComponent(path) };
  } catch {
    return null;
  }
}

export function remoteLinkUri(link: RemoteLink): string {
  const path = link.path.split("/").map(encodeURIComponent).join("/");
  return link.kind === "sqlite" ? `sqlite://${link.host}${path}` : `dropbox:${path}`;
}

/** The path a remote link's file has on the service that holds it, whichever kind of link it is. */
export function remoteFilePath(uri: string): string | null {
  return parseRemoteLink(uri)?.path ?? null;
}

/** The name a link file to a remote file goes by, which is the file's name; other names stay as they are. */
export function remoteLinkName(name: string, linkUri: string | undefined): string {
  return parseRemoteLink(linkUri ?? "") !== null ? name.replace(/\.uri$/, "") : name;
}

/** The last path segment of a link's target, which names a link file made for it. */
export function linkTargetName(uri: string): string {
  const remote = parseRemoteLink(uri);
  if (remote) return remote.path.slice(remote.path.lastIndexOf("/") + 1);
  try {
    const url = new URL(uri);
    return decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf("/") + 1)) || url.hostname;
  } catch {
    return "";
  }
}
