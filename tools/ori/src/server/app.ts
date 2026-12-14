import { Hono } from "hono";
import { existsSync } from "node:fs";
import { describeRoute } from "#route-docs";
import { z } from "zod";
import { createOriRoutes, type OriRoutesDependencies } from "./routes";
import { readWorkspaceSettings } from "./settings";
import type { OriHistoryLatest } from "../shared/history";
import { jsonContent } from "./shared";
import { OriOpenCodeSessionService, type OpenCodeConnect } from "./opencode-session";
import { createGoogleCalendar, type OriCalendar } from "./calendar";
import { OriChangeTracker } from "./change-tracker";
import { WorkspaceMigrations } from "./migrations";
import { changeFeedCommand, configuredPlugins, disabledPlugins, isSoleWriterWorkspace } from "../sdk/workspace";
import { OriPlugins, type PluginSpec } from "./plugins";
import { openCodePlugin } from "../plugins/opencode";
import { nativeLibraryPath } from "./rust/native-library";
import { RustHost, type OriHistoryExecution } from "./rust/host";
import { RustFiles } from "./rust/files";
import { RustMutationService } from "./rust/mutations";
import { RustTrashService } from "./rust/trash";
import type { OriChangeFeed } from "./change-source";
import { PRODUCTION_CLIENTS_URL, remoteRunningClients, type OriRunningClients } from "./clients";
import { join } from "node:path";

const HealthSchema = z.object({
  app: z.literal("ori"),
  message: z.literal("ok"),
  version: z.literal("1"),
});
export const API_PATH = "/api";
export interface OriServerOptions {
  root: string;
  /**
   * For an embedding host that learns what changed on disk itself (the iOS
   * app, from Tide's change journal): called with the cursor the index last
   * stored, 0 when it has none, it returns the paths changed since, the
   * latest cursor, and `reset: true` when it cannot say. It replaces git and
   * the global config's `changeFeeds`, and full builds then run in this
   * process instead of a child.
   */
  changeFeed?: OriChangeFeed;
  openCode?: OpenCodeConnect;
  calendar?: OriCalendar;
  /**
   * For long-lived clients that refresh live details through `ori.live`, the
   * web through an HTTP server and the TUI: other reads answer with the
   * session details already known instead of waiting for OpenCode.
   */
  backgroundLiveDetails?: boolean;
  /** Where running clients report; by default the production service's (NAV-16). */
  runningClients?: OriRunningClients;
  /** The plugins to load instead of the ones this machine lists (docs/PLUGINS.md). */
  plugins?: PluginSpec[];
  /** `service` for the long-lived server, which starts the plugins and the background jobs at once; everything else is `embedded`, the default. */
  runtime?: "service" | "embedded";
}

export function createOriDependencies(
  options: OriServerOptions,
): OriRoutesDependencies {
  if (!existsSync(nativeLibraryPath())) {
    throw new Error(`Ori's Rust engine is not built (missing ${nativeLibraryPath()}); run \`bun core/scripts/build-node.ts\` in tools/ori`);
  }
  const changes = new OriChangeTracker(join(options.root, ".ori/cache/index.sqlite"));
  const historySessions = new Set<string>();
  const rust = new RustHost({
    root: options.root,
    changeSource: {
      soleWriter: () => isSoleWriterWorkspace(options.root),
      changeFeed: options.changeFeed,
      changeFeedCommand: () => changeFeedCommand(options.root),
    },
    hasHistorySession: (clientId) => historySessions.has(clientId),
    currentClient: () => changes.currentClient(),
    publishChange: (clientId) => changes.publish(clientId),
    observeMutation: (mutation) => plugins.observe(mutation, changes.currentClient()),
  });
  const latestHistory = new Map<string, OriHistoryLatest>();
  const opencodeSessions = new OriOpenCodeSessionService(options.openCode, async () => (await readWorkspaceSettings(options.root)).integrations.opencode.connections, options.backgroundLiveDetails);
  const repository = new RustFiles(rust.engine);
  const plugins = new OriPlugins({
    root: options.root,
    specs: async () => options.plugins ?? configuredPlugins(),
    runtime: options.runtime,
    background: options.backgroundLiveDetails,
    builtins: [openCodePlugin(opencodeSessions, async () => (await readWorkspaceSettings(options.root)).integrations.opencode.servers)],
    disabled: disabledPlugins,
    read: (path) => repository.getItem(path),
  });
  return {
    migrations: new WorkspaceMigrations(options.root),
    repository,
    changes,
    mutations: new RustMutationService(rust),
    trash: new RustTrashService(rust),
    rust,
    hasHistorySession: (clientId: string) => historySessions.has(clientId),
    openHistorySession: async (clientId: string) => {
      if (!historySessions.has(clientId)) {
        historySessions.add(clientId);
        await rust.engine.call("history-open", { session: clientId });
      }
      latestHistory.delete(clientId);
    },
    closeHistorySession: async (clientId: string) => {
      await rust.closeHistory(clientId);
      historySessions.delete(clientId);
      latestHistory.delete(clientId);
    },
    recordHistoryExecution: (clientId: string, execution: Pick<OriHistoryExecution<unknown>, "receipt" | "error" | "uncapturedEffects">) => {
      if (!historySessions.has(clientId)) return;
      latestHistory.set(clientId, {
        receipt: execution.receipt,
        error: execution.error === undefined ? null : execution.error instanceof Error ? execution.error.message : String(execution.error),
        uncapturedEffects: execution.uncapturedEffects,
      });
    },
    latestHistoryFor: (clientId: string) => latestHistory.get(clientId) ?? {
      receipt: null,
      error: null,
      uncapturedEffects: [],
    },
    opencodeSessions,
    plugins,
    calendar: options.calendar ?? createGoogleCalendar(),
    runningClients: options.runningClients ?? remoteRunningClients(process.env.ORI_CLIENTS_URL ?? PRODUCTION_CLIENTS_URL),
    config: {
      workspaceRoot: options.root,
      trashParent: ".ori/trash",
    },
    readSettings: () => readWorkspaceSettings(options.root),
    dispose: async () => {
      await plugins.dispose();
      await Promise.all([...historySessions].map((clientId) => rust.closeHistory(clientId)));
      historySessions.clear();
      latestHistory.clear();
    },
  };
}

export interface OriApplication {
  app: Hono;
  dependencies: OriRoutesDependencies;
  dispose(): Promise<void>;
}

export function createOriApplication(options: OriServerOptions): OriApplication {
  const dependencies = createOriDependencies(options);
  const app = new Hono()
    .get(
      "/health",
      describeRoute({
        tags: ["health"],
        operationId: "health.check",
        responses: {
          200: {
            description: "Ori API readiness",
            content: jsonContent(HealthSchema),
          },
        },
      }),
      (c) =>
        c.json({
          app: "ori" as const,
          message: "ok" as const,
          version: "1" as const,
        }),
    )
    .route("/", createOriRoutes(dependencies));
  dependencies.plugins.bind((request) => app.fetch(request));
  if (options.runtime === "service") dependencies.plugins.start();
  return {
    app,
    dependencies,
    dispose: () => dependencies.dispose?.() ?? Promise.resolve(),
  };
}

export function createOriApi(options: OriServerOptions): Hono {
  return createOriApplication(options).app;
}
