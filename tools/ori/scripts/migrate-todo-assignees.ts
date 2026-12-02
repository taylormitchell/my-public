#!/usr/bin/env bun

import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { Command } from "commander";
import { parseDirectoryMetadata, serializeDirectoryMetadata } from "../src/server/directory-metadata";
import { serializeOriDocument } from "../src/server/frontmatter";
import { parseLinkFile } from "../src/server/link";

export async function migrateTodoAssignees(root: string, apply = false, choices: string[] = []) {
  const selected = new Map(choices.map((choice) => {
    const separator = choice.indexOf("=");
    if (separator < 1) throw new Error(`Expected --choose todo/path=URI: ${choice}`);
    const uri = choice.slice(separator + 1);
    return [choice.slice(0, separator), parseLinkFile(uri)?.uri ?? uri];
  }));
  const report: Array<{ path: string; outcome: string; assignee?: string | null; links?: number; candidates?: string[] }> = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
      throw error;
    });
    if (directory !== root && entries.some((entry) => entry.name === ".git")) continue;
    for (const entry of entries) {
      if (!entry.isDirectory() || ["node_modules", ".git"].includes(entry.name) ||
        (directory.endsWith("/.ori") && ["cache", "trash"].includes(entry.name))) continue;
      pending.push(join(directory, entry.name));
    }
    if (!entries.some((entry) => entry.name === ".ori.json" && entry.isFile())) continue;
    const metadataPath = join(directory, ".ori.json");
    const original = await readFile(metadataPath, "utf8");
    const metadata = parseDirectoryMetadata(original, metadataPath);
    const path = relative(root, directory).split("\\").join("/");
    if (metadata.type === "query" && typeof metadata.query === "string") {
      const query = metadata.query.replace(/(^|\s)(-?)session:(true|false)(?=\s|$)/g, "$1$2assigned:$3");
      if (query !== metadata.query) {
        metadata.query = query;
        if (apply) await replaceMetadata(metadataPath, original, serializeDirectoryMetadata(metadata));
        report.push({ path, outcome: "query updated" });
      }
      continue;
    }
    if (metadata.type !== "todo") continue;
    const links: Array<{ path: string; uri: string; current: boolean; createdAt: string }> = [];
    for (const kind of ["current", "history"]) {
      const source = join(directory, "sessions", kind);
      const names = await readdir(source).catch((error) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
        throw error;
      });
      for (const name of names.sort()) {
        if (!name.endsWith(".link")) continue;
        const linkPath = join(source, name);
        const parsed = parseLinkFile(await readFile(linkPath, "utf8"));
        if (parsed?.target?.kind !== "opencode-session") throw new Error(`Invalid session link: ${linkPath}`);
        links.push({ path: linkPath, uri: parsed.uri, current: kind === "current", createdAt: (await lstat(linkPath)).mtime.toISOString() });
      }
    }
    const existing = typeof metadata.assignee === "string" ? parseLinkFile(metadata.assignee)?.uri ?? null : null;
    const candidates = [...new Set([...links.filter((link) => link.current).map((link) => link.uri), ...(existing ? [existing] : [])])];
    if (candidates.length > 1 && !selected.has(path)) {
      report.push({ path, outcome: "choose assignee", candidates });
      continue;
    }
    const chosen = selected.get(path) ?? candidates[0] ?? null;
    if (chosen && !candidates.includes(chosen)) throw new Error(`Chosen assignee is not a current session for ${path}: ${chosen}`);
    const terminal = ["done", "closed", "completed"].includes(String(metadata.status).toLowerCase());
    const assignee = terminal ? null : chosen;
    const oldAgent = typeof metadata.assignee === "string" && !existing ? metadata.assignee : null;
    if (links.length === 0 && !oldAgent && metadata.assignee === (assignee ?? undefined) &&
      !entries.some((entry) => entry.name === "sessions" && entry.isDirectory())) continue;
    if (assignee) metadata.assignee = assignee;
    else delete metadata.assignee;
    if (Array.isArray(metadata.order)) metadata.order = metadata.order.filter((name) => name !== "sessions");
    report.push({ path, outcome: apply ? "migrated" : "would migrate", assignee, links: links.length });
    if (!apply) continue;
    await mkdir(join(directory, "log"), { recursive: true });
    for (const link of links) {
      const source = relative(directory, link.path);
      const hash = createHash("sha256").update(`${source}\n${link.uri}`).digest("hex").slice(0, 16);
      const log = serializeOriDocument({ createdAt: link.createdAt, summary: link.current ? "Migrated agent assignment" : "Migrated previous agent" },
        `${link.current ? "Previously assigned to" : "Previous agent"} ${link.uri}\n\nMigrated from ${source}.`);
      await installMigrationLog(join(directory, "log", `session-migration-${hash}.md`), log);
    }
    if (oldAgent) {
      const hash = createHash("sha256").update(oldAgent).digest("hex").slice(0, 16);
      await installMigrationLog(join(directory, "log", `assignee-migration-${hash}.md`), serializeOriDocument({ summary: "Removed dispatcher configuration" },
        `Removed the former named-agent assignee: ${oldAgent}.`));
    }
    await replaceMetadata(metadataPath, original, serializeDirectoryMetadata(metadata));
    for (const link of links) {
      if (parseLinkFile(await readFile(link.path, "utf8"))?.uri !== link.uri) throw new Error(`Session link changed during migration: ${link.path}`);
      await unlink(link.path);
    }
    await unlink(join(directory, "sessions", "current", ".reservation.json")).catch((error) => {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    });
    for (const suffix of ["sessions/current", "sessions/history", "sessions"]) {
      const obsoleteDirectory = join(directory, suffix);
      const remaining = await readdir(obsoleteDirectory).catch((error) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
        throw error;
      });
      if (remaining.length === 1 && remaining[0] === ".ori.json") {
        const orderPath = join(obsoleteDirectory, ".ori.json");
        const order = parseDirectoryMetadata(await readFile(orderPath, "utf8"), orderPath);
        if (Object.keys(order).every((key) => key === "order")) await unlink(orderPath);
      }
      await rmdir(obsoleteDirectory).catch((error) => {
        if (!(error instanceof Error && "code" in error && ["ENOENT", "ENOTEMPTY"].includes(String(error.code)))) throw error;
      });
    }
  }
  return report;
}

async function replaceMetadata(path: string, original: string, content: string) {
  if (await readFile(path, "utf8") !== original) throw new Error(`Metadata changed during migration: ${path}`);
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch((error) => {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    });
  }
}

async function installMigrationLog(path: string, content: string) {
  try {
    await writeFile(path, content, { flag: "wx" });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    if (await readFile(path, "utf8") !== content) throw new Error(`Migration log already exists with different contents: ${path}`);
  }
}

if (import.meta.main) {
  const options = new Command()
    .requiredOption("--root <path>", "Ori workspace root")
    .option("--apply", "Apply the migration; otherwise report planned changes", false)
    .option("--choose <path=URI...>", "Choose an assignee for todos with multiple current sessions", [])
    .parse()
    .opts<{ root: string; apply: boolean; choose: string[] }>();
  const root = resolve(options.root);
  const report = await migrateTodoAssignees(root, options.apply, options.choose);
  console.log(JSON.stringify({ root, apply: options.apply, report }, null, 2));
  if (report.some((entry) => entry.outcome === "choose assignee")) process.exitCode = 1;
}
