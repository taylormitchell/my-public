import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { LinkDetailsSchema, type Cleanup, type LinkProvider, type LinkRef, type Plugin, type PluginContext } from "../plugin";
import type { OriItem, OriLinkDetails } from "./contracts";
import { parseLinkFile } from "./link";
import { OriRepositoryError } from "./repository-error";

export interface PluginSpec {
  path: string;
  options: Record<string, unknown>;
}

const FRESH_MS = 60_000;
const FETCH_TIMEOUT_MS = 30_000;
/** How long a read that waits for live details (`ori.live`, or a client without background details) waits before answering with what it has. */
const WAIT_MS = 10_000;

const PluginModuleSchema = z.object({
  default: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), setup: z.function() }),
});

const CachedSchema = z.record(z.object({
  details: LinkDetailsSchema.nullable(),
  updatedAt: z.number().nullable(),
  fetchedAt: z.number(),
  error: z.string().nullable(),
}));
type Cached = z.infer<typeof CachedSchema>[string];

interface Matched {
  provided: Provided;
  ref: LinkRef;
}

interface Provided {
  plugin: string;
  provider: LinkProvider;
  /** Where the details are kept across restarts; none for a built-in provider, whose answers go stale too fast to show after one. */
  file: string | null;
  known: Map<string, Cached>;
  ready: Promise<void>;
  inflight: Map<string, Promise<void>>;
}

/**
 * The plugins this machine lists, loaded once on first use, and what they provide. Each plugin's failures stay its own:
 * one that fails to load, throws, or times out is logged and never fails a read.
 */
export class OriPlugins {
  private loading: Promise<void> | null = null;
  private providers: Provided[] = [];
  private readonly cleanups: Cleanup[] = [];

  constructor(
    private readonly root: string,
    private readonly specs: () => Promise<PluginSpec[]>,
    /** Whether ordinary reads answer without waiting for providers; as `backgroundLiveDetails`. */
    private readonly background = false,
    /** Plugins the host always has, loaded before the configured ones. */
    private readonly builtins: Plugin[] = [],
  ) {}

  /**
   * Adds `details` to every link of every item that a provider recognises (the item's own link, its assignee, review link and session
   * links), `linkDetails` to an item with a plain link file or a todo's `url` or `links` a provider recognises, and a link file's
   * title from them.
   */
  async attach(items: OriItem[], live = false): Promise<OriItem[]> {
    const matched = await this.resolve(items.flatMap((item) => [...linksOf(item).map((link) => link.uri), ...itemCandidates(item)]), live);
    if (matched.size === 0) return items;
    const detailsOf = (uri: string | undefined): OriLinkDetails | undefined => {
      const match = uri === undefined ? undefined : matched.get(uri);
      return match && this.describe(match);
    };
    const withDetails = <T extends { uri: string; target: { kind: string } | null }>(link: T): T => {
      const details = link.target?.kind === "ori-heading" ? undefined : detailsOf(link.uri);
      return details ? { ...link, details } : link;
    };
    return items.map((item) => {
      const link = item.link && withDetails(item.link);
      const own = link?.details;
      const itemUri = itemCandidates(item).find((uri) => matched.has(uri));
      const linkDetails = detailsOf(itemUri);
      const titled = item.type === "link" && own && !own.unavailable && own.title ? { title: own.title } : {};
      return {
        ...item,
        ...titled,
        link: link ?? item.link,
        ...(item.assignee ? { assignee: withDetails(item.assignee) } : {}),
        ...(item.reviewLink ? { reviewLink: withDetails(item.reviewLink) } : {}),
        ...(item.sessionLinks ? { sessionLinks: item.sessionLinks.map(withDetails) } : {}),
        ...(linkDetails ? { linkDetails } : {}),
      };
    });
  }

  /** The title a provider gives each of `uris` that it recognises and can reach, keyed by the URI as given. */
  async titles(uris: Array<string | null | undefined>, live = false): Promise<Map<string, string>> {
    const matched = await this.resolve(uris.flatMap((uri) => uri ? [uri] : []), live);
    const titles = new Map<string, string>();
    for (const [uri, match] of matched) {
      const details = this.describe(match);
      if (details.title && !details.unavailable) titles.set(uri, details.title);
    }
    return titles;
  }

