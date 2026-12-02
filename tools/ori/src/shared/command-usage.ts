/** The device-local log of commands run, relative to the workspace root: one JSON line per command, surface, and target per minute. */
export const COMMAND_USAGE_LOG = ".ori/cache/commands.log";

export type CommandUsageLine = {
  at: string;
  host: string;
  client: "tui" | "web";
  command: string;
  surface: string;
  submenu?: string;
  target?: string;
  count: number;
};

export type CommandUsageGroup = "command" | "surface" | "target" | "submenu" | "client";

export type CommandUsageRow = { key: Partial<Record<CommandUsageGroup, string>>; count: number };

/** Parses the log's lines, skipping any that are malformed or older than `since`. */
export function parseCommandUsage(text: string, since?: Date): CommandUsageLine[] {
  const after = since?.getTime() ?? -Infinity;
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const value: unknown = JSON.parse(line);
      if (typeof value !== "object" || value === null) return [];
      const entry = value as CommandUsageLine;
      if (typeof entry.command !== "string" || typeof entry.surface !== "string" || typeof entry.count !== "number") return [];
      const at = Date.parse(entry.at);
      return Number.isFinite(at) && at >= after ? [entry] : [];
    } catch {
      return [];
    }
  });
}

/** Totals by the given fields, largest first. */
export function summarizeCommandUsage(lines: CommandUsageLine[], by: CommandUsageGroup[]): CommandUsageRow[] {
  const totals = new Map<string, CommandUsageRow>();
  for (const line of lines) {
    const key = Object.fromEntries(by.map((field) => [field, line[field] ?? ""]));
    const id = JSON.stringify(key);
    const row = totals.get(id) ?? { key, count: 0 };
    row.count += line.count;
    totals.set(id, row);
  }
  return [...totals.values()].sort((left, right) => right.count - left.count || JSON.stringify(left.key).localeCompare(JSON.stringify(right.key)));
}
