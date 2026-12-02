import { resolve } from "node:path";
import { Command } from "commander";
import { createEmbeddedOriClient, disposeOriClient } from "../src/sdk/embedded";
import { parseLinkFile } from "../src/server/link";
import { recordField } from "../src/server/todo-metadata";

export async function migrateSessionUris(root: string, apply = false, todoPath = "todo") {
  const reader = createEmbeddedOriClient(root);
  const client = apply ? reader : null;
  const report: Array<{ path: string; assignee?: string; reviewUrl?: string }> = [];
  try {
    const { items } = await reader.ori.query.evaluate({ expression: "type:todo" });
    for (const item of items) {
      if (todoPath && item.path !== todoPath && !item.path.startsWith(`${todoPath}/`)) continue;
      if (item.entryKind !== "directory" || item.targetPath) continue;
      const metadata = item.frontmatter;
      const assignee = canonicalSessionUri(metadata.assignee);
      const review = recordField(metadata.review);
      const reviewUrl = canonicalSessionUri(review?.url);
      if (!assignee && !reviewUrl) continue;
      if (client) {
        await client.ori.todo.update({ path: item.path, patch: {
          ...(assignee ? { assignee } : {}),
          ...(reviewUrl ? { review: { ask: String(review?.ask ?? ""), url: reviewUrl } } : {}),
        } });
      }
      report.push({ path: item.path, ...(assignee ? { assignee } : {}), ...(reviewUrl ? { reviewUrl } : {}) });
    }
  } finally {
    await disposeOriClient(reader);
  }
  return report;
}

function canonicalSessionUri(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("opencode-session://")) return null;
  const parsed = parseLinkFile(value);
  return parsed?.target?.kind === "opencode-session" ? parsed.uri : null;
}

if (import.meta.main) {
  const options = new Command()
    .requiredOption("--root <path>", "Ori workspace root")
    .option("--todo-path <path>", "Root-relative todo subtree", "todo")
    .option("--apply", "Apply through Ori; otherwise report planned changes", false)
    .parse()
    .opts<{ root: string; todoPath: string; apply: boolean }>();
  const root = resolve(options.root);
  const report = await migrateSessionUris(root, options.apply, options.todoPath);
  console.log(JSON.stringify({ root, apply: options.apply, todos: report.length,
    assignees: report.filter((entry) => entry.assignee).length,
    reviewLinks: report.filter((entry) => entry.reviewUrl).length, report }, null, 2));
}
