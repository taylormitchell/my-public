import type { z } from "zod";
import {
  OriRunningClientListSchema,
  OriRunningClientOpenResultSchema,
  OriRunningClientReportResultSchema,
  type OriClientCommandSchema,
  type OriRunningClientReportSchema,
  type OriRunningClientSchema,
} from "./contracts";
import { OriRepositoryError } from "./repository-error";

export type RunningClientReport = z.infer<typeof OriRunningClientReportSchema>;
export type RunningClient = z.infer<typeof OriRunningClientSchema>;
export type ClientCommand = z.infer<typeof OriClientCommandSchema>;

/** The clients running now, the views they show, and the commands agents sent them (NAV-16). */
export interface OriRunningClients {
  report(report: RunningClientReport): Promise<{ commands: ClientCommand[] }>;
  list(): Promise<RunningClient[]>;
  open(path: string, client?: string): Promise<RunningClient>;
}

export const PRODUCTION_CLIENTS_URL = "https://ori.taylors.tech/api";
const FORGET_MS = 24 * 60 * 60_000;
const COMMAND_EXPIRES_MS = 5 * 60_000;

export function createRunningClients(now = () => Date.now()): OriRunningClients {
  const clients = new Map<string, { report: RunningClientReport; seenAt: number; usedAt: number | null; pending: Array<{ command: ClientCommand; at: number }> }>();
  const pending = (id: string) => clients.get(id)!.pending.filter(({ at }) => now() - at < COMMAND_EXPIRES_MS).map(({ command }) => command);
  const project = (id: string): RunningClient => {
    const entry = clients.get(id)!;
    return {
      ...entry.report,
      seenAt: new Date(entry.seenAt).toISOString(),
      usedAt: entry.usedAt === null ? null : new Date(entry.usedAt).toISOString(),
      pending: pending(id),
    };
  };
  const current = () => {
    for (const [id, entry] of clients) if (now() - entry.seenAt > FORGET_MS) clients.delete(id);
    return [...clients.entries()]
      .sort(([, a], [, b]) => (b.usedAt ?? 0) - (a.usedAt ?? 0) || b.seenAt - a.seenAt)
      .map(([id]) => id);
  };
  return {
    async report(report) {
      const previous = clients.get(report.id);
      const commands = previous ? pending(report.id) : [];
      clients.set(report.id, { report, seenAt: now(), usedAt: report.inUse ? now() : previous?.usedAt ?? null, pending: [] });
      return { commands };
    },
    async list() {
      return current().map(project);
    },
    async open(path, client) {
      const id = client ?? current()[0];
      const entry = id === undefined ? undefined : clients.get(id);
      if (!id || !entry) throw new OriRepositoryError(client ? `No running client ${client}` : "No Ori client is running", 404);
      entry.pending.push({ command: { kind: "open", path }, at: now() });
      return project(id);
    },
  };
}

/** A process with no clients of its own, such as the CLI or an agent tool, reaches the service that clients report to. */
export function remoteRunningClients(baseUrl: string): OriRunningClients {
  const call = async (route: string, body: unknown) => {
    const response = await fetch(`${baseUrl}/clients/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = typeof json === "object" && json !== null ? Reflect.get(json, "error") : null;
      throw new OriRepositoryError(typeof error === "string" ? error : `${baseUrl} answered ${response.status}`, response.status === 404 ? 404 : 400);
    }
    return json;
  };
  return {
    report: async (report) => OriRunningClientReportResultSchema.parse(await call("report", report)),
    list: async () => OriRunningClientListSchema.parse(await call("list", {})).clients,
    open: async (path, client) => OriRunningClientOpenResultSchema.parse(await call("open", { path, client })).client,
  };
}
