const SERVED_ROOT = /^(?:(?:api|assets|_media)(?:\/|$)|(?:index\.html|icon\.svg|icon-192\.png|icon-512\.png|icon-maskable-512\.png|favicon\.ico|apple-touch-icon\.png|manifest\.webmanifest)$)/;

function trimSlashes(path: string): string {
  return path.replace(/^\/+|\/+$/g, "");
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The web URL that opens `path`; a top-level name the web server serves itself keeps the `path` parameter. */
export function addressUrl(path: string, params = new URLSearchParams()): string {
  const address = trimSlashes(path);
  const served = SERVED_ROOT.test(address);
  const query = served ? new URLSearchParams([["path", address], ...params]) : params;
  const pathname = served ? "/" : `/${address.split("/").map(encodeURIComponent).join("/")}`;
  return query.size ? `${pathname}?${query}` : pathname;
}

/** The workspace path a web URL opens. */
export function addressFromLocation(pathname: string, search: string): string {
  const legacy = new URLSearchParams(search).get("path");
  if (pathname === "/" && legacy !== null) return trimSlashes(legacy);
  return trimSlashes(pathname.split("/").map(decodeSegment).join("/"));
}

/** An old `/?path=…` URL as its path form, keeping other parameters; null when the URL needs no change. */
export function legacyAddressUrl(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);
  const legacy = params.get("path");
  if (legacy === null || pathname !== "/" || SERVED_ROOT.test(trimSlashes(legacy))) return null;
  params.delete("path");
  return addressUrl(legacy, params);
}

/** The names Ori's web app has; links Ori writes use the first. */
const ORI_HOSTS = ["ori.taylors.tech", "files.taylors.tech"];
/** Where a file itself is served: the files API, and the page address. */
const RAW = /^\/api\/(?:files|fs\/raw)\//;

/** Where a navigation of a running HTML page goes (FIL-12): another workspace path opens as an Ori page, a change within the same file stays in the page, and any other address leaves Ori. `page` is the page's raw address. */
export function pageLinkTarget(href: URL, page: URL): { kind: "stay" } | { kind: "path"; path: string } | { kind: "outside" } {
  const ori = href.origin === page.origin || (href.protocol === "https:" && ORI_HOSTS.includes(href.hostname));
  if (!ori) return /^(https?|mailto|tel):$/.test(href.protocol) ? { kind: "outside" } : { kind: "stay" };
  if (href.pathname === page.pathname) return { kind: "stay" };
  if (RAW.test(href.pathname)) return { kind: "path", path: trimSlashes(href.pathname.replace(RAW, "").split("/").map(decodeSegment).join("/")) };
  if (SERVED_ROOT.test(trimSlashes(href.pathname))) return { kind: "stay" };
  return { kind: "path", path: addressFromLocation(href.pathname, href.search) };
}
