import { Hono, type Context } from "hono";
import { describeRoute, validator } from "#route-docs";
import { appendFile, mkdir, readFile, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { localDateInTimeZone, normalizeIdentity } from "./todo-metadata";
import { parseCalendarEventReference, type OriCalendar } from "./calendar";
import { eventLocalDate, sameTodoEvent, type TodoEvent } from "../shared/calendar-event";
import { addressUrl } from "../shared/address";
import { isTodoTerminalStatus } from "../shared/todo";
import { displayKind } from "../shared/item-display";
import {
  OriBaseConfigSchema,
  OriSettingsUpdateInputSchema,
  OriViewStateSchema,
  OriViewStateUpdateSchema,
  OriChangesPollInputSchema,
  OriInteractionReportSchema,
  OriCommandUsageReportSchema,
  OriChangesPollResultSchema,
  OriRunningClientReportSchema,
  OriRunningClientReportResultSchema,
  OriRunningClientListSchema,
  OriRunningClientOpenInputSchema,
  OriRunningClientOpenResultSchema,
  OriCompleteTodoInputSchema,
  OriCompleteTodosInputSchema,
  OriCompleteTodosResultSchema,
  OriCopyItemInputSchema,
  OriFileCreateInputSchema,
  OriLinkClipInputSchema,
  OriFileCreateManyInputSchema,
  OriFileReplaceBlankInputSchema,
  OriFileShiftManyInputSchema,
  OriFileShiftManyResultSchema,
  OriFileConvertToTodosInputSchema,
  OriFileConvertToTodosResultSchema,
  OriViewDropInputSchema,
  OriViewDropResultSchema,
  OriViewMoveInputSchema,
  OriViewMoveResultSchema,
  OriViewRemoveInputSchema,
  OriViewRemoveResultSchema,
  type OriViewContext,
  OriMoveAndLeaveLinksInputSchema,
  OriMoveAndLinkInputSchema,
  OriMoveAndLinkResultSchema,
  OriPasteInputSchema,
  OriDirectoryCreateInputSchema,
  OriSymlinkCreateInputSchema,
  OriQueryCreateInputSchema,
  OriItemContentSchema,
  OriItemContentInputSchema,
  OriLocalFileInputSchema,
  OriLocalFileSchema,
  OriSqlInputSchema,
  OriSqlResultSchema,
  OriDatabaseCreateInputSchema,
  OriItemContentUpdateInputSchema,
  OriItemListSchema,
  OriItemPathInputSchema,
  OriLiveItemsInputSchema,
  OriLiveItemsResultSchema,
  OriItemSchema,
  OriItemSearchInputSchema,
  OriTodoBlockTimeInputSchema,
  OriTodoLinkEventInputSchema,
  OriIndexStatusSchema,
  OriMoveItemInputSchema,
  OriMoveItemResultSchema,
  OriMoveItemsInputSchema,
  OriMoveItemsResultSchema,
  OriOpenCodeSessionSearchInputSchema,
  OriOpenCodeSessionViewInputSchema,
  OriLinkMarkReadInputSchema,
  OriLinkSearchInputSchema,
  OriLinkSearchResultSchema,
  OriLinkSendInputSchema,
  OriPluginCommandsResultSchema,
  OriCommandOptionsInputSchema,
  OriCommandOptionsResultSchema,
  OriCommandRunInputSchema,
  OriCommandRunResultSchema,
  OriOpenCodeSessionSearchResultSchema,
  OriOpenCodeSessionSummarySchema,
  OriDirectoryDisplayInputSchema,
  OriDirectorySchema,
  OriItemDisplayInputSchema,
  OriDirectoryListInputSchema,
  OriDocumentReadInputSchema,
  OriDocumentWriteInputSchema,
  OriDocumentPatchInputSchema,
  OriDocumentSchema,
  OriFacetsInputSchema,
  OriFacetsResultSchema,
  OriQueryEvaluateInputSchema,
  OriQueryGetInputSchema,
  OriQueryResultSchema,
  OriFieldOrderInputSchema,
  OriListingUpdateInputSchema,
  OriQueryClearOrderInputSchema,
  OriQueryRemoveInputSchema,
  OriRenameItemInputSchema,
  OriRenameItemResultSchema,
  OriReorderInputSchema,
  OriReorderItemsInputSchema,
  OriReorderItemsResultSchema,
  OriRemoveInputSchema,
  OriRemoveResultSchema,
  OriTodoCompleteResultSchema,
  OriTodoCreateInputSchema,
  OriTodoLogAppendInputSchema,
  OriCommentAddInputSchema,
  OriDecisionCreateInputSchema,
  OriDecisionReadSchema,
  OriDecisionUpdateInputSchema,
  OriDecisionWithdrawInputSchema,
  OriCommentListInputSchema,
  OriCommentListResultSchema,
  OriCommentPathInputSchema,
  OriCommentSchema,
  OriCommentUpdateInputSchema,
  OriTodoLogEntrySchema,
  OriTodoLogListResultSchema,
  OriTodoStatusesSchema,
  OriTodoSchema,
  OriTodoScheduleLaterInputSchema,
  OriTodoScheduleLaterResultSchema,
  OriTodoScheduleManyInputSchema,
  OriTodoScheduleManyResultSchema,
  OriTodoUpdateManyInputSchema,
  OriTodoUpdateManyResultSchema,
  OriOpenCodeAgentsInputSchema,
  OriOpenCodeAgentsResultSchema,
  OriTodoAssignInputSchema,
  OriTodoStartAgentInputSchema,
  OriTodoStartAgentResultSchema,
  OriMessageAgentInputSchema,
  OriMessageAgentResultSchema,
  OriTodoUpdateInputSchema,
  OriHistoryReceiptInputSchema,
  OriHistoryReleaseInputSchema,
  OriHistorySessionSchema,
  OriHistoryResultSchema,
  OriHistoryLatestSchema,
  OriTrashListResultSchema,
  OriTrashPreviewInputSchema,
  OriTrashPreviewSchema,
  OriTrashRestoreInputSchema,
  OriTrashRestoreResultSchema,
  OriTrashPasteCutInputSchema,
  OriTrashPasteCutResultSchema,
  OriTrashPasteCutManyInputSchema,
  OriTrashPasteCutManyResultSchema,
  OriTrashDeleteInputSchema,
  OriTrashDeleteResultSchema,
  OriTodoBlockedSchema,
} from "./contracts";
import type { OriHistoryLatest } from "../shared/history";
import type { RustMutationService, TodoUpdatePatch } from "./rust/mutations";
import type { RustTrashService } from "./rust/trash";
import type { RustFiles } from "./rust/files";
import { resolvePlacement } from "./placement";
import { addFile, createDatabase } from "./add-file";
import { validateGroup, validateQuery, validateQueryField } from "./query-validation";
import { OriRepositoryError } from "./repository-error";
import type { OriWorkspaceSettings } from "./settings";
import { readViewState, type OriViewState } from "./view-state";
import type { OriPlugins } from "./plugins";
import { buildItemMessage, buildTodoMessage } from "../shared/session-prompt";
import { isLinkFilePath, openCodeSessionUri, parseLinkFile, remoteLinkOfFile } from "./link";
import { rawMediaType } from "./media-types";
import { cacheRemoteFile } from "./remote-file";
import { currentHost, runSql } from "./database-link";
import { ErrorStringSchema, jsonContent } from "./shared";
import type { OriRunningClients } from "./clients";
import { isCommentPath } from "./workspace-format";
import { isTodoWithQuery, parseDirectoryText, plainTitleText } from "../shared/directory";
import { groupValues } from "../shared/view-fill";
import { OriChangeTracker } from "./change-tracker";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { COMMAND_USAGE_LOG } from "../shared/command-usage";
import { offCriticalPath, onCriticalPath } from "./critical-path";
import { WorkspaceMigrations, MigrationStatusSchema, MigrationResultSchema } from "./migrations";
import { z } from "zod";
import { todayLocalDate } from "../shared/todo";
import { quickSchedule } from "../client/view";
import { GROUPINGS } from "../shared/layout";
import { listingGroups } from "../shared/query-groups";
import type { OriHistoryCapture, OriHistoryExecution, RustHost } from "./rust/host";
import { createRustReadHandlers } from "./rust/routes";
import type { OriTodo } from "./contracts";

export interface OriRoutesDependencies {
  migrations: WorkspaceMigrations;
  repository: RustFiles;
  changes: OriChangeTracker;
  mutations: RustMutationService;
  trash: RustTrashService;
  hasHistorySession(clientId: string): boolean;
  openHistorySession(clientId: string): Promise<void>;
  rust: RustHost;
  closeHistorySession(clientId: string): Promise<void>;
  recordHistoryExecution(
    clientId: string,
    execution: Pick<OriHistoryExecution<unknown>, "receipt" | "error" | "uncapturedEffects">,
  ): void;
  latestHistoryFor(clientId: string): OriHistoryLatest;
  plugins: OriPlugins;
  calendar: OriCalendar;
  runningClients: OriRunningClients;
  config: {
    workspaceRoot: string;
    trashParent: string;
  };
  readSettings(): Promise<OriWorkspaceSettings>;
  dispose?: () => Promise<void>;
}

const READ_ONLY_POST_ROUTES = new Set([
  "/history/open", "/history/close", "/history/release", "/telemetry/interactions", "/telemetry/commands",
  "/migrations/preview",
  "/changes/poll",
  "/opencode/sessions/search",
  "/opencode/agents",
  "/link/search",
  "/link/send",
  "/plugins/commands",
  "/plugins/command/options",
  "/plugins/command/run",
  "/todo/get",
  "/todo/statuses",
  "/todo/logs/list",
  "/comments/list",
  "/comments/get",
  "/decision/get",
  "/query/evaluate",
  "/query/get",
  "/facets",
  "/directory/list",
  "/document/read",
  "/get",
  "/fs/read",
  "/database/sql",
  "/search",
  "/index/status",
  "/history/latest",
  "/clients/report",
  "/clients/list",
  "/clients/open",
]);

/**
 * Routes that read or write exact paths straight from the filesystem, so they
 * skip catch-up and never wait for a first index build. Their writes still
 * publish what they change. A handler whose input does need the index (a
 * blocker id, placement beside a query result, a directory document) catches
 * up itself first.
 */
const PATH_LOCAL_ROUTES = new Set([
  "/link/search",
  "/link/send",
  "/plugins/commands",
  "/plugins/command/options",
  "/clients/report",
  "/clients/list",
  "/clients/open",
  "/telemetry/interactions",
  "/telemetry/commands",
  "/config",
  "/get",
  "/fs/image",
  "/fs/read",
  "/fs/write",
  "/fs/add",
  "/fs/local",
  "/database/sql",
  "/database/create",
  "/document/read",
  "/document/write",
  "/document/patch",
  "/todo/get",
  "/todo/create",
  "/todo/update",
  "/todo/complete",
  "/todo/logs/list",
  "/todo/logs/append",
  "/comments/list",
  "/comments/get",
  "/comments/add",
  "/comments/update",
  "/decision/create",
  "/decision/update",
  "/decision/get",
]);

/** The routes the engine's shared route table (`core/ori-host`) serves too, as the iOS app answers them; `rust/routes.test.ts` keeps them in it. */
export const SHARED_TABLE_ROUTES = new Set([
  "/list", "/get", "/search", "/query/evaluate", "/query/get", "/todo/statuses",
  "/index/status", "/index/refresh", "/index/rebuild",
  "/history/open", "/history/close", "/history/latest", "/history/undo", "/history/redo", "/history/release",
  "/todo/create", "/todo/update", "/todo/update-many", "/todo/complete", "/todo/complete-many", "/todo/schedule-later", "/todo/schedule-many",
  "/comments/add", "/comments/update",
  "/file/create", "/file/create-many", "/directory/create", "/symlink/create", "/query/create",
  "/move", "/move-many", "/copy", "/paste", "/rename", "/remove", "/reorder", "/reorder-many",
  "/display/set", "/display/set-default",
  "/trash/list", "/trash/restore", "/trash/delete-permanently", "/trash/preview",
  "/move-and-leave-links", "/move-and-link", "/file/shift-many", "/facets",
  "/fs/write", "/fs/read", "/todo/get",
  "/comments/list", "/comments/get",
  "/settings/update", "/view-state/update", "/listing/update", "/field-order/set", "/query/remove", "/query/order/clear",
  "/document/read", "/document/write", "/document/patch", "/file/replace-blank", "/file/convert-to-todos", "/view/drop", "/view/remove",
  "/decision/create", "/decision/update",
]);

/** Adds the event, and schedules an unscheduled todo On the event's date (SCH-10). */
function linkEventPatch(todo: OriTodo, event: TodoEvent, timeZone?: string): TodoUpdatePatch {
  const events = [...todo.events.filter((existing) => !sameTodoEvent(existing, event)), event];
  if (todo.schedule?.from || todo.schedule?.by) return { events };
  const date = eventLocalDate(event, timeZone);
  return { events, schedule: { ...todo.schedule, from: date, by: date } };
}

function slugify(value: string): string {
  return plainTitleText(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

function historyClientId(context: Context): string {
  const clientId = context.req.header(ORI_CLIENT_HEADER)?.trim();
  if (!clientId) throw new OriRepositoryError(`The ${ORI_CLIENT_HEADER} header is required for undo history`);
  return clientId;
}

/** A comment a plugin adds without an author is authored as the plugin, the client the request came from. */
function withPluginAuthor<Input extends { author?: string | null }>(context: Context, input: Input): Input {
  const client = context.req.header(ORI_CLIENT_HEADER)?.trim();
  return input.author === undefined && client?.startsWith("plugin:") ? { ...input, author: client } : input;
}

function historyErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function reportHistoryExecution<Result>(
  context: Context,
  execution: OriHistoryExecution<Result>,
): Response | null {
  if (execution.receipt) {
    context.header("x-ori-history-receipt", execution.receipt.id);
    context.header("x-ori-history-label", encodeURIComponent(execution.receipt.label));
  }
  if (execution.uncapturedEffects.length) {
    context.header("x-ori-history-uncaptured", encodeURIComponent(JSON.stringify(execution.uncapturedEffects)));
  }
  if (execution.error === undefined) return null;
  const body = {
    error: historyErrorMessage(execution.error),
    receipt: execution.receipt,
    uncapturedEffects: execution.uncapturedEffects,
  };
  const status = execution.error instanceof OriRepositoryError ? execution.error.status : 500;
  if (status === 400) return context.json(body, 400);
  if (status === 404) return context.json(body, 404);
  if (status === 409) return context.json(body, 409);
  return context.json(body, 500);
}

function requireHistoryValue<Result>(execution: OriHistoryExecution<Result>): Result {
  if (execution.error !== undefined) throw execution.error;
  if (execution.value === undefined) throw new Error("History action produced no result");
  return execution.value;
}


export function createOriRoutes({
  migrations,
  repository,
  changes,
  mutations,
  trash,
  rust,
  hasHistorySession,
  openHistorySession,
  closeHistorySession,
  recordHistoryExecution,
  latestHistoryFor,
  plugins,
  calendar,
  runningClients,
  config,
  readSettings,
}: OriRoutesDependencies) {
  /**
   * Creates a todo, filling its empty fields from the view it is made in and,
   * when it fits that view's query, creating it in the Todos destination as a
   * result placed beside its anchor (QRY-13, QRY-14).
   */
  const createTodoInView = async (input: {
    parentPath: string;
    title: string;
    description?: string;
    fields: Record<string, unknown>;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
    asOf?: string;
    timeZone?: string;
    view?: OriViewContext;
  }) => {
    return rust.createTodoInView(input, (await readSettings()).todoParent);
  };

  const baseConfig = (settings: OriWorkspaceSettings) => ({
    ...config,
    hidden: settings.hidden,
    filter: settings.filter,
    defaultParent: settings.defaultParent,
    todoParent: settings.todoParent,
    viewParent: settings.viewParent,
    notesParent: settings.notesParent,
    favourites: settings.favourites,
    opencodeServers: settings.opencodeServers,
    ignore: settings.ignore,
    gitignore: settings.gitignore,
  });
  /** A directory document write or patch in the engine, then the document as it reads after it (a query's results come from the index the write has refreshed). */
  const rustDocument = async (op: "document-write" | "document-patch", input: { path: string }) => {
    await rust.coordinator.ensureFresh();
    await rust.mutate({ op, ...input });
    return rust.engine.call<z.infer<typeof OriDocumentSchema>>("document-read", input);
  };
  const blockerId = (item: import("./contracts").OriItem) => {
    const by = item.type === "todo" ? OriTodoBlockedSchema.safeParse(item.frontmatter.blocked) : null;
    return by?.success ? by.data.by ?? null : null;
  };
  const commentAuthor = (item: import("./contracts").OriItem) =>
    (item.type === "comment" || item.type === "decision") && typeof item.frontmatter.author === "string" ? item.frontmatter.author : null;
  /** Adds live details, in input order. A result may still carry what its input carried beyond an item; `hydrateItems` strips that. */
  const hydrate = async (items: Array<import("./contracts").OriItem>, live = false) => {
    const blockerIds = new Set(items.flatMap((item) => blockerId(item) ?? []));
    const [attached, authorTitles, blockers] = await Promise.all([
      plugins.attach(items, live),
      plugins.titles(items.flatMap((item) => [commentAuthor(item), item.latestComment?.author]), live),
      rust.todoReferences([...blockerIds]),
    ]);
    const blockersById = new Map(blockers.map((blocker) => [blocker.id, blocker]));
    return Promise.all(attached.map(async (item) => {
      const id = blockerId(item);
      if (id) {
        const blocker = blockersById.get(id);
        item = { ...item, blocker: blocker ? { id, path: blocker.path, title: blocker.title, terminal: isTodoTerminalStatus(blocker.status) } : null };
      }
      const author = commentAuthor(item);
      if (author && authorTitles.has(author)) item = { ...item, authorTitle: authorTitles.get(author) };
      const latestAuthor = item.latestComment?.author;
      if (item.latestComment && latestAuthor && authorTitles.has(latestAuthor)) {
        item = { ...item, latestComment: { ...item.latestComment, authorTitle: authorTitles.get(latestAuthor) } };
      }
      const target = item.link?.target;
      if (target?.kind !== "ori-heading") return item;
      try {
        // A link to a comment shows the comment's title; clients render it as a comment row.
        if (isCommentPath(target.entryPath)) {
          const comment = await repository.getItem(target.entryPath);
          return comment?.title ? { ...item, title: comment.title } : item;
        }
        const content = await repository.getContent(target.entryPath);
        const presentation = content.body === null
          ? null
          : parseDirectoryText(content.body.replace(/\r?\n$/, ""));
        return presentation?.kind === "heading" && presentation.text
          ? { ...item, title: presentation.text }
          : item;
      } catch {
        return item;
      }
    }));
  };
  const hydrateItems = async (items: Array<import("./contracts").OriItem>, live = false) =>
    (await hydrate(items, live)).map((item) => OriItemSchema.parse(item));
  const hydrateComments = async <T extends { author: string | null }>(comments: T[]): Promise<T[]> => {
    const titles = await plugins.titles(comments.map((comment) => comment.author));
    return comments.map((comment) => comment.author && titles.has(comment.author) ? { ...comment, authorTitle: titles.get(comment.author) } : comment);
  };
  const selectedItems = async (paths: string[]) => hydrateItems(await Promise.all(paths.map(async (path) => {
    const item = await repository.getItem(path);
    if (!item) throw new OriRepositoryError(`Not found: ${path}`, 404);
    return item;
  })));
  const requireConfiguredServer = async (serverId: string) => {
    if (!(await readSettings()).opencodeServers.includes(serverId)) {
      throw new OriRepositoryError(
        `OpenCode server is not configured for this workspace: ${serverId}`,
      );
    }
  };
  /** One write route at a time, so a route that makes several engine mutations is not interleaved with another. */
  let writes: Promise<unknown> = Promise.resolve();
  const workspaceMutationExclusive = <Result>(operation: () => Promise<Result>): Promise<Result> => {
    const run = writes.then(operation, operation);
    writes = run.catch(() => undefined);
    return run;
  };
  const executeHistory = async <Result>(
    clientId: string,
    label: string | ((value: Result | undefined) => string),
    run: (capture: OriHistoryCapture | null) => Promise<Result>,
  ): Promise<OriHistoryExecution<Result>> => {
    if (!hasHistorySession(clientId)) {
      return {
        value: await run(null),
        receipt: null,
        uncapturedEffects: [],
      };
    }
    const execution = await rust.execute(clientId, label, run);
    recordHistoryExecution(clientId, execution);
    return execution;
  };
  const entryLabel = async (path: string) => {
    const item = (await repository.getStorage(path).catch(() => null))?.item;
    return item?.title ?? item?.name ?? (path.split("/").at(-1) || "workspace root");
  };
  const createLabel = (name: string | undefined, fallback: string) => name?.trim() ? `Create ${name.trim().slice(0, 40)}` : fallback;
  const stepLabel = async (verb: string, paths: string[], destination?: string) => {
    const target = paths.length === 1 ? await entryLabel(paths[0]!) : `${paths.length} entries`;
    return destination === undefined ? `${verb} ${target}` : `${verb} ${target} to ${await entryLabel(destination)}`;
  };
  const clipLink = async (context: Context, clientId: string, raw: unknown): Promise<{ error: string } | { failure: Response } | { failure: null; item: import("./contracts").OriItem }> => {
    const parsed = OriLinkClipInputSchema.safeParse(raw);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid clip" };
    const { parentPath, url, title } = parsed.data;
    const label = (title ?? "").replace(/[\/\\\0-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || new URL(url).hostname;
    const execution = await executeHistory(clientId, "Clip link", async () =>
      mutations.create({ parentPath, title: label, name: `${label}.uri`, type: "file", body: `${url}\n`, position: "top" }));
    const failure = reportHistoryExecution(context, execution);
    return failure ? { failure } : { failure: null, item: requireHistoryValue(execution) };
  };
  const requireFileTarget = async (path: string) => {
    const storage = await repository.getStorage(path).catch(() => null);
    if (!storage) throw new OriRepositoryError(`Not found: ${path}`, 404);
    const target = storage.item.entryKind === "symlink" && storage.item.targetPath ? await repository.getStorage(storage.item.targetPath).catch(() => null) : storage;
    if (!target || target.item.entryKind !== "file") throw new OriRepositoryError(`Not a file: ${path}`);
    return target;
  };
  const stallLogPath = join(repository.workspaceRoot(), ".ori/cache/stalls.log");
  const rustReads = createRustReadHandlers({ host: rust, hydrate, hydrateItems, hydrateComments });
  /** A read route the engine answers, after the route's own validation. */
  const engineRead = async (c: Context) => (await rustReads[c.req.path.replace(/^\/api(?=\/)/, "")]!(c))!;
  return new Hono()
    .use("*", (c, next) => onCriticalPath(c.req.path, stallLogPath, async () => {
      const path = c.req.path.replace(/^\/api(?=\/)/, "");
      if (c.req.method !== "GET" && !READ_ONLY_POST_ROUTES.has(path)) await migrations.assertWritable();
      if (path.startsWith("/migrations/")) return next();
      if (!PATH_LOCAL_ROUTES.has(path)) await rust.coordinator.ensureFresh();
      return changes.withClient(c.req.header(ORI_CLIENT_HEADER) ?? null, () =>
        c.req.method === "POST" && !READ_ONLY_POST_ROUTES.has(path)
          ? workspaceMutationExclusive(next)
          : next(),
      );
    }))
    .onError((error, c) => {
      if (error instanceof OriRepositoryError) {
        return c.json({ error: error.message }, error.status);
      }
      if (error instanceof Error && Reflect.get(error, "code") === "EACCES") {
        const denied = String(Reflect.get(error, "path") ?? "");
        return c.json({ error: `Permission denied: ${denied.startsWith(repository.workspaceRoot()) ? denied.slice(repository.workspaceRoot().length).replace(/^\//, "") : denied}` }, 403);
      }
      throw error;
    })
    .get(
      "/migrations/status",
      describeRoute({ tags: ["ori"], operationId: "ori.migrations.status", summary: "Check workspace schema version", responses: { 200: { description: "Pending migrations", content: jsonContent(MigrationStatusSchema) } } }),
      async (c) => c.json(await migrations.status()),
    )
    .post(
      "/migrations/preview",
      describeRoute({ tags: ["ori"], operationId: "ori.migrations.preview", summary: "Preview pending migrations", responses: { 200: { description: "Migration preview", content: jsonContent(MigrationStatusSchema) } } }),
      validator("json", z.object({ includeHeld: z.boolean().default(false) })),
      async (c) => c.json(await offCriticalPath(() => migrations.status(true, c.req.valid("json").includeHeld))),
    )
    .post(
      "/migrations/run",
      describeRoute({ tags: ["ori"], operationId: "ori.migrations.run", summary: "Run workspace migrations", responses: { 200: { description: "Migration result", content: jsonContent(MigrationResultSchema) } } }),
      validator("json", z.object({ apply: z.boolean().default(false), includeHeld: z.boolean().default(false) })),
      async (c) => {
        const { apply, includeHeld } = c.req.valid("json");
        const result = await offCriticalPath(() => workspaceMutationExclusive(() => migrations.run(apply, includeHeld)));
        if (!result.dryRun) {
          await offCriticalPath(() => rust.coordinator.rebuild("explicit"));
          await changes.publish();
        }
        return c.json(result);
      },
    )
    .get(
      "/config",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.config.get",
        summary: "Get ori base paths",
        responses: {
          200: {
            description: "Configured item paths for this base",
            content: jsonContent(OriBaseConfigSchema),
          },
        },
      }),
      async (c) => {
        const settings = await readSettings();
        return c.json(baseConfig(settings));
      },
    )
    .post(
      "/history/open",
      describeRoute({
        tags: ["ori"], operationId: "ori.history.open", summary: "Open server-bound undo history",
        responses: { 200: { description: "History session state", content: jsonContent(OriHistorySessionSchema) } },
      }),
      async (c) => {
        await openHistorySession(historyClientId(c));
        return c.json({ open: true });
      },
    )
    .post(
      "/history/close",
      describeRoute({
        tags: ["ori"], operationId: "ori.history.close", summary: "Close the current client's undo history",
        responses: { 200: { description: "History session state", content: jsonContent(OriHistorySessionSchema) } },
      }),
      async (c) => {
        await closeHistorySession(historyClientId(c));
        return c.json({ open: false });
      },
    )
    .post(
      "/history/latest",
      describeRoute({
        tags: ["ori"], operationId: "ori.history.latest", summary: "Read the latest action receipt for this client",
        responses: {
          200: { description: "Latest server-captured action", content: jsonContent(OriHistoryLatestSchema) },
          404: { description: "No history session is open", content: jsonContent(ErrorStringSchema) },
        },
      }),
      async (c) => {
        const clientId = historyClientId(c);
        if (!hasHistorySession(clientId)) throw new OriRepositoryError("No undo history session is open", 404);
        return c.json(latestHistoryFor(clientId));
      },
    )
    .post(
      "/history/undo",
      describeRoute({
        tags: ["ori"], operationId: "ori.history.undo", summary: "Undo one server-captured action",
        responses: {
          200: { description: "Undo result and any redo receipt", content: jsonContent(OriHistoryResultSchema) },
          404: { description: "Receipt is not available to this client", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriHistoryReceiptInputSchema),
      async (c) => {
        const clientId = historyClientId(c);
        if (!hasHistorySession(clientId)) throw new OriRepositoryError("No undo history session is open", 404);
        return c.json(await rust.reverse("undo", clientId, c.req.valid("json").receiptId));
      },
    )
    .post(
      "/history/redo",
      describeRoute({
        tags: ["ori"], operationId: "ori.history.redo", summary: "Redo one server-captured action",
        responses: {
          200: { description: "Redo result and any undo receipt", content: jsonContent(OriHistoryResultSchema) },
          404: { description: "Receipt is not available to this client", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriHistoryReceiptInputSchema),
      async (c) => {
        const clientId = historyClientId(c);
        if (!hasHistorySession(clientId)) throw new OriRepositoryError("No undo history session is open", 404);
        return c.json(await rust.reverse("redo", clientId, c.req.valid("json").receiptId));
      },
    )
    .post(
      "/history/release",
      describeRoute({
        tags: ["ori"], operationId: "ori.history.release", summary: "Release receipts no longer retained by this client",
        responses: {
          200: { description: "Receipts released", content: jsonContent(OriHistorySessionSchema) },
          404: { description: "No history session is open", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriHistoryReleaseInputSchema),
      async (c) => {
        const clientId = historyClientId(c);
        if (!hasHistorySession(clientId)) throw new OriRepositoryError("No undo history session is open", 404);
        await rust.release(clientId, c.req.valid("json").receiptIds);
        return c.json({ open: true });
      },
    )
    .post(
      "/settings/update",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.settings.update",
        summary: "Update workspace settings without replacing unknown settings",
        responses: {
          200: { description: "Updated workspace configuration", content: jsonContent(OriBaseConfigSchema) },
          400: { description: "Invalid setting value", content: jsonContent(ErrorStringSchema) },
          409: { description: "A setting changed elsewhere", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriSettingsUpdateInputSchema),
      async (c) => {
        const { patch, expected } = c.req.valid("json");
        for (const field of ["defaultParent", "todoParent", "viewParent", "notesParent"] as const) {
          const path = patch[field];
          if (path === undefined) continue;
          const destination = await repository.getStorage(path);
          if (!destination || destination.isSymlink || destination.item.entryKind !== "directory") {
            throw new OriRepositoryError(`Invalid ${field} destination: ${path || "workspace root"} is not a container`);
          }
        }
        const clientId = c.req.header(ORI_CLIENT_HEADER) ?? "";
        const execution = await executeHistory(clientId, "Update workspace settings", async () => {
          await rust.mutate({ op: "update-settings", patch, expected });
          const settings = await readSettings();
          await changes.publish();
          if (patch.ignore !== undefined || patch.gitignore !== undefined) {
            // Newly ignored items are already indexed, so only a rebuild drops them.
            offCriticalPath(() => void rust.coordinator.rebuild("explicit").catch(() => undefined));
          }
          return baseConfig(settings);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        if (execution.value === undefined) throw new Error("Settings update produced no result");
        return c.json(execution.value);
      },
    )
    .get(
      "/view-state",
      describeRoute({
        tags: ["ori"], operationId: "ori.viewState.get", summary: "Read shared disclosure preferences",
        responses: { 200: { description: "Shared view state", content: jsonContent(OriViewStateSchema) } },
      }),
      async (c) => c.json(await readViewState(config.workspaceRoot)),
    )
    .post(
      "/view-state/update",
      describeRoute({
        tags: ["ori"], operationId: "ori.viewState.update", summary: "Update shared disclosure preferences",
        responses: {
          200: { description: "Shared view state", content: jsonContent(OriViewStateSchema) },
          400: { description: "Invalid disclosure state", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriViewStateUpdateSchema),
      async (c) => {
        const input = c.req.valid("json");
        const result = await rust.engine.call<OriViewState>("view-state-update", input);
        await changes.publish();
        return c.json(result);
      },
    )
    .post(
      "/telemetry/interactions",
      describeRoute({
        tags: ["ori"], operationId: "ori.telemetry.interactions", summary: "Record interaction timing summaries on this machine",
        responses: { 204: { description: "Recorded" } },
      }),
      validator("json", OriInteractionReportSchema),
      async (c) => {
        const { client, summaries } = c.req.valid("json");
        const at = new Date().toISOString();
        const lines = summaries.map((summary) => JSON.stringify({ at, host: hostname(), client, ...summary })).join("\n");
        const path = join(config.workspaceRoot, ".ori/cache/interactions.log");
        await mkdir(dirname(path), { recursive: true });
        await appendFile(path, `${lines}\n`);
        return c.body(null, 204);
      },
    )
    .post(
      "/telemetry/commands",
      describeRoute({
        tags: ["ori"], operationId: "ori.telemetry.commands", summary: "Record counts of commands run, by surface, on this machine",
        responses: { 204: { description: "Recorded" } },
      }),
      validator("json", OriCommandUsageReportSchema),
      async (c) => {
        const { client, summaries } = c.req.valid("json");
        const at = new Date().toISOString();
        const lines = summaries.map((summary) => JSON.stringify({ at, host: hostname(), client, ...summary })).join("\n");
        const path = join(config.workspaceRoot, COMMAND_USAGE_LOG);
        await mkdir(dirname(path), { recursive: true });
        await appendFile(path, `${lines}\n`);
        return c.body(null, 204);
      },
    )
    .post(
      "/changes/poll",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.changes.poll",
        summary: "Check for workspace changes from other clients",
        responses: {
          200: {
            description: "Current workspace change cursor",
            content: jsonContent(OriChangesPollResultSchema),
          },
        },
      }),
      validator("json", OriChangesPollInputSchema),
      (c) =>
        c.json(
          changes.status(
            c.req.valid("json").after,
            c.req.header(ORI_CLIENT_HEADER) ?? null,
          ),
        ),
    )
    .post(
      "/clients/report",
      describeRoute({
        tags: ["ori"], operationId: "ori.clients.report", summary: "Report the view a running client shows, and receive the commands agents sent it",
        responses: { 200: { description: "Commands waiting for this client, oldest first", content: jsonContent(OriRunningClientReportResultSchema) } },
      }),
      validator("json", OriRunningClientReportSchema),
      async (c) => c.json(await runningClients.report(c.req.valid("json"))),
    )
    .post(
      "/clients/list",
      describeRoute({
        tags: ["ori"], operationId: "ori.clients.list", summary: "List the Ori clients running now and the view each shows",
        description: "The web tabs and TUIs that reported in the last day, most recently used first. `path` is the view the client shows, `inView` whether it is on screen, `usedAt` when the owner last used it, and `pending` the commands sent to it that it has not picked up yet.",
        responses: { 200: { description: "Running clients", content: jsonContent(OriRunningClientListSchema) } },
      }),
      async (c) => c.json({ clients: await runningClients.list() }),
    )
    .post(
      "/clients/open",
      describeRoute({
        tags: ["ori"], operationId: "ori.clients.open", summary: "Open a view in a running Ori client",
        description: "Opens `path` in the client with id `client`, or in the most recently used client when omitted. A client on screen opens it within a few seconds; one off screen opens it when it comes back within five minutes. The result is the targeted client with the command in `pending`; list clients again to see the view it opened.",
        responses: {
          200: { description: "The client asked to open the view", content: jsonContent(OriRunningClientOpenResultSchema) },
          404: { description: "No such item or client", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriRunningClientOpenInputSchema),
      async (c) => {
        const { path, client } = c.req.valid("json");
        const item = path ? await repository.getItem(path) : null;
        if (path && !item) throw new OriRepositoryError(`Not found: ${path}`, 404);
        return c.json({ client: await runningClients.open(item?.path ?? "", client) });
      },
    )
    .post(
      "/opencode/sessions/search",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.opencode.sessions.search",
        summary: "Search configured OpenCode sessions",
        responses: {
          200: {
            description: "Recent or title-matching OpenCode sessions",
            content: jsonContent(OriOpenCodeSessionSearchResultSchema),
          },
        },
      }),
      validator("json", OriOpenCodeSessionSearchInputSchema),
      async (c) => {
        // Kept for the web, TUI, iOS and macOS clients until the generic commands replace it.
        const { query, limit } = c.req.valid("json");
        const found = await plugins.search(query, "opencode", limit);
        return c.json({
          sessions: found.map(({ uri, title, data = {} }) => OriOpenCodeSessionSummarySchema.parse({
            serverId: data.serverId,
            sessionId: data.sessionId,
            uri,
            title,
            directory: data.directory,
            state: data.state,
            activity: data.activity,
            createdAt: Number(data.createdAt),
            updatedAt: Number(data.updatedAt),
          })),
        });
      },
    )
    .post(
      "/opencode/sessions/view",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.opencode.sessions.view",
        summary: "Mark an OpenCode session's reply read",
        description: "Records in OpenCode that the owner has seen the reply the session went idle with at `idle`, as the OpenCode apps do when it is on screen, so it stops showing as replied there and in Ori. Nothing in the workspace changes.",
        responses: {
          200: {
            description: "Recorded",
            content: jsonContent(z.object({ ok: z.literal(true) })),
          },
          400: {
            description: "Server is not configured for this workspace",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriOpenCodeSessionViewInputSchema),
      async (c) => {
        // Kept for the web, TUI, iOS and macOS clients until the generic commands replace it.
        const input = c.req.valid("json");
        await requireConfiguredServer(input.serverId);
        await plugins.markRead(openCodeSessionUri(input.sessionId), input.idle);
        return c.json({ ok: true as const });
      },
    )
    .post(
      "/link/mark-read",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.link.markRead",
        summary: "Mark a link's unread update read",
        description: "Tells the link's provider that the owner has seen the update `unread.at` names, so the link stops showing as unread, in Ori and wherever the provider shows it. Nothing in the workspace changes.",
        responses: {
          200: {
            description: "Recorded",
            content: jsonContent(z.object({ ok: z.literal(true) })),
          },
          400: {
            description: "No provider can mark this link read",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriLinkMarkReadInputSchema),
      async (c) => {
        const { uri, at } = c.req.valid("json");
        await plugins.markRead(uri, at);
        return c.json({ ok: true as const });
      },
    )
    .post(
      "/link/search",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.link.search",
        summary: "Search the things link providers can find",
        description: "Asks one link provider, or every provider that can search, for things matching `query` that can be linked or assigned, best matches first. Nothing in the workspace changes.",
        responses: {
          200: {
            description: "Matches, each with the provider that found it",
            content: jsonContent(z.object({ results: z.array(OriLinkSearchResultSchema) })),
          },
          400: {
            description: "The provider cannot search",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriLinkSearchInputSchema),
      async (c) => {
        const { provider, query, limit } = c.req.valid("json");
        return c.json({ results: await plugins.search(query, provider, limit) });
      },
    )
    .post(
      "/link/send",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.link.send",
        summary: "Send text to a link's thing",
        description: "Sends `text` through the link's provider, such as a message to an agent. Nothing in the workspace changes.",
        responses: {
          200: {
            description: "Sent",
            content: jsonContent(z.object({ ok: z.literal(true) })),
          },
          400: {
            description: "No provider can send to this link",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriLinkSendInputSchema),
      async (c) => {
        const { uri, text } = c.req.valid("json");
        await plugins.send(uri, text);
        return c.json({ ok: true as const });
      },
    )
    .post(
      "/plugins/commands",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.plugins.commands",
        summary: "List the commands plugins add, and the link providers",
        description: "Each command has the `when` that says where it is offered and the `input` form it asks for; each provider says whether it can search, send and mark read.",
        responses: {
          200: {
            description: "Plugin commands and link providers",
            content: jsonContent(OriPluginCommandsResultSchema),
          },
        },
      }),
      async (c) => c.json({ commands: await plugins.commandList(), providers: await plugins.providerList() }),
    )
    .post(
      "/plugins/command/options",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.plugins.command.options",
        summary: "Resolve a plugin command's choice field",
        description: "The options a `choice` field offers for the selection `paths`; needed for a field whose options the plugin works out (`dynamic`).",
        responses: {
          200: {
            description: "The field's options",
            content: jsonContent(OriCommandOptionsResultSchema),
          },
          404: {
            description: "Unknown command",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriCommandOptionsInputSchema),
      async (c) => {
        const { id, field, paths, input } = c.req.valid("json");
        return c.json({ options: await plugins.commandOptions(id, field, await selectedItems(paths), input) });
      },
    )
    .post(
      "/plugins/command/run",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.plugins.command.run",
        summary: "Run a plugin command",
        description: "Runs the command on the items at `paths` with the form's `input`. Any writes it makes are ordinary mutations made as client `plugin:<id>`, and when the caller has an undo history session they are one action in it, whose receipt comes back in the `x-ori-history-receipt` header like any other mutation's; the effects it returns (open, toast, navigate, terminal) are for the client to carry out.",
        responses: {
          200: {
            description: "The command's effects",
            content: jsonContent(OriCommandRunResultSchema),
          },
          404: {
            description: "Unknown command",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriCommandRunInputSchema),
      async (c) => {
        const { id, paths, input } = c.req.valid("json");
        const selection = await selectedItems(paths);
        const execution = await executeHistory<Awaited<ReturnType<typeof plugins.runCommand>>>(c.req.header(ORI_CLIENT_HEADER) ?? "", (run) => run?.name ?? "Run command", async (capture) => {
          const run = await plugins.runCommand(id, selection, input);
          if (capture && run.external) capture.externalEffect(run.external);
          return run;
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        const { effects, data } = requireHistoryValue(execution);
        return c.json({ effects, data });
      },
    )
    .post(
      "/opencode/agents",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.opencode.agents",
        summary: "List the agents a configured OpenCode server can start",
        responses: {
          200: {
            description: "Agent IDs",
            content: jsonContent(OriOpenCodeAgentsResultSchema),
          },
          400: {
            description: "Server is not configured for this workspace",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriOpenCodeAgentsInputSchema),
      async (c) => {
        // Kept for the web, TUI, iOS and macOS clients until the generic commands replace it.
        const { serverId } = c.req.valid("json");
        await requireConfiguredServer(serverId);
        const options = await plugins.commandOptions("opencode.start-agent", "agent", [], { server: serverId });
        return c.json({ serverId, agents: options.map((option) => option.value) });
      },
    )
    .post(
      "/todo/get",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.get",
        summary: "Get a normalized todo",
        responses: {
          200: {
            description: "Todo metadata and body",
            content: jsonContent(OriTodoSchema),
          },
          404: {
            description: "Todo not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriItemPathInputSchema),
      engineRead,
    )
    .post(
      "/todo/statuses",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.todo.statuses",
        summary: "Get every indexed todo's status by todo ID",
        responses: {
          200: {
            description: "Todo statuses by todo ID",
            content: jsonContent(OriTodoStatusesSchema),
          },
        },
      }),
      engineRead,
    )
    .post(
      "/todo/create",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.create",
        summary: "Create a typed todo",
        responses: {
          200: {
            description: "Created todo",
            content: jsonContent(OriTodoSchema),
          },
        },
      }),
      validator("json", OriTodoCreateInputSchema),
      async (c) => {
        const settings = await readSettings();
        const requested = c.req.valid("json");
        const input = await resolvePlacement(repository, { ...requested, parentPath: requested.parentPath ?? settings.todoParent });
        if (input.blocked?.by !== undefined || input.relativeTo !== undefined) {
          await rust.coordinator.ensureFresh();
        }
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", createLabel(input.title, "Create todo"), async () => {
          const item = await createTodoInView({
            parentPath: input.parentPath ?? settings.todoParent,
            title: input.title,
            description: input.description,
            fields: {
              status: input.status,
              schedule: input.schedule,
              blocked: input.blocked,
              review: input.review,
              assignee: input.assignee,
              owner: input.owner,
              next: input.next,
              url: input.url,
              links: input.links,
              reminder: input.reminder,
            },
            relativeTo: input.relativeTo,
            position: input.position,
            asOf: input.asOf ?? localDateInTimeZone(input.timeZone),
            timeZone: input.timeZone,
            view: input.view,
          });
          return repository.todo(item.path);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/update",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.update",
        summary: "Patch todo metadata",
        responses: {
          200: {
            description: "Updated todo",
            content: jsonContent(OriTodoSchema),
          },
        },
      }),
      validator("json", OriTodoUpdateInputSchema),
      async (c) => {
        const { path, patch, asOf, timeZone } = c.req.valid("json");
        if (patch.blocked?.by !== undefined) await rust.coordinator.ensureFresh();
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Update", [path]), async () => {
          await mutations.updateTodo(path, patch, { asOf: asOf ?? localDateInTimeZone(timeZone), timeZone });
          return repository.todo(path);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/update-many",
      describeRoute({
        tags: ["ori"], operationId: "ori.todo.updateMany", summary: "Apply one metadata patch to selected todos as one action",
        responses: {
          200: { description: "Updated todos and per-todo failures", content: jsonContent(OriTodoUpdateManyResultSchema) },
        },
      }),
      validator("json", OriTodoUpdateManyInputSchema),
      async (c) => {
        const { paths, patch, asOf, timeZone } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Update", paths), async () => {
          const results: Array<OriTodo> = [];
          const failures: Array<{ path: string; error: string }> = [];
          for (const path of new Set(paths)) {
            try {
              await mutations.updateTodo(path, patch, { asOf: asOf ?? localDateInTimeZone(timeZone), timeZone });
              results.push(await repository.todo(path));
            } catch (error) {
              failures.push({ path, error: error instanceof Error ? error.message : String(error) });
            }
          }
          return { results, failures };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/schedule-later",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.scheduleLater",
        summary: "Schedule a todo later with exponential backoff",
        responses: {
          200: {
            description: "Scheduled todo later",
            content: jsonContent(OriTodoScheduleLaterResultSchema),
          },
        },
      }),
      validator("json", OriTodoScheduleLaterInputSchema),
      async (c) => {
        const { path, asOf, timeZone } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Schedule todo later", async () => {
          const result = await mutations.scheduleTodoLater(path, asOf ?? localDateInTimeZone(timeZone));
          return {
            todo: await repository.todo(result.item.path),
            days: result.days,
          };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/schedule-many",
      describeRoute({
        tags: ["ori"], operationId: "ori.todo.scheduleMany", summary: "Schedule selected todos today, tomorrow, or later as one action",
        responses: {
          200: { description: "Per-todo schedule results and failures", content: jsonContent(OriTodoScheduleManyResultSchema) },
          400: { description: "Invalid schedule action", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriTodoScheduleManyInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", `Schedule todos ${input.action}`, async () => {
          const asOf = input.asOf ?? localDateInTimeZone(input.timeZone);
          const results: Array<{ todo: OriTodo; days: number | null }> = [];
          const failures: Array<{ path: string; error: string }> = [];
          for (const path of new Set(input.paths)) {
            try {
              if (input.action === "later") {
                const scheduled = await mutations.scheduleTodoLater(path, asOf);
                results.push({ todo: await repository.todo(path), days: scheduled.days });
              } else {
                const todo = await repository.todo(path);
                await mutations.updateTodo(path, {
                  schedule: { ...quickSchedule(todo.schedule ?? undefined, input.action, input.asOf ?? localDateInTimeZone(input.timeZone) ?? todayLocalDate()) },
                }, { asOf, timeZone: input.timeZone });
                results.push({ todo: await repository.todo(path), days: null });
              }
            } catch (error) {
              failures.push({ path, error: error instanceof Error ? error.message : String(error) });
            }
          }
          return { results, failures };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/logs/list",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.logs.list",
        summary: "List a todo's log entries",
        responses: {
          200: {
            description: "Newest-first log entries",
            content: jsonContent(OriTodoLogListResultSchema),
          },
        },
      }),
      validator("json", OriItemPathInputSchema),
      async (c) =>
        c.json({
          entries: (await repository.comments(c.req.valid("json").path)).entries.map((comment) => OriTodoLogEntrySchema.parse(comment)),
        }),
    )
    .post(
      "/comments/list",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.comments.list",
        summary: "List a directory's comments, newest first",
        responses: {
          200: { description: "The page of comments and how many the directory has", content: jsonContent(OriCommentListResultSchema) },
        },
      }),
      validator("json", OriCommentListInputSchema),
      engineRead,
    )
    .post(
      "/comments/get",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.comments.get",
        summary: "Read one comment",
        responses: { 200: { description: "The comment", content: jsonContent(OriCommentSchema) } },
      }),
      validator("json", OriCommentPathInputSchema),
      engineRead,
    )
    .post(
      "/comments/add",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.comments.add",
        summary: "Add a comment to a directory",
        responses: { 200: { description: "The new comment", content: jsonContent(OriCommentSchema) } },
      }),
      validator("json", OriCommentAddInputSchema),
      async (c) => {
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Add comment", () =>
          mutations.addComment(withPluginAuthor(c, c.req.valid("json")))
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/comments/update",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.comments.update",
        summary: "Edit a comment's summary or body",
        responses: { 200: { description: "The edited comment", content: jsonContent(OriCommentSchema) } },
      }),
      validator("json", OriCommentUpdateInputSchema),
      async (c) => {
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Edit comment", () =>
          mutations.updateComment(c.req.valid("json"))
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/decision/create",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.decisions.create",
        summary: "Ask Taylor a decision: write a `<slug>.decision.md` file, by default at the top of the todo it is about",
        description: "Each question's options are radio choices with the first as the recommendation (it gets `(recommended)`); a question with no options asks for free text, and `multiple` lets several be chosen. When Taylor answers, Ori sends the answer to the author session as a message. `author` defaults to the calling session.",
        responses: { 200: { description: "The new decision", content: jsonContent(OriItemSchema) } },
      }),
      validator("json", OriDecisionCreateInputSchema),
      async (c) => {
        const { parentPath, title, context, questions, links, about, author, relativeTo, position } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", `Ask ${title}`, async () =>
          (await rust.mutate({
            op: "create-decision", parentPath, author: author ? normalizeIdentity(author) : null,
            decision: { title, context, questions, links: links ?? [], about },
            ...(position ? { position } : {}), ...(relativeTo ? { relativeTo } : {}),
          })).item!,
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json((await hydrateItems([requireHistoryValue(execution)]))[0]);
      },
    )
    .post(
      "/decision/update",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.decisions.update",
        summary: "Answer, send, reopen or withdraw a decision; each change is written to its file",
        responses: {
          200: { description: "The decision", content: jsonContent(OriItemSchema) },
          409: { description: "The change does not apply to the decision's status", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriDecisionUpdateInputSchema),
      async (c) => {
        const { path, change } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", `Answer ${path}`, async () =>
          (await rust.mutate({ op: "decide", path, change })).item!,
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json((await hydrateItems([requireHistoryValue(execution)]))[0]);
      },
    )
    .post(
      "/decision/withdraw",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.decisions.withdraw",
        summary: "Withdraw a decision that no longer needs an answer, naming why and the decision that replaces it",
        responses: { 200: { description: "The withdrawn decision", content: jsonContent(OriItemSchema) } },
      }),
      validator("json", OriDecisionWithdrawInputSchema),
      async (c) => {
        const { path, reason, supersededBy } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", `Withdraw ${path}`, async () =>
          (await rust.mutate({ op: "decide", path, change: { action: "withdraw", reason, supersededBy } })).item!,
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json((await hydrateItems([requireHistoryValue(execution)]))[0]);
      },
    )
    .post(
      "/decision/get",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.decisions.get",
        summary: "Read a decision: its status, questions, options, ticks and notes; `frontmatter` holds answeredAt, deliveredAt and deliveryError",
        responses: { 200: { description: "The decision", content: jsonContent(OriDecisionReadSchema) } },
      }),
      validator("json", OriItemPathInputSchema),
      async (c) => {
        const { path } = c.req.valid("json");
        const item = await repository.getItem(path);
        if (!item || item.type !== "decision") throw new OriRepositoryError(`Item is not a decision: ${path}`);
        const answer = item.frontmatter.status === "answered" ? await rust.engine.call<string>("decision-prompt", { path }) : null;
        return c.json({ ...(await hydrateItems([item]))[0], answer });
      },
    )
    .post(
      "/todo/logs/append",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.logs.append",
        summary: "Append a todo log entry",
        responses: {
          200: {
            description: "Created log entry",
            content: jsonContent(OriTodoLogEntrySchema),
          },
        },
      }),
      validator("json", OriTodoLogAppendInputSchema),
      async (c) => {
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Add todo log", async () => {
          return mutations.appendTodoLog(withPluginAuthor(c, c.req.valid("json")));
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/assign",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.todo.assign",
        summary: "Assign an agent to a todo",
        description: "Sets the todo's single assignee URI and records an assignment log. Repeating the same assignment is idempotent.",
        responses: {
          200: {
            description: "Assigned todo",
            content: jsonContent(OriTodoSchema),
          },
          400: {
            description: "Invalid session URI or not a todo",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriTodoAssignInputSchema),
      async (c) => {
        const { path, assignee } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Assign todo", async () => {
          await mutations.updateTodo(path, { assignee });
          return repository.todo(path);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/start-agent",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.todo.startAgent",
        summary: "Start an agent and assign it to a todo",
        description:
          "Creates an OpenCode session using the selected agent configuration, assigns its URI to the todo, and sends the handoff prompt.",
        responses: {
          200: {
            description: "Started agent and assigned todo",
            content: jsonContent(OriTodoStartAgentResultSchema),
          },
          400: {
            description: "Not a todo, or the server is not configured",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriTodoStartAgentInputSchema),
      async (c) => {
        // Kept for clients until the generic commands replace it.
        const { path, serverId, agent } = c.req.valid("json");
        await requireConfiguredServer(serverId);
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Start agent", async (capture) => {
          const item = await repository.getItem(path);
          if (!item) throw repository.itemNotFoundError(path);
          const { data } = await plugins.runCommand("opencode.start-agent", [item], { server: serverId, ...(agent ? { agent } : {}), assign: "false" });
          if (capture) capture.externalEffect("The agent session and handoff remain after undo");
          await mutations.updateTodo(path, { assignee: data.uri });
          return { todo: await repository.todo(path), serverId, sessionId: data.sessionId };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/opencode/message-agent",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.opencode.messageAgent",
        summary: "Send a message to an agent session about an item",
        description:
          "Sends the message to an existing session or starts a new one with it. A todo with no assignee is assigned to the session that receives the message; an assigned todo keeps its assignee. Any other item is never assigned.",
        responses: {
          200: {
            description: "Sent message",
            content: jsonContent(OriMessageAgentResultSchema),
          },
          400: {
            description: "The server is not configured",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriMessageAgentInputSchema),
      async (c) => {
        // Kept for clients until the generic commands replace it.
        const { path, text, target } = c.req.valid("json");
        await requireConfiguredServer(target.serverId);
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Message agent", async (capture) => {
          const item = await repository.getItem(path);
          if (!item) throw repository.itemNotFoundError(path);
          const todo = item.type === "todo" ? await repository.todo(path) : null;
          const assigneeId = todo ? (todo.assignee ? parseLinkFile(todo.assignee)?.target : null) : item.link?.target;
          const assign = todo !== null && !todo.assignee;
          const message = (session: "assignee" | "newly-assigned" | "other") => todo ? buildTodoMessage(todo, text, session) : session === "assignee" ? text : buildItemMessage({ path: item.path, title: item.title ?? null }, text);
          let sent: { sessionId: string; uri: string };
          if (target.kind === "new") {
            const { data } = await plugins.runCommand("opencode.start-agent", [], { server: target.serverId, prompt: message(assign ? "newly-assigned" : "other") });
            sent = { sessionId: data.sessionId!, uri: data.uri! };
          } else {
            const knowsTodo = assigneeId?.kind === "opencode-session" && assigneeId.sessionId === target.sessionId;
            const uri = openCodeSessionUri(target.sessionId);
            await plugins.send(uri, message(knowsTodo ? "assignee" : assign ? "newly-assigned" : "other"));
            sent = { sessionId: target.sessionId, uri };
          }
          if (capture) capture.externalEffect("The message and any new session remain after undo");
          if (assign) await mutations.updateTodo(path, { assignee: sent.uri });
          return { item: (await hydrateItems([(await repository.getItem(path))!]))[0]!, serverId: target.serverId, sessionId: sent.sessionId, uri: sent.uri, assigned: assign };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/block-time",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.todo.blockTime",
        summary: "Create a Google Calendar event for a todo and link it",
        description:
          "Creates a timed event titled like the todo on the given calendar and links it to the todo. An unscheduled todo is scheduled On the event's date. The event remains after undo.",
        responses: {
          200: { description: "Todo with the linked event", content: jsonContent(OriTodoSchema) },
        },
      }),
      validator("json", OriTodoBlockTimeInputSchema),
      async (c) => {
        const { path, start, end, calendarId, asOf, timeZone } = c.req.valid("json");
        if (Date.parse(end) <= Date.parse(start)) return c.json({ error: "End must be after start" }, 400);
        const origin = c.req.header("origin");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Block time", async (capture) => {
          const todo = await repository.todo(path);
          const event = await calendar.createEvent({
            calendarId,
            title: todo.title ?? todo.name,
            description: origin ? `Ori todo: ${origin}${addressUrl(path)}` : `Ori todo: ${path}`,
            start,
            end,
            todoId: todo.id ?? undefined,
          });
          if (capture) capture.externalEffect("The calendar event remains after undo");
          await mutations.updateTodo(path, linkEventPatch(todo, event, timeZone), { asOf: asOf ?? localDateInTimeZone(timeZone), timeZone });
          return repository.todo(path);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/link-event",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.todo.linkEvent",
        summary: "Link an existing Google Calendar event to a todo",
        description:
          "Reads a timed event by ID or event page URL and links it to the todo. An unscheduled todo is scheduled On the event's date.",
        responses: {
          200: { description: "Todo with the linked event", content: jsonContent(OriTodoSchema) },
        },
      }),
      validator("json", OriTodoLinkEventInputSchema),
      async (c) => {
        const { path, event: reference, calendarId, asOf, timeZone } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Link event", async () => {
          const todo = await repository.todo(path);
          const event = await calendar.getEvent(parseCalendarEventReference(reference, calendarId));
          if (!event) throw new OriRepositoryError(`Calendar event not found: ${reference}`, 404);
          await mutations.updateTodo(path, linkEventPatch(todo, event, timeZone), { asOf: asOf ?? localDateInTimeZone(timeZone), timeZone });
          return repository.todo(path);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/listing/update",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.listing.update",
        summary: "Update a folder's or todo's query, sort, or group",
        responses: {
          200: {
            description: "Updated item",
            content: jsonContent(OriItemSchema),
          },
        },
      }),
      validator("json", OriListingUpdateInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        if (input.field === "query") validateQuery(input.value ?? "");
        if (input.field === "sort" && input.value?.trim()) {
          const field = input.value.trim().replace(/^-/, "");
          if (!field) throw new OriRepositoryError("Sort needs a query field");
          validateQueryField(field);
        }
        if (input.field === "group" && input.value?.trim()) validateGroup(input.value.trim());
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", input.field === "query" ? "Update saved query" : `Update ${input.field}`, async () => {
          return mutations.updateListingField(input);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/field-order/set",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.fieldOrder.set",
        summary: "Set the order a folder's or todo's drawer lists its fields in, stored in its metadata",
        responses: {
          200: {
            description: "Updated item",
            content: jsonContent(OriItemSchema),
          },
          400: { description: "Item is not a folder or todo", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriFieldOrderInputSchema),
      async (c) => {
        const { path, names } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Reorder fields of", [path]), () => mutations.setFieldOrder(path, names));
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/query/remove",
      describeRoute({
        tags: ["ori"], operationId: "ori.query.remove", summary: "Remove a folder's or todo's query",
        responses: {
          200: { description: "Updated folder or todo", content: jsonContent(OriItemSchema) },
          400: { description: "Item has no query", content: jsonContent(ErrorStringSchema) },
          404: { description: "Item not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriQueryRemoveInputSchema),
      async (c) => {
        const { path } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Remove query", async () =>
          mutations.removeQuery(path),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/query/order/clear",
      describeRoute({
        tags: ["ori"], operationId: "ori.query.clearOrder", summary: "Clear a query's manual result order",
        responses: {
          200: { description: "Updated query", content: jsonContent(OriItemSchema) },
          400: { description: "Item is not a query", content: jsonContent(ErrorStringSchema) },
          404: { description: "Query not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriQueryClearOrderInputSchema),
      async (c) => {
        const { path } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Clear query order", async () =>
          mutations.clearQueryResultOrder(path),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/query/evaluate",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.query.evaluate",
        summary: "Evaluate a temporary query expression",
        responses: {
          200: {
            description: "Matching items",
            content: jsonContent(OriItemListSchema),
          },
        },
      }),
      validator("json", OriQueryEvaluateInputSchema),
      engineRead,
    )
    .post(
      "/facets",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.facets",
        summary: "Count distinct values of the facet fields",
        responses: {
          200: {
            description: "Facet fields with value counts",
            content: jsonContent(OriFacetsResultSchema),
          },
        },
      }),
      validator("json", OriFacetsInputSchema),
      engineRead,
    )
    .post(
      "/index/status",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.index.status",
        summary: "Get the persisted index status",
        responses: {
          200: {
            description: "Index status",
            content: jsonContent(OriIndexStatusSchema),
          },
        },
      }),
      engineRead,
    )
    .post(
      "/index/refresh",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.index.refresh",
        summary: "Incrementally refresh the persisted index",
        responses: {
          200: {
            description: "Refreshed index status",
            content: jsonContent(OriIndexStatusSchema),
          },
        },
      }),
      engineRead,
    )
    .post(
      "/index/rebuild",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.index.rebuild",
        summary: "Rebuild the persisted index from scratch",
        responses: {
          200: {
            description: "Rebuilt index status",
            content: jsonContent(OriIndexStatusSchema),
          },
        },
      }),
      engineRead,
    )
    .post(
      "/query/get",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.query.get",
        summary: "Evaluate a saved ori query",
        responses: {
          200: {
            description: "Ordered query result items",
            content: jsonContent(OriQueryResultSchema),
          },
          404: {
            description: "Query not found",
            content: jsonContent(ErrorStringSchema),
          },
          400: {
            description: "Item is not a query",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriQueryGetInputSchema),
      engineRead,
    )
    .post(
      "/list",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.list",
        summary: "List a directory's children in order; for a saved query, also its results, marked isResult",
        responses: {
          200: {
            description: "Ordered directory",
            content: jsonContent(OriDirectorySchema),
          },
          404: {
            description: "Directory not found",
            content: jsonContent(ErrorStringSchema),
          },
          400: {
            description: "Item is not a directory",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriDirectoryListInputSchema),
      engineRead,
    )
    .post(
      "/document/read",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.document.read",
        summary: "Read a stable editable document representation",
        responses: {
          200: { description: "Editable document", content: jsonContent(OriDocumentSchema) },
          400: { description: "Unsupported document", content: jsonContent(ErrorStringSchema) },
          404: { description: "Document not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriDocumentReadInputSchema),
      engineRead,
    )
    .post(
      "/document/write",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.document.write",
        summary: "Replace an editable document representation",
        responses: {
          200: { description: "Updated document", content: jsonContent(OriDocumentSchema) },
          400: { description: "Invalid or unsupported document", content: jsonContent(ErrorStringSchema) },
          404: { description: "Document not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriDocumentWriteInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", `Edit ${input.path}`, async () =>
          rustDocument("document-write", input),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/document/patch",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.document.patch",
        summary: "Apply exact sequential changes to an editable document",
        responses: {
          200: { description: "Updated document", content: jsonContent(OriDocumentSchema) },
          400: { description: "Invalid or unsupported document", content: jsonContent(ErrorStringSchema) },
          404: { description: "Document not found", content: jsonContent(ErrorStringSchema) },
          409: { description: "A change did not match exactly once", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriDocumentPatchInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", `Edit ${input.path}`, async () =>
          rustDocument("document-patch", input),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/file/create",
      describeRoute({ tags: ["ori"], operationId: "ori.file.create", summary: "Create a file", responses: { 200: { description: "Created item", content: jsonContent(OriItemSchema) }, 400: { description: "Invalid creation request", content: jsonContent(ErrorStringSchema) } } }),
      validator("json", OriFileCreateInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", createLabel(input.name ?? input.title, "Create file"), async () => {
          const item = await mutations.create({ ...input, title: input.name ?? input.title!, type: input.name ? "file" : "md" });
          return item;
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/link/clip",
      describeRoute({ tags: ["ori"], operationId: "ori.link.clip", summary: "Save a web page, or any other link URI such as `sqlite://<host>/<path>` or `dropbox:/<path>`, as a link entry at the top of a directory; the `title` becomes the link file's name without `.uri`; accepts a JSON body sent as text/plain so bookmarklets can post it", requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { parentPath: { type: "string", description: "Folder to put the link in; defaults to the root" }, url: { type: "string", description: "The link URI" }, title: { type: "string", description: "Name of the link file without .uri; defaults to the URL's host" } }, required: ["url"] } } } }, responses: { 200: { description: "Created link item", content: jsonContent(OriItemSchema) }, 400: { description: "Invalid clip", content: jsonContent(ErrorStringSchema) } } }),
      async (c) => {
        let raw: unknown;
        try {
          raw = JSON.parse(await c.req.text());
        } catch {
          return c.json("Body must be JSON", 400);
        }
        const clipped = await clipLink(c, c.req.header(ORI_CLIENT_HEADER) ?? "", raw);
        if ("error" in clipped) return c.json(clipped.error, 400);
        return clipped.failure ?? c.json(clipped.item);
      },
    )
    .get(
      "/link/clip",
      describeRoute({ tags: ["ori"], operationId: "ori.link.clipPage", summary: "Save a web page as a link entry from query parameters and return a page that closes itself, for bookmarklets on sites whose CSP blocks fetch", responses: { 200: { description: "Saved page" }, 400: { description: "Invalid clip" } } }),
      async (c) => {
        await migrations.assertWritable();
        const clipped = await clipLink(c, "", c.req.query());
        if ("error" in clipped) return c.html(`<!doctype html><title>Not saved</title><p>Not saved: ${clipped.error.replace(/[<>&"]/g, (char) => `&#${char.charCodeAt(0)};`)}</p>`, 400);
        if (clipped.failure) return clipped.failure;
        return c.html("<!doctype html><title>Saved</title><p>Saved to Ori.</p><script>window.close()</script>");
      },
    )
    .post(
      "/file/replace-blank",
      describeRoute({
        tags: ["ori"], operationId: "ori.file.replaceBlank", summary: "Replace a blank text item with a staged entry type",
        responses: {
          200: { description: "Created replacement item", content: jsonContent(OriItemSchema) },
          400: { description: "Invalid replacement", content: jsonContent(ErrorStringSchema) },
          409: { description: "The blank text item changed before replacement", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriFileReplaceBlankInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const todoParent = (await readSettings()).todoParent;
        const replaced = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Replace blank text item", async () =>
          (await rust.mutate({ op: "replace-blank", ...input, todoParent })).item!,
        );
        const rejected = reportHistoryExecution(c, replaced);
        if (rejected) return rejected;
        return c.json(requireHistoryValue(replaced));
      },
    )
    .post(
      "/view/drop",
      describeRoute({
        tags: ["ori"], operationId: "ori.view.drop", summary: "Drop rows on a group: write the group's value and place them as one action",
        responses: {
          200: { description: "The rows that were written", content: jsonContent(OriViewDropResultSchema) },
          400: { description: "The group's value cannot be written", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriViewDropInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const values = groupValues(input.group);
        if (!values) throw new OriRepositoryError(`A ${input.group.field} group's value cannot be written`);
        if (isTodoWithQuery(await repository.getItem(input.hostPath))) throw new OriRepositoryError("A todo's groups only arrange its listing, so rows cannot be dropped on them");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", `${await stepLabel("Move", input.paths)} to ${input.group.key}`, async () => {
          const paths = [...new Set(input.paths)];
          await rust.mutate({ op: "view-drop", ...input });
          return { paths };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/view/remove",
      describeRoute({
        tags: ["ori"], operationId: "ori.view.remove", summary: "Remove rows from their page: delete each link or item, or take a fact away from each query match, as one action",
        responses: {
          200: { description: "What each row's Remove did, the trash results of what it deleted, and the feedback", content: jsonContent(OriViewRemoveResultSchema) },
          400: { description: "A row cannot be removed", content: jsonContent(ErrorStringSchema) },
          404: { description: "Entry not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriViewRemoveInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const shown = input.rows.map((row) => row.delete ?? row.unmatch!.path);
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel(input.command, shown), async () =>
          OriViewRemoveResultSchema.parse((await rust.mutate({ op: "view-remove", ...input })).trash),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/view/move",
      describeRoute({
        tags: ["ori"], operationId: "ori.view.move", summary: "Move rows by why they are on their page: move each entry that lives there, or link each other row at the destination and take its query match's fact away, as one action",
        responses: {
          200: { description: "The feedback naming what happened", content: jsonContent(OriViewMoveResultSchema) },
          400: { description: "A row cannot move", content: jsonContent(ErrorStringSchema) },
          404: { description: "Entry not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriViewMoveInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const shown = input.rows.map((row) => row.move ?? row.link!);
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Move", shown, input.parentPath), async () =>
          OriViewMoveResultSchema.parse((await rust.mutate({ op: "view-move", ...input })).trash),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/file/shift-many",
      describeRoute({
        tags: ["ori"], operationId: "ori.file.shiftMany", summary: "Shift selected text items as one action",
        responses: {
          200: { description: "Changed, skipped, and stale text items", content: jsonContent(OriFileShiftManyResultSchema) },
          400: { description: "Invalid text item selection", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriFileShiftManyInputSchema),
      async (c) => {
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Shift text items", async () =>
          mutations.shiftMany(c.req.valid("json")),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/file/convert-to-todos",
      describeRoute({
        tags: ["ori"], operationId: "ori.file.convertToTodos", summary: "Convert selected nonblank text items to todos as one action",
        responses: {
          200: { description: "Converted, skipped, and failed text items", content: jsonContent(OriFileConvertToTodosResultSchema) },
          400: { description: "Invalid text item selection", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriFileConvertToTodosInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Convert text items to todos", async () => {
          return (await rust.mutate({ op: "convert-to-todos", ...input, todoParent: (await readSettings()).todoParent })).trash as { converted: Array<{ path: string; todoPath: string }>; skippedPaths: string[]; failures: Array<{ path: string; error: string; createdPath?: string }> };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/file/create-many",
      describeRoute({ tags: ["ori"], operationId: "ori.file.createMany", summary: "Create directory text items", responses: { 200: { description: "Created items", content: jsonContent(OriItemListSchema) }, 400: { description: "Invalid creation request", content: jsonContent(ErrorStringSchema) } } }),
      validator("json", OriFileCreateManyInputSchema),
      async (c) => {
        const { texts } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", texts.length === 1 ? createLabel(texts[0], "Create text item") : `Create ${texts.length} text items`, async () => {
          const items = await mutations.createMany((await resolvePlacement(repository, c.req.valid("json"))));
          return { items };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/directory/create",
      describeRoute({ tags: ["ori"], operationId: "ori.directory.create", summary: "Create a directory", responses: { 200: { description: "Created item", content: jsonContent(OriItemSchema) }, 400: { description: "Invalid creation request", content: jsonContent(ErrorStringSchema) } } }),
      validator("json", OriDirectoryCreateInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", createLabel(input.name ?? input.title, "Create directory"), async () => {
          const item = await mutations.create({ ...input, title: input.name ?? input.title!, type: "folder", exactName: input.name !== undefined });
          return item;
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/symlink/create",
      describeRoute({ tags: ["ori"], operationId: "ori.symlink.create", summary: "Create a symlink", responses: { 200: { description: "Created item", content: jsonContent(OriItemSchema) }, 400: { description: "Invalid creation request", content: jsonContent(ErrorStringSchema) } } }),
      validator("json", OriSymlinkCreateInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", createLabel(input.name ?? input.title, "Create symlink"), async () => {
          const targetName = mutations.linkName(input.targetPath.replace(/\/+$/, ""));
          const item = await mutations.create({ ...input, title: input.name ?? (input.title === undefined ? targetName : slugify(input.title) || targetName), type: "symlink" });
          return item;
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/query/create",
      describeRoute({ tags: ["ori"], operationId: "ori.query.create", summary: "Create a folder with a query", responses: { 200: { description: "Created item", content: jsonContent(OriItemSchema) }, 400: { description: "Invalid creation request", content: jsonContent(ErrorStringSchema) } } }),
      validator("json", OriQueryCreateInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", createLabel(input.title, "Create query"), async () => {
          const item = await mutations.create({ ...input, type: "query" });
          return item;
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/move",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.move",
        summary: "Move or reposition an ori item",
        responses: {
          200: {
            description: "Moved item",
            content: jsonContent(OriMoveItemResultSchema),
          },
          400: {
            description: "Invalid move",
            content: jsonContent(ErrorStringSchema),
          },
          404: {
            description: "Item not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriMoveItemInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Move", [input.path], input.parentPath), async () => {
          return mutations.move(input);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/copy",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.copy",
        summary: "Copy an ori item into a directory",
        responses: {
          200: {
            description: "Copied item",
            content: jsonContent(OriItemSchema),
          },
          400: {
            description: "Invalid copy",
            content: jsonContent(ErrorStringSchema),
          },
          404: {
            description: "Item not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriCopyItemInputSchema),
      async (c) => {
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Copy entry", async () => {
          return mutations.copy((await resolvePlacement(repository, c.req.valid("json"))));
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/paste",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.paste",
        summary: "Paste multiple entries into a directory",
        responses: {
          200: {
            description: "Pasted items",
            content: jsonContent(OriItemListSchema),
          },
          400: {
            description: "Invalid paste",
            content: jsonContent(ErrorStringSchema),
          },
          404: {
            description: "Item not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriPasteInputSchema),
      async (c) => {
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Paste entries", async () => {
          const items = await mutations.pasteMany((await resolvePlacement(repository, c.req.valid("json"))));
          return { items };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/move-many",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.moveMany",
        summary: "Move items as one ordered group",
        responses: {
          200: {
            description: "Moved items",
            content: jsonContent(OriMoveItemsResultSchema),
          },
        },
      }),
      validator("json", OriMoveItemsInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Move", input.paths, input.parentPath), async () => {
          return { results: await mutations.moveItems(input) };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/move-and-leave-links",
      describeRoute({
        tags: ["ori"], operationId: "ori.moveAndLeaveLinks", summary: "Move entries and leave symlinks in their original positions",
        responses: {
          200: { description: "Moved entries and created their symlinks", content: jsonContent(OriMoveItemsResultSchema) },
          400: { description: "Invalid move", content: jsonContent(ErrorStringSchema) },
          409: { description: "A destination is unavailable", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriMoveAndLeaveLinksInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Move and leave links", async () =>
          mutations.moveAndLeaveLinks(input),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/move-and-link",
      describeRoute({
        tags: ["ori"], operationId: "ori.moveAndLink", summary: "Move some entries into a directory and link other items there, in the order given, as one action",
        responses: {
          200: { description: "Moved entries and created links", content: jsonContent(OriMoveAndLinkResultSchema) },
          400: { description: "Invalid move or link", content: jsonContent(ErrorStringSchema) },
          404: { description: "Item not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriMoveAndLinkInputSchema),
      async (c) => {
        const input = await resolvePlacement(repository, c.req.valid("json"));
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Move and link", async () =>
          mutations.moveAndLink(input),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/display/set",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.display.set",
        summary: "Show entries as content or as files in Document, stored in each entry's directory",
        responses: {
          200: {
            description: "Updated entries",
            content: jsonContent(z.object({ paths: z.array(z.string()) })),
          },
          400: {
            description: "An entry has only one way to show",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriItemDisplayInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const label = input.display === "content" ? "Show as content" : "Show as file";
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", label, () => mutations.setItemDisplay(input));
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/display/set-default",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.display.setDefault",
        summary: "Set a directory's default display for its Markdown files",
        responses: {
          200: {
            description: "Updated directory",
            content: jsonContent(z.object({ path: z.string() })),
          },
          400: {
            description: "Not a directory",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriDirectoryDisplayInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const label = input.display === "content" ? "Show Markdown as content" : "Show Markdown as files";
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", label, () => mutations.setDirectoryDisplay(input));
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/reorder",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.reorder",
        summary: "Reorder an item in its listing or query host",
        responses: {
          200: {
            description: "Updated host",
            content: jsonContent(OriItemSchema),
          },
          400: {
            description: "Invalid reorder",
            content: jsonContent(ErrorStringSchema),
          },
          404: {
            description: "Host not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriReorderInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Reorder", [input.path]), async () => {
          return mutations.reorder(input);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/reorder-many",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.reorderMany",
        summary: "Reorder items as one ordered group",
        responses: {
          200: {
            description: "Reordered items",
            content: jsonContent(OriReorderItemsResultSchema),
          },
        },
      }),
      validator("json", OriReorderItemsInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Reorder", input.paths), async () => {
          return mutations.reorderItems(input);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/rename",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.rename",
        summary: "Rename or retitle an ori item",
        responses: {
          200: {
            description: "Renamed item",
            content: jsonContent(OriRenameItemResultSchema),
          },
          400: {
            description: "Invalid rename request",
            content: jsonContent(ErrorStringSchema),
          },
          404: {
            description: "Item not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriRenameItemInputSchema),
      async (c) => {
        const { path, title, field } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel("Rename", [path]), async () => {
          return mutations.rename(path, title, field);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/complete",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.complete",
        summary: "Complete or reopen a todo",
        responses: {
          200: {
            description: "Updated todo",
            content: jsonContent(OriTodoCompleteResultSchema),
          },
          400: {
            description: "Item is not a completable todo",
            content: jsonContent(ErrorStringSchema),
          },
          404: {
            description: "Todo not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriCompleteTodoInputSchema),
      async (c) => {
        const { path, completed, asOf, timeZone } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel(completed ? "Complete" : "Reopen", [path]), async () => {
          const result = await mutations.setTodoCompleted(path, completed, asOf ?? localDateInTimeZone(timeZone), timeZone);
          return {
            todo: await repository.todo(path),
            item: (await hydrateItems([result.item]))[0],
            advanced: result.advanced,
          };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/todo/complete-many",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.todo.completeMany",
        summary: "Complete or reopen multiple todos",
        responses: {
          200: {
            description: "Updated todos",
            content: jsonContent(OriCompleteTodosResultSchema),
          },
        },
      }),
      validator("json", OriCompleteTodosInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", await stepLabel(input.completed ? "Complete" : "Reopen", input.paths), async () => {
          const results = await mutations.completeTodos(input);
          return {
            results: await Promise.all(
              results.map(async (result) => ({
                todo: await repository.todo(result.item.path),
                item: (await hydrateItems([result.item]))[0],
                advanced: result.advanced,
              })),
            ),
          };
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/trash/list",
      describeRoute({
        tags: ["ori"], operationId: "ori.trash.list", summary: "List recoverable entries in workspace trash",
        responses: { 200: { description: "Trash entries and unavailable provenance", content: jsonContent(OriTrashListResultSchema) } },
      }),
      async (c) => c.json(await trash.list()),
    )
    .post(
      "/trash/preview",
      describeRoute({
        tags: ["ori"], operationId: "ori.trash.preview", summary: "Preview a text entry in trash",
        responses: {
          200: { description: "Bounded trash preview", content: jsonContent(OriTrashPreviewSchema) },
          404: { description: "Trash entry not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriTrashPreviewInputSchema),
      async (c) => c.json(await trash.preview(c.req.valid("json").id)),
    )
    .post(
      "/trash/restore",
      describeRoute({
        tags: ["ori"], operationId: "ori.trash.restore", summary: "Restore trash entries to their original paths",
        responses: { 200: { description: "Restore results and per-entry failures", content: jsonContent(OriTrashRestoreResultSchema) } },
      }),
      validator("json", OriTrashRestoreInputSchema),
      async (c) => {
        const ids = c.req.valid("json").ids;
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Restore entries", async () => {
          const result = await trash.restore(ids);
          return result;
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/trash/paste-cut",
      describeRoute({
        tags: ["ori"], operationId: "ori.trash.pasteCut", summary: "Move a cut entry from trash or duplicate it from its current location",
        responses: {
          200: { description: "Cut paste result", content: jsonContent(OriTrashPasteCutResultSchema) },
          400: { description: "Invalid paste placement", content: jsonContent(ErrorStringSchema) },
          404: { description: "Trash entry not found", content: jsonContent(ErrorStringSchema) },
          409: { description: "Cut entry is unavailable", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriTrashPasteCutInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Paste cut entry", async () => {
          const result = await trash.pasteCut(input.id, input.placement, input.currentPath);
          return result;
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/trash/paste-cut-many",
      describeRoute({
        tags: ["ori"], operationId: "ori.trash.pasteCutMany", summary: "Paste selected cut entries as one action in display order",
        responses: {
          200: { description: "Per-entry cut paste results and failures", content: jsonContent(OriTrashPasteCutManyResultSchema) },
          400: { description: "Invalid paste placement", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriTrashPasteCutManyInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", "Paste cut entries", async () =>
          trash.pasteCutMany(input.entries, input.placement),
        );
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/trash/delete-permanently",
      describeRoute({
        tags: ["ori"], operationId: "ori.trash.deletePermanently", summary: "Permanently delete recorded trash entries",
        responses: {
          200: { description: "Deletion results and per-entry failures", content: jsonContent(OriTrashDeleteResultSchema) },
          400: { description: "Invalid trash entry", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriTrashDeleteInputSchema),
      async (c) => {
        const result = await trash.deletePermanently(c.req.valid("json").ids);
        return c.json(result);
      },
    )
    .post(
      "/remove",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.remove",
        summary: "Move entries into recoverable trash",
        responses: {
          200: {
            description: "Per-entry removal results and failures",
            content: jsonContent(OriRemoveResultSchema),
          },
          400: {
            description: "Entry cannot be removed",
            content: jsonContent(ErrorStringSchema),
          },
          404: {
            description: "Entry not found",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriRemoveInputSchema),
      async (c) => {
        const input = c.req.valid("json");
        if (!input.paths.length) return c.json({ results: [], failures: [], records: [] });
        const execution = await executeHistory<Awaited<ReturnType<typeof trash.remove>>>(c.req.header(ORI_CLIENT_HEADER) ?? "", ((label) => (removal) => removal && removal.failures.length > 0 ? `${label} (${removal.results.length} removed)` : label)(await stepLabel(input.command === "Remove" ? "Delete" : input.command, input.paths)), async () => {
          return trash.remove(input.paths, input.command, input.targets);
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/get",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.get",
        summary: "Get an ori item",
        responses: {
          200: {
            description: "Resolved item",
            content: jsonContent(OriItemSchema),
          },
          404: {
            description: "Item not found",
            content: jsonContent(ErrorStringSchema),
          },
          400: {
            description: "Invalid item path",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriItemPathInputSchema),
      engineRead,
    )
    .post(
      "/live",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.live",
        summary: "Re-read items with their live details asked again",
        responses: {
          200: {
            description: "The items that still exist",
            content: jsonContent(OriLiveItemsResultSchema),
          },
        },
      }),
      validator("json", OriLiveItemsInputSchema),
      async (c) => {
        const items = await Promise.all(c.req.valid("json").paths.map((path) => repository.getItem(path).catch(() => null)));
        return c.json({ items: await hydrateItems(items.filter((item) => item !== null), true) });
      },
    )
    .get(
      "/fs/image",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.fs.image",
        summary: "Read an image file's bytes, for showing it as content",
        responses: {
          200: { description: "Image bytes" },
          404: {
            description: "Not an image in the workspace",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("query", z.object({ path: z.string() })),
      async (c) => {
        const { path } = c.req.valid("query");
        const storage = await repository.getStorage(path);
        const target = storage?.item.entryKind === "symlink" && storage.item.targetPath !== null ? await repository.getStorage(storage.item.targetPath) : storage;
        if (!target || target.item.entryKind !== "file" || target.item.type === "link" || displayKind(target.item) !== "image") return c.json({ error: `Not an image: ${path}` }, 404);
        const body = await readFile(target.absolutePath);
        return new Response(body, {
          headers: {
            "Content-Type": rawMediaType(target.item.name),
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff",
            "Cross-Origin-Resource-Policy": "cross-origin",
            "Cache-Control": "no-cache",
          },
        });
      },
    )
    .post(
      "/fs/read",
      describeRoute({
        tags: ["ori"],
          operationId: "ori.fs.read",
         summary: "Read bounded text file source",
        responses: {
          200: {
            description: "Item content",
            content: jsonContent(OriItemContentSchema),
          },
          404: {
            description: "Item not found",
            content: jsonContent(ErrorStringSchema),
          },
          400: {
            description: "Invalid item path",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
       validator("json", OriItemContentInputSchema),
       engineRead,
    )
    .post(
      "/fs/write",
      describeRoute({
        tags: ["ori"],
          operationId: "ori.fs.write",
         summary: "Replace editable text file source",
        responses: {
          200: {
            description: "Updated text file content item",
            content: jsonContent(OriItemSchema),
          },
          409: {
            description: "File changed outside Ori",
            content: jsonContent(ErrorStringSchema),
          },
        },
      }),
      validator("json", OriItemContentUpdateInputSchema),
      async (c) => {
        const { path, content, expectedHash } = c.req.valid("json");
        const clientId = c.req.header(ORI_CLIENT_HEADER) ?? "";
        const execution = await executeHistory(clientId, `Edit ${path}`, async () => {
          return mutations.updateFileContent({ path, body: content, expectedHash });
        });
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        if (execution.value === undefined) throw new Error("File update produced no result");
        return c.json(execution.value);
      },
    )
    .post(
      "/fs/add",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.fs.add",
        summary: "Add a file to a folder from the raw request body: editable text becomes a workspace file, a SQLite database goes to Ori's database home with a link file in the folder, anything else becomes a plain workspace file of any size",
        requestBody: { required: true, content: { "application/octet-stream": { schema: {} } } },
        responses: {
          200: { description: "Created item", content: jsonContent(OriItemSchema) },
          400: { description: "Invalid file name", content: jsonContent(ErrorStringSchema) },
          404: { description: "Folder not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("query", z.object({ parentPath: z.string().default(""), name: z.string() })),
      async (c) => {
        const { parentPath, name } = c.req.valid("query");
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", createLabel(name, "Add file"), () => addFile(repository, mutations, { parentPath, name, bytes }));
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/fs/local",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.fs.local",
        summary: "Find a file's real bytes on this machine",
        description: "Returns an absolute path to read, run tools on, or copy: an ordinary file's own path, or for a link to a Dropbox file (a `.uri` file holding a `dropbox:` line) a downloaded copy named with the file's extension. Read the path without writing to it, since a downloaded copy is shared. `remote` says which. For a link to a SQLite database (`sqlite://`) on this machine it is the live database's own path, so open it with care; for one on another machine the request is rejected, and `database.sql` is the way in.",
        responses: {
          200: { description: "Local file", content: jsonContent(OriLocalFileSchema) },
          400: { description: "Not a file", content: jsonContent(ErrorStringSchema) },
          404: { description: "File not found, or not in Dropbox or on its host", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriLocalFileInputSchema),
      async (c) => {
        const { path } = c.req.valid("json");
        const target = await requireFileTarget(path);
        const link = isLinkFilePath(target.item.name) ? remoteLinkOfFile(await readFile(target.absolutePath, "utf8")) : null;
        if (!link) return c.json({ path, localPath: target.absolutePath, mediaType: rawMediaType(target.item.name), remote: false });
        if (link.kind === "sqlite") {
          if (link.host !== currentHost()) return c.json({ error: `${path} links to a database on ${link.host}; run SQL on it with the database.sql operation (ori sql) instead` }, 400);
          if (!await stat(link.path).catch(() => null)) return c.json({ error: `No database at ${link.path}` }, 404);
          return c.json({ path, localPath: link.path, mediaType: "application/vnd.sqlite3", remote: true });
        }
        const cached = await cacheRemoteFile(link.path);
        if (!cached) return c.json({ error: `Not in Dropbox: ${link.path}` }, 404);
        return c.json({ path, localPath: cached.localPath, mediaType: rawMediaType(link.path), remote: true });
      },
    )
    .post(
      "/database/sql",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.database.sql",
        summary: "Run SQL on a linked SQLite database, reading or writing",
        description: "`path` is a link file (`.uri` holding a `sqlite://<host>/<path>` line, shown as a database). Any statement runs, reads and writes alike, and no Undo step records a write. With `params`, `sql` is one statement and `?` placeholders take them in order. Without `params`, `sql` may be a script of several statements, which returns no rows, only the number of rows it changed. Returns the column names, the rows as arrays in column order (a blob is `{ $blob: <byte length> }`), the rows changed, the last inserted rowid, and whether more than 10000 rows were left out.",
        responses: {
          200: { description: "Result", content: jsonContent(OriSqlResultSchema) },
          400: { description: "Not a database link, or the SQL failed", content: jsonContent(ErrorStringSchema) },
          404: { description: "Link or database not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriSqlInputSchema),
      async (c) => {
        const { path, sql, params } = c.req.valid("json");
        const target = await requireFileTarget(path);
        const link = isLinkFilePath(target.item.name) ? remoteLinkOfFile(await readFile(target.absolutePath, "utf8")) : null;
        if (link?.kind !== "sqlite") throw new OriRepositoryError(`${path} is not a link to a SQLite database`);
        return c.json(await runSql(link, sql, params));
      },
    )
    .post(
      "/database/create",
      describeRoute({
        tags: ["ori"],
        operationId: "ori.database.create",
        summary: "Create an empty SQLite database and a link file for it in a folder",
        description: "Ori stores the database in its database home on my-server and the folder gets `<name>.uri`, shown as `<name>`. A taken name gets a numeric suffix. Run SQL on it with `database.sql`.",
        responses: {
          200: { description: "Created link item", content: jsonContent(OriItemSchema) },
          400: { description: "Invalid name", content: jsonContent(ErrorStringSchema) },
          404: { description: "Folder not found", content: jsonContent(ErrorStringSchema) },
        },
      }),
      validator("json", OriDatabaseCreateInputSchema),
      async (c) => {
        const { parentPath, name } = c.req.valid("json");
        const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", createLabel(name, "Create database"), () => createDatabase(repository, mutations, { parentPath, name }));
        const failure = reportHistoryExecution(c, execution);
        if (failure) return failure;
        return c.json(requireHistoryValue(execution));
      },
    )
    .post(
      "/search",
      describeRoute({
        tags: ["ori"],
         operationId: "ori.search",
        summary: "Fuzzy-search ori items by path and title, and find items by the links they hold",
        responses: {
          200: {
            description: "Matching items",
            content: jsonContent(OriItemListSchema),
          },
        },
      }),
      validator("json", OriItemSearchInputSchema),
      engineRead,
    );
}
