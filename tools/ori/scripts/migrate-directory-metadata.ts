import { createHash } from "node:crypto";
import { migrateQueryOrder } from "../src/server/query-order-migration";
import {
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
  lstat,
} from "node:fs/promises";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { parseDocument } from "yaml";
import createIgnore, { type Ignore } from "ignore";
import {
  parseMarkdownReferences,
  renderMovedReference,
} from "../src/server/references";

/**
 * This is deliberately a standalone migration.  It does not use the Ori
 * service: the service's indexes are disposable and must not be allowed to
 * race a filesystem conversion.
 */

const METADATA_FILE = ".ori.json";
const ORI_DIRECTORY = ".ori";
const VIEWS_DIRECTORY = ".ori/views";
const CACHE_DIRECTORY = ".ori/cache";
const TRASH_DIRECTORY = ".ori/trash";
const DESCRIPTION_LIMIT = 280;

type EntryKind = "file" | "directory" | "symlink";
type SourceKind = "todo-marker" | "query-file";
type StateKind = "missing" | EntryKind;

export interface MigrationConflict {
  path: string;
  message: string;
}

export interface MigrationChange {
  action: "create" | "update" | "move" | "remove" | "rewrite" | "discard";
  path: string;
  detail: string;
}

interface ExpectedState {
  path: string;
  kind: StateKind;
  digest?: string;
  target?: string;
}

interface WriteOperation {
  kind: "write";
  path: string;
  content: string;
  expected: ExpectedState;
}

interface MakeDirectoryOperation {
  kind: "mkdir";
  path: string;
  expected: ExpectedState;
}

interface RemoveOperation {
  kind: "remove";
  path: string;
  expected: ExpectedState;
}

interface SymlinkOperation {
  kind: "symlink";
  path: string;
  target: string;
  expected: ExpectedState;
}

interface DiscardOperation {
  kind: "discard-cache";
  path: string;
  expected: ExpectedState;
}

type MigrationOperation =
  | WriteOperation
  | MakeDirectoryOperation
  | RemoveOperation
  | SymlinkOperation
  | DiscardOperation;

export interface MigrationPlan {
  version: 1;
  root: string;
  conflicts: MigrationConflict[];
  warnings: string[];
  changes: MigrationChange[];
  /** The operation list is exported for fixture tests; CLI JSON omits content. */
  operations: MigrationOperation[];
}

interface ParsedDocument {
  frontmatter: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
  valid: boolean;
}

interface FileSnapshot {
  path: string;
  absolutePath: string;
  kind: EntryKind;
  content?: string;
  target?: string;
  digest?: string;
}

interface DirectorySnapshot {
  path: string;
  absolutePath: string;
  entries: string[];
  metadata: Record<string, unknown> | null;
  metadataDigest: string | undefined;
}

interface LegacySource {
  kind: SourceKind;
  path: string;
  directoryPath: string;
  destinationPath: string;
  document: ParsedDocument;
  bodyDisposition: "description" | "readme" | "empty";
  readmePath: string | null;
  readmeContent: string | null;
  metadata: Record<string, unknown>;
}

interface ScanResult {
  files: Map<string, FileSnapshot>;
  directories: Map<string, DirectorySnapshot>;
}

interface DirectoryWork {
  path: string;
  existing: DirectorySnapshot | null;
  metadata: Record<string, unknown>;
  finalEntries: string[];
  source: LegacySource | null;
  readmePath: string | null;
  readmeContent: string | null;
  needsOrderRewrite: boolean;
}

interface IgnorePolicy {
  policy: Ignore;
  isIgnored(path: string, directory: boolean): boolean;
}

