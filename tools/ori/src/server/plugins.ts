import { execFile } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  LinkDetailsSchema,
  type Cleanup,
  type CommandEffect,
  type CommandResult,
  type CommandOption,
  type LinkProvider,
  type LinkRef,
  type LinkState,
  type Plugin,
  type PluginCommand,
  type PluginContext,
  type PluginEvents,
  type Registration,
} from "../plugin";
import { createOriClient, type OriClient } from "../sdk/client";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { isTodoTerminalStatus } from "../shared/todo";
import { OriCommandEffectSchema, OriLinkSchema, type OriItem, type OriLinkDetails } from "./contracts";
import { parseLinkFile } from "./link";
import { AGENT_ACTIVITY_INTERVAL_MS, DECISION_DELIVERY_INTERVAL_MS, deliverDecisions, localHostName, recordAgentActivity } from "./plugin-jobs";
import { TODOS_MOVED_SCHEMA_VERSION, workspaceSchemaVersion } from "./workspace-format";
import { OriRepositoryError } from "./repository-error";
import type { RustOutcome } from "./rust/engine";
import { readWorkspaceSettings } from "./settings";
import type { SettingField } from "../shared/display-settings";

export interface PluginSpec {
  path: string;
  options: Record<string, unknown>;
}

const FRESH_MS = 60_000;
const FETCH_TIMEOUT_MS = 30_000;
/** How long a read that waits for live details (`ori.live`, or a client without background details) waits before answering with what it has. */
const WAIT_MS = 10_000;
/** A background job's first run comes this long after load. */
export const BACKGROUND_FIRST_RUN_MS = 500;
/** An event caused by this many plugin writes in a row is dropped. */
const MAX_EVENT_DEPTH = 5;
const SEARCH_TIMEOUT_MS = 10_000;
/** The client that ori's own jobs write as. */
const CORE_CLIENT = "core";

export interface OriPluginsOptions {
  root: string;
  specs: () => Promise<PluginSpec[]>;
  /** `service` for the long-lived server, which runs background jobs; `embedded` for everything else. */
  runtime?: "service" | "embedded";
  /** Whether ordinary reads answer without waiting for providers; as `backgroundLiveDetails`. */
  background?: boolean;
  /** Plugins the host always has, loaded before the configured ones. */
  builtins?: Plugin[];
  /** The ids of bundled plugins this machine turns off. */
  disabled?: () => Promise<string[]>;
  /** Runs work a request starts but does not wait for (loading, events) outside that request's undo history. */
  detach?: <Result>(run: () => Result) => Result;
  /** The item at a path, for events whose mutation does not carry it. */
  read: (path: string) => Promise<OriItem | null>;
}

export interface CommandSummary {
  id: string;
  plugin: string;
  name: string;
  group?: string;
  submenu?: string;
  icon?: string;
  when: { selection: "none" | "todo" | "optional-todo" | "item" | "items"; provider?: string; field?: { name: string; present: boolean } };
  input: Array<{ name: string; label: string; required: boolean; kind: "text" | "multiline" | "choice" | "link"; options?: CommandOption[]; dynamic: boolean; provider?: string }>;
}

export interface PluginSettings {
  plugin: string;
  name: string;
  fields: Array<SettingField & { key: string }>;
}

interface Owned<Value> {
  plugin: string;
  value: Value;
}

