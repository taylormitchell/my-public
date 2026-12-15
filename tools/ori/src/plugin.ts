/**
 * Ori's plugin contract. A plugin is a TypeScript module whose default export is `definePlugin({ id, setup })`.
 * The server loads the modules this machine lists (`plugins` in `~/.config/ori/config.json`, or `ORI_PLUGINS`)
 * and calls `setup` once. `setup` registers extensions through the context's areas and may return a cleanup.
 * Plugins run only in the server and return data; every client draws that data the same way, so a plugin ships no UI.
 * See docs/PLUGINS.md.
 */
import { z } from "zod";
import type { OriClient } from "./sdk/client";
import type { OriItem, OriLinkDetails } from "./server/contracts";
import type { SettingField } from "./shared/display-settings";

export type { SettingField } from "./shared/display-settings";

/**
 * The shared live-state vocabulary every client knows how to draw: working spins, attention (needs your approval or action) shows `!`,
 * question (someone asked you something) shows `?`, watching (waiting on something external, not stuck) shows `◎`, failed shows ×.
 */
export const LinkStateSchema = z.enum(["working", "watching", "attention", "question", "failed", "done", "closed", "idle", "unknown"]);
export type LinkState = z.infer<typeof LinkStateSchema>;

export const LinkToneSchema = z.enum(["neutral", "good", "warn", "bad"]);

/**
 * Shapes every client knows how to draw in a todo's checkbox in place of the live state's own: merge (merging, in a merge queue),
 * queue (waiting its turn) and review (awaiting someone's review). The state still decides whether it shows, its color and its grouping.
 */
export const LinkMarkSchema = z.enum(["merge", "queue", "review"]);
export type LinkMark = z.infer<typeof LinkMarkSchema>;

/** What a link provider says about one link. */
export const LinkDetailsSchema = z.object({
  title: z.string().min(1),
  state: LinkStateSchema,
  /** The state in the provider's words, such as "Open · blocked" or "Merged". */
  stateLabel: z.string().optional(),
  /** Drawn in a todo's checkbox in place of the state's shape, when the state shows there. */
  mark: LinkMarkSchema.optional(),
  /** One more line for the tooltip, such as "3 checks failing". */
  subtitle: z.string().optional(),
  badges: z.array(z.object({ label: z.string().min(1), tone: LinkToneSchema.default("neutral") })).optional(),
  /** Where opening the link goes; the link's own URI when absent. */
  open: z.string().optional(),
  /** The argv that opens it in a terminal; a terminal client runs it on open. */
  terminal: z.array(z.string()).optional(),
  actions: z.array(z.object({ label: z.string().min(1), url: z.string().min(1) })).optional(),
  /** Something new since you last looked, such as an agent's reply; `label` says what, for the tooltip. `markRead` clears it. */
  unread: z.object({ at: z.number(), label: z.string() }).optional(),
  /** Where it lives, shown after the title, such as `opencode/my-pc`. */
  source: z.string().optional(),
  /** The provider cannot reach the thing, or it no longer exists. */
  unavailable: z.enum(["unreachable", "missing"]).optional(),
  /** Facts the provider's own commands need; the core treats them as opaque. */
  data: z.record(z.string()).optional(),
  /** When the thing last had activity, in epoch milliseconds; for an assignee it moves a todo's `touchedAt`. */
  activityAt: z.number().optional(),
});
export type LinkDetails = z.input<typeof LinkDetailsSchema>;

export interface LinkRef {
  /** Identifies the linked thing; two URIs with the same key share details. */
  key: string;
  uri: string;
}

export interface LinkProvider {
  id: string;
  /** Called on every read with every candidate URI, so it must be cheap string work with no I/O. */
  match(uri: string): { key: string } | null;
  /** One call for every ref that needs details, so a provider can batch. A ref left out of the result keeps its last details. */
  fetch(refs: LinkRef[], signal: AbortSignal): Promise<Map<string, LinkDetails>>;
  /** What is already known without asking, for a read that does not wait for `fetch` and has no details yet; null when nothing is. */
  peek?(ref: LinkRef): LinkDetails | null;
  /** How long fetched details count as current before a read asks again; one minute by default. */
  freshMs?: number;
  /** Called when the user opens the link or marks it read, with the `unread.at` they have seen; the host then drops the ref's freshness. */
  markRead?(ref: LinkRef, at: number): Promise<void>;
  /**
   * Sends text to the linked thing, such as a message to an agent. Decision delivery calls it with `delivery` so a retry repeats the
   * same `id`, the time `at` the answer was given, and a provider that can recognise a repeat does.
   */
  send?(ref: LinkRef, text: string, delivery?: { id: string; at: string }): Promise<void>;
  /** Finds things to link or assign, for the pickers; best matches first, at most `limit` when the caller asks for it. */
  search?(query: string, signal: AbortSignal, limit?: number): Promise<LinkSearchResult[]>;
  /** The URI to store for a pasted or clipped one. */
  canonicalize?(uri: string): string;
  /** Whether this machine is the one that acts on the linked thing (sends to it, records its activity), for things that live on one machine; true when absent. */
  owns?(ref: LinkRef): boolean | Promise<boolean>;
}

export interface LinkSearchResult {
  uri: string;
  title: string;
  subtitle?: string;
  state?: LinkState;
  stateLabel?: string;
  /** Facts the provider's own commands need, as in `LinkDetails.data`. */
  data?: Record<string, string>;
}

export interface Registration {
  dispose(): void;
}