  /** Tells the provider that recognises `uri` that the owner has seen the update at `at`, and asks it for fresh details. */
  async markRead(uri: string, at: number): Promise<void> {
    await this.load();
    await Promise.all(this.providers.map((provided) => provided.ready));
    const match = this.matchUri(uri);
    if (!match?.provided.provider.markRead) throw new OriRepositoryError(`No link provider can mark this read: ${uri}`);
    await match.provided.provider.markRead(match.ref, at);
    const known = match.provided.known.get(match.ref.key);
    if (known) known.fetchedAt = 0;
    await this.refresh(match.provided, [match.ref]);
  }

  async dispose(): Promise<void> {
    await Promise.allSettled(this.cleanups.splice(0).map((cleanup) => cleanup()));
    this.providers = [];
  }

  private load(): Promise<void> {
    this.loading ??= this.loadAll();
    return this.loading;
  }

  private async loadAll(): Promise<void> {
    for (const plugin of this.builtins) {
      try {
        const cleanup = await plugin.setup(this.context(plugin.id, {}, true));
        if (typeof cleanup === "function") this.cleanups.push(cleanup);
      } catch (error) {
        console.error(`ori: built-in plugin ${plugin.id} failed to load`, error);
      }
    }
    const specs = await this.specs().catch((error) => {
      console.error("ori: reading the plugin list failed", error);
      return [];
    });
    for (const spec of specs) {
      try {
        const plugin = PluginModuleSchema.parse(await import(pathToFileURL(spec.path).href)).default as Plugin;
        const cleanup = await plugin.setup(this.context(plugin.id, spec.options));
        if (typeof cleanup === "function") this.cleanups.push(cleanup);
      } catch (error) {
        console.error(`ori: plugin ${spec.path} failed to load`, error);
      }
    }
  }