/** Build a complete, non-mutating plan for a workspace. */
export async function buildMigrationPlan(workspace: string): Promise<MigrationPlan> {
  const root = await validateWorkspace(workspace);
  const conflicts: MigrationConflict[] = [];
  const warnings: string[] = [];
  const changes: MigrationChange[] = [];
  const operations: MigrationOperation[] = [];
  const ignore = await loadIgnorePolicy(root, conflicts);
  const scan = await scanWorkspace(root, ignore, conflicts);
  const sources = findLegacySources(scan, conflicts);
  const pathMap = new Map<string, string>();

  for (const source of sources) {
    pathMap.set(
      source.path,
      source.kind === "todo-marker"
        ? source.readmePath ?? source.destinationPath
        : source.destinationPath,
    );
  }

  // Resolve moved-body links before checking README collisions.  This also
  // makes a partially completed migration recognizable when its README has
  // already been written with exactly the expected contents.
  for (const source of sources) {
    if (source.bodyDisposition === "readme" && source.readmePath) {
      source.readmeContent = rewriteMarkdown(
        source.path,
        source.document.body,
        source.readmePath,
        pathMap,
        conflicts,
      );
    }
  }

  const directoryWorks = new Map<string, DirectoryWork>();
  const ensureWork = (
    path: string,
    needsOrderRewrite: boolean,
  ): DirectoryWork | null => {
    if (path === ORI_DIRECTORY) return null;
    const current = directoryWorks.get(path);
    if (current) {
      current.needsOrderRewrite ||= needsOrderRewrite;
      return current;
    }
    const existing = scan.directories.get(path) ?? null;
    if (!existing && path !== "") {
      // This is only valid for a query destination, whose directory is made
      // by the migration. Ordinary directories never get synthesized here.
      if (!sources.some((source) => source.destinationPath === path && source.kind === "query-file")) return null;
    }
    const work: DirectoryWork = {
      path,
      existing,
      metadata: cloneRecord(existing?.metadata ?? {}),
      finalEntries: [],
      source: null,
      readmePath: null,
      readmeContent: null,
      needsOrderRewrite,
    };
    directoryWorks.set(path, work);
    return work;
  };

  // Converted directories get new metadata and a canonical order.  A legacy
  // query also requires its old parent metadata (when present) to be updated,
  // but must not cause a new metadata file to appear there.
  for (const source of sources) {
    ensureWork(source.destinationPath, true);
    const parent = scan.directories.get(parentOf(source.path));
    if (parent && parent.metadata !== null) ensureWork(parent.path, true);
  }
  // Existing query metadata can contain path-bearing query fields even when
  // no legacy source is being converted in that directory.
  for (const directory of scan.directories.values()) {
    if (directory.path === ORI_DIRECTORY || !directory.metadata) continue;
    if (directory.metadata.type === "query" || hasPathBearingMetadata(directory.metadata)) {
      ensureWork(directory.path, false);
    }
  }

  for (const source of sources) {
    const existing = directoryWorks.get(source.destinationPath);
    if (existing?.source) {
      addConflict(
        conflicts,
        source.path,
        `two legacy documents migrate to ${source.destinationPath}`,
      );
      continue;
    }
    if (!existing && source.kind === "todo-marker") {
      addConflict(conflicts, source.path, "todo marker has no containing directory");
      continue;
    }
    const destinationDirectory = existing ?? {
      path: source.destinationPath,
      existing: null,
      metadata: {},
      finalEntries: [],
      source: null,
      readmePath: null,
      readmeContent: null,
      needsOrderRewrite: true,
    };
    destinationDirectory.source = source;
    destinationDirectory.readmePath = source.readmePath;
    destinationDirectory.needsOrderRewrite = true;
    directoryWorks.set(source.destinationPath, destinationDirectory);
    if (source.kind === "query-file") {
      const destination = scan.files.get(source.destinationPath);
      const destinationDirectorySnapshot = scan.directories.get(source.destinationPath);
      if (destination || (destinationDirectorySnapshot === undefined && destinationDirectory.existing === null)) {
        // A pre-existing directory is a useful partial-apply state and is
        // validated below. A file, or a second non-directory destination, is
        // never safe to merge into.
        if (destination) {
          addConflict(conflicts, source.destinationPath, "query destination already exists as a file or symlink");
        }
      }
      if (source.path === source.destinationPath) {
        addConflict(conflicts, source.path, "query cannot be converted to a directory in place");
      }
    }
  }

  validateAndPrepareSources(
    root,
    scan,
    sources,
    directoryWorks,
    pathMap,
    conflicts,
  );

  buildFinalDirectoryEntries(scan, sources, directoryWorks, pathMap, conflicts);

  for (const work of directoryWorks.values()) {
    const source = work.source;
    const sourceMetadata = source
      ? sourceMetadataFor(source, pathMap, conflicts)
      : {};
    const merged = mergeMetadata(
      work.metadata,
      sourceMetadata,
      work.path,
      source,
      conflicts,
    );
    const desired = rewriteMetadataReferences(
      merged,
      source?.kind === "query-file" || work.metadata.type === "query",
      pathMap,
      work.path,
      conflicts,
    );
    if (work.needsOrderRewrite || source) {
      desired.order = desiredOrder(work, desired.order, pathMap, conflicts);
    }
    if (desired.type === "query" && Array.isArray(desired.resultOrder)) {
      const ownOrder = Array.isArray(desired.order) ? desired.order.filter((value): value is string => typeof value === "string" && work.finalEntries.includes(value)) : [];
      const names = [...ownOrder, ...work.finalEntries.filter((name) => !ownOrder.includes(name)).sort()];
      desired.order = migrateQueryOrder(names.map((name) => joinRelative(work.path, name)), desired.resultOrder.filter((value): value is string => typeof value === "string"), work.path);
      delete desired.resultOrder;
    }
    const content = `${JSON.stringify(desired, null, 2)}\n`;
    const metadataPath = joinRelative(work.path, METADATA_FILE);
    const current = scan.files.get(metadataPath);
    const expected = stateForFile(current, metadataPath);
    // Do not normalize JSON formatting in an otherwise untouched directory.
    // A semantic difference is the signal that this metadata file is part of
    // the migration (conversion, order rewrite, or reference rewrite).
    if (!current || !deepEqual(desired, work.metadata)) {
      operations.push({ kind: "write", path: metadataPath, content, expected });
      changes.push({
        action: current ? "update" : "create",
        path: metadataPath,
        detail: "write canonical directory metadata",
      });
    }
  }

  for (const source of sources) {
    const work = directoryWorks.get(source.destinationPath);
    if (!work) continue;
    if (source.kind === "query-file" && !scan.directories.has(source.destinationPath)) {
      const expected = missingState(source.destinationPath);
      operations.push({ kind: "mkdir", path: source.destinationPath, expected });
      changes.push({ action: "create", path: source.destinationPath, detail: "create query directory" });
    }
    if (source.bodyDisposition === "readme" && source.readmePath && source.readmeContent !== null) {
      const current = scan.files.get(source.readmePath);
      const expected = stateForFile(current, source.readmePath);
      if (!current || current.content !== source.readmeContent) {
        operations.push({ kind: "write", path: source.readmePath, content: source.readmeContent, expected });
        changes.push({
          action: current ? "update" : "create",
          path: source.readmePath,
          detail: "preserve migrated Markdown body in README.md",
        });
      }
    }
  }

  for (const file of scan.files.values()) {
    if (file.kind !== "file" || (!file.path.endsWith(".md") && !file.path.endsWith(".block"))) continue;
    const source = sources.find((candidate) => candidate.path === file.path);
    if (source) continue;
    const rewritten = rewriteMarkdown(file.path, file.content ?? "", file.path, pathMap, conflicts);
    if (rewritten !== file.content) {
      operations.push({
        kind: "write",
        path: file.path,
        content: rewritten,
        expected: stateForFile(file, file.path),
      });
      changes.push({ action: "rewrite", path: file.path, detail: "rewrite references to migrated items" });
    }
  }

  for (const file of scan.files.values()) {
    if (file.kind !== "symlink") continue;
    const target = rewrittenSymlinkTarget(file.path, file.target ?? "", pathMap, conflicts);
    if (target !== null && target !== file.target) {
      operations.push({
        kind: "symlink",
        path: file.path,
        target,
        expected: stateForFile(file, file.path),
      });
      changes.push({ action: "rewrite", path: file.path, detail: `rewrite symlink target to ${target}` });
    }
  }

  for (const source of sources) {
    const file = scan.files.get(source.path);
    if (!file) continue;
    operations.push({ kind: "remove", path: source.path, expected: stateForFile(file, source.path) });
    changes.push({
      action: source.kind === "query-file" ? "move" : "remove",
      path: source.path,
      detail: source.kind === "query-file"
        ? `move legacy query to ${source.destinationPath}/`
        : "remove migrated legacy todo marker",
    });
  }

  await addCacheOperations(root, operations, changes, warnings);

  return {
    version: 1,
    root,
    conflicts,
    warnings,
    changes,
    operations: deduplicateOperations(operations),
  };
}

