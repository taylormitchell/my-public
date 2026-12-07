import { mkdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { OriItem } from "./contracts";
import { parseLinkFile } from "./link";
import type { OpenCodeConnect } from "./opencode-session";
import { readWorkspaceSettings } from "./settings";

/** How often the host that runs an OpenCode server records when its sessions were last active; a todo's `touchedAt` lags agent activity by up to this much. */
export const AGENT_ACTIVITY_INTERVAL_MS = 5 * 60_000;
/** More sessions than are ever active between two records. */
const RECENT_SESSIONS = 200;

/**
 * Records in `.ori/agent-activity/<server>.json` when each session a todo is
 * is assigned to was last active, for each OpenCode server whose `host`
 * is this machine, so every engine can sort and filter on `touchedAt` (see
 * docs/QUERIES.md). Only assignee sessions are kept, and the file is written only when a time moved, so an
 * idle workspace writes nothing.
 */
export async function recordAgentActivity(input: { root: string; openCode: OpenCodeConnect; todos: () => Promise<OriItem[]>; host?: string }): Promise<void> {
  const host = (input.host ?? hostname()).replace(/\.local$/, "").toLowerCase();
  const connections = (await readWorkspaceSettings(input.root)).integrations.opencode.connections;
  const servers = Object.entries(connections).filter(([, server]) => server.host?.toLowerCase() === host);
  if (servers.length === 0) return;
  const linked = new Set((await input.todos()).flatMap((todo) => (todo.assignee ? [todo.assignee] : [])).flatMap((link) => {
    const target = link?.uri ? parseLinkFile(link.uri)?.target : undefined;
    return target?.kind === "opencode-session" ? [target.sessionId] : [];
  }));
  for (const [serverId, server] of servers) {
    const file = join(input.root, ".ori/agent-activity", `${serverId}.json`);
    const before = await readFile(file, "utf8").catch(() => "");
    const recorded: Record<string, string> = before ? JSON.parse(before).sessions ?? {} : {};
    const sessions = new Map(Object.entries(recorded).filter(([id]) => linked.has(id)));
    const openCode = await input.openCode(serverId, server);
    for (const session of await openCode.list({ limit: RECENT_SESSIONS, signal: AbortSignal.timeout(10_000) })) {
      const at = new Date(session.time.updated).toISOString();
      if (linked.has(session.id) && (sessions.get(session.id) ?? "") < at) sessions.set(session.id, at);
    }
    const text = `${JSON.stringify({ sessions: Object.fromEntries([...sessions].sort(([left], [right]) => (left < right ? -1 : 1))) }, null, 2)}\n`;
    if (text === before) continue;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}