/** What the host tells a plugin about a mutation it performed; `source` is the client that wrote, `plugin:<id>` for a plugin's own writes. */
export interface PluginEvents {
  "item.created": { item: OriItem; source: string };
  "item.updated": { item: OriItem; source: string };
  "todo.completed": { item: OriItem; source: string };
  "comment.added": { item: OriItem; source: string };
  "decision.answered": { item: OriItem; source: string };
  /** A fetch changed a link's `state` or `unread`. */
  "link.changed": { uri: string; previous: LinkDetails; details: LinkDetails };
}

export interface CommandOption {
  value: string;
  label: string;
  description?: string;
}

export type CommandField = { name: string; label: string; required?: boolean } & (
  | { kind: "text" | "multiline" }
  /** A function gets the selection and the form's other values so far, so one field's options can depend on another's choice. */
  | { kind: "choice"; options: CommandOption[] | ((selection: OriItem[], input: Record<string, string>) => Promise<CommandOption[]>) }
  /** The user picks a link by searching a provider's `search`; the value is the chosen URI. */
  | { kind: "link"; provider?: string }
);

/** Where a command is available; the Rust core decides, so a command that does not fit is never offered. */
export interface CommandWhen {
  /** `optional-todo` is none or one todo. */
  selection: "none" | "todo" | "optional-todo" | "item" | "items";
  /** The selected item's link or assignee must belong to this link provider. */
  provider?: string;
  /** The selected item must have (`present`, the default) or lack this field. */
  field?: { name: string; present?: boolean };
}

export type CommandEffect =
  | { kind: "open"; url: string }
  | { kind: "toast"; message: string; tone?: "neutral" | "good" | "bad" }
  | { kind: "navigate"; path: string }
  /** Runs `argv` in a terminal where the client has one (the TUI); other clients open `fallbackUrl`. */
  | { kind: "terminal"; argv: string[]; fallbackUrl?: string };

/** What a command hands back: effects for the client to carry out, and `data` for a caller that runs it programmatically, such as the id of what it created. Its writes through `ori` are one undoable action for the client that ran it. */
export interface CommandResult {
  effects?: CommandEffect[];
  data?: Record<string, string>;
  /** What undoing the command leaves in place, such as a started agent session. */
  external?: string;
}

export interface PluginCommand {
  /** `<plugin>.<id>`. */
  id: string;
  name: string;
  group?: string;
  /** The submenu of row and selection menus it sits in, with the other commands that name the same one. */
  submenu?: string;
  icon?: string;
  when: CommandWhen;
  input?: CommandField[];
  run(request: { selection: OriItem[]; input: Record<string, string> }): Promise<CommandEffect[] | CommandResult | void>;
}

export interface PluginContext {
  readonly id: string;
  readonly workspaceRoot: string;
  /** This machine's name as `host` fields in settings give it: its hostname without `.local`, lower case. */
  readonly host: string;
  /** The options this machine's plugin list gives the plugin. */
  readonly options: Readonly<Record<string, unknown>>;
  /** A directory of the plugin's own under `.ori/cache/plugins/<id>/`, kept across restarts. */
  readonly cacheDirectory: string;
  /** `service` in the long-lived server, which runs background jobs once per host; `embedded` in the TUI, the CLI, OpenCode and tests. */
  readonly runtime: "service" | "embedded";
  /**
   * Ori's own typed API (the `ori` namespace of the SDK client, so `ctx.ori.todo.complete(...)`), bound in-process to this server:
   * full read and write, and writes are ordinary mutations. Its requests are client `plugin:<id>`, and a comment it adds is authored
   * `plugin:<id>` unless it passes an author.
   */
  readonly ori: OriClient["ori"];
  /** The workspace settings' `integrations.<id>`, over the defaults of the settings the plugin declares; `options` is this machine's entry instead. */
  settings(): Promise<Record<string, unknown>>;
  log(message: string): void;
  /** Runs a command and collects its output; it is killed after `timeoutMs` (30 s by default). */
  spawn(command: string[], options?: { cwd?: string; timeoutMs?: number }): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  /** Live details for links whose URI a provider recognises: link files, a todo's `url` and `links`, and its assignee and session links. */
  readonly links: {
    provide(provider: LinkProvider): Registration;
    /** Details for the URIs a provider recognises, asking the provider again for stale ones, or for all of them when `fresh`. */
    details(uris: string[], options?: { fresh?: boolean }): Promise<Map<string, OriLinkDetails>>;
  };
  /**
   * Runs after a mutation the server performed, once its response is sent, so a handler never slows or fails a request; errors are logged.
   * A plugin's own writes are delivered too, so it can ignore `plugin:<id>` sources; a chain of events that plugins' writes cause
   * more than five deep is dropped.
   */
  readonly events: {
    on<Name extends keyof PluginEvents>(name: Name, handler: (event: PluginEvents[Name]) => void | Promise<void>): Registration;
  };
  /** Does nothing unless `runtime` is `service`. The first run comes shortly after load; a run that is still going when the next is due is skipped. */
  readonly background: {
    every(ms: number, run: () => void | Promise<void>): Registration;
  };
  /** Commands the command bar and row menu offer; clients draw their form and effects generically. */
  readonly commands: {
    add(command: PluginCommand): Registration;
  };
}

export type Cleanup = () => void | Promise<void>;

export interface Plugin {
  id: string;
  /** What a settings form calls the plugin; its id when absent. */
  name?: string;
  /** Settings the user can change in Ori's settings, by key; their values are the workspace settings' `integrations.<id>`, which `ctx.settings()` reads with these defaults. */
  settings?: Record<string, SettingField>;
  setup(context: PluginContext): void | Cleanup | Promise<void | Cleanup>;
}

export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}