  private context(id: string, options: Record<string, unknown>, builtin = false): PluginContext {
    const cacheDirectory = join(this.root, ".ori/cache/plugins", id);
    return {
      id,
      workspaceRoot: this.root,
      options,
      cacheDirectory,
      log: (message) => console.error(`ori: plugin ${id}: ${message}`),
      spawn: (command, spawnOptions = {}) => new Promise((resolve, reject) => {
        execFile(command[0]!, command.slice(1), { cwd: spawnOptions.cwd, timeout: spawnOptions.timeoutMs ?? 30_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
          if (error && typeof error.code !== "number") return reject(error);
          resolve({ exitCode: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
        });
      }),
      links: {
        provide: (provider) => {
          const file = builtin ? null : join(cacheDirectory, `links-${provider.id}.json`);
          const provided: Provided = { plugin: id, provider, file, known: new Map(), inflight: new Map(), ready: Promise.resolve() };
          if (file) {
            provided.ready = readFile(file, "utf8")
              .then((text) => { provided.known = new Map(Object.entries(CachedSchema.parse(JSON.parse(text)))); })
              .catch(() => undefined);
          }
          this.providers.push(provided);
          return { dispose: () => { this.providers = this.providers.filter((other) => other !== provided); } };
        },
      },
    };
  }

  /** The provider that recognises each of `uris`, after asking for the details that are stale; waits for them when the read does. */
  private async resolve(uris: string[], live: boolean): Promise<Map<string, Matched>> {
    await this.load();
    await Promise.all(this.providers.map((provided) => provided.ready));
    const matched = new Map<string, Matched>();
    for (const uri of uris) {
      const match = matched.has(uri) ? null : this.matchUri(uri);
      if (match) matched.set(uri, match);
    }
    const now = Date.now();
    const stale = new Map<Provided, LinkRef[]>();
    for (const { provided, ref } of matched.values()) {
      const known = provided.known.get(ref.key);
      if (known && now - known.fetchedAt < (provided.provider.freshMs ?? FRESH_MS)) continue;
      stale.set(provided, [...(stale.get(provided) ?? []), ref]);
    }
    const asking = Promise.all([...stale].map(([provided, refs]) => this.refresh(provided, refs)));
    if (live || !this.background) await Promise.race([asking, new Promise((resolve) => setTimeout(resolve, WAIT_MS).unref?.())]);
    return matched;
  }

  private describe({ provided, ref }: Matched): OriLinkDetails {
    const known = provided.known.get(ref.key);
    const details = known?.details;
    return {
      ...(details ?? { state: "unknown" as const }),
      provider: provided.provider.id,
      uri: ref.uri,
      title: details?.title ?? null,
      updatedAt: known?.updatedAt ? new Date(known.updatedAt).toISOString() : null,
      error: known?.error ?? null,
    };
  }

  private matchUri(uri: string): Matched | null {
    const trimmed = uri.trim();
    if (!trimmed) return null;
    for (const provided of this.providers) {
      let key: string | undefined;
      try {
        key = provided.provider.match(trimmed)?.key;
      } catch {
        continue;
      }
      if (key) return { provided, ref: { key, uri: trimmed } };
    }
    return null;
  }

  /** Fetches the refs no fetch is already asking for, and settles when every ref has an answer. */
  private refresh(provided: Provided, refs: LinkRef[]): Promise<void> {
    const waits: Promise<void>[] = [];
    const unique = [...new Map(refs.map((ref) => [ref.key, ref])).values()];
    const missing = unique.filter((ref) => {
      const inflight = provided.inflight.get(ref.key);
      if (inflight) waits.push(inflight);
      return !inflight;
    });
    if (missing.length > 0) {
      const fetching = this.fetch(provided, missing).finally(() => {
        for (const ref of missing) provided.inflight.delete(ref.key);
      });
      for (const ref of missing) provided.inflight.set(ref.key, fetching);
      waits.push(fetching);
    }
    return Promise.all(waits).then(() => undefined);
  }

  /** Keeps the last good details when a fetch fails, and records why. */
  private async fetch(provided: Provided, refs: LinkRef[]): Promise<void> {
    const at = Date.now();
    let results = new Map<string, unknown>();
    let failure: string | null = null;
    try {
      results = await provided.provider.fetch(refs, AbortSignal.timeout(FETCH_TIMEOUT_MS));
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      console.error(`ori: plugin ${provided.plugin}: ${provided.provider.id} fetch failed`, error);
    }
    for (const ref of refs) {
      const previous = provided.known.get(ref.key);
      const parsed = results.has(ref.key) ? LinkDetailsSchema.safeParse(results.get(ref.key)) : null;
      provided.known.set(ref.key, {
        details: parsed?.success ? parsed.data : previous?.details ?? null,
        updatedAt: parsed?.success ? at : previous?.updatedAt ?? null,
        fetchedAt: at,
        error: failure ?? (parsed && !parsed.success ? `Invalid details: ${parsed.error.issues[0]?.message ?? "unknown"}` : null),
      });
    }
    const { file } = provided;
    if (file) await mkdir(join(file, ".."), { recursive: true })
      .then(() => writeFile(file, JSON.stringify(Object.fromEntries(provided.known))))
      .catch((error) => console.error(`ori: plugin ${provided.plugin}: saving link details failed`, error));
  }
}

type Link = NonNullable<OriItem["link"]>;

/** Every link object of an item that can have details: its own link, assignee, review link and session links, but not links to Ori headings. */
function linksOf(item: OriItem): Link[] {
  return [item.link, item.assignee, item.reviewLink, ...(item.sessionLinks ?? [])].filter((link): link is Link => !!link && link.target?.kind !== "ori-heading");
}

/** The URIs that can give an item `linkDetails`: a link file's, else a todo's `url` and `links`, leaving out links whose target Ori itself knows (sessions, headings). */
function itemCandidates(item: OriItem): string[] {
  const uris = item.type === "todo"
    ? [item.frontmatter.url, ...(Array.isArray(item.frontmatter.links) ? item.frontmatter.links : [])]
    : item.link && !item.link.target ? [item.link.uri] : [];
  return uris.flatMap((uri) => typeof uri === "string" && uri.trim() && !parseLinkFile(uri)?.target ? [uri.trim()] : []);
}
