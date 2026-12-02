import { lstat, readFile, readdir, readlink, stat } from "node:fs/promises";
import { isAbsolute, join, posix, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseDirectoryMetadata, typedDirectoryMetadata, type DirectoryMetadata } from "../server/directory-metadata";
import { commentCreatedAt } from "../server/comment-document";
import { COMMENT_FOLDERS, commentDirectoryPath, isCommentPath, isCurrentFormatCommentPath, isDirectoryMetadataPath, metadataDirectoryPath } from "../shared/storage-paths";
import { parseOriDocument } from "../server/frontmatter";
import { loadWorkspaceIgnorePolicy } from "../server/ignore-policy";
import { parseHeadingLinkReference, parseMarkdownReferences, referenceSourceFormat } from "../server/references";
import { normalizeIdentity, normalizeTodoBlocked, normalizeTodoEvents, normalizeTodoReminder, normalizeTodoReview, normalizeTodoSchedule, recordField } from "../server/todo-metadata";
import { hasQuerySource } from "../shared/directory";
import { parseDirectoryDisplay, withDirectoryDisplay } from "../shared/item-display";
import { isTimezoneAwareIsoDatetime } from "../shared/reminder";
import { isTodoTerminalStatus, readSchedule, TODO_STATUS_VALUES } from "../shared/todo";
import { changesSince, git, isGitWorkTree, listGitFiles, readAt, resolveCommit, treeAt } from "./git";

type Severity = "error" | "warning";

export const CHECK_DIAGNOSTICS = {
  "metadata-invalid": { severity: "error", section: "todo-metadata", meaning: "Metadata is not a JSON object or has an invalid type or order." },
  "ori-json-invalid": { severity: "error", section: "layout", meaning: "A JSON file under `.ori/` is malformed." },
  "todo-id-missing": { severity: "error", section: "todo-metadata", meaning: "A todo has no stable string ID." },
  "todo-id-duplicate": { severity: "error", section: "todo-metadata", meaning: "Two todos share an ID." },
  "todo-id-format": { severity: "error", section: "creating-a-todo", meaning: "A new todo's ID is not a UUID." },
  "todo-title-missing": { severity: "error", section: "creating-a-todo", meaning: "A new todo has no title." },
  "todo-field-invalid": { severity: "error", section: "todo-metadata", meaning: "A stored field has the wrong value type." },
  "todo-status-invalid": { severity: "error", section: "todo-metadata", meaning: "Status is not a stored status." },
  "todo-schedule-invalid": { severity: "error", section: "todo-metadata", meaning: "Schedule has invalid dates, window, or repeat." },
  "todo-schedule-noncanonical": { severity: "error", section: "todo-metadata", meaning: "Schedule is not in Ori's normalized form." },
  "todo-reminder-invalid": { severity: "error", section: "todo-metadata", meaning: "Reminder is not an ISO time with an offset or Z." },
  "todo-events-invalid": { severity: "error", section: "todo-metadata", meaning: "Linked calendar events are not a list of events with calendarId, id, and start and end ISO times with an offset." },
  "todo-review-invalid": { severity: "error", section: "todo-metadata", meaning: "Review needs a nonempty ask and a valid optional URL." },
  "todo-blocked-invalid": { severity: "error", section: "todo-metadata", meaning: "Blocked needs a reason or another todo ID." },
  "todo-self-blocked": { severity: "error", section: "todo-metadata", meaning: "A todo blocks itself." },
  "todo-blocker-unavailable": { severity: "warning", section: "todo-metadata", meaning: "No todo here has the blocker ID; Ori treats it as not blocking." },
  "todo-assignee-invalid": { severity: "error", section: "todo-metadata", meaning: "Assignee is not an identity URI." },
  "todo-completed": { severity: "warning", section: "completion", meaning: "A terminal todo lacks Ori's usual completion side effects." },
  "todo-recurrence-ended": { severity: "error", section: "completion", meaning: "Marking a repeating todo done silently ends its routine." },
  "id-changed": { severity: "error", section: "todo-metadata", meaning: "An existing todo's stable ID changed or disappeared." },
  "field-dropped": { severity: "error", section: "todo-metadata", meaning: "An unknown or maintained metadata field was dropped." },
  "comment-deleted": { severity: "warning", section: "comments", meaning: "An existing comment was deleted." },
  "comment-created-at-invalid": { severity: "error", section: "comments", meaning: "Comment createdAt must be an ISO time with an offset or Z, or absent with the time in the file name." },
  "comment-summary-invalid": { severity: "error", section: "comments", meaning: "Comment summary must be a string." },
  "comment-author-invalid": { severity: "error", section: "comments", meaning: "Comment author must be an identity URI." },
  "comment-field-invalid": { severity: "error", section: "comments", meaning: "Comment tag and about must be strings." },
  "comment-empty": { severity: "error", section: "comments", meaning: "Comment needs a summary or body." },
  "reference-broken": { severity: "error", section: "moves-and-references", meaning: "A previously resolving Ori reference now has no target." },
  "reference-unresolved": { severity: "warning", section: "moves-and-references", meaning: "A new Ori link has no target." },
  "base-unavailable": { severity: "error", section: "checking-your-edit", meaning: "The explicit base could not be resolved; not checked (exit 2)." },
  "check-unavailable": { severity: "error", section: "checking-your-edit", meaning: "The files or Git data could not be read; not checked (exit 2)." },
  "base-is-head": { severity: "warning", section: "checking-your-edit", meaning: "No changes since base; HEAD after committing cannot detect transition mistakes." },
} as const satisfies Record<string, { severity: Severity; section: string; meaning: string }>;