/** Apply a previously built plan after rechecking every expected input. */
export async function applyMigrationPlan(plan: MigrationPlan): Promise<void> {
  if (plan.conflicts.length > 0) {
    throw new Error(`Migration has ${plan.conflicts.length} conflict(s); resolve them before applying`);
  }
  await validateWorkspace(plan.root);
  for (const operation of plan.operations) await verifyExpected(plan.root, operation.expected);
  for (const operation of plan.operations) {
    switch (operation.kind) {
      case "mkdir":
        await ensureDirectory(joinAbsolute(plan.root, operation.path), plan.root);
        break;
      case "write":
        await ensureDirectory(joinAbsolute(plan.root, dirname(operation.path)), plan.root);
        await atomicWrite(joinAbsolute(plan.root, operation.path), operation.content);
        break;
      case "symlink":
        await replaceSymlink(joinAbsolute(plan.root, operation.path), operation.target, plan.root);
        break;
      case "remove":
        await unlink(joinAbsolute(plan.root, operation.path));
        break;
      case "discard-cache":
        await discardCacheFile(joinAbsolute(plan.root, operation.path));
        break;
    }
  }
}

function validateAndPrepareSources(
  root: string,
  scan: ScanResult,
  sources: LegacySource[],
  directoryWorks: Map<string, DirectoryWork>,
  pathMap: Map<string, string>,
  conflicts: MigrationConflict[],
): void {
  for (const source of sources) {
    const destination = directoryWorks.get(source.destinationPath);
    if (!destination) continue;
    const existingMetadata = destination.existing?.metadata;
    const sourceType = source.kind === "query-file" ? "query" : "todo";
    if (existingMetadata?.type !== undefined && existingMetadata.type !== sourceType) {
      addConflict(
        conflicts,
        source.destinationPath,
        `explicit directory type ${JSON.stringify(existingMetadata.type)} conflicts with legacy ${JSON.stringify(sourceType)}`,
      );
    }
    if (source.kind === "query-file" && destination.existing) {
      const marker = findSelectedTodoSource(destination.existing.path, sources);
      if (marker) {
        addConflict(conflicts, source.path, `query destination ${source.destinationPath} is already a todo directory`);
      }
    }
    const existingReadme = source.readmePath ? scan.files.get(source.readmePath) : undefined;
    if (source.bodyDisposition === "readme" && existingReadme) {
      if (existingReadme.kind !== "file") {
        addConflict(conflicts, source.readmePath ?? source.path, "README.md is not a regular file");
      } else if (source.readmeContent !== null && existingReadme.content !== source.readmeContent) {
        addConflict(conflicts, source.readmePath ?? source.path, "existing README.md would be overwritten");
      }
    }
    const destinationFile = scan.files.get(source.destinationPath);
    if (source.kind === "query-file" && destinationFile) {
      addConflict(conflicts, source.destinationPath, "query destination collides with an existing entry");
    }
    if (source.kind === "query-file" && !isSafeRelativePath(source.destinationPath)) {
      addConflict(conflicts, source.path, "query destination is not a safe workspace-relative directory");
    }
    if (source.kind === "todo-marker" && source.destinationPath !== parentOf(source.path)) {
      addConflict(conflicts, source.path, "todo marker destination is invalid");
    }
    if (source.kind === "query-file") {
      const destinationMetadata = destination.existing?.metadata;
      if (destinationMetadata?.resultOrder !== undefined && source.document.frontmatter.childOrder !== undefined) {
        const old = pathArray(source.document.frontmatter.childOrder, source.path, conflicts);
        const expected = old.map((path) => pathMap.get(path) ?? path);
        if (!deepEqual(destinationMetadata.resultOrder, expected)) {
          addConflict(conflicts, source.destinationPath, "existing resultOrder conflicts with legacy childOrder");
        }
      }
    }
  }
  void root;
}

