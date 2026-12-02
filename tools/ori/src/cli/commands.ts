import { readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { Command } from "commander";
import fuzzysort from "fuzzysort";
import type { OriClient, OriDatabaseSqlData, OriDatabaseSqlResponse } from "../sdk/client";
import { invokeOriOperation, oriErrorMessage } from "../sdk/operation";
import { ORI_OPERATIONS } from "../sdk/operations.gen";
import { disposeOriClient } from "../sdk/embedded";
import { initOriWorkspace, resolveWorkspaceRoot } from "../sdk/workspace";
import { runCheck } from "../check/command";
import { actingClock, displayTitle, type OriItem } from "../client/types";
import { parseDirectoryText } from "../shared/directory";
import { linkTargetName } from "../shared/remote-file";
import { getStatusCategory, readSchedule, scheduleState, todayLocalDate } from "../shared/todo";
import { COMMAND_USAGE_LOG, parseCommandUsage, summarizeCommandUsage, type CommandUsageGroup } from "../shared/command-usage";

export type ConnectOriClient = (root: string) => Promise<OriClient>;

export function addIndexCommands(program: Command, connectOriClient: ConnectOriClient): void {
  const index = program.command("index").description("Manage the Ori index");
  for (const [operation, description] of [
    ["status", "Show persisted index status"],
    ["refresh", "Incrementally refresh the persisted index"],
    ["rebuild", "Rebuild the persisted index from scratch"],
  ] as const) {
    index.command(operation).description(description).action(async () => {
      const client = await connectOriClient(await resolveWorkspaceRoot());
      try {
        process.stdout.write(`${JSON.stringify(await client.ori.index[operation]({ throwOnError: true }), null, 2)}\n`);
      } finally {
        await disposeOriClient(client);
      }
    });
  }
}

export function addInitCommand(program: Command): void {
  program
    .command("init")
    .description("Initialize a local Ori workspace")
    .argument("[directory]", "directory to initialize", ".")
    .action(async (directory: string) => {
      const result = await initOriWorkspace({ path: directory });
      process.stdout.write(`${result.created ? "Initialized" : "Already initialized"} Ori workspace at ${result.path}\n`);
    });
}

export function addCheckCommand(program: Command): void {
  program
    .command("check")
    .description("Validate Ori data and detect likely mistakes since an explicit Git base (exit 1: problems, 2: not checked)")
    .argument("[workspace]", "workspace directory, defaults to the current workspace")
    .option("--base <ref>", "explicit baseline commit or Git ref")
    .option("--json", "print the result as JSON")
    .action(async (workspace: string | undefined, options: { base?: string; json?: boolean }) => withCliErrors(async () => {
      const root = resolve(workspace ?? await resolveWorkspaceRoot());
      process.exitCode = await runCheck(root, options);
    }));
}

const USAGE_FIELDS: CommandUsageGroup[] = ["command", "surface", "submenu", "target", "client"];

export function addUsageCommand(program: Command): void {
  program
    .command("usage")
    .description("Count the commands run on this machine in this workspace, by command and surface")
    .argument("[workspace]", "workspace directory, defaults to the current workspace")
    .option("--days <n>", "only the last n days", "30")
    .option("--by <fields>", `comma-separated fields to group by: ${USAGE_FIELDS.join(", ")}`, "command,surface,submenu,target")
    .option("--json", "print the totals as JSON")
    .action(async (workspace: string | undefined, options: { days: string; by: string; json?: boolean }) => withCliErrors(async () => {
      const root = resolve(workspace ?? await resolveWorkspaceRoot());
      const days = Number(options.days);
      if (!Number.isFinite(days) || days <= 0) throw new Error(`Expected a positive number of days; actual ${options.days}`);
      const by = options.by.split(",").map((field) => field.trim()).filter(Boolean);
      const unknown = by.find((field) => !USAGE_FIELDS.includes(field as CommandUsageGroup));
      if (unknown || by.length === 0) throw new Error(`Expected fields from ${USAGE_FIELDS.join(", ")}; actual ${options.by}`);
      const text = await readFile(resolve(root, COMMAND_USAGE_LOG), "utf8").catch(() => "");
      const rows = summarizeCommandUsage(parseCommandUsage(text, new Date(Date.now() - days * 86_400_000)), by as CommandUsageGroup[]);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(rows.map((row) => ({ ...row.key, count: row.count })), null, 2)}\n`);
        return;
      }
      if (rows.length === 0) {
        process.stdout.write(`No commands recorded in the last ${days} days\n`);
        return;
      }
      const table = [["count", ...by], ...rows.map((row) => [String(row.count), ...by.map((field) => row.key[field as CommandUsageGroup] || "-")])];
      const widths = table[0]!.map((_, column) => Math.max(...table.map((cells) => cells[column]!.length)));
      for (const cells of table) process.stdout.write(`${cells.map((cell, column) => column === 0 ? cell.padStart(widths[0]!) : cell.padEnd(widths[column]!)).join("  ").trimEnd()}\n`);
    }));
}

export function addDocumentCommands(program: Command, connectOriClient: ConnectOriClient): void {
  program.command("migrate")
    .description("Preview workspace migrations (use --apply to run)")
    .argument("[workspace]", "workspace directory, defaults to the current workspace")
    .option("--dry-run", "report changes without writing")
    .option("--apply", "apply pending migrations")
    .option("--include-held", "include steps held back during a rollout")
    .action(async (workspace: string | undefined, options: { apply?: boolean; dryRun?: boolean; includeHeld?: boolean }) => withCliErrors(async () => {
      const root = await realpath(workspace ?? await resolveWorkspaceRoot());
      const client = await connectOriClient(root);
      try {
        const includeHeld = Boolean(options.includeHeld);
        const preview = await client.ori.migrations.preview({ includeHeld });
        for (const step of preview.pending) process.stdout.write(`${step.version}. ${step.name}: ${step.description} (${step.affected} affected)\n`);
        const result = await client.ori.migrations.run({ apply: Boolean(options.apply && !options.dryRun), includeHeld });
        process.stdout.write(`${result.dryRun ? "Would change" : "Changed"} ${result.changed} records; schema ${result.status.schemaVersion}/${result.status.currentVersion}\n`);
      } finally { await disposeOriClient(client); }
    }));
  const read = program
    .command("read")
    .description("Write an editable document representation to stdout")
    .argument("[path]", "item path relative to the current directory");
  read.action(async (path: string | undefined) => {
    await withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(path);
      const client = await connectOriClient(root);
      try {
        const result = await client.ori.document.read({ path: itemPath });
        process.stdout.write(result.content);
      } finally {
        await disposeOriClient(client);
      }
    });
  });

  const write = program
    .command("write")
    .description("Replace a document from stdin")
    .argument("[path]", "item path relative to the current directory");
  write.action(async (path: string | undefined) => {
    await withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(path);
      const content = await readStdin();
      const client = await connectOriClient(root);
      try {
        await client.ori.document.write({ path: itemPath, content });
      } finally {
        await disposeOriClient(client);
      }
    });
  });

  const add = program
    .command("add")
    .description("Add local files to a folder: editable text becomes a file, a SQLite database goes to Ori's database home, anything else goes to Dropbox, and the folder gets a link file for the last two")
    .argument("<files...>", "local files to add")
    .requiredOption("--to <folder>", "folder to add them to, relative to the current directory");
  add.action(async (files: string[], options: { to: string }) => {
    await withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(options.to);
      const client = await connectOriClient(root);
      try {
        for (const file of files) {
          // The generated client drops a Blob body as empty, so the bytes go as a Buffer.
          const item = await client.ori.fs.add({ parentPath: itemPath, name: basename(file), body: await readFile(file) });
          process.stdout.write(`${item.path}\n`);
        }
      } finally {
        await disposeOriClient(client);
      }
    });
  });

  program
    .command("new-db")
    .description("Create an empty SQLite database in Ori's database home and a link file for it in a folder")
    .argument("<name>", "database file name, such as plans.db")
    .requiredOption("--to <folder>", "folder to create it in, relative to the current directory")
    .action(async (name: string, options: { to: string }) => withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(options.to);
      const client = await connectOriClient(root);
      try {
        process.stdout.write(`${(await client.ori.database.create({ parentPath: itemPath, name })).path}\n`);
      } finally {
        await disposeOriClient(client);
      }
    }));

  program
    .command("link")
    .description("Create a link file in a folder for something that lives elsewhere: sqlite://<host>/<path>, dropbox:/<path>, or a URL")
    .argument("<uri>", "what to link to")
    .requiredOption("--to <folder>", "folder to create the link in, relative to the current directory")
    .option("--name <name>", "name the link shows under, by default the last part of the target's path")
    .action(async (uri: string, options: { to: string; name?: string }) => withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(options.to);
      const client = await connectOriClient(root);
      try {
        const title = options.name ?? linkTargetName(uri);
        process.stdout.write(`${(await client.ori.link.clip({ parentPath: itemPath, url: uri, ...(title ? { title } : {}) })).path}\n`);
      } finally {
        await disposeOriClient(client);
      }
    }));

  program
    .command("sql")
    .description("Run SQL on a database linked in Ori, reading or writing; writes are not Undo steps")
    .argument("<path>", "link file of the database, relative to the current directory")
    .argument("[sql]", "the SQL; read from stdin when omitted")
    .option("--param <value>", "value for the next ? in the SQL, read as JSON when it parses (5, null, \"5\") and as text otherwise; repeatable", (value: string, previous: string[] = []) => [...previous, value])
    .option("--params <json>", "all parameter values as a JSON array")
    .option("--json", "print the result as JSON")
    .addHelpText("after", "\nExamples:\n  ori sql notes/plans.db 'select * from plans where id > ?' --param 3\n  ori sql notes/plans.db 'create table plans(id integer primary key, title text)'\n  ori sql notes/plans.db < schema.sql\n")
    .action(async (path: string, sql: string | undefined, options: { param?: string[]; params?: string; json?: boolean }) => withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(path);
      const text = sql ?? await readStdin();
      if (!text.trim()) throw new Error("Provide SQL as an argument or on stdin.");
      const params = options.params !== undefined ? parseParams(options.params) : options.param?.map(parseParam);
      const client = await connectOriClient(root);
      try {
        const result = await client.ori.database.sql({ path: itemPath, sql: text, ...(params ? { params } : {}) });
        process.stdout.write(options.json ? `${JSON.stringify(result, null, 2)}\n` : sqlResultText(result));
      } finally {
        await disposeOriClient(client);
      }
    }));

  const local = program
    .command("local")
    .description("Print a local path holding an item's real bytes: its own path for an ordinary file, a downloaded copy for a link to a Dropbox file, the live file for a link to a database on this machine")
    .argument("<path>", "file path relative to the current directory");
  local.action(async (path: string) => {
    await withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(path);
      const client = await connectOriClient(root);
      try {
        process.stdout.write(`${(await client.ori.fs.local({ path: itemPath })).localPath}\n`);
      } finally {
        await disposeOriClient(client);
      }
    });
  });

  const ls = program
    .command("ls")
    .description("List a directory's children and, for a saved query, its results, in order with their paths")
    .argument("[path]", "item path relative to the current directory")
    .option("-a, --all", "include hidden and filtered entries, marked")
    .option("-l, --long", "add todo fields: status, schedule, reminder, blocked, assignee")
    .option("--json", "print the rows as JSON");
  ls.action(async (path: string | undefined, options: { all?: boolean; long?: boolean; json?: boolean }) => {
    await withCliErrors(async () => {
      const { root, itemPath } = await resolveCliPath(path);
      process.stdout.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EPIPE") process.exit(0);
      });
      const client = await connectOriClient(root);
      try {
        const rows = await listRows(client, itemPath, true);
        if (options.json) {
          process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
          return;
        }
        const shown = rows.filter((row) => options.all || !row.hidden && !row.filtered);
        const width = Math.min(40, Math.max(0, ...shown.map((row) => row.label.length)));
        for (const row of shown) {
          const marks = [row.hidden ? "hidden" : "", row.filtered ? "filtered" : ""].filter(Boolean);
          const fields = options.long ? Object.entries(row.fields).map(([key, value]) => `${key}=${value}`) : [];
          const path = row.target ? `${row.path} -> ${row.target}` : row.path;
          process.stdout.write(`${[row.label.padEnd(width), path, ...marks.map((mark) => `(${mark})`), ...fields].join("  ").trimEnd()}\n`);
        }
        const hidden = rows.filter((row) => row.hidden).length;
        const folded = rows.filter((row) => row.filtered && !row.hidden).length;
        const omitted = [folded ? `${folded} filtered` : "", hidden ? `${hidden} hidden` : ""].filter(Boolean).join(", ");
        if (!options.all && omitted) process.stdout.write(`${omitted} (ls --all shows them)\n`);
        else if (!shown.length) process.stdout.write("Empty\n");
      } finally {
        await disposeOriClient(client);
      }
    });
  });

  const display = program
    .command("display")
    .description("Set how entries show in Document: as their content or as files")
    .argument("<mode>", "content or file")
    .argument("<paths...>", "entry paths relative to the current directory")
    .option("--default", "set each path's directory default for its Markdown files instead");
  display.action(async (mode: string, paths: string[], options: { default?: boolean }) => {
    await withCliErrors(async () => {
      if (mode !== "content" && mode !== "file") throw new Error(`Expected content or file; actual ${mode}`);
      const resolved = await Promise.all(paths.map((path) => resolveCliPath(path)));
      const client = await connectOriClient(resolved[0]!.root);
      try {
        if (options.default) for (const { itemPath } of resolved) await client.ori.display.setDefault({ path: itemPath, display: mode });
        else await client.ori.display.set({ paths: resolved.map(({ itemPath }) => itemPath), display: mode });
      } finally {
        await disposeOriClient(client);
      }
    });
  });

  const api = program
    .command("api")
    .description("Invoke an operation on the generated Ori SDK")
    .argument("[operation]", "dot-separated generated SDK operation")
    .argument("[request]", "JSON request object, or - to read JSON from stdin")
    .option("--list", "list generated operations and summaries")
    .addHelpText(
      "after",
      "\nExamples:\n  ori api document.read '{\"path\":\"views/today\"}'\n  ori api document.write - < request.json\n",
    );
  api.action(async (
    operationPath: string | undefined,
    requestText: string | undefined,
    options: { list?: boolean },
  ) => {
    if (options.list || operationPath === undefined) {
      printOperations();
      return;
    }
    await withCliErrors(async () => {
      const operation = findOperation(operationPath);
      const inputText = requestText === "-"
        ? await readStdin()
        : requestText;
      if (inputText === undefined) {
        throw new Error("Provide a JSON request object or use '-' to read one from stdin.");
      }
      const request = parseRequestObject(inputText);
      const root = await realpath(await resolveWorkspaceRoot());
      const client = await connectOriClient(root);
      try {
        const result = await invokeOriOperation(client, operation.operationId, request);
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      } finally {
        await disposeOriClient(client);
      }
    });
  });
}

export function resolveCliItemPath(
  path: string | undefined,
  root: string,
  workingDirectory = process.cwd(),
): string {
  const input = path ?? ".";
  if (input.includes("\\") || input.includes("\0")) {
    throw new Error(`Invalid CLI item path: ${input}`);
  }
  const absolutePath = resolve(workingDirectory, input);
  const itemPath = relative(root, absolutePath);
  if (
    itemPath === ".." ||
    itemPath.startsWith(`..${sep}`) ||
    isAbsolute(itemPath)
  ) {
    throw new Error(`Path is outside the Ori workspace: ${input}`);
  }
  return itemPath.split(sep).join("/");
}

async function resolveCliPath(path: string | undefined): Promise<{
  root: string;
  itemPath: string;
}> {
  const root = await realpath(await resolveWorkspaceRoot());
  let workingDirectory: string;
  try {
    workingDirectory = await realpath(process.cwd());
  } catch {
    workingDirectory = process.cwd();
  }
  return {
    root,
    itemPath: resolveCliItemPath(path, root, workingDirectory),
  };
}

function findOperation(path: string) {
  const canonicalPath = path.startsWith("ori.") ? path.slice("ori.".length) : path;
  const operation = ORI_OPERATIONS.find((candidate) => candidate.path === canonicalPath);
  if (operation) return operation;
  const nearest = fuzzysort
    .go(canonicalPath, ORI_OPERATIONS, { key: "path", limit: 3 })
    .map((result) => result.obj.path);
  const suggestion = nearest.length ? ` Nearby operations: ${nearest.join(", ")}.` : "";
  throw new Error(`Unknown Ori API operation: ${path}.${suggestion}`);
}

function parseRequestObject(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error("Request is not valid JSON.", { cause: error });
  }
  if (!isRecord(value)) {
    throw new Error("API request JSON must be an object.");
  }
  return value;
}

function printOperations(): void {
  for (const operation of ORI_OPERATIONS) {
    process.stdout.write(`${operation.path}\t${operation.summary}\n`);
  }
}

async function withCliErrors(operation: () => Promise<void>): Promise<void> {
  try {
    await operation();
  } catch (error) {
    process.stderr.write(`ori: ${oriErrorMessage(error)}\n`);
    process.exitCode = 1;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ListRow = { label: string; path: string; target?: string; hidden: boolean; filtered: boolean; fields: Record<string, string> };

/** Rows in Ori's display order; a query interleaves its own entries with its results. */
async function listRows(client: OriClient, path: string, includeHidden: boolean): Promise<ListRow[]> {
  const clock = actingClock();
  const listing = await client.ori.list({ path, includeHidden, ...clock });
  const hidden = new Set(listing.hiddenPaths);
  const filtered = new Set(listing.filteredPaths);
  return listing.entries.flatMap((entry) => {
    const row = listRow(entry);
    return row ? [{ ...row, hidden: hidden.has(entry.path), filtered: filtered.has(entry.path) }] : [];
  });
}

function listRow(entry: OriItem & { rawText?: string | null; target?: OriItem | null }): Omit<ListRow, "hidden" | "filtered"> | null {
  if (entry.rawText !== null && entry.rawText !== undefined) {
    if (!entry.rawText.trim()) return null;
    const presentation = parseDirectoryText(entry.rawText);
    const label = presentation.kind === "heading" ? `${"#".repeat(presentation.level)} ${presentation.text}` : entry.rawText.split("\n")[0]! + (entry.rawText.includes("\n") ? " …" : "");
    return { label, path: entry.path, fields: {} };
  }
  const shown = entry.target ?? entry;
  const title = displayTitle(shown);
  const status = typeof shown.frontmatter.status === "string" ? shown.frontmatter.status : "ready";
  const category = getStatusCategory(status);
  const label = shown.type === "todo" ? `${category === "done" ? "[x]" : category === "closed" ? "[-]" : "[ ]"} ${title}`
    : shown.entryKind === "directory" ? `${title}/`
    : title;
  return { label, path: entry.path, ...(entry.target || entry.targetPath ? { target: entry.target?.path ?? entry.targetPath ?? undefined } : {}), fields: shown.type === "todo" ? todoFields(shown) : {} };
}

function todoFields(item: OriItem): Record<string, string> {
  const fields: Record<string, string> = {};
  const value = (record: unknown, key: string) => typeof record === "object" && record !== null && typeof Reflect.get(record, key) === "string" ? String(Reflect.get(record, key)) : undefined;
  if (typeof item.frontmatter.status === "string") fields.status = item.frontmatter.status;
  const schedule = [scheduleState(readSchedule(item.frontmatter.schedule), todayLocalDate()).label, value(item.frontmatter.schedule, "repeat")].filter(Boolean).join(" ");
  if (schedule) fields.schedule = schedule;
  const reminder = value(item.frontmatter.reminder, "at");
  if (reminder) fields.reminder = reminder;
  const blocked = value(item.frontmatter.blocked, "reason") ?? value(item.frontmatter.blocked, "by");
  if (blocked) fields.blocked = blocked;
  if (item.assignee) fields.assignee = item.assignee.uri;
  return fields;
}

type SqlParams = NonNullable<OriDatabaseSqlData["body"]["params"]>;

function parseParam(text: string): SqlParams[number] {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  } catch {}
  return text;
}

function parseParams(text: string): SqlParams {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error("--params is not valid JSON.", { cause: error });
  }
  if (!Array.isArray(value)) throw new Error("--params must be a JSON array.");
  return value.map((item) => parseParam(JSON.stringify(item)));
}

const CELL_WIDTH = 60;

/** A result as a padded table with a count line, or just the count line when the statement returned no columns. */
function sqlResultText(result: OriDatabaseSqlResponse): string {
  const note = result.truncated ? `${result.rows.length} rows shown; more were left out` : `${result.rows.length} ${result.rows.length === 1 ? "row" : "rows"}`;
  if (result.columns.length === 0) return `${result.changes} ${result.changes === 1 ? "row" : "rows"} changed${result.lastInsertRowid ? `, last inserted rowid ${result.lastInsertRowid}` : ""}\n`;
  const cell = (value: string | number | null | { $blob: number }) => {
    const text = value === null ? "NULL" : typeof value === "object" ? `<blob ${value.$blob} bytes>` : String(value).replace(/\s+/g, " ");
    return text.length > CELL_WIDTH ? `${text.slice(0, CELL_WIDTH - 1)}…` : text;
  };
  const table = [result.columns, ...result.rows.map((row) => row.map(cell))];
  const widths = result.columns.map((_, column) => Math.max(...table.map((cells) => cells[column]!.length)));
  const lines = table.map((cells) => cells.map((text, column) => text.padEnd(widths[column]!)).join("  ").trimEnd());
  const extra = result.changes ? `, ${result.changes} changed` : "";
  return `${[lines[0], widths.map((width) => "-".repeat(width)).join("  "), ...lines.slice(1)].join("\n")}\n(${note}${extra})\n`;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
