import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { writeWorkspaceJson } from "./workspace-state";
import type { WorkspaceMigration } from "./migrations";

const Metadata = z.object({ type: z.unknown().optional(), schedule: z.unknown().optional() }).passthrough();

function upgradeLegacySchedule(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const stored = Object.fromEntries(Object.entries(value));
  if (typeof stored.date !== "string") return value;
  const { date, ...rest } = stored;
  return { ...rest, from: rest.from ?? date, by: rest.by ?? date };
}

export const fromBySchedules: WorkspaceMigration = {
  name: "From/by schedules",
  description: "Replace each todo's Date with matching From and By dates",
  async run(root, apply) {
    let changed = 0;
    async function visit(path: string): Promise<void> {
      const entries = await readdir(join(root, path), { withFileTypes: true });
      if (path && entries.some((entry) => entry.name === ".git")) return;
      for (const entry of entries) {
        const relative = path ? `${path}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if ([".git", "node_modules"].includes(entry.name) || relative === ".ori/cache") continue;
          await visit(relative);
        } else if (entry.isFile() && entry.name === ".ori.json") {
          const metadata = Metadata.parse(JSON.parse(await readFile(join(root, relative), "utf8")));
          if (metadata.type !== "todo") continue;
          const schedule = upgradeLegacySchedule(metadata.schedule);
          if (schedule === metadata.schedule) continue;
          changed++;
          if (apply) await writeWorkspaceJson(root, relative, { ...metadata, schedule });
        }
      }
    }
    await visit("");
    return changed;
  },
};
