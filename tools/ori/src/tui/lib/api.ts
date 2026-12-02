import type { OriClient } from "../../sdk/client";
import { localSourceResolver, localWorkspaceSettingsPath } from "../../sdk/runtime";
import type { OriLocalCapabilities } from "../../client/store";
import { saveVisibilitySettings } from "./workspace-settings";

export * from "../../sdk/runtime";
export { resolveWorkspaceRoot } from "../../sdk/workspace";

/** Source and settings access for a client whose server runs in this process. */
export function localStoreCapabilities(
  client: OriClient,
): OriLocalCapabilities | null {
  const resolveSource = localSourceResolver(client);
  const workspaceSettingsPath = localWorkspaceSettingsPath(client);
  if (!resolveSource || !workspaceSettingsPath) return null;
  return {
    resolveSource,
    workspaceSettingsPath,
    saveVisibility: (patch) => saveVisibilitySettings(workspaceSettingsPath, patch),
  };
}
