import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { LinkDetailsSchema, type Cleanup, type LinkProvider, type LinkRef, type Plugin, type PluginContext } from "../plugin";
import type { OriItem, OriLinkDetails } from "./contracts";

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

interface Provided {
  plugin: string;
  provider: LinkProvider;
  file: string;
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
  ) {}

  /** Adds `linkDetails` to every item with a link a provider recognises, and a link file's title from them. */
  async attach(items: OriItem[], live = false): Promise<OriItem[]> {
    await this.load();
    if (this.providers.length === 0) return items;
    await Promise.all(this.providers.map((provided) => provided.ready));
    const matched = items.map((item) => this.match(item));
    const now = Date.now();
    const stale = new Map<Provided, LinkRef[]>();
    for (const match of matched) {
      if (!match) continue;
      const known = match.provided.known.get(match.ref.key);
      if (known && now - known.fetchedAt < (match.provided.provider.freshMs ?? FRESH_MS)) continue;
      stale.set(match.provided, [...(stale.get(match.provided) ?? []), match.ref]);
    }
    const asking = Promise.all([...stale].map(([provided, refs]) => this.refresh(provided, refs)));
    if (live || !this.background) await Promise.race([asking, new Promise((resolve) => setTimeout(resolve, WAIT_MS).unref?.())]);
    return items.map((item, index) => {
      const match = matched[index];
      if (!match) return item;
      const known = match.provided.known.get(match.ref.key);
      const details = known?.details;
      const linkDetails: OriLinkDetails = {
        ...(details ?? { state: "unknown" as const }),
        provider: match.provided.provider.id,
        uri: match.ref.uri,
        title: details?.title ?? null,
        updatedAt: known?.updatedAt ? new Date(known.updatedAt).toISOString() : null,
        error: known?.error ?? null,
      };
      return { ...item, ...(item.type === "link" && details ? { title: details.title } : {}), linkDetails };
    });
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

  private context(id: string, options: Record<string, unknown>): PluginContext {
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
          const file = join(cacheDirectory, `links-${provider.id}.json`);
          const provided: Provided = { plugin: id, provider, file, known: new Map(), inflight: new Map(), ready: Promise.resolve() };
          provided.ready = readFile(file, "utf8")
            .then((text) => { provided.known = new Map(Object.entries(CachedSchema.parse(JSON.parse(text)))); })
            .catch(() => undefined);
          this.providers.push(provided);
          return { dispose: () => { this.providers = this.providers.filter((other) => other !== provided); } };
        },
      },
    };
  }

  /** The first of an item's links that a provider recognises: a link file's URI, else a todo's `url`, then its `links`. */
  private match(item: OriItem): { provided: Provided; ref: LinkRef } | null {
    const candidates = item.type === "todo"
      ? [item.frontmatter.url, ...(Array.isArray(item.frontmatter.links) ? item.frontmatter.links : [])]
      : item.link && !item.link.target ? [item.link.uri] : [];
    for (const uri of candidates) {
      if (typeof uri !== "string" || !uri.trim()) continue;
      for (const provided of this.providers) {
        let key: string | undefined;
        try {
          key = provided.provider.match(uri.trim())?.key;
        } catch {
          continue;
        }
        if (key) return { provided, ref: { key, uri: uri.trim() } };
      }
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
    await mkdir(join(provided.file, ".."), { recursive: true })
      .then(() => writeFile(provided.file, JSON.stringify(Object.fromEntries(provided.known))))
      .catch((error) => console.error(`ori: plugin ${provided.plugin}: saving link details failed`, error));
  }
}