type EventListener = Owned<{ name: keyof PluginEvents; handler: (event: never) => void | Promise<void> }>;
type ItemEvent = "item.created" | "item.updated" | "todo.completed" | "comment.added" | "decision.answered";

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
  private commands: Array<Owned<PluginCommand>> = [];
  private declared: PluginSettings[] = [];
  private listeners: EventListener[] = [];
  private readonly cleanups: Cleanup[] = [];
  private readonly timers = new Set<Registration>();
  private readonly chain = new AsyncLocalStorage<number>();
  private app: ((request: Request) => Response | Promise<Response>) | null = null;
  private disposed = false;
  private readonly root: string;
  private readonly runtime: "service" | "embedded";

  private detach<Result>(run: () => Result): Result {
    return this.options.detach ? this.options.detach(run) : run();
  }

  constructor(private readonly options: OriPluginsOptions) {
    this.root = options.root;
    this.runtime = options.runtime ?? "embedded";
  }

  /** Gives the plugins the server's own request handler, which their `ori` clients call without a network. */
  bind(app: (request: Request) => Response | Promise<Response>): void {
    this.app = app;
  }

  /** Loads the plugins now, which starts their background jobs in the service runtime. */
  start(): void {
    void this.load();
  }

  /**
   * Adds `details` to every link of every item that a provider recognises (the item's own link, its assignee, review link and
   * `links`), `linkDetails` to an item with a plain link file or a todo's `url` a provider recognises, and a link file's
   * title from them.
   */
  async attach(items: OriItem[], live = false): Promise<OriItem[]> {
    const matched = await this.resolve(items.flatMap((item) => [...linksOf(item).map((link) => link.uri), ...itemCandidates(item)]), live);
    if (matched.size === 0) return items;
    const detailsOf = (uri: string | undefined): OriLinkDetails | undefined => {
      const match = uri === undefined ? undefined : matched.get(uri);
      return match && this.describe(match);
    };
    const withDetails = <T extends Link & { title?: string | null }>(link: T, titled = true): T => {
      const details = link.target?.kind === "ori-heading" ? undefined : detailsOf(link.uri);
      if (!details) return link;
      return {
        ...link,
        details,
        ...(titled && details.title && !details.unavailable ? { title: details.title } : {}),
      };
    };
    return items.map((item) => {
      const link = item.link && withDetails(item.link, false);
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
        ...(item.linkItems ? { linkItems: item.linkItems.map((link) => withDetails(link)) } : {}),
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

  /** Details for each of `uris` a provider recognises; `fresh` asks the providers again and waits for them. */
  async details(uris: string[], fresh = false): Promise<Map<string, OriLinkDetails>> {
    const matched = await this.resolve(uris, fresh, fresh);
    return new Map([...matched].map(([uri, match]) => [uri, this.describe(match)]));
  }

  /** The link providers, with what each can do. */
  async providerList(): Promise<Array<{ id: string; plugin: string; search: boolean; send: boolean; markRead: boolean }>> {
    await this.load();
    return this.providers.map(({ plugin, provider }) => ({ id: provider.id, plugin, search: !!provider.search, send: !!provider.send, markRead: !!provider.markRead }));
  }

  /** The `canonicalize` of the provider that recognises `uri`, or `uri` as it is. */
  async canonicalize(uri: string): Promise<string> {
    await this.load();
    return this.matchUri(uri)?.provided.provider.canonicalize?.(uri.trim()) ?? uri;
  }

  /** Whether the provider that recognises `uri` can send to it. Only a loaded host knows, so a caller loads first with `details`. */
  canSend(uri: string): boolean {
    return !!this.matchUri(uri)?.provided.provider.send;
  }

  /** Whether this machine is the one that acts on `uri`'s thing; see `LinkProvider.owns`. */
  async owns(uri: string): Promise<boolean> {
    const match = this.matchUri(uri);
    return match ? (await match.provided.provider.owns?.(match.ref)) ?? true : false;
  }

  async send(uri: string, text: string, delivery?: { id: string; at: string }): Promise<void> {
    await this.load();
    const match = this.matchUri(uri);
    if (!match?.provided.provider.send) throw new OriRepositoryError(`No link provider can send to this link: ${uri}`);
    await match.provided.provider.send(match.ref, text, delivery);
    const known = match.provided.known.get(match.ref.key);
    if (known) known.fetchedAt = 0;
  }

  async search(query: string, providerId?: string, limit?: number, send?: boolean): Promise<Array<{ provider: string; uri: string; title: string; subtitle?: string; state?: LinkState; stateLabel?: string; data?: Record<string, string> }>> {
    await this.load();
    const searchable = this.providers.filter(({ provider }) => provider.search && (!send || provider.send) && (!providerId || provider.id === providerId));
    if (providerId && searchable.length === 0) throw new OriRepositoryError(`No link provider can search: ${providerId}`);
    const answers = await Promise.allSettled(searchable.map(async ({ plugin, provider }) => {
      const results = await provider.search!(query, AbortSignal.timeout(SEARCH_TIMEOUT_MS), limit);
      return results.map((result) => ({ ...result, provider: provider.id }));
    }));
    return answers.flatMap((answer, index) => {
      if (answer.status === "fulfilled") return answer.value;
      console.error(`ori: plugin ${searchable[index]!.plugin}: ${searchable[index]!.provider.id} search failed`, answer.reason);
      return [];
    });
  }

  /** The commands plugins added, as clients need them to offer and draw each. */
  async commandList(): Promise<CommandSummary[]> {
    await this.load();
    return this.commands.map(({ plugin, value }) => ({
      id: value.id,
      plugin,
      name: value.name,
      ...(value.group ? { group: value.group } : {}),
      ...(value.submenu ? { submenu: value.submenu } : {}),
      ...(value.icon ? { icon: value.icon } : {}),
      when: {
        selection: value.when.selection,
        ...(value.when.provider ? { provider: value.when.provider } : {}),
        ...(value.when.field ? { field: { name: value.when.field.name, present: value.when.field.present ?? true } } : {}),
      },
      input: (value.input ?? []).map((field) => ({
        name: field.name,
        label: field.label,
        required: field.required ?? false,
        kind: field.kind,
        ...(field.kind === "choice" && typeof field.options !== "function" ? { options: field.options } : {}),
        dynamic: field.kind === "choice" && typeof field.options === "function",
        ...(field.kind === "link" && field.provider ? { provider: field.provider } : {}),
      })),
    }));
  }

  async commandOptions(id: string, fieldName: string, selection: OriItem[], input: Record<string, string> = {}): Promise<CommandOption[]> {
    const command = await this.command(id);
    const field = command.input?.find((candidate) => candidate.name === fieldName);
    if (field?.kind !== "choice") throw new OriRepositoryError(`${id} has no choice field ${fieldName}`);
    const { options } = field;
    return typeof options === "function" ? userFacing(() => options(selection, input)) : options;
  }

  /** Runs a command on the selection with the form's input; its effects are for the client to carry out, and its `data` for a caller that wants what it made. */
  async runCommand(id: string, selection: OriItem[], input: Record<string, string>): Promise<Required<CommandResult> & { name: string }> {
    const command = await this.command(id);
    const { selection: kind } = command.when;
    const fits = kind === "none" ? selection.length === 0 : kind === "optional-todo" ? selection.length <= 1 : kind === "items" ? selection.length > 0 : selection.length === 1;
    if (!fits) throw new OriRepositoryError(`${command.name} does not apply to ${selection.length} selected items`);
    if ((kind === "todo" || kind === "optional-todo") && selection[0] && selection[0].type !== "todo") throw new OriRepositoryError(`${command.name} applies to a todo`);
    for (const field of command.input ?? []) {
      if (field.required && !input[field.name]?.trim()) throw new OriRepositoryError(`${field.label} is required`);
    }
    const result = (await userFacing(() => command.run({ selection, input }))) ?? [];
    const { effects, data, external } = Array.isArray(result) ? { effects: result, data: undefined, external: undefined } : result;
    return { name: command.name, effects: OriCommandEffectSchema.array().parse(effects ?? []), data: data ?? {}, external: external ?? "" };
  }

  /**
   * The mutation-event hook: called before the engine applies `mutation`, from the request that makes it, so it records who writes and
   * how deep a chain of plugin writes it is; the function it returns is called with the outcome.
   */
  observe(mutation: { op: string } & Record<string, unknown>, client: string | null): (outcome: RustOutcome) => void {
    const depth = this.chain.getStore() ?? 0;
    const source = client ?? "";
    return (outcome) => {
      for (const [name, found] of mutationEvents(mutation, outcome)) {
        if (typeof found !== "string") this.emit(name, { item: found, source }, depth);
        else void this.options.read(found).then((item) => item && this.emit(name, { item, source }, depth), () => undefined);
      }
    };
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const timer of this.timers) timer.dispose();
    this.timers.clear();
    await this.loading?.catch(() => undefined);
    await Promise.allSettled(this.cleanups.splice(0).map((cleanup) => cleanup()));
    this.providers = [];
    this.commands = [];
    this.listeners = [];
  }

  private async command(id: string): Promise<PluginCommand> {
    await this.load();
    const found = this.commands.find(({ value }) => value.id === id);
    if (!found) throw new OriRepositoryError(`Unknown command: ${id}`, 404);
    return found.value;
  }

  /** Calls the handlers of `name` after the current request, one level deeper in the chain; an event past the limit is dropped. */
  private emit<Name extends keyof PluginEvents>(name: Name, payload: PluginEvents[Name], depth: number): void {
    if (this.disposed || depth > MAX_EVENT_DEPTH) return;
    setTimeout(() => this.detach(() => {
      void this.load().then(() => Promise.all(this.listeners.filter((listener) => listener.value.name === name).map(async ({ plugin, value }) => {
        try {
          await this.chain.run(depth + 1, async () => (value.handler as (event: PluginEvents[Name]) => void | Promise<void>)(payload));
        } catch (error) {
          console.error(`ori: plugin ${plugin}: ${name} handler failed`, error);
        }
      })));
    }), 0);
  }

  private every(owner: string, ms: number, run: () => void | Promise<void>): Registration {
    if (this.runtime !== "service" || this.disposed) return { dispose: () => undefined };
    let running = false;
    const tick = async () => {
      if (running || this.disposed) return;
      running = true;
      try {
        await run();
      } catch (error) {
        console.error(`ori: ${owner} background job failed`, error);
      } finally {
        running = false;
      }
    };
    const first = setTimeout(tick, BACKGROUND_FIRST_RUN_MS);
    const interval = setInterval(tick, ms);
    first.unref?.();
    interval.unref?.();
    const registration = { dispose: () => { clearTimeout(first); clearInterval(interval); this.timers.delete(registration); } };
    this.timers.add(registration);
    return registration;
  }

  private load(): Promise<void> {
    this.loading ??= this.detach(() => this.loadAll());
    return this.loading;
  }

  private async loadAll(): Promise<void> {
    const disabled = new Set(await this.options.disabled?.().catch(() => []) ?? []);
    for (const plugin of (this.options.builtins ?? []).filter((builtin) => !disabled.has(builtin.id))) {
      try {
        await this.setUp(plugin, {}, true);
      } catch (error) {
        console.error(`ori: built-in plugin ${plugin.id} failed to load`, error);
      }
    }
    const specs = await this.options.specs().catch((error) => {
      console.error("ori: reading the plugin list failed", error);
      return [];
    });
    for (const spec of specs) {
      try {
        await this.setUp(PluginModuleSchema.parse(await import(pathToFileURL(spec.path).href)).default as Plugin, spec.options);
      } catch (error) {
        console.error(`ori: plugin ${spec.path} failed to load`, error);
      }
    }
    this.startJobs();
  }

  private async setUp(plugin: Plugin, options: Record<string, unknown>, builtin = false): Promise<void> {
    const cleanup = await plugin.setup(this.context(plugin, options, builtin));
    if (typeof cleanup === "function") this.cleanups.push(cleanup);
    if (plugin.settings) this.declared.push({ plugin: plugin.id, name: plugin.name ?? plugin.id, fields: Object.entries(plugin.settings).map(([key, field]) => ({ key, ...field })) });
  }

  /** The settings each plugin declares, for a settings form. */
  async settingsList(): Promise<PluginSettings[]> {
    await this.load();
    return this.declared;
  }

  /** The jobs that need no plugin's help but its providers: delivering answered decisions and recording agents' activity. Both are the Todo app's once todos have moved to it. */
  private startJobs(): void {
    const ori = this.client(CORE_CLIENT);
    const links = {
      details: (uris: string[], fresh: boolean) => this.details(uris, fresh),
      canSend: (uri: string) => this.canSend(uri),
      owns: (uri: string) => this.owns(uri),
      send: (uri: string, text: string, delivery?: { id: string; at: string }) => this.send(uri, text, delivery),
    };
    const unlessMoved = (job: () => Promise<void>) => async () => { if (await workspaceSchemaVersion(this.root) < TODOS_MOVED_SCHEMA_VERSION) await job(); };
    this.every("decision delivery", DECISION_DELIVERY_INTERVAL_MS, unlessMoved(() => deliverDecisions({ ori, links })));
    this.every("agent activity", AGENT_ACTIVITY_INTERVAL_MS, unlessMoved(() => recordAgentActivity({ root: this.root, ori, links })));
  }

  /** Ori's own client for `id`, calling the server in-process; the server sees every request as that client. */
  private client(id: string): OriClient {
    const call = (request: Request) => {
      if (!this.app) throw new Error("The server has not started");
      return this.app(request);
    };
    return createOriClient({
      baseUrl: "http://ori.local",
      fetch: Object.assign((input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(call(new Request(input, init))), { preconnect: fetch.preconnect }),
      headers: { [ORI_CLIENT_HEADER]: id },
    });
  }

  private context(plugin: Plugin, options: Record<string, unknown>, builtin = false): PluginContext {
    const { id } = plugin;
    const cacheDirectory = join(this.root, ".ori/cache/plugins", id);
    const owned = <Value>(list: Array<Owned<Value>>, value: Value): Registration => {
      const entry = { plugin: id, value };
      list.push(entry);
      return { dispose: () => { const index = list.indexOf(entry); if (index >= 0) list.splice(index, 1); } };
    };
    const ori = this.client(`plugin:${id}`);
    return {
      id,
      workspaceRoot: this.root,
      host: localHostName(),
      options,
      cacheDirectory,
      runtime: this.runtime,
      ori: ori.ori,
      settings: async () => {
        const stored: unknown = Reflect.get((await readWorkspaceSettings(this.root)).integrations, id);
        const defaults = Object.fromEntries(Object.entries(plugin.settings ?? {}).map(([key, field]) => [key, field.default]));
        return { ...defaults, ...(typeof stored === "object" && stored !== null ? stored : {}) };
      },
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
        details: (uris, detailsOptions) => this.details(uris, detailsOptions?.fresh ?? false),
      },
      events: {
        on: (name, handler) => owned(this.listeners, { name, handler }),
      },
      background: {
        every: (ms, run) => this.every(`plugin ${id}`, ms, run),
      },
      commands: {
        add: (command) => {
          if (!command.id.startsWith(`${id}.`)) throw new Error(`Command ${command.id} must be named ${id}.<name>`);
          if (this.commands.some((existing) => existing.value.id === command.id)) throw new Error(`Command ${command.id} is already added`);
          return owned(this.commands, command);
        },
      },
    };
  }

  /** The provider that recognises each of `uris`, after asking for the details that are stale; waits for them when the read does. */
  private async resolve(uris: string[], live: boolean, force = false): Promise<Map<string, Matched>> {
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
      if (!force && known && now - known.fetchedAt < (provided.provider.freshMs ?? FRESH_MS)) continue;
      stale.set(provided, [...(stale.get(provided) ?? []), ref]);
    }
    const asking = Promise.all([...stale].map(([provided, refs]) => this.refresh(provided, refs)));
    if (live || !this.options.background) await Promise.race([asking, new Promise((resolve) => setTimeout(resolve, WAIT_MS).unref?.())]);
    return matched;
  }

  private describe({ provided, ref }: Matched): OriLinkDetails {
    const known = provided.known.get(ref.key);
    const peeked = known?.details ? null : LinkDetailsSchema.safeParse(provided.provider.peek?.(ref) ?? undefined);
    const details = known?.details ?? (peeked?.success ? peeked.data : undefined);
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
      if (previous?.details && parsed?.success && (previous.details.state !== parsed.data.state || previous.details.unread?.at !== parsed.data.unread?.at)) {
        this.emit("link.changed", { uri: ref.uri, previous: previous.details, details: parsed.data }, 0);
      }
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

const CREATING = new Set(["create", "create-many", "create-in-view", "create-decision", "copy", "paste"]);

const fieldOf = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined);

/** The events a mutation causes, each with the item it concerns, or the path to read the item at. */
function mutationEvents(mutation: { op: string } & Record<string, unknown>, outcome: RustOutcome): Array<[ItemEvent, OriItem | string]> {
  const items = outcome.items ?? (outcome.item ? [outcome.item] : []);
  if (mutation.op === "add-comment") return outcome.oldPath ? [["comment.added", outcome.oldPath]] : [];
  if (CREATING.has(mutation.op)) return items.map((item) => ["item.created", item]);
  const events: Array<[ItemEvent, OriItem | string]> = items.map((item) => ["item.updated", item]);
  const status = fieldOf(mutation.patch, "status");
  const completes = mutation.op === "complete" ? mutation.completed === true : mutation.op === "update-todo" && typeof status === "string" && isTodoTerminalStatus(status);
  const answers = mutation.op === "decide" && ["send", "accept-recommendations"].includes(String(fieldOf(mutation.change, "action")));
  if (items[0] && completes) events.push(["todo.completed", items[0]]);
  if (items[0] && answers) events.push(["decision.answered", items[0]]);
  return events;
}

type Link = NonNullable<OriItem["link"]>;

/** A command's own failures are for the person who ran it, so they answer as a 400 with their message. */
async function userFacing<Value>(run: () => Promise<Value>): Promise<Value> {
  try {
    return await run();
  } catch (error) {
    throw error instanceof OriRepositoryError ? error : new OriRepositoryError(error instanceof Error ? error.message : String(error));
  }
}

/** Every link object of an item that can have details: its own link, assignee, review link and `links`, but not links to Ori headings. */
function linksOf(item: OriItem): Link[] {
  return [item.link, item.assignee, item.reviewLink, ...(item.linkItems ?? [])].filter((link): link is Link => !!link && link.target?.kind !== "ori-heading");
}

/**
 * The URIs that can give an item `linkDetails`: a link file's, else a todo's `url`, leaving out links to Ori headings.
 * A todo's `links` show their own details in its links field but never its state, since one long-lived thing linked from many todos would move them all.
 */
function itemCandidates(item: OriItem): string[] {
  const uris = item.type === "todo" ? [item.frontmatter.url] : item.link && !item.link.target ? [item.link.uri] : [];
  return uris.flatMap((uri) => typeof uri === "string" && uri.trim() && !parseLinkFile(uri)?.target ? [uri.trim()] : []);
}
