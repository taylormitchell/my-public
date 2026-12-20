import { z } from "zod";

/** How to reach one OpenCode server. `host` is the machine it runs on, as `hostname` reports it; Ori on that machine uses loopback. */
const OpenCodeServerSettingsSchema = z.object({
  url: z.string().url(),
  directory: z.string().min(1),
  host: z.string().min(1).optional(),
  runtime: z.enum(["v1", "v2"]).default("v2"),
});

export type OpenCodeServerSettings = z.infer<typeof OpenCodeServerSettingsSchema>;

/** The workspace settings' `integrations.opencode`: the servers sessions may live on and start on, and how to reach each. */
const OpenCodeSettingsSchema = z
  .object({
    servers: z.array(z.string().trim().min(1)).default([]).transform((servers) => [...new Set(servers)]),
    connections: z.record(z.string(), OpenCodeServerSettingsSchema).default({}),
    unread: z.boolean().default(true),
  })
  .passthrough();

export function parseOpenCodeSettings(settings: Record<string, unknown>) {
  return OpenCodeSettingsSchema.parse(settings);
}

/** The service that runs on `host`, as `hostname` reports it, when the settings name one. */
export function serviceOnHost(connections: Record<string, OpenCodeServerSettings>, host: string): string | undefined {
  const local = host.replace(/\.local$/, "").toLowerCase();
  return Object.entries(connections).find(([, connection]) => connection.host?.toLowerCase() === local)?.[0];
}
