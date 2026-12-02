import { randomUUID } from "node:crypto";
import { readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { Command } from "commander";
import { OriTodoReviewSchema } from "../src/server/contracts";
import { parseDirectoryMetadata, serializeDirectoryMetadata } from "../src/server/directory-metadata";
import { parseOriDocument } from "../src/server/frontmatter";

export async function migrateTodoReview(root: string, apply = false) {
  const report: Array<{ path: string; ask: string }> = [];
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    if (!directory) break;
    const entries = await readdir(directory, { withFileTypes: true });
    if (directory !== root && entries.some((entry) => entry.name === ".git")) continue;
    for (const entry of entries) {
      if (!entry.isDirectory() || ["node_modules", ".git", ".e2e", "test-results"].includes(entry.name) ||
        (directory.endsWith("/.ori") && ["cache", "trash"].includes(entry.name))) continue;
      pending.push(join(directory, entry.name));
    }
    if (!entries.some((entry) => entry.name === ".ori.json" && entry.isFile())) continue;
    const path = join(directory, ".ori.json");
    const original = await readFile(path, "utf8");
    const metadata = parseDirectoryMetadata(original, path);
    if (metadata.type !== "todo" || typeof metadata.status !== "string" || metadata.status.trim().toLowerCase() !== "review") continue;
    let ask = "Review";
    if (metadata.review !== undefined && metadata.review !== null) {
      ask = OriTodoReviewSchema.parse(metadata.review).ask;
    } else {
      const logs = await readdir(join(directory, "log")).catch((error) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
        throw error;
      });
      for (const name of logs.filter((name) => name.endsWith(".md") && !/^(session|assignee)-migration-/.test(name)).sort().reverse()) {
        const document = parseOriDocument(await readFile(join(directory, "log", name), "utf8"));
        const summary = document.frontmatter.summary;
        if (typeof summary !== "string" || !summary.trim() || ["Assigned agent", "Cleared assignee"].includes(summary.trim())) continue;
        ask = summary.trim().replace(/\s+/g, " ");
        break;
      }
      metadata.review = { ask };
    }
    metadata.status = "ready";
    if (apply) {
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, serializeDirectoryMetadata(metadata), { flag: "wx" });
        if (await readFile(path, "utf8") !== original) throw new Error(`Metadata changed during migration: ${path}`);
        await rename(temporary, path);
      } finally {
        await unlink(temporary).catch((error) => {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        });
      }
    }
    report.push({ path: relative(root, directory), ask });
  }
  return report;
}

if (import.meta.main) {
  const options = new Command()
    .requiredOption("--root <path>", "Ori workspace root")
    .option("--apply", "Apply the migration; otherwise report planned changes", false)
    .parse()
    .opts<{ root: string; apply: boolean }>();
  const root = resolve(options.root);
  const report = await migrateTodoReview(root, options.apply);
  console.log(JSON.stringify({ root, apply: options.apply, count: report.length, report }, null, 2));
}