function findLegacySources(scan: ScanResult, conflicts: MigrationConflict[]): LegacySource[] {
  const sources: LegacySource[] = [];
  for (const directory of scan.directories.values()) {
    const indexPath = joinRelative(directory.path, "index.md");
    const todoPath = joinRelative(directory.path, "TODO.md");
    const index = scan.files.get(indexPath);
    const todo = scan.files.get(todoPath);
    let typedIndex: ParsedDocument | null = null;
    if (index?.kind === "file") {
      const parsed = parseMarkdownDocument(index.content ?? "");
      if (parsed.valid && parsed.frontmatter.type === "todo") typedIndex = parsed;
      if (parsed.valid && parsed.frontmatter.type === "query") {
        addConflict(conflicts, indexPath, "index.md declares type query inside a directory");
      }
    }
    if (typedIndex) {
      sources.push(makeSource("todo-marker", indexPath, directory.path, typedIndex));
      if (todo) {
        addConflict(conflicts, todoPath, "secondary TODO.md retained because typed index.md wins");
      }
    } else if (todo?.kind === "file") {
      const parsed = parseMarkdownDocument(todo.content ?? "");
      if (!parsed.valid) addConflict(conflicts, todoPath, "selected TODO.md has invalid frontmatter");
      sources.push(makeSource("todo-marker", todoPath, directory.path, parsed));
    }
  }

  for (const file of scan.files.values()) {
    if (file.kind !== "file" || !file.path.endsWith(".md")) continue;
    if (file.path.endsWith("/index.md") || file.path.endsWith("/TODO.md") || file.path === "index.md" || file.path === "TODO.md") {
      continue;
    }
    const document = parseMarkdownDocument(file.content ?? "");
    if (!document.valid || document.frontmatter.type !== "query") continue;
    const base = file.path.slice(0, -3);
    if (!base || base.endsWith("/")) {
      addConflict(conflicts, file.path, "query filename has no extensionless directory destination");
      continue;
    }
    const source = makeSource("query-file", file.path, base, document);
    sources.push(source);
  }
  return sources;
}

function makeSource(
  kind: SourceKind,
  path: string,
  destinationPath: string,
  document: ParsedDocument,
): LegacySource {
  const bodyDisposition = chooseBodyDisposition(document);
  const readmePath = bodyDisposition === "readme"
    ? joinRelative(destinationPath, "README.md")
    : null;
  return {
    kind,
    path,
    directoryPath: kind === "todo-marker" ? destinationPath : parentOf(path),
    destinationPath,
    document,
    bodyDisposition,
    readmePath,
    readmeContent: null,
    metadata: cloneRecord(document.frontmatter),
  };
}