export type CheckCode = keyof typeof CHECK_DIAGNOSTICS;
export interface CheckFinding {
  severity: Severity;
  code: CheckCode;
  path: string;
  field?: string;
  message: string;
  fix?: string;
  docs?: string;
}
export interface CheckResult {
  base: string | null;
  findings: CheckFinding[];
  baselineIssues: number;
  todos: number;
  changedPaths: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function checkWorkspace(root: string, options: { base?: string } = {}): Promise<CheckResult> {
  const findings: CheckFinding[] = [];
  let baselineIssues = 0;
  const emit = (code: CheckCode, path: string, message: string, field?: string, fix?: string) => {
    findings.push({ severity: CHECK_DIAGNOSTICS[code].severity, code, path, ...(field ? { field } : {}), message,
      fix: fix ?? `Correct this value using the documented format${options.base ? `, or restore the original with git restore --source=${quote(options.base)} -- ${quote(path)}` : ""}.`,
      docs: `README.md#${CHECK_DIAGNOSTICS[code].section}` });
  };
  const inGit = await isGitWorkTree(root);
  const commit = options.base === undefined ? null : inGit ? await resolveCommit(root, options.base) : null;
  if (options.base !== undefined && !commit) {
    emit("base-unavailable", "", `Actual base ${JSON.stringify(options.base)} is unavailable; expected a Git commit or ref in this clone.`, undefined, "Fetch that ref (deepen the clone if needed), then pass --base <ref> again.");
    return { base: null, findings, baselineIssues: 0, todos: 0, changedPaths: 0 };
  }
  const policy = await loadWorkspaceIgnorePolicy(root);
  const listed = (inGit ? await listGitFiles(root) : await walkFiles(root)).filter((path) => !policy.ignores(path));
  const files: string[] = [];
  const symlinks = new Map<string, string>();
  for (const path of listed) {
    const info = await lstat(join(root, path)).catch((error) => { if (missing(error)) return null; throw error; });
    if (!info || info.isDirectory()) continue;
    files.push(path);
    if (info.isSymbolicLink()) symlinks.set(path, await readlink(join(root, path)));
  }
  const changes = new Map((commit ? await changesSince(root, commit) : []).filter(({ path }) => !policy.ignores(path)).map((change) => [change.path, change]));
  const basePaths = commit ? await treeAt(root, commit) : new Map<string, "file" | "directory" | "symlink">();
  const baseText = commit ? await readAt(root, commit, [...basePaths.keys()].filter((path) => basePaths.get(path) !== "directory" && !policy.ignores(path) && (referenceSourceFormat(path) !== null || basePaths.get(path) === "symlink" || path.startsWith(".ori/") && path.endsWith(".json")))) : new Map<string, string>();
  const existedAtBase = (path: string, visited = new Set<string>()): boolean => {
    if (path === ".." || path.startsWith("../") || isAbsolute(path)) return false;
    const parts = path.split("/");
    for (let index = 0; index < parts.length; index++) {
      const prefix = parts.slice(0, index + 1).join("/");
      if (basePaths.get(prefix) !== "symlink") continue;
      if (visited.has(prefix)) return false;
      visited.add(prefix);
      const target = baseText.get(prefix);
      if (target === undefined) return false;
      return existedAtBase(relative(root, resolve(root, posix.dirname(prefix), target, ...parts.slice(index + 1))), visited);
    }
    return path === "." || basePaths.has(path);
  };
  const metadata = new Map<string, DirectoryMetadata>();
  const baseMetadata = new Map<string, DirectoryMetadata>();
  for (const [path, text] of baseText) {
    if (!isDirectoryMetadataPath(path) || internal(path) || basePaths.get(path) === "symlink") continue;
    try { baseMetadata.set(path, parseDirectoryMetadata(text, path)); } catch { /* Baseline malformed metadata is compared as text below. */ }
  }
  const originalPaths = new Map<string, string>();
  const report = (code: CheckCode, path: string, message: string, field?: string, fix?: string, introduced?: boolean) => {
    const beforePath = originalPaths.get(path) ?? path;
    const before = baseMetadata.get(beforePath);
    const after = metadata.get(path);
    const valueAt = (value: unknown) => field?.split(".").reduce((current: unknown, key) => recordField(current)?.[key], value);
    const changed = introduced ?? (!commit || (field && before && after ? !isDeepStrictEqual(valueAt(before), valueAt(after)) : baseText.get(beforePath) !== undefined ? baseText.get(beforePath) !== texts.get(path) : changes.has(path)));
    const restore = field && before ? valueAt(before) === undefined ? `Remove the newly added ${field}, or correct it to the expected value shown above.` : `Restore ${field} to ${JSON.stringify(valueAt(before))}, or correct the current value using the expected format shown above.` : undefined;
    if (changed) emit(code, path, message, field, fix ?? restore ?? fieldFix(code, field));
    else baselineIssues++;
  };
  const texts = new Map<string, string>();
  for (const path of files) {
    if (symlinks.has(path)) continue;
    if (internal(path)) {
      if (!path.endsWith(".json")) continue;
      const text = await readFile(join(root, path), "utf8");
      texts.set(path, text);
      try { JSON.parse(text); } catch (error) { report("ori-json-invalid", path, `Expected valid JSON; actual: ${errorMessage(error)}`); }
      continue;
    }
    if (!isDirectoryMetadataPath(path)) continue;
    const text = await readFile(join(root, path), "utf8");
    texts.set(path, text);
    try {
      const parsed = parseDirectoryMetadata(text, path);
      typedDirectoryMetadata(parsed, path);
      if (parsed.order !== undefined && (!Array.isArray(parsed.order) || !parsed.order.every((value) => typeof value === "string"))) throw new Error(`Expected order as an array of strings; actual ${JSON.stringify(parsed.order)}`);
      if (parsed.fieldOrder !== undefined && (!Array.isArray(parsed.fieldOrder) || !parsed.fieldOrder.every((value) => typeof value === "string"))) throw new Error(`Expected fieldOrder as an array of strings; actual ${JSON.stringify(parsed.fieldOrder)}`);
      if (parsed.display !== undefined && !isDeepStrictEqual(withDirectoryDisplay({}, parseDirectoryDisplay(parsed.display)).display, parsed.display)) throw new Error(`Expected display as { default?: "content" | "file", items?: { name: "content" | "file" } }; actual ${JSON.stringify(parsed.display)}`);
      metadata.set(path, parsed);
    } catch (error) { report("metadata-invalid", path, `Expected a JSON object with valid type and string-array order and fieldOrder; actual ${text.slice(0, 200)}. ${errorMessage(error)}`); }
  }
  const ids = todoIds(metadata);
  const baseIds = todoIds(baseMetadata);
  for (const [path, todo] of metadata) {
    if (todo.type !== "todo") {
      const before = baseMetadata.get(path);
      if (before && commit) transitionFindings(path, before, todo, emit);
      continue;
    }
    const original = typeof todo.id === "string" ? baseIds.get(todo.id) : undefined;
    if (original?.length === 1 && original[0] !== path && metadata.get(original[0]!)?.id !== todo.id) originalPaths.set(path, original[0]!);
    const beforePath = originalPaths.get(path) ?? path;
    const before = baseMetadata.get(beforePath);
    for (const finding of todoFieldFindings(todo)) report(finding.code, path, finding.message, finding.field);
    if (commit && !before) {
      if (typeof todo.id === "string" && !UUID.test(todo.id)) emit("todo-id-format", path, `Actual ID ${JSON.stringify(todo.id)}; expected a fresh UUID.`, "id", 'Set id to a new UUID from node -e "console.log(require(\'node:crypto\').randomUUID())".');
      if (typeof todo.title !== "string" || !todo.title.trim()) emit("todo-title-missing", path, `Actual title ${JSON.stringify(todo.title)}; expected nonempty text.`, "title", "Set title to the todo's display name.");
    }
    const duplicates = typeof todo.id === "string" ? ids.get(todo.id) ?? [] : [];
    if (duplicates.length > 1) report("todo-id-duplicate", path, `Actual ID ${JSON.stringify(todo.id)} is shared by ${duplicates.join(", ")}; expected a unique ID.`, "id", "Keep the original todo's ID; give each newly copied todo a fresh UUID.", !commit || (baseIds.get(String(todo.id))?.length ?? 0) < duplicates.length);
    const blocker = recordField(todo.blocked)?.by;
    if (blocker === todo.id && typeof blocker === "string") report("todo-self-blocked", path, `Actual blocked.by ${JSON.stringify(blocker)} is this todo's ID; expected a different todo.`, "blocked.by", "Set blocked.by to the blocking todo's ID, or use blocked.reason for a text explanation.");
    else if (typeof blocker === "string" && !ids.has(blocker)) report("todo-blocker-unavailable", path, `No todo here has ID ${JSON.stringify(blocker)}.`, "blocked.by", "Restore the blocker, correct its ID, or use blocked.reason.", !commit || !before || !isDeepStrictEqual(before.blocked, todo.blocked) || baseIds.has(blocker));
    const terminal = isTodoTerminalStatus(String(todo.status ?? "ready"));
    const wasTerminal = before && isTodoTerminalStatus(String(before.status ?? "ready"));
    if (todo.status === "done" && readSchedule(todo.schedule)?.repeat) report("todo-recurrence-ended", path, `Actual status ${JSON.stringify(todo.status)} ends this repeating todo; expected it to stay open and advance.`, "status", completionFix(path, beforePath, options.base), !commit || before?.status !== todo.status || !readSchedule(before?.schedule)?.repeat);
    else if (todo.status === "done" && before && !wasTerminal && readSchedule(before.schedule)?.repeat) emit("todo-recurrence-ended", path, `Actual status ${JSON.stringify(todo.status)} silently ends the previous ${JSON.stringify(readSchedule(before.schedule)?.repeat)} routine.`, "status", completionFix(path, beforePath, options.base));
    else if (terminal && (!isTimezoneAwareIsoDatetime(String(todo.completedAt ?? "")) || todo.reminder !== undefined || todo.review !== undefined || recordField(todo.schedule)?.laterCount !== undefined)) {
      const fix = todo.status === "closed" ? "Set completedAt to the closing instant and remove reminder, review, and schedule.laterCount; keep status closed, the assignee, and the remaining schedule unchanged." : `Use node <path>/ori.mjs complete ${quote(metadataDirectoryPath(path))}.`;
      report("todo-completed", path, `Actual completion fields ${JSON.stringify({ completedAt: todo.completedAt, reminder: todo.reminder, review: todo.review, laterCount: recordField(todo.schedule)?.laterCount })}; expected completedAt and no reminder, review, or laterCount.`, "status", fix, !commit || !wasTerminal || ["completedAt", "reminder", "review"].some((key) => !isDeepStrictEqual(before[key], todo[key])) || !isDeepStrictEqual(recordField(before.schedule)?.laterCount, recordField(todo.schedule)?.laterCount));
    }
    if (before && commit) transitionFindings(path, before, todo, emit);
  }
  for (const [path, before] of baseMetadata) {
    if (before.type === "todo" && metadata.has(path) && metadata.get(path)?.type !== "todo") emit("field-dropped", path, `Actual type ${JSON.stringify(metadata.get(path)?.type)}; previous todo type was "todo".`, "type", 'Restore "type": "todo", or move/delete the whole todo deliberately and fix its references.');
  }

  const todoDirectories = [...metadata, ...baseMetadata].filter(([, value]) => value.type === "todo").map(([path]) => metadataDirectoryPath(path));
  const withinTodo = (path: string) => todoDirectories.some((directory) => within(path, directory));
  // Old-format comments are checked inside todos, where logs always were; new-format ones in any directory.
  const checkedComment = (path: string) => isCommentPath(path) && (isCurrentFormatCommentPath(path) || withinTodo(path));
  const moves = [...originalPaths].map(([to, from]) => ({ from: metadataDirectoryPath(from), to: metadataDirectoryPath(to) })).sort((a, b) => b.from.length - a.from.length);
  const movedPath = (path: string) => { const move = moves.find(({ from }) => within(path, from)); return move ? move.to + path.slice(move.from.length) : path; };
  const reverseMoves = [...moves].sort((a, b) => b.to.length - a.to.length);
  const oldComments = new Map<string, string>();
  for (const [oldPath, text] of baseText) {
    if (!checkedComment(oldPath) || internal(oldPath)) continue;
    const path = movedPath(oldPath);
    oldComments.set(path, text);
    const actual = await readFile(join(root, path), "utf8").catch((error) => { if (missing(error)) return null; throw error; });
    // A comment converted to the new format keeps its name in the other folder.
    const converted = actual === null && !isCurrentFormatCommentPath(path)
      ? await stat(join(root, commentDirectoryPath(path), COMMENT_FOLDERS[1], posix.basename(path))).then(() => true, () => false)
      : false;
    if (actual === null && !converted) emit("comment-deleted", path, `Expected the comment from ${oldPath}; actual file is missing.`, undefined, `Restore it with git restore --source=${quote(commit!)} -- ${quote(oldPath)}${path !== oldPath ? `, then move it unchanged to ${quote(path)}` : ""}, unless removing it was deliberate.`);
  }
  for (const path of files.filter((path) => checkedComment(path) && !internal(path) && !symlinks.has(path))) {
    const text = await readFile(join(root, path), "utf8");
    const before = oldComments.get(path);
    const baseline = before === undefined ? [] : commentFindings(before, posix.basename(path));
    for (const finding of commentFindings(text, posix.basename(path))) {
      if (baseline.some((old) => old.code === finding.code && old.field === finding.field)) baselineIssues++;
      else report(finding.code, path, finding.message, finding.field, undefined, true);
    }
  }
  const exists = cached(async (path: string) => stat(join(root, path)).then(() => true, (error) => { if (missing(error) || error.code === "ELOOP") return false; throw error; }));
  for (const path of files) {
    if (internal(path) || !referenceSourceFormat(path) && !symlinks.has(path)) continue;
    const link = symlinks.get(path);
    const text = link ?? await readFile(join(root, path), "utf8");
    const targets = link === undefined ? references(path, text) : [relative(root, resolve(root, posix.dirname(path), link))];
    const move = reverseMoves.find(({ to }) => within(path, to));
    const beforePath = move ? move.from + path.slice(move.to.length) : path;
    const previousText = baseText.get(beforePath) ?? (commit && basePaths.has(beforePath) ? (await readAt(root, commit, [beforePath])).get(beforePath) : undefined);
    const previousTargets = previousText === undefined ? [] : link === undefined ? references(beforePath, previousText) : [relative(root, resolve(root, posix.dirname(beforePath), previousText))];
    for (const [index, target] of targets.entries()) {
      if (!withinTodo(path) && !withinTodo(target) && !hasQuerySource({ entryKind: "directory", frontmatter: metadata.get(path) ?? {} })) continue;
      const outside = isAbsolute(target) || target === ".." || target.startsWith("../");
      if (!target || !outside && await exists(target)) continue;
      const previouslyResolved = existedAtBase(target) || beforePath !== path && existedAtBase(previousTargets[index] ?? "");
      const oldBroken = (previousTargets.includes(target) || beforePath !== path && previousText === text) && !previouslyResolved;
      if (commit && oldBroken) { baselineIssues++; continue; }
      emit(previouslyResolved || link !== undefined ? "reference-broken" : "reference-unresolved", path, `Actual target ${JSON.stringify(target)} is ${outside ? "outside the checked workspace" : "missing"}; expected a resolvable workspace path.`, undefined, `Update this reference to the moved target's exact path, restore ${quote(target)}, or remove the obsolete reference deliberately.`);
    }
  }
  if (commit && changes.size === 0 && (await git(root, ["rev-parse", "HEAD"]))?.trim() === commit) emit("base-is-head", "", "Nothing changed since this base; committed transition mistakes cannot be detected against themselves.", undefined, "Pass the earlier baseline supplied by your workspace, not HEAD after committing.");
  findings.sort((a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code) || (a.field ?? "").localeCompare(b.field ?? ""));
  return { base: commit, findings, baselineIssues, todos: [...metadata.values()].filter((value) => value.type === "todo").length, changedPaths: changes.size };
}

type FieldFinding = { code: CheckCode; field: string; message: string };
function todoFieldFindings(todo: DirectoryMetadata): FieldFinding[] {
  const findings: FieldFinding[] = [];
  const add = (code: CheckCode, field: string, message: string) => findings.push({ code, field, message });
  if (typeof todo.id !== "string" || !todo.id.trim()) add("todo-id-missing", "id", `Actual ID ${JSON.stringify(todo.id)}; expected a stable nonempty string.`);
  if (todo.status !== undefined && !TODO_STATUS_VALUES.some((status) => status === todo.status)) add("todo-status-invalid", "status", `Actual status ${JSON.stringify(todo.status)}; expected ${TODO_STATUS_VALUES.join(", ")}.`);
  for (const field of ["title", "description", "next", "owner", "url"] as const) {
    if (todo[field] !== undefined && typeof todo[field] !== "string") add("todo-field-invalid", field, `Actual ${field} ${JSON.stringify(todo[field])}; expected a string.`);
  }
  for (const field of ["createdAt", "completedAt"] as const) {
    if (todo[field] !== undefined && !isTimezoneAwareIsoDatetime(String(todo[field]))) add("todo-field-invalid", field, `Actual ${field} ${JSON.stringify(todo[field])}; expected an ISO time with an offset or Z.`);
  }
  if (todo.links !== undefined && (!Array.isArray(todo.links) || !todo.links.every((value) => typeof value === "string"))) add("todo-field-invalid", "links", `Actual links ${JSON.stringify(todo.links)}; expected an array of strings.`);
  if (todo.upvotes !== undefined && (typeof todo.upvotes !== "number" || !Number.isFinite(todo.upvotes))) add("todo-field-invalid", "upvotes", `Actual upvotes ${JSON.stringify(todo.upvotes)}; expected a finite number.`);
  if (todo.schedule !== undefined) {
    const stored = recordField(todo.schedule);
    try {
      if (!stored) throw new Error("Expected schedule as an object");
      for (const key of ["from", "by", "repeat", "description"]) if (stored[key] !== undefined && typeof stored[key] !== "string") throw new Error(`Expected schedule.${key} as a string`);
      if (stored.laterCount !== undefined && (!Number.isSafeInteger(stored.laterCount) || Number(stored.laterCount) < 0)) throw new Error("Expected schedule.laterCount as a nonnegative integer");
      const normalized = normalizeTodoSchedule(stored);
      for (const field of ["from", "by", "repeat"] as const) if (stored[field] !== normalized?.[field]) add("todo-schedule-noncanonical", `schedule.${field}`, `Actual ${JSON.stringify(stored[field] ?? null)}; expected ${JSON.stringify(normalized?.[field] ?? null)} for schedule.${field}.`);
    } catch (error) { add("todo-schedule-invalid", "schedule", `${errorMessage(error)}; actual ${JSON.stringify(todo.schedule)}.`); }
  }
  const rules: Array<[CheckCode, string, (value: unknown) => unknown]> = [["todo-reminder-invalid", "reminder", normalizeTodoReminder], ["todo-review-invalid", "review", normalizeTodoReview], ["todo-blocked-invalid", "blocked", normalizeTodoBlocked]];
  for (const [code, field, normalize] of rules) {
    try {
      const value = recordField(todo[field]);
      for (const key of field === "review" ? ["ask", "url"] : field === "blocked" ? ["reason", "by"] : ["at"]) if (value?.[key] !== undefined && typeof value[key] !== "string") throw new Error(`Expected ${field}.${key} as a string`);
      normalize(todo[field]);
    } catch (error) { add(code, field, `${errorMessage(error)}; actual ${JSON.stringify(todo[field])}.`); }
  }
  try {
    normalizeTodoEvents(todo.events);
  } catch (error) { add("todo-events-invalid", "events", `${errorMessage(error)}; actual ${JSON.stringify(todo.events)}.`); }
  if (todo.assignee !== undefined) {
    try {
      if (typeof todo.assignee !== "string") throw new Error("Expected an identity URI string");
      normalizeIdentity(todo.assignee);
    } catch (error) { add("todo-assignee-invalid", "assignee", `${errorMessage(error)}; actual ${JSON.stringify(todo.assignee)}.`); }
  }
  return findings;
}

function transitionFindings(path: string, before: DirectoryMetadata, after: DirectoryMetadata, emit: (code: CheckCode, path: string, message: string, field?: string, fix?: string) => void): void {
  if (before.type === "todo" && typeof before.id === "string" && before.id.trim() && before.id !== after.id) emit("id-changed", path, `Actual ID ${JSON.stringify(after.id)}; expected stable ID ${JSON.stringify(before.id)}.`, "id", `Restore id to ${JSON.stringify(before.id)}; create a separate todo with a fresh UUID if you meant to copy it.`);
  const clearable = new Set(["description", "next", "owner", "url", "links", "upvotes", "review", "blocked", "assignee", "reminder", "events", "schedule", "completedAt", "order", "fieldOrder"]);
  for (const [field, value] of Object.entries(before)) {
    if (field === "id" || clearable.has(field) || field in after) continue;
    emit("field-dropped", path, `Actual ${field} is absent; expected preserved value ${JSON.stringify(value)}.`, field, `Restore ${JSON.stringify(field)}: ${JSON.stringify(value)}; edit the intended fields without rebuilding the metadata object.`);
  }
  for (const [field, value] of Object.entries(recordField(before.schedule) ?? {})) {
    if (["date", "from", "by", "repeat", "description", "laterCount"].includes(field) || field in (recordField(after.schedule) ?? {})) continue;
    emit("field-dropped", path, `Actual schedule.${field} is absent; expected ${JSON.stringify(value)}.`, `schedule.${field}`, `Restore schedule.${field} to ${JSON.stringify(value)}; keep unknown schedule fields when editing dates.`);
  }
}

function commentFindings(text: string, name: string): FieldFinding[] {
  const { frontmatter, body } = parseOriDocument(text);
  const findings: FieldFinding[] = [];
  const add = (code: CheckCode, field: string, message: string) => findings.push({ code, field, message });
  const createdAt = frontmatter.createdAt;
  if (createdAt === undefined ? commentCreatedAt(frontmatter, name) === null : typeof createdAt !== "string" || !isTimezoneAwareIsoDatetime(createdAt)) add("comment-created-at-invalid", "createdAt", `Actual createdAt ${JSON.stringify(createdAt)}; expected YAML frontmatter with an ISO time including offset or Z.`);
  if (frontmatter.summary !== undefined && typeof frontmatter.summary !== "string") add("comment-summary-invalid", "summary", `Actual summary ${JSON.stringify(frontmatter.summary)}; expected a string.`);
  if (frontmatter.author !== undefined) {
    try { if (typeof frontmatter.author !== "string") throw new Error("Expected an identity URI string"); normalizeIdentity(frontmatter.author); }
    catch (error) { add("comment-author-invalid", "author", `${errorMessage(error)}; actual ${JSON.stringify(frontmatter.author)}.`); }
  }
  for (const field of ["tag", "about"] as const) {
    if (frontmatter[field] !== undefined && typeof frontmatter[field] !== "string") add("comment-field-invalid", field, `Actual ${field} ${JSON.stringify(frontmatter[field])}; expected a string.`);
  }
  if (!body.trim() && !(typeof frontmatter.summary === "string" && frontmatter.summary.trim())) add("comment-empty", "summary", "Actual summary and body are empty; expected at least one nonempty value.");
  return findings;
}

function todoIds(metadata: Map<string, DirectoryMetadata>): Map<string, string[]> {
  const ids = new Map<string, string[]>();
  for (const [path, todo] of metadata) if (todo.type === "todo" && typeof todo.id === "string" && todo.id.trim()) ids.set(todo.id, [...ids.get(todo.id) ?? [], path]);
  return ids;
}
function references(path: string, text: string): string[] {
  return (referenceSourceFormat(path) === "link" ? parseHeadingLinkReference(text) : parseMarkdownReferences(path, text)).flatMap(({ targetPath }) => targetPath === null ? [] : [targetPath]);
}
async function walkFiles(root: string, directory = ""): Promise<string[]> {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  return (await Promise.all(entries.map(async (entry) => {
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.name === ".git" || entry.name === "node_modules" || path === ".ori/cache" || path === ".ori/trash") return [];
    return entry.isDirectory() ? walkFiles(root, path) : [path];
  }))).flat();
}
function cached<T>(lookup: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const values = new Map<string, Promise<T>>();
  return (key) => { let value = values.get(key); if (!value) values.set(key, value = lookup(key)); return value; };
}
function within(path: string, directory: string): boolean { return directory === "." || path === directory || path.startsWith(`${directory}/`); }
function internal(path: string): boolean { return path.startsWith(".ori/") && !isDirectoryMetadataPath(path) && !isCommentPath(path); }
function missing(error: unknown): boolean { return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR"); }
function quote(value: string): string { return `'${value.replaceAll("'", "'\\''")}'`; }
function completionFix(path: string, beforePath: string, base?: string): string {
  return `${base ? `Restore the routine metadata with git restore --source=${quote(base)} -- ${quote(beforePath)}${beforePath !== path ? ` and move that restored file to ${quote(path)}` : ""}, then ` : "Keep the routine open and "}use node <path>/ori.mjs complete ${quote(metadataDirectoryPath(path))} --as-of <YYYY-MM-DD> --time-zone <IANA-zone>. To retire a routine deliberately, use status closed with completedAt and cleared reminder, review, and Later count.`;
}
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }

function fieldFix(code: CheckCode, field?: string): string | undefined {
  if (code === "todo-id-missing") return 'Set id to a fresh UUID from node -e "console.log(require(\'node:crypto\').randomUUID())", or recover the original ID from Git if this is an existing todo.';
  if (code === "comment-created-at-invalid") return "Set frontmatter createdAt to the entry's original ISO timestamp, for example 2026-10-21T14:00:00.000Z; for a historical entry recover its time from Git or its filename.";
  if (code === "comment-author-invalid") return "Set author to your session URL, or remove the optional author field.";
  if (code === "comment-summary-invalid") return "Set summary to a YAML string, or remove it and keep a nonempty body.";
  if (code === "comment-empty") return "Write a nonempty summary or body, or remove the empty new comment file.";
  if (field) return `Set ${field} to the expected value or type shown above; optional metadata can instead be cleared deliberately.`;
  return undefined;
}
