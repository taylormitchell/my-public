process.env.OPENTUI_FORCE_EXPLICIT_WIDTH ??= "false";

import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { CliRenderEvents, createCliRenderer, type CliRenderer, type TerminalColors } from "@opentui/core";
import { registerNeovimDisambiguation } from "@opentui/keymap/addons";
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui";
import { KeymapProvider } from "@opentui/keymap/react";
import { createRoot } from "@opentui/react";
import { App } from "./App";
import {
  connectOriClient,
  disposeOriClient,
  localStoreCapabilities,
  resolveWorkspaceRoot,
} from "./lib/api";
import { KEY_SEQUENCE_TIMEOUT_MS } from "./lib/actions";
import type { IconTheme } from "./lib/icons";
import { holdStartupKeys } from "./lib/startup-keys";
import { applyTerminalPalette } from "./lib/theme";
import { readLastLayout, readLastLocation, writeLastLocation } from "./lib/last-location";
import { createOriStore, type OriHydrateTarget } from "../client/store";
import type { EmbeddedOriClientOptions } from "../sdk/embedded";

export async function runOriApp(
  options: {
    initialPath?: string;
    iconTheme?: IconTheme;
    continue?: boolean;
  } = {},
  host: {
    createRenderer?: () => Promise<CliRenderer>;
    onRequest?: EmbeddedOriClientOptions["onRequest"];
    runningClients?: EmbeddedOriClientOptions["runningClients"];
  } = {},
): Promise<void> {
  const root = await resolveWorkspaceRoot();
  const target: OriHydrateTarget | undefined =
    options.initialPath !== undefined
      ? { path: options.initialPath, explicit: true }
      : options.continue
        ? await continueTarget(root)
        : await workingDirectoryTarget(root);
  const client = await connectOriClient(root, { interactive: true, onRequest: host.onRequest, runningClients: host.runningClients });
  let unsubscribe = () => {};
  let store: ReturnType<typeof createOriStore> | null = null;
  let waitForAppShutdown = async () => {};
  let lastLocationWrite = Promise.resolve();
  try {
    const appStore = createOriStore(client, localStoreCapabilities(client));
    store = appStore;
    let persistedPath: string | null = null;
    let persistedLayout = await readLastLayout(root);
    appStore.setState({ layout: persistedLayout });
    unsubscribe = appStore.subscribe((state) => {
      if (!state.hydrated || (state.currentPath === persistedPath && state.layout === persistedLayout)) return;
      persistedPath = state.currentPath;
      persistedLayout = state.layout;
      lastLocationWrite = lastLocationWrite
        .then(() => writeLastLocation(root, state.currentPath, state.layout))
        .catch(() => undefined);
    });
    const renderer = await (host.createRenderer?.() ?? createCliRenderer({ exitOnCtrlC: false, targetFps: 60 }));
    const keymap = createDefaultOpenTuiKeymap(renderer);
    registerNeovimDisambiguation(keymap, {
      timeoutMs: KEY_SEQUENCE_TIMEOUT_MS,
    });
    const startupKeys = holdStartupKeys(renderer);
    const recolor = (colors: TerminalColors) => {
      applyTerminalPalette(colors);
      renderer.requestRender();
    };
    renderer.on(CliRenderEvents.PALETTE, recolor);
    await Promise.race([
      renderer.getPalette().then(recolor, () => undefined),
      Bun.sleep(100),
    ]);
    createRoot(renderer).render(
      <KeymapProvider keymap={keymap}>
        <App
          store={appStore}
          target={target}
          iconTheme={options.iconTheme}
          basePath={abbreviateHome(root)}
          clipboardScope={root}
          onReady={startupKeys.release}
          onShutdownBarrier={(wait) => {
            waitForAppShutdown = wait;
          }}
        />
      </KeymapProvider>,
    );
    await new Promise<void>((resolve) => renderer.once("destroy", resolve));
  } finally {
    await waitForAppShutdown();
    unsubscribe();
    await store?.getState().dispose();
    await lastLocationWrite;
    await disposeOriClient(client);
  }
}

async function continueTarget(root: string): Promise<OriHydrateTarget | undefined> {
  const path = await readLastLocation(root);
  return path === null ? undefined : { path, explicit: false };
}

/**
 * Root-relative paths are ambiguous once more than one workspace can exist, so
 * the Location line shows absolute paths. `$HOME` is abbreviated to keep the
 * common case short.
 */
function abbreviateHome(path: string): string {
  const home = process.env.HOME;
  return home && path.startsWith(`${home}/`)
    ? `~${path.slice(home.length)}`
    : path;
}

/**
 * Open the working directory when it sits inside the base. Both sides are
 * resolved through symlinks first so a symlinked base or cwd still compares
 * correctly. A cwd at or outside the base yields no target, which opens root.
 */
export async function workingDirectoryTarget(
  root: string,
): Promise<OriHydrateTarget | undefined> {
  const [baseDirectory, workingDirectory] = await Promise.all([
    resolveSymlinks(root),
    resolveSymlinks(process.cwd()),
  ]);
  const relativePath = relative(baseDirectory, workingDirectory);
  if (
    !relativePath ||
    relativePath.startsWith("..") ||
    isAbsolute(relativePath)
  ) {
    return undefined;
  }
  return { path: relativePath.split(sep).join("/"), explicit: false };
}

async function resolveSymlinks(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return resolve(path);
  }
}
