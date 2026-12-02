import { connectOpenCodeServer } from "../opencode/connection";
import type { OriClient } from "./client";
import {
  connectEmbeddedOriClient,
  createEmbeddedOriClient as createEmbeddedClient,
  type EmbeddedOriClientOptions,
} from "./embedded";
export { disposeOriClient, localSourceResolver, localWorkspaceSettingsPath } from "./embedded";
export { resolveWorkspaceRoot } from "./workspace";

/**
 * Opens Ori in this process. Every client shares the workspace's index
 * database, which catches up from git and records changes for other clients,
 * so no separate service is needed.
 */
export function connectOriClient(root: string, options: EmbeddedOriClientOptions = {}): Promise<OriClient> {
  return connectEmbeddedOriClient(root, { openCode: connectOpenCodeServer, ...options });
}

export function createEmbeddedOriClient(root: string, options: EmbeddedOriClientOptions = {}): OriClient {
  return createEmbeddedClient(root, { openCode: connectOpenCodeServer, ...options });
}
