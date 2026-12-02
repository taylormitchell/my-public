import type { OriItem } from "./contracts";

const URL_IN_TEXT = /[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const BARE_WEB_ADDRESS = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?\/\S*$/i;
const NUMBERED_PAGE = /^(.*\/(?:pull|pulls|issues|merge_requests)\/\d+)(?:\/.*)?$/;
const LEADING_PUNCTUATION = /^[(<\["']+/;
const TRAILING_PUNCTUATION = /[).,;:!?\]>"']+$/;
const MAX_LINK_QUERY_TOKENS = 4;

export const LINK_MATCH = { exact: 0, page: 1, identifier: 2 } as const;
export type LinkMatch = (typeof LINK_MATCH)[keyof typeof LINK_MATCH];

export interface NormalizedLink {
  /** The address with its query string and fragment, for an exact match. */
  full: string;
  /** The page the address names: no query string or fragment, and a numbered PR or issue without its tab. */
  page: string;
  /** The page's path segments, which a bare number or a repository and number match. */
  segments: string[];
}

/** The addresses an item holds: a todo's `url` and `links`, and a link entry's URI. */
export function itemLinkAddresses(item: Pick<OriItem, "type" | "frontmatter" | "link">): string[] {
  const values: unknown[] = [];
  if (item.type === "todo") {
    values.push(item.frontmatter.url);
    if (Array.isArray(item.frontmatter.links)) values.push(...item.frontmatter.links);
  }
  if (item.link?.uri) values.push(item.link.uri);
  return values.flatMap((value) => (typeof value === "string" ? value.match(URL_IN_TEXT) ?? [] : []));
}

/** One address in the form search compares, so the same page matches across tabs, schemes, and query strings. */
export function normalizeLink(text: string): NormalizedLink | null {
  let address = text.trim().replace(LEADING_PUNCTUATION, "").replace(TRAILING_PUNCTUATION, "");
  if (!SCHEME.test(address)) {
    if (!BARE_WEB_ADDRESS.test(address)) return null;
    address = `https://${address}`;
  }
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    const whole = address.toLowerCase().replace(/\/+$/, "");
    const withoutFragment = whole.replace(/#.*$/, "").replace(/\/+$/, "");
    return { full: whole, page: withoutFragment, segments: [] };
  }
  const host = url.host.toLowerCase().replace(/^www\./, "");
  const path = decodeSafely(url.pathname).toLowerCase().replace(/\/+$/, "");
  const page = `${host}${path.replace(NUMBERED_PAGE, "$1")}`;
  const query = url.search.length > 1 ? url.search.toLowerCase() : "";
  return {
    full: `${host}${path}${query}`,
    page,
    segments: page.split("/").slice(1).filter(Boolean),
  };
}

/** The items each address points to, built once per index generation so a search costs only what it matches. */
export class SearchLinkIndex<Entry extends { path: string }> {
  private readonly byFull = new Map<string, Set<Entry>>();
  private readonly byPage = new Map<string, Set<Entry>>();
  private readonly bySegment = new Map<string, Set<Entry>>();
  private readonly segmentsByPath = new Map<string, string[][]>();

  add(entry: Entry, addresses: string[]): void {
    for (const address of addresses) {
      const link = normalizeLink(address);
      if (!link) continue;
      addTo(this.byFull, link.full, entry);
      addTo(this.byPage, link.page, entry);
      for (const segment of link.segments) {
        if (/\d/.test(segment)) addTo(this.bySegment, segment, entry);
      }
      if (link.segments.length) {
        this.segmentsByPath.set(entry.path, [...(this.segmentsByPath.get(entry.path) ?? []), link.segments]);
      }
    }
  }

  /** The entries a query names by link: a pasted address, or a number with the repository or other path segments around it. */
  match(query: string): Map<Entry, LinkMatch> {
    const matches = new Map<Entry, LinkMatch>();
    const link = /\s/.test(query.trim()) ? null : normalizeLink(query);
    if (link) {
      for (const entry of this.byFull.get(link.full) ?? []) matches.set(entry, LINK_MATCH.exact);
      for (const entry of this.byPage.get(link.page) ?? []) if (!matches.has(entry)) matches.set(entry, LINK_MATCH.page);
      return matches;
    }
    const tokens = query.toLowerCase().split(/[\s#/]+/).filter(Boolean);
    const identifiers = tokens.filter((token) => /\d/.test(token));
    if (identifiers.length === 0 || tokens.length > MAX_LINK_QUERY_TOKENS) return matches;
    const candidates = identifiers
      .map((identifier) => this.bySegment.get(identifier) ?? new Set<Entry>())
      .reduce((left, right) => new Set([...left].filter((entry) => right.has(entry))));
    for (const entry of candidates) {
      const links = this.segmentsByPath.get(entry.path) ?? [];
      if (links.some((segments) => tokens.every((token) => segments.includes(token)))) {
        matches.set(entry, LINK_MATCH.identifier);
      }
    }
    return matches;
  }
}

function addTo<Entry>(map: Map<string, Set<Entry>>, key: string, entry: Entry): void {
  const entries = map.get(key);
  if (entries) entries.add(entry);
  else map.set(key, new Set([entry]));
}

function decodeSafely(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
