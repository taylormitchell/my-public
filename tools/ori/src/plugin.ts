/**
 * Ori's plugin contract. A plugin is a TypeScript module whose default export is `definePlugin({ id, setup })`.
 * The server loads the modules this machine lists (`plugins` in `~/.config/ori/config.json`, or `ORI_PLUGINS`)
 * and calls `setup` once. `setup` registers extensions through the context's areas and may return a cleanup.
 * Plugins run only in the server and return data; every client draws that data the same way, so a plugin ships no UI.
 * See docs/PLUGINS.md.
 */
import { z } from "zod";

/** The shared live-state vocabulary every client knows how to draw: working spins, attention shows `!`, failed shows ×. */
export const LinkStateSchema = z.enum(["working", "attention", "failed", "done", "closed", "idle", "unknown"]);
export type LinkState = z.infer<typeof LinkStateSchema>;

export const LinkToneSchema = z.enum(["neutral", "good", "warn", "bad"]);

/** What a link provider says about one link. */
export const LinkDetailsSchema = z.object({
  title: z.string().min(1),
  state: LinkStateSchema,
  /** The state in the provider's words, such as "Open · blocked" or "Merged". */
  stateLabel: z.string().optional(),
  /** One more line for the tooltip, such as "3 checks failing". */
  subtitle: z.string().optional(),
  badges: z.array(z.object({ label: z.string().min(1), tone: LinkToneSchema.default("neutral") })).optional(),
  /** Where opening the link goes; the link's own URI when absent. */
  open: z.string().optional(),
  actions: z.array(z.object({ label: z.string().min(1), url: z.string().min(1) })).optional(),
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
  /** How long fetched details count as current before a read asks again; one minute by default. */
  freshMs?: number;
}

export interface Registration {
  dispose(): void;
}

export interface PluginContext {
  readonly id: string;
  readonly workspaceRoot: string;
  /** The options this machine's plugin list gives the plugin. */
  readonly options: Readonly<Record<string, unknown>>;
  /** A directory of the plugin's own under `.ori/cache/plugins/<id>/`, kept across restarts. */
  readonly cacheDirectory: string;
  log(message: string): void;
  /** Runs a command and collects its output; it is killed after `timeoutMs` (30 s by default). */
  spawn(command: string[], options?: { cwd?: string; timeoutMs?: number }): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  /** Live details for links whose URI a provider recognises: link files, and a todo's `url` and `links`. */
  readonly links: {
    provide(provider: LinkProvider): Registration;
  };
}

export type Cleanup = () => void | Promise<void>;

export interface Plugin {
  id: string;
  setup(context: PluginContext): void | Cleanup | Promise<void | Cleanup>;
}

export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}