function chooseBodyDisposition(document: ParsedDocument): "description" | "readme" | "empty" {
  const body = document.body.trim();
  if (!body) return "empty";
  const existingDescription = stringValue(document.frontmatter.description)?.trim();
  if (existingDescription && existingDescription !== body) return "readme";
  if (
    body.includes("\n") ||
    body.length > DESCRIPTION_LIMIT ||
    /(^|\n)\s{0,3}(?:[#>*-]|\d+[.)])\s/.test(body) ||
    /\[[^\]]+\]\([^)]*\)|\[\[[^\]]+\]\]|`[^`]+`|\*\*|__|~~/.test(body)
  ) {
    return "readme";
  }
  return "description";
}

function sourceMetadataFor(
  source: LegacySource,
  pathMap: Map<string, string>,
  conflicts: MigrationConflict[],
): Record<string, unknown> {
  const metadata = cloneRecord(source.metadata);
  if (source.bodyDisposition === "description" && source.document.body.trim()) {
    const body = source.document.body.trim();
    const current = stringValue(metadata.description)?.trim();
    if (Object.prototype.hasOwnProperty.call(metadata, "description") && typeof metadata.description !== "string") {
      addConflict(conflicts, source.path, "frontmatter description must be a string when migrating a plain body");
    } else if (current && current !== body) {
      addConflict(conflicts, source.path, "frontmatter description conflicts with the plain Markdown body");
    } else if (!current) {
      metadata.description = body;
    }
  }
  if (source.kind === "query-file") {
    const oldOrder = metadata.childOrder;
    if (oldOrder !== undefined) {
      const resultOrder = pathArray(oldOrder, source.path, conflicts)
        .map((path) => pathMap.get(path) ?? path);
      if (metadata.resultOrder !== undefined) {
        const existingResultOrder = pathArray(metadata.resultOrder, source.path, conflicts)
          .map((path) => pathMap.get(path) ?? path);
        if (!deepEqual(existingResultOrder, resultOrder)) {
          addConflict(conflicts, source.path, "frontmatter resultOrder conflicts with childOrder");
        }
      }
      metadata.resultOrder = resultOrder;
      delete metadata.childOrder;
    }
  }
  const type = source.kind === "query-file" ? "query" : "todo";
  if (metadata.type === undefined) metadata.type = type;
  else if (metadata.type !== type) {
    addConflict(conflicts, source.path, `legacy metadata type ${JSON.stringify(metadata.type)} conflicts with ${type}`);
  }
  return rewriteMetadataReferences(
    metadata,
    source.kind === "query-file",
    pathMap,
    source.path,
    conflicts,
  );
}

function mergeMetadata(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  path: string,
  source: LegacySource | null,
  conflicts: MigrationConflict[],
): Record<string, unknown> {
  const result = cloneRecord(existing);
  for (const [key, value] of Object.entries(incoming)) {
    if (key === "childOrder" && source?.kind === "query-file") continue;
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      if (!deepEqual(result[key], value)) {
        addConflict(conflicts, path, `metadata field ${key} differs between canonical JSON and legacy frontmatter`);
      }
      continue;
    }
    result[key] = cloneValue(value);
  }
  if (source && result.type === undefined) result.type = source.kind === "query-file" ? "query" : "todo";
  if (source?.kind === "query-file" && Object.prototype.hasOwnProperty.call(result, "childOrder")) {
    const childOrder = result.childOrder;
    const converted = Array.isArray(childOrder) ? childOrder : [];
    if (result.resultOrder === undefined) result.resultOrder = cloneValue(converted);
    delete result.childOrder;
  }
  return result;
}

function buildFinalDirectoryEntries(
  scan: ScanResult,
  sources: LegacySource[],
  works: Map<string, DirectoryWork>,
  pathMap: Map<string, string>,
  conflicts: MigrationConflict[],
): void {
  const sourceByPath = new Map(sources.map((source) => [source.path, source]));
  for (const work of works.values()) {
    const existingEntries = work.existing?.entries ?? [];
    const finalEntries: string[] = [];
    for (const name of existingEntries) {
      if (name === METADATA_FILE || name === ORI_DIRECTORY) continue;
      const childPath = joinRelative(work.path, name);
      const source = sourceByPath.get(childPath);
      if (source) {
        const mapped = pathMap.get(childPath) ?? "";
        if (parentOf(mapped) === work.path && basenameSafe(mapped) !== work.path) {
          finalEntries.push(basenameSafe(mapped));
        }
        continue;
      }
      finalEntries.push(name);
    }
    for (const source of sources) {
      if (source.kind === "query-file" && parentOf(source.destinationPath) === work.path) {
        const name = basenameSafe(source.destinationPath);
        if (name && !finalEntries.includes(name)) finalEntries.push(name);
      }
    }
    if (work.source?.readmePath && parentOf(work.source.readmePath) === work.path) {
      const name = basenameSafe(work.source.readmePath);
      if (name && !finalEntries.includes(name)) finalEntries.push(name);
    }
    work.finalEntries = [...new Set(finalEntries)];
    if (work.source?.bodyDisposition === "readme" && work.source.readmePath) {
      const body = work.source.document.body;
      work.readmeContent = body;
    }
    const duplicate = finalEntries.find((name, index) => finalEntries.indexOf(name) !== index);
    if (duplicate) addConflict(conflicts, work.path, `directory order has duplicate final entry ${duplicate}`);
  }
}

function desiredOrder(
  work: DirectoryWork,
  currentOrder: unknown,
  pathMap: Map<string, string>,
  conflicts: MigrationConflict[],
): string[] {
  const physical = new Set(work.finalEntries);
  const oldOrder = currentOrder === undefined
    ? []
    : Array.isArray(currentOrder)
      ? currentOrder.filter((value): value is string => typeof value === "string")
      : null;
  if (oldOrder === null) {
    addConflict(conflicts, joinRelative(work.path, METADATA_FILE), "order must be an array of local filenames");
  }
  const result: string[] = [];
  for (const value of oldOrder ?? []) {
    if (value === METADATA_FILE || value === ORI_DIRECTORY) continue;
    if (value.includes("/") || value.includes("\\") || value.includes("\0")) {
      addConflict(conflicts, joinRelative(work.path, METADATA_FILE), `order entry is not a local filename: ${value}`);
      continue;
    }
    const mapped = pathMap.get(joinRelative(work.path, value));
    const mappedName = mapped === undefined
      ? value
      : mapped === work.path
        ? null
        : parentOf(mapped) === work.path
          ? basenameSafe(mapped)
          : null;
    if (mappedName && physical.has(mappedName) && !result.includes(mappedName)) result.push(mappedName);
  }
  for (const name of work.finalEntries) {
    if (!result.includes(name)) result.push(name);
  }
  return result;
}

function rewriteMetadataReferences(
  metadata: Record<string, unknown>,
  isQuery: boolean,
  pathMap: Map<string, string>,
  path: string,
  conflicts: MigrationConflict[],
): Record<string, unknown> {
  const result = cloneRecord(metadata);
  if (typeof result.query === "string") result.query = rewriteQueryExpression(result.query, pathMap);
  if (isQuery && result.resultOrder !== undefined && !Array.isArray(result.resultOrder)) {
    addConflict(conflicts, path, "query resultOrder must be an array of root-relative paths");
  }
  if (Array.isArray(result.resultOrder)) {
    result.resultOrder = result.resultOrder.map((value) => {
      if (typeof value !== "string") return value;
      const normalized = normalizeRootPath(value);
      if (normalized === null) {
        addConflict(conflicts, path, `query resultOrder contains an invalid path: ${value}`);
        return value;
      }
      return pathMap.get(normalized) ?? normalized;
    });
  }
  if (isQuery && Array.isArray(result.childOrder)) {
    const converted = result.childOrder.map((value) =>
      typeof value === "string" ? pathMap.get(normalizeRootPath(value) ?? value) ?? value : value,
    );
    if (result.resultOrder !== undefined && !deepEqual(result.resultOrder, converted)) {
      addConflict(conflicts, path, "metadata resultOrder conflicts with legacy childOrder");
    }
    result.resultOrder = converted;
    delete result.childOrder;
  }
  if (Array.isArray(result.links)) {
    // Links may be URLs or arbitrary text; only a link that resolves to a
    // migrated workspace path is rewritten, everything else stays byte-for-byte.
    result.links = result.links.map((value) => {
      if (typeof value !== "string") return value;
      const normalized = normalizeRootPath(value);
      const mapped = normalized === null ? undefined : pathMap.get(normalized);
      return mapped ?? value;
    });
  }
  for (const key of ["next", "parent", "targetPath"]) {
    if (typeof result[key] !== "string") continue;
    const normalized = normalizeRootPath(result[key]);
    if (normalized && pathMap.has(normalized)) result[key] = pathMap.get(normalized);
  }
  return result;
}

function hasPathBearingMetadata(metadata: Record<string, unknown>): boolean {
  return ["query", "resultOrder", "childOrder", "links", "next", "parent", "targetPath"]
    .some((key) => Object.prototype.hasOwnProperty.call(metadata, key));
}

function rewriteQueryExpression(value: string, pathMap: Map<string, string>): string {
  return value.replace(/(^|\s)(-?(?:path|directory|linked-from):)([^\s"']+)/g, (_match, prefix: string, field: string, raw: string) => {
    const normalized = normalizeRootPath(raw);
    const replacement = normalized ? pathMap.get(normalized) ?? normalized : raw;
    return `${prefix}${field}${replacement}`;
  });
}

function pathArray(value: unknown, sourcePath: string, conflicts: MigrationConflict[]): string[] {
  if (!Array.isArray(value)) {
    addConflict(conflicts, sourcePath, "query childOrder must be an array of root-relative paths");
    return [];
  }
  return value.flatMap((item) => {
    if (typeof item !== "string") {
      addConflict(conflicts, sourcePath, "query childOrder contains a non-string path");
      return [];
    }
    const normalized = normalizeRootPath(item);
    if (normalized === null) {
      addConflict(conflicts, sourcePath, `query childOrder contains an invalid path: ${item}`);
      return [];
    }
    return [normalized];
  });
}

function rewriteMarkdown(
  sourcePath: string,
  content: string,
  destinationPath: string,
  pathMap: Map<string, string>,
  conflicts: MigrationConflict[],
): string {
  let references;
  try {
    references = parseMarkdownReferences(sourcePath, content);
  } catch (error) {
    addConflict(conflicts, sourcePath, `could not parse Markdown references: ${error instanceof Error ? error.message : String(error)}`);
    return content;
  }
  let result = content;
  for (const reference of [...references].reverse()) {
    if (!reference.targetPath) continue;
    const target = pathMap.get(reference.targetPath) ?? reference.targetPath;
    if (target === reference.targetPath && sourcePath === destinationPath) continue;
    const replacement = renderMovedReference(reference, sourcePath, destinationPath, target);
    result = `${result.slice(0, reference.start)}${replacement}${result.slice(reference.end)}`;
  }
  return result;
}

function rewrittenSymlinkTarget(
  path: string,
  target: string,
  pathMap: Map<string, string>,
  conflicts: MigrationConflict[],
): string | null {
  if (!target || target.startsWith("/") || target.includes("\0")) return target;
  const resolved = normalizeRootPath(posix.join(posix.dirname(path), target));
  if (resolved === null) return target;
  const mapped = pathMap.get(resolved);
  if (!mapped) return target;
  let replacement = posix.relative(posix.dirname(path), mapped) || ".";
  if (target.startsWith("./") && !replacement.startsWith(".")) replacement = `./${replacement}`;
  return replacement;
}

async function scanWorkspace(root: string, ignore: IgnorePolicy, conflicts: MigrationConflict[]): Promise<ScanResult> {
  const files = new Map<string, FileSnapshot>();
  const directories = new Map<string, DirectorySnapshot>();
  const walk = async (path: string): Promise<void> => {
    const absolutePath = joinAbsolute(root, path);
    let entries;
    try {
      entries = await readdir(absolutePath, { withFileTypes: true });
    } catch (error) {
      addConflict(conflicts, path, `could not read directory: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    const names: string[] = [];
    for (const entry of entries) {
      const childPath = joinRelative(path, entry.name);
      if (ignore.isIgnored(childPath, entry.isDirectory())) continue;
      if (entry.isDirectory()) {
        names.push(entry.name);
        await walk(childPath);
        continue;
      }
      if (entry.isSymbolicLink()) {
        names.push(entry.name);
        try {
          const target = await readlink(joinAbsolute(root, childPath));
          files.set(childPath, {
            path: childPath,
            absolutePath: joinAbsolute(root, childPath),
            kind: "symlink",
            target,
            digest: digest(`symlink:${target}`),
          });
        } catch (error) {
          addConflict(conflicts, childPath, `could not read symlink: ${error instanceof Error ? error.message : String(error)}`);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      names.push(entry.name);
      try {
        if (needsContent(childPath)) {
          const content = await readFile(joinAbsolute(root, childPath), "utf8");
          files.set(childPath, {
            path: childPath,
            absolutePath: joinAbsolute(root, childPath),
            kind: "file",
            content,
            digest: digest(content),
          });
        } else {
          // Keep ordinary entries visible for collision/order checks, but do
          // not decode potentially huge or binary payloads just to discover
          // that they are not migration inputs.
          files.set(childPath, {
            path: childPath,
            absolutePath: joinAbsolute(root, childPath),
            kind: "file",
          });
        }
      } catch (error) {
        addConflict(conflicts, childPath, `could not read file: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const metadataPath = joinRelative(path, METADATA_FILE);
    const metadataFile = files.get(metadataPath);
    let metadata: Record<string, unknown> | null = null;
    let metadataDigest: string | undefined;
    if (metadataFile?.kind === "file") {
      metadataDigest = metadataFile.digest;
      try {
        metadata = parseMetadata(metadataFile.content ?? "");
      } catch (error) {
        addConflict(conflicts, metadataPath, error instanceof Error ? error.message : String(error));
      }
    } else if (metadataFile?.kind === "symlink") {
      addConflict(conflicts, metadataPath, "directory metadata must be a regular JSON file");
    }
    directories.set(path, {
      path,
      absolutePath,
      entries: names,
      metadata,
      metadataDigest,
    });
  };
  await walk("");
  return { files, directories };
}

function needsContent(path: string): boolean {
  return path === METADATA_FILE ||
    path.endsWith(`/${METADATA_FILE}`) ||
    path.endsWith(".md") ||
    path.endsWith(".block");
}

async function loadIgnorePolicy(root: string, conflicts: MigrationConflict[]): Promise<IgnorePolicy> {
  const configured = await configuredIgnoreRules(root, conflicts);
  const policy = createIgnore().add([
    ".git/",
    "node_modules/",
    `${CACHE_DIRECTORY}/`,
    `${TRASH_DIRECTORY}/`,
    ...configured,
  ]);
  try {
    policy.add(await readFile(join(root, ".gitignore"), "utf8"));
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
  return {
    policy,
    isIgnored(path: string, directory: boolean): boolean {
      if (path === ORI_DIRECTORY || path === VIEWS_DIRECTORY) return false;
      if (path.startsWith(`${VIEWS_DIRECTORY}/`)) {
        const relativeViewPath = path.slice(`${VIEWS_DIRECTORY}/`.length);
        // The views exception must not turn a nested dependency or VCS
        // directory into a traversal root. Applying the same policy to the
        // path relative to views also honors ordinary ignored subdirectories
        // inside the explicitly included saved-query area.
        if (relativeViewPath.split("/").some((part) => part === ".git" || part === "node_modules")) return true;
        return policy.ignores(directory ? `${relativeViewPath}/` : relativeViewPath);
      }
      if (path === CACHE_DIRECTORY || path.startsWith(`${CACHE_DIRECTORY}/`)) return true;
      if (path === TRASH_DIRECTORY || path.startsWith(`${TRASH_DIRECTORY}/`)) return true;
      if (path === ORI_DIRECTORY || path.startsWith(`${ORI_DIRECTORY}/`)) return true;
      return policy.ignores(directory ? `${path}/` : path);
    },
  };
}

async function configuredIgnoreRules(
  root: string,
  conflicts: MigrationConflict[],
): Promise<string[]> {
  const rules = (process.env.ORI_IGNORE ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const settingsPath = join(root, ORI_DIRECTORY, "settings.json");
  try {
    const parsed: unknown = JSON.parse(await readFile(settingsPath, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed);
      for (const key of ["ignore", "ignores", "ignoreRules"]) {
        const value = entries.find(([entryKey]) => entryKey === key)?.[1];
        if (value === undefined) continue;
        if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
          addConflict(conflicts, ".ori/settings.json", `${key} must be an array of ignore-rule strings`);
          continue;
        }
        rules.push(...value);
      }
    }
  } catch (error) {
    if (!isErrno(error, "ENOENT")) {
      addConflict(conflicts, ".ori/settings.json", `could not read configured ignore rules: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return rules;
}

async function validateWorkspace(workspace: string): Promise<string> {
  if (!workspace || workspace.startsWith("-")) throw new Error("workspace argument is required");
  const root = resolve(workspace);
  const rootStats = await lstat(root);
  if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) throw new Error(`workspace is not a real directory: ${workspace}`);
  const marker = await lstat(join(root, ORI_DIRECTORY)).catch(() => null);
  if (!marker || !marker.isDirectory() || marker.isSymbolicLink()) {
    throw new Error(`not an Ori workspace (missing real ${ORI_DIRECTORY}/ directory): ${workspace}`);
  }
  return root;
}

function parseMarkdownDocument(source: string): ParsedDocument {
  const match = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)([\s\S]*)$/.exec(source);
  if (!match) return { frontmatter: {}, body: source, hasFrontmatter: false, valid: true };
  try {
    const document = parseDocument(match[1] ?? "", { logLevel: "silent" });
    if (document.errors.length > 0) return { frontmatter: {}, body: source, hasFrontmatter: true, valid: false };
    const parsed: unknown = document.toJS();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { frontmatter: {}, body: source, hasFrontmatter: true, valid: false };
    }
    return {
      frontmatter: Object.fromEntries(Object.entries(parsed)),
      body: (match[2] ?? "").replace(/^\r?\n/, ""),
      hasFrontmatter: true,
      valid: true,
    };
  } catch {
    return { frontmatter: {}, body: source, hasFrontmatter: true, valid: false };
  }
}

function parseMetadata(source: string): Record<string, unknown> {
  const value: unknown = JSON.parse(source);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("directory metadata must be a JSON object");
  return Object.fromEntries(Object.entries(value));
}

function stateForFile(file: FileSnapshot | undefined, path: string): ExpectedState {
  if (!file) return missingState(path);
  return { path, kind: file.kind, digest: file.digest, ...(file.target === undefined ? {} : { target: file.target }) };
}

function missingState(path: string): ExpectedState {
  return { path, kind: "missing" };
}

async function verifyExpected(root: string, expected: ExpectedState): Promise<void> {
  const absolutePath = joinAbsolute(root, expected.path);
  let stats;
  try {
    stats = await lstat(absolutePath);
  } catch (error) {
    if (expected.kind === "missing" && isErrno(error, "ENOENT")) return;
    throw new Error(`workspace drift at ${expected.path}: expected ${expected.kind}`);
  }
  const kind: EntryKind = stats.isSymbolicLink() ? "symlink" : stats.isDirectory() ? "directory" : "file";
  if (kind !== expected.kind) throw new Error(`workspace drift at ${expected.path}: expected ${expected.kind}, found ${kind}`);
  if (kind === "file") {
    if (expected.digest === undefined) throw new Error(`migration plan has no file fingerprint for ${expected.path}`);
    const content = await readFile(absolutePath);
    if (expected.digest !== digest(content.toString("utf8"))) throw new Error(`workspace drift at ${expected.path}: file changed`);
  } else if (kind === "symlink" && expected.target !== undefined) {
    const target = await readlink(absolutePath);
    if (target !== expected.target) throw new Error(`workspace drift at ${expected.path}: symlink changed`);
  }
}

async function ensureDirectory(path: string, root: string): Promise<void> {
  const relativePath = relative(root, path).split(sep).join("/");
  if (!relativePath || relativePath === ".") return;
  let current = root;
  for (const part of relativePath.split("/")) {
    current = join(current, part);
    try {
      const stats = await lstat(current);
      if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error(`cannot create through non-directory ${current}`);
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error;
      await mkdir(current);
    }
  }
}

async function atomicWrite(path: string, content: string): Promise<void> {
  const temporary = `${path}.ori-migration-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  try {
    await writeFile(temporary, content, "utf8");
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function replaceSymlink(path: string, target: string, root: string): Promise<void> {
  const temporary = join(dirname(path), `.${posix.basename(path)}.ori-migration-${process.pid}-${Date.now()}`);
  await symlink(target, temporary);
  try {
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  void root;
}

async function discardCacheFile(path: string): Promise<void> {
  await rm(path, { force: true });
}

async function addCacheOperations(
  root: string,
  operations: MigrationOperation[],
  changes: MigrationChange[],
  warnings: string[],
): Promise<void> {
  let added = false;
  for (const name of ["index.sqlite", "index.sqlite-wal", "index.sqlite-shm", "search-history.sqlite", "search-history.sqlite-wal", "search-history.sqlite-shm"]) {
    const path = joinRelative(CACHE_DIRECTORY, name);
    const state = await snapshotState(root, path);
    if (!state || state.kind === "missing") continue;
    if (state.kind !== "file") continue;
    operations.push({ kind: "discard-cache", path, expected: state });
    changes.push({ action: "discard", path, detail: "discard disposable index after migration" });
    added = true;
  }
  if (added) warnings.push("Stop Ori before applying; disposable indexes are discarded after filesystem writes.");
}

async function snapshotState(root: string, path: string): Promise<ExpectedState | null> {
  const absolutePath = joinAbsolute(root, path);
  try {
    const stats = await lstat(absolutePath);
    if (stats.isSymbolicLink()) {
      return {
        path,
        kind: "symlink",
        target: await readlink(absolutePath),
        digest: digest(`symlink:${await readlink(absolutePath)}`),
      };
    }
    if (stats.isDirectory()) return { path, kind: "directory" };
    return { path, kind: "file", digest: digest((await readFile(absolutePath)).toString("utf8")) };
  } catch (error) {
    if (isErrno(error, "ENOENT")) return null;
    throw error;
  }
}

function deduplicateOperations(operations: MigrationOperation[]): MigrationOperation[] {
  const seen = new Set<string>();
  return operations.filter((operation) => {
    const key = `${operation.kind}:${operation.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function addConflict(conflicts: MigrationConflict[], path: string, message: string): void {
  if (conflicts.some((conflict) => conflict.path === path && conflict.message === message)) return;
  conflicts.push({ path, message });
}

function findSelectedTodoSource(path: string, sources: LegacySource[]): LegacySource | null {
  return sources.find((source) => source.kind === "todo-marker" && source.destinationPath === path) ?? null;
}

function joinRelative(parent: string, child: string): string {
  return parent ? `${parent}/${child}` : child;
}

function parentOf(path: string): string {
  const parent = posix.dirname(path);
  return parent === "." ? "" : parent;
}

function joinAbsolute(root: string, path: string): string {
  if (path === ".") return root;
  if (!isSafeRelativePath(path) && path !== "") throw new Error(`unsafe workspace path: ${path}`);
  return path ? join(root, ...path.split("/")) : root;
}

function basenameSafe(path: string): string {
  return path ? posix.basename(path) : "";
}

function normalizeRootPath(value: string): string | null {
  if (!value || value.includes("\\") || value.includes("\0") || value.startsWith("/")) return null;
  const withoutDot = value.replace(/^\.\//, "");
  const normalized = posix.normalize(withoutDot);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) return null;
  return normalized;
}

function isSafeRelativePath(path: string): boolean {
  return path === "" || normalizeRootPath(path) === path;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cloneValue(entry)]));
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, cloneValue(entry)]),
    );
  }
  return value;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => deepEqual(value, right[index]));
  }
  if (left && typeof left === "object" && right && typeof right === "object") {
    const leftEntries = Object.entries(left).sort(([a], [b]) => a.localeCompare(b));
    const rightEntries = Object.entries(right).sort(([a], [b]) => a.localeCompare(b));
    return leftEntries.length === rightEntries.length && leftEntries.every(([key, value], index) => {
      const rightEntry = rightEntries[index];
      return rightEntry?.[0] === key && deepEqual(value, rightEntry[1]);
    });
  }
  return false;
}

function isErrno(error: unknown, code: string): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === code;
}

function printPlan(plan: MigrationPlan, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify({
      version: plan.version,
      root: plan.root,
      conflicts: plan.conflicts,
      warnings: plan.warnings,
      changes: plan.changes,
      operationCount: plan.operations.length,
    }, null, 2)}\n`);
    return;
  }
  process.stdout.write(`Ori directory metadata migration for ${plan.root}\n`);
  if (plan.conflicts.length > 0) {
    process.stdout.write(`Conflicts (${plan.conflicts.length}):\n`);
    for (const conflict of plan.conflicts) process.stdout.write(`  ${conflict.path}: ${conflict.message}\n`);
  }
  for (const warning of plan.warnings) process.stdout.write(`Warning: ${warning}\n`);
  process.stdout.write(plan.changes.length === 0 ? "No changes.\n" : `Planned changes (${plan.changes.length}):\n`);
  for (const change of plan.changes) process.stdout.write(`  ${change.action.padEnd(7)} ${change.path} — ${change.detail}\n`);
}

function parseCli(args: string[]): { workspace: string; apply: boolean; json: boolean } {
  let apply = false;
  let json = false;
  let workspace: string | undefined;
  for (const arg of args) {
    if (arg === "--apply") apply = true;
    else if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write("Usage: bun scripts/migrate-directory-metadata.ts [--json] [--apply] WORKSPACE\n\nDry-run is the default. --apply is intentionally explicit.\n");
      process.exit(0);
    } else if (arg.startsWith("-")) throw new Error(`unknown option: ${arg}`);
    else if (workspace) throw new Error("exactly one workspace argument is required");
    else workspace = arg;
  }
  if (!workspace) throw new Error("workspace argument is required; refusing to default to the current directory");
  return { workspace, apply, json };
}

async function main(): Promise<void> {
  try {
    const options = parseCli(process.argv.slice(2));
    const plan = await buildMigrationPlan(options.workspace);
    printPlan(plan, options.json);
    if (plan.conflicts.length > 0) {
      process.exitCode = 2;
      return;
    }
    if (!options.apply) return;
    await applyMigrationPlan(plan);
    process.stdout.write("Applied migration.\n");
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
