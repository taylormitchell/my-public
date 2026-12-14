import { z } from "zod";
import { CapturedTargetSchema } from "../shared/captured-target";
import { isTimezoneAwareIsoDatetime } from "../shared/reminder";
import { OriHistoryReceiptSchema, OriHistoryUncapturedEffectSchema, type OriHistoryReceipt, type OriHistoryResult } from "../shared/history";
import { OriSettingsPatchSchema } from "./settings-schema";
import { LinkDetailsSchema, LinkStateSchema } from "../plugin";
export { OriViewStateSchema, OriViewStateUpdateSchema } from "./view-state";

const OriClientAsOfSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Expected a valid local calendar date");
const validTimeZones = new Set<string>();
const OriClientTimeZoneSchema = z.string().refine((value) => {
    if (validTimeZones.has(value)) return true;
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      validTimeZones.add(value);
      return true;
    } catch {
      return false;
    }
  }, "Expected an IANA time zone");

export const OriClientDateContextSchema = z.object({
  asOf: OriClientAsOfSchema.optional(),
  timeZone: OriClientTimeZoneSchema.optional(),
});

/**
 * The view a creation or conversion happens in: the query page it sits on and
 * the group it is under. The service fills the item's empty fields from them.
 */
export const OriViewContextSchema = z.object({
  queryPath: z.string().optional(),
  group: z.object({ field: z.string().min(1), key: z.string() }).optional(),
}).strict();

export const OriRequiredClientDateContextSchema = z.object({
  asOf: OriClientAsOfSchema,
  timeZone: OriClientTimeZoneSchema,
});

export const OriEntryKindSchema = z.enum(["file", "directory", "symlink"]);

export const OriOpenCodeSessionStateSchema = z.enum([
  "working",
  "watching",
  "blocked",
  "permission",
  "question",
  "replied",
  "failed",
  "idle",
  "unknown",
]);

/** A link provider's live details for one of an item's links (docs/PLUGINS.md); the title is null until the provider first answers. */
export const OriLinkDetailsSchema = LinkDetailsSchema.extend({
  provider: z.string(),
  uri: z.string(),
  title: z.string().nullable(),
  updatedAt: z.string().nullable(),
  /** Why the last fetch failed; the details are then the last good ones. */
  error: z.string().nullable(),
});

export type OriLinkDetails = z.infer<typeof OriLinkDetailsSchema>;

export const OriLinkSchema = z
  .object({
    uri: z.string(),
    target: z
      .object({
        kind: z.literal("opencode-session"),
        sessionId: z.string(),
      })
      .or(
        z.object({
          kind: z.literal("ori-heading"),
          directoryPath: z.string(),
          entryPath: z.string(),
        }),
      )
      .nullable(),
    session: z
      .object({
        availability: z.enum(["available", "unavailable", "missing"]),
        state: OriOpenCodeSessionStateSchema,
        activity: z.string().nullable(),
        directory: z.string().nullable(),
        serverId: z.string().nullable(),
        serverUrl: z.string().nullable(),
        webUrl: z.string().nullable(),
        updatedAt: z.number().nullable(),
        /** While the state is replied: when the session went idle with the unread reply, which marking it read records as viewed, and the state and activity it shows once the reply is read. */
        reply: z.object({ at: z.number(), state: z.enum(["idle", "watching"]), activity: z.string() }).nullable().optional(),
      })
      .nullable(),
    /** A link file's `# key: value` comments, such as `title`, `description` and `selection`, in file order; a value of several lines joins them with `\n` (LNK-12). Absent when there are none. */
    metadata: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
    /** What a link provider says about this link, when one recognises its URI. */
    details: OriLinkDetailsSchema.optional(),
  })
  .nullable();

export const OriAssigneeSchema = OriLinkSchema.unwrap().extend({
  title: z.string().nullable(),
});

export const OriLatestCommentSchema = z.object({
  createdAt: z.string().nullable(),
  summary: z.string().nullable(),
  title: z.string().nullable(),
  author: z.string().nullable(),
  /** The live title of the authoring session, when the author is one and a server answers for it. */
  authorTitle: z.string().nullable().optional(),
});

export const OriDecisionChoiceSchema = z.object({
  label: z.string(),
  description: z.string().optional(),
  recommended: z.boolean(),
  chosen: z.boolean(),
});

export const OriDecisionQuestionSchema = z.object({
  title: z.string(),
  multiple: z.boolean(),
  options: z.array(OriDecisionChoiceSchema),
  note: z.string().optional(),
  prose: z.string().optional(),
});

export const OriDecisionSchema = z.object({
  context: z.string(),
  questions: z.array(OriDecisionQuestionSchema),
});

export const OriItemSchema = z.object({
  path: z.string(),
  name: z.string(),
  type: z.string(),
  entryKind: OriEntryKindSchema,
  targetPath: z.string().nullable(),
  title: z.string().nullable(),
  frontmatter: z.record(z.unknown()),
  link: OriLinkSchema,
  assignee: OriAssigneeSchema.nullable(),
  /** The review ask's `url` as a link, with live session details when it names a session. */
  reviewLink: OriAssigneeSchema.nullable().optional(),
  /** Todos only: each agent session in `links`, with live session details. */
  sessionLinks: z.array(OriAssigneeSchema).optional(),
  /** A link file's URI, or a todo's `url` or first of its `links`, that a plugin's link provider recognises, with what it says. */
  linkDetails: OriLinkDetailsSchema.optional(),
  owner: z.string().nullable().optional(),
  /** Todos only: the todo a blocked todo waits on, so a client can name it without loading it. Null when it no longer exists. */
  blocker: z.object({ id: z.string(), path: z.string(), title: z.string().nullable(), terminal: z.boolean() }).nullable().optional(),
  /** Todos only: the latest of creation, completion, metadata write, and newest log, as an ISO timestamp. */
  activityAt: z.string().nullable().optional(),
  /** Todos only: the newer of activityAt and the last activity of its assignee's agent session, as an ISO timestamp. */
  touchedAt: z.string().nullable().optional(),
  /** Todos only: the newest log entry, if any. */
  latestComment: OriLatestCommentSchema.nullable().optional(),
  /** Comments and decisions: the live title of the authoring session, when the author is one and a server answers for it. */
  authorTitle: z.string().nullable().optional(),
  /** Decisions only: the body read as questions and options (DCN-01). */
  decision: OriDecisionSchema.optional(),
  /** Todos only: how many open decisions sit directly in it (DCN-06). */
  openDecisions: z.number().int().optional(),
  hasChildren: z.boolean(),
  editableSource: z.boolean(),
});

export type OriItem = z.infer<typeof OriItemSchema>;

export const OriItemPathInputSchema = z.object({
  path: z.string().default(""),
});

export const OriLiveItemsInputSchema = z.object({ paths: z.array(z.string()) });

export const OriLiveItemsResultSchema = z.object({ items: z.array(OriItemSchema) });

export const OriDirectoryListInputSchema = OriItemPathInputSchema.extend({
  includeHidden: z.boolean().default(false),
  /** Only these children, in this order, read without listing the rest; for a client that already holds the listing. */
  entryPaths: z.array(z.string()).optional(),
}).merge(OriClientDateContextSchema);

export const OriItemContentInputSchema = z.object({
  path: z.string().default(""),
});

export const OriLocalFileInputSchema = z.object({
  path: z.string().min(1),
});

export const OriLocalFileSchema = z.object({
  path: z.string(),
  localPath: z.string(),
  mediaType: z.string(),
  remote: z.boolean(),
});

export const OriSqlInputSchema = z.object({
  path: z.string().min(1),
  sql: z.string().min(1),
  params: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

export const OriSqlResultSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null(), z.object({ $blob: z.number().int().nonnegative() })]))),
  changes: z.number().int().nonnegative(),
  lastInsertRowid: z.number().int(),
  truncated: z.boolean(),
});

export const OriDatabaseCreateInputSchema = z.object({
  parentPath: z.string().default(""),
  name: z.string().min(1),
});

export const OriItemContentSchema = z.object({
  item: OriItemSchema,
  content: z.string().nullable(),
  mediaType: z.string(),
  size: z.number().int().nonnegative(),
  truncated: z.boolean(),
  contentHash: z.string().nullable(),
});

export const OriItemContentUpdateInputSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
  expectedHash: z.string().optional(),
});

export const OriItemSearchInputSchema = z.object({
  query: z.string().trim().min(1),
  limit: z.number().int().min(1).max(200).default(50),
});

export const OriOpenCodeSessionSearchInputSchema = z.object({
  query: z.string().trim().default(""),
  limit: z.number().int().min(1).max(200).default(50),
});

export const OriOpenCodeSessionViewInputSchema = z.object({
  serverId: z.string().min(1),
  sessionId: z.string().min(1),
  /** The idle time of the reply the owner has seen, from the session's `reply.at`. */
  idle: z.number(),
});

export const OriLinkMarkReadInputSchema = z.object({
  uri: z.string().min(1),
  /** The `unread.at` of the details the owner has seen. */
  at: z.number(),
});

export const OriLinkSearchInputSchema = z.object({
  /** One provider's id; every provider that can search when absent. */
  provider: z.string().min(1).optional(),
  query: z.string(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const OriLinkSearchResultSchema = z.object({
  provider: z.string(),
  uri: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  state: LinkStateSchema.optional(),
  stateLabel: z.string().optional(),
  /** Facts the provider's own commands need; opaque to the core. */
  data: z.record(z.string()).optional(),
});

export const OriLinkSendInputSchema = z.object({
  uri: z.string().min(1),
  text: z.string().min(1),
});

const OriCommandOptionSchema = z.object({ value: z.string(), label: z.string(), description: z.string().optional() });

export const OriCommandFieldSchema = z.object({
  name: z.string(),
  label: z.string(),
  required: z.boolean(),
  kind: z.enum(["text", "multiline", "choice", "link"]),
  /** A choice's options when the plugin gave them statically; `command/options` answers for a dynamic one. */
  options: z.array(OriCommandOptionSchema).optional(),
  dynamic: z.boolean(),
  /** The provider a `link` field searches; every provider that can search when absent. */
  provider: z.string().optional(),
});

export const OriPluginCommandSchema = z.object({
  id: z.string(),
  plugin: z.string(),
  name: z.string(),
  group: z.string().optional(),
  icon: z.string().optional(),
  when: z.object({
    selection: z.enum(["none", "todo", "optional-todo", "item", "items"]),
    provider: z.string().optional(),
    field: z.object({ name: z.string(), present: z.boolean() }).optional(),
  }),
  input: z.array(OriCommandFieldSchema),
});

export const OriLinkProviderSchema = z.object({
  id: z.string(),
  plugin: z.string(),
  search: z.boolean(),
  send: z.boolean(),
  markRead: z.boolean(),
});

export const OriPluginCommandsResultSchema = z.object({
  commands: z.array(OriPluginCommandSchema),
  providers: z.array(OriLinkProviderSchema),
});

export const OriCommandOptionsInputSchema = z.object({
  id: z.string().min(1),
  field: z.string().min(1),
  paths: z.array(z.string()).default([]),
  /** The form's other values so far, for a field whose options depend on them. */
  input: z.record(z.string()).default({}),
});

export const OriCommandOptionsResultSchema = z.object({ options: z.array(OriCommandOptionSchema) });

export const OriCommandRunInputSchema = z.object({
  id: z.string().min(1),
  paths: z.array(z.string()).default([]),
  input: z.record(z.string()).default({}),
});

export const OriCommandEffectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), url: z.string() }),
  z.object({ kind: z.literal("toast"), message: z.string(), tone: z.enum(["neutral", "good", "bad"]).optional() }),
  z.object({ kind: z.literal("navigate"), path: z.string() }),
  z.object({ kind: z.literal("terminal"), argv: z.array(z.string()), fallbackUrl: z.string().optional() }),
]);

export const OriCommandRunResultSchema = z.object({
  effects: z.array(OriCommandEffectSchema),
  /** What the command made, for a caller that runs it programmatically, such as the id of a started session. */
  data: z.record(z.string()),
});

export const OriOpenCodeSessionSummarySchema = z.object({
  serverId: z.string(),
  sessionId: z.string(),
  uri: z.string(),
  title: z.string(),
  directory: z.string(),
  state: OriOpenCodeSessionStateSchema,
  activity: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type OriOpenCodeSessionSummary = z.infer<
  typeof OriOpenCodeSessionSummarySchema
>;

export const OriOpenCodeSessionSearchResultSchema = z.object({
  sessions: z.array(OriOpenCodeSessionSummarySchema),
});

export const OriOpenCodeAgentsInputSchema = z.object({
  serverId: z.string().min(1),
});

export const OriOpenCodeAgentsResultSchema = z.object({
  serverId: z.string(),
  agents: z.array(z.string()),
});

export const OriItemListSchema = z.object({
  items: z.array(OriItemSchema),
});

export const OriBaseConfigSchema = z.object({
  workspaceRoot: z.string(),
  trashParent: z.string(),
  /** Query predicates; non-matching items are dropped from every view. */
  hidden: z.string(),
  /** Query predicates; non-matching items fold behind a "filtered" row. */
  filter: z.string(),
  defaultParent: z.string(),
  todoParent: z.string(),
  viewParent: z.string(),
  notesParent: z.string(),
  /** Root-relative paths shown in the sidebar's Favourites, in order. */
  favourites: z.array(z.string()),
  /** OpenCode servers this workspace may resolve and start sessions on. */
  opencodeServers: z.array(z.string()),
  /** Paths Ori never lists, opens, or indexes, in .gitignore syntax. */
  ignore: z.array(z.string()),
  /** Whether everything git ignores is also ignored. */
  gitignore: z.boolean(),
});

export const OriSettingsUpdateInputSchema = z.object({
  patch: OriSettingsPatchSchema,
  expected: OriSettingsPatchSchema.optional(),
});

export { OriHistoryReceiptSchema, OriHistoryUncapturedEffectSchema } from "../shared/history";

export const OriHistoryConflictSchema = z.object({
  effect: z.string(),
  reason: z.string(),
});

export const OriHistoryResultSchema = z.object({
  receipt: OriHistoryReceiptSchema,
  applied: z.array(z.string()),
  conflicts: z.array(OriHistoryConflictSchema),
  residualEffects: z.array(z.string()),
  retryable: z.boolean(),
  error: z.string().optional(),
  nextReceipt: OriHistoryReceiptSchema.nullable(),
}) satisfies z.ZodType<OriHistoryResult>;

export const OriHistorySessionSchema = z.object({ open: z.boolean() });
export const OriHistoryReceiptInputSchema = z.object({ receiptId: z.string().uuid() }).strict();
export const OriHistoryReleaseInputSchema = z.object({ receiptIds: z.array(z.string().uuid()) }).strict();
export const OriHistoryLatestSchema = z.object({
  receipt: OriHistoryReceiptSchema.nullable(),
  error: z.string().nullable(),
  uncapturedEffects: z.array(OriHistoryUncapturedEffectSchema),
});

export const OriTrashEntrySchema = z.object({
  id: z.string().uuid(),
  groupId: z.string(),
  command: z.string(),
  removedAt: z.string(),
  originalPath: z.string(),
  previousPath: z.string().nullable(),
  nextPath: z.string().nullable(),
  positionAvailable: z.boolean(),
});

export const OriTrashFailureSchema = z.object({
  path: z.string(),
  error: z.string(),
  trashPath: z.string().optional(),
  id: z.string().uuid().optional(),
  changed: z.boolean().optional(),
});

export const OriTrashPlacementSchema = z.object({
  parentPath: z.string(),
  beforePath: z.string().optional(),
  afterPath: z.string().optional(),
  positionAvailable: z.boolean().optional(),
});

export const OriTrashListResultSchema = z.object({
  entries: z.array(OriTrashEntrySchema),
  unavailable: z.array(z.object({
    id: z.string().uuid().optional(),
    originalPath: z.string().optional(),
    trashPath: z.string(),
    error: z.string(),
  })),
});

export const OriTrashPreviewInputSchema = z.object({ id: z.string().uuid() }).strict();
export const OriTrashPreviewSchema = z.object({
  kind: z.enum(["text", "directory", "symlink", "unsupported"]),
  text: z.string().optional(),
  size: z.number().int().nonnegative(),
});
export const OriTrashRestoreInputSchema = z.object({ ids: z.array(z.string().uuid()).min(1) }).strict();
export const OriTrashRestoreResultSchema = z.object({
  results: z.array(z.object({ id: z.string().uuid(), path: z.string(), positionAvailable: z.boolean() })),
  failures: z.array(OriTrashFailureSchema),
});
export const OriTrashPasteCutInputSchema = z.object({
  id: z.string().uuid(),
  placement: OriTrashPlacementSchema,
  currentPath: z.string().optional(),
}).strict();
export const OriTrashPasteCutResultSchema = z.object({
  id: z.string().uuid(),
  path: z.string(),
  mode: z.enum(["moved", "duplicate"]),
});
export const OriTrashPasteCutManyInputSchema = z.object({
  entries: z.array(z.object({ id: z.string().uuid(), currentPath: z.string().optional() }).strict()).min(1),
  placement: OriTrashPlacementSchema,
}).strict();
export const OriTrashPasteCutManyResultSchema = z.object({
  results: z.array(OriTrashPasteCutResultSchema),
  failures: z.array(OriTrashFailureSchema),
});
export const OriTrashDeleteInputSchema = z.object({ ids: z.array(z.string().uuid()).min(1) }).strict();
export const OriTrashDeleteResultSchema = z.object({
  results: z.array(z.object({ id: z.string().uuid(), path: z.string() })),
  failures: z.array(OriTrashFailureSchema),
});

export const OriChangesPollInputSchema = z.object({
  after: z.number().int().nonnegative().optional(),
});

/** Per-minute input-to-next-frame summaries from one client (see interaction-timing.ts). */
export const OriInteractionReportSchema = z.object({
  client: z.enum(["tui", "web"]),
  summaries: z.array(z.object({
    action: z.string().min(1).max(120),
    count: z.number().int().positive(),
    overBudget: z.number().int().nonnegative(),
    p50Ms: z.number().nonnegative(),
    p95Ms: z.number().nonnegative(),
    maxMs: z.number().nonnegative(),
  })).max(500),
});

/** Per-minute counts of commands run, by surface and target, from one client (see command-usage.ts). */
export const OriCommandUsageReportSchema = z.object({
  client: z.enum(["tui", "web"]),
  summaries: z.array(z.object({
    command: z.string().min(1).max(120),
    surface: z.string().min(1).max(60),
    submenu: z.string().max(80).optional(),
    target: z.string().max(60).optional(),
    count: z.number().int().positive(),
  })).max(500),
});

export const OriRunningClientReportSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(["tui", "web"]),
  device: z.string().min(1).max(120),
  path: z.string(),
  inView: z.boolean(),
  inUse: z.boolean(),
});

/** What an agent can ask a running client to do. Each client handles every kind. */
export const OriClientCommandSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), path: z.string() }),
]);

export const OriRunningClientSchema = OriRunningClientReportSchema.extend({
  seenAt: z.string(),
  usedAt: z.string().nullable(),
  pending: z.array(OriClientCommandSchema),
});

export const OriRunningClientReportResultSchema = z.object({
  commands: z.array(OriClientCommandSchema),
});

export const OriRunningClientListSchema = z.object({
  clients: z.array(OriRunningClientSchema),
});

export const OriRunningClientOpenInputSchema = z.object({
  path: z.string(),
  client: z.string().min(1).optional(),
});

export const OriRunningClientOpenResultSchema = z.object({
  client: OriRunningClientSchema,
});

export const OriChangesPollResultSchema = z.object({
  revision: z.number().int().nonnegative(),
  changed: z.boolean(),
});

export const OriReferenceIndexStatusSchema = z.object({
  state: z.enum(["missing", "ready", "stale", "refreshing"]),
  schemaVersion: z.number().int().positive(),
  generation: z.number().int().nonnegative(),
  indexedAt: z.string().nullable(),
  lastDurationMs: z.number().int().nonnegative(),
  sourceCount: z.number().int().nonnegative(),
  referenceCount: z.number().int().nonnegative(),
  changedCount: z.number().int().nonnegative(),
  deletedCount: z.number().int().nonnegative().optional(),
  retryCount: z.number().int().nonnegative().optional(),
});

const OriIndexReconciliationRunSchema = z.object({
  scope: z.enum(["items", "references"]),
  reason: z.enum([
    "startup",
    "catch-up",
    "explicit",
    "targeted-failure",
    "mutation-failure",
  ]),
  startedAt: z.string(),
  endedAt: z.string(),
  durationMs: z.number().int().nonnegative(),
  changedCount: z.number().int().nonnegative(),
  deletedCount: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
});

export const OriIndexStatusSchema = z.object({
  state: z.enum(["missing", "ready", "stale", "refreshing"]),
  schemaVersion: z.number().int().positive(),
  generation: z.number().int().nonnegative(),
  indexedAt: z.string().nullable(),
  lastDurationMs: z.number().int().nonnegative(),
  itemCount: z.number().int().nonnegative(),
  changedCount: z.number().int().nonnegative(),
  deletedCount: z.number().int().nonnegative().optional(),
  retryCount: z.number().int().nonnegative().optional(),
  references: OriReferenceIndexStatusSchema,
  reconciliation: z.object({
    running: z.boolean(),
    building: z.boolean(),
    dirty: z.boolean(),
    lastError: z.string().nullable(),
    lastRuns: z.array(OriIndexReconciliationRunSchema),
  }),
});

export const OriEntrySchema = OriItemSchema.extend({
  isResult: z.boolean().optional(),
  presentationKind: z.enum(["heading", "text", "entry"]),
  renderedText: z.string(),
  rawText: z.string().nullable(),
  target: OriItemSchema.nullable(),
});

export type OriEntry = z.infer<typeof OriEntrySchema>;

export const OriItemDisplaySchema = z.enum(["content", "file"]);

export const OriDirectoryDisplaySchema = z.object({
  /** The default for this directory's Markdown files, when it differs from file. */
  default: OriItemDisplaySchema.optional(),
  /** Entries that differ from their default, by exact name. */
  items: z.record(OriItemDisplaySchema),
});

export const OriItemDisplayInputSchema = z.object({
  /** Exact entry paths; each entry's directory stores its choice. */
  paths: z.array(z.string()).min(1),
  display: OriItemDisplaySchema,
});

export const OriDirectoryDisplayInputSchema = z.object({
  path: z.string(),
  display: OriItemDisplaySchema,
});

export const OriListingGroupsSchema = z.object({
  /** The saved group field, such as `schedule.next`. */
  field: z.string(),
  /** The groups in display order, each with its heading. */
  groups: z.array(z.object({ key: z.string(), label: z.string() })),
  /** The key of the group each entry path sits in. */
  keys: z.record(z.string()),
});

export const OriDirectorySchema = z.object({
  directory: OriItemSchema,
  entries: z.array(OriEntrySchema),
  display: OriDirectoryDisplaySchema,
  /** Entry paths the workspace `hidden` expression drops. */
  hiddenPaths: z.array(z.string()),
  /** Entry paths the workspace `filter` expression folds. */
  filteredPaths: z.array(z.string()),
  truncated: z.boolean(),
  /** The entries sorted by the listing's saved group field, when it saves one that is not a named grouping (Attention, Agent, Status, Type, Parent), which clients arrange themselves. */
  group: OriListingGroupsSchema.optional(),
  /** What the saved view asks that this engine cannot do yet, such as a field a newer version added; it shows as a notice instead of an error. */
  notices: z.array(z.string()),
});

export const OriDocumentChangeSchema = z.object({
  oldText: z.string(),
  newText: z.string(),
});

/** Which entries a document shows; the default matches what the clients show. */
export const OriDocumentViewInputSchema = z.object({
  /** Include entries the workspace `hidden` rule drops, like Show hidden. */
  includeHidden: z.boolean().default(false),
  /** Include entries the workspace `filter` folds, like revealing a filtered row. */
  includeFiltered: z.boolean().default(false),
}).merge(OriClientDateContextSchema);
export const OriDocumentReadInputSchema = OriItemPathInputSchema.merge(OriDocumentViewInputSchema);
export const OriDocumentWriteInputSchema = z.object({
  path: z.string().default(""),
  content: z.string(),
}).merge(OriDocumentViewInputSchema);
export const OriDocumentPatchInputSchema = z.object({
  path: z.string().default(""),
  changes: z.array(OriDocumentChangeSchema).min(1),
}).merge(OriDocumentViewInputSchema);
export const OriDocumentSchema = z.object({
  /** Path supplied by the caller. */
  path: z.string(),
  /** Resolved document path; differs when path names a workspace symlink. */
  resolvedPath: z.string(),
  content: z.string(),
  /** Entries and results left out because the `hidden` rule drops them. */
  hiddenPaths: z.array(z.string()),
  /** Entries and results left out because the `filter` rule folds them. */
  filteredPaths: z.array(z.string()),
});

export const OriQueryResultSchema = z.object({
  query: OriItemSchema,
  generation: z.number().int().nonnegative(),
  expression: z.string(),
  sort: z.string().nullable(),
  group: z.string().nullable(),
  children: z.array(OriEntrySchema),
  display: OriDirectoryDisplaySchema,
  items: z.array(OriItemSchema),
  hiddenPaths: z.array(z.string()),
  filteredPaths: z.array(z.string()),
  /** What the saved query asks that this engine cannot do yet; see the directory listing's notices. */
  notices: z.array(z.string()),
});

export const OriFacetsInputSchema = z.object({
  /** Count over this saved query's result instead of the whole index. */
  queryPath: z.string().optional(),
}).merge(OriClientDateContextSchema);

export const OriQueryGetInputSchema = OriItemPathInputSchema.extend({
  /** Only the results and own entries among these paths, for a client re-reading what its write changed. */
  entryPaths: z.array(z.string()).optional(),
}).merge(OriClientDateContextSchema);

export const OriFacetsResultSchema = z.object({
  fields: z.array(
    z.object({
      field: z.string(),
      values: z.array(z.object({ value: z.string(), count: z.number().int() })),
    }),
  ),
});

/** Omitted: the top of the parent, or directly below `relativeTo` when one is given. */
export const OriPlacementPositionSchema = z.enum(["top", "above", "below", "end"]);
/** A heading in the parent, by text item path or text; places directly below it, at the top of its section. */
export const OriPlacementHeadingSchema = z.string().trim().min(1);

const validateCreateName = (input: { name?: string; title?: string }, context: z.RefinementCtx) => {
      if ((input.name === undefined) === (input.title === undefined)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Exactly one of name or title is required",
        });
      }
    };

export const OriFileCreateInputSchema = z
  .object({
    parentPath: z.string().default(""),
    name: z.string().trim().min(1).optional(),
    title: z.string().trim().min(1).optional(),
    body: z.string().optional(),
    relativeTo: z.string().optional(),
    position: OriPlacementPositionSchema.optional(),
    heading: OriPlacementHeadingSchema.optional(),
  })
  .superRefine(validateCreateName);

export const OriLinkClipInputSchema = z.object({
  parentPath: z.string().default(""),
  url: z.string().trim().url(),
  title: z.string().optional(),
});

export const OriFileCreateManyInputSchema = z.object({
  parentPath: z.string().default(""),
  texts: z.array(z.string()).min(1),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
});

const OriFileReplaceBlankBase = {
  view: OriViewContextSchema.optional(),
  path: z.string().min(1),
  baseVersion: z.string().min(1),
  directoryPath: z.string(),
  asOf: OriRequiredClientDateContextSchema.shape.asOf,
  timeZone: OriRequiredClientDateContextSchema.shape.timeZone,
};

export const OriFileReplaceBlankInputSchema = z.discriminatedUnion("type", [
  z.object({ ...OriFileReplaceBlankBase, type: z.literal("todo"), title: z.string().trim().min(1) }).strict(),
  z.object({ ...OriFileReplaceBlankBase, type: z.literal("folder"), name: z.string().trim().min(1) }).strict(),
  z.object({ ...OriFileReplaceBlankBase, type: z.literal("file"), name: z.string().trim().min(1) }).strict(),
  z.object({ ...OriFileReplaceBlankBase, type: z.literal("md"), name: z.string().trim().min(1) }).strict(),
  z.object({ ...OriFileReplaceBlankBase, type: z.literal("query"), title: z.string().trim().min(1) }).strict(),
  z.object({ ...OriFileReplaceBlankBase, type: z.literal("symlink"), targetPath: z.string() }).strict(),
  z.object({ ...OriFileReplaceBlankBase, type: z.literal("session-link"), title: z.string().trim().min(1), sessionUri: z.string().trim().min(1) }).strict(),
]);

export const OriFileShiftManyInputSchema = z.object({
  entries: z.array(z.object({ path: z.string().min(1), expectedHash: z.string().min(1) }).strict()).min(1),
  direction: z.enum(["indent", "outdent"]),
}).strict();

export const OriFileShiftManyResultSchema = z.object({
  changedPaths: z.array(z.string()),
  skippedPaths: z.array(z.string()),
  failures: z.array(z.object({ path: z.string(), error: z.string() })),
  changedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
});

export const OriFileConvertToTodosInputSchema = z.object({
  entries: z.array(z.object({ path: z.string().min(1), expectedHash: z.string().min(1) }).strict()).min(1),
  view: OriViewContextSchema.optional(),
}).merge(OriClientDateContextSchema).strict();

export const OriFileConvertToTodosResultSchema = z.object({
  converted: z.array(z.object({ path: z.string(), todoPath: z.string() })),
  skippedPaths: z.array(z.string()),
  failures: z.array(z.object({ path: z.string(), error: z.string(), createdPath: z.string().optional() })),
});

export const OriMoveAndLeaveLinksInputSchema = z.object({
  paths: z.array(z.string().min(1)).min(1),
  parentPath: z.string(),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
});

export const OriDirectoryCreateInputSchema = z
  .object({
    parentPath: z.string(),
    name: z.string().trim().min(1).optional(),
    title: z.string().trim().min(1).optional(),
    relativeTo: z.string().optional(),
    position: OriPlacementPositionSchema.optional(),
    heading: OriPlacementHeadingSchema.optional(),
  })
  .superRefine(validateCreateName);

export const OriSymlinkCreateInputSchema = z
  .object({
    parentPath: z.string(),
    targetPath: z.string(),
    /** The link's exact filename. */
    name: z.string().trim().min(1).optional(),
    /** Slugified into the link's filename, as a todo's title is; the row still shows the target's title. Omit both to use the target's name. */
    title: z.string().trim().min(1).optional(),
    relativeTo: z.string().optional(),
    position: OriPlacementPositionSchema.optional(),
    heading: OriPlacementHeadingSchema.optional(),
  })
  .refine((input) => input.name === undefined || input.title === undefined, { message: "Pass name or title, not both; omit both to name the link after its target" });

export const OriQueryCreateInputSchema = z.object({
  parentPath: z.string(),
  title: z.string().trim().min(1),
  fields: z.record(z.unknown()).optional(),
  description: z.string().optional(),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
}).strict();

export const OriRenameItemInputSchema = z.object({
  path: z.string(),
  title: z.string().trim().min(1),
  field: z.enum(["title", "name"]).default("title"),
});

export const OriRenameItemResultSchema = z.object({
  oldPath: z.string(),
  item: OriItemSchema,
});

export const OriCompleteTodoInputSchema = z.object({
  path: z.string(),
  completed: z.boolean().default(true),
}).merge(OriClientDateContextSchema);

export const OriCompleteTodoResultSchema = z.object({
  item: OriItemSchema,
  advanced: z.boolean(),
});

export const OriCompleteTodosInputSchema = z.object({
  paths: z.array(z.string().min(1)).min(1),
  completed: z.boolean().default(true),
}).merge(OriClientDateContextSchema);

export const OriCompleteTodosResultSchema = z.object({
  results: z.array(OriCompleteTodoResultSchema),
});

export const OriTodoScheduleSchema = z.object({
  from: z.string().optional(),
  by: z.string().optional(),
  repeat: z.string().optional(),
  description: z.string().optional(),
  laterCount: z.number().int().nonnegative().optional(),
});

export const OriTodoScheduleInputSchema = z.object({
  from: z.string().optional(),
  by: z.string().optional(),
  repeat: z.string().optional(),
  description: z.string().optional(),
}).strict();

export const OriTodoReminderSchema = z.object({
  at: z
    .string()
    .trim()
    .refine(isTimezoneAwareIsoDatetime, {
      message: "Reminder at must be an ISO datetime with an explicit offset or Z",
    }),
});

export const OriTodoEventSchema = z.object({
  /** Google Calendar ID, such as `primary`. */
  calendarId: z.string().trim().min(1),
  /** Google Calendar event ID. */
  id: z.string().trim().min(1),
  start: z.string().trim().refine(isTimezoneAwareIsoDatetime, { message: "Event start must be an ISO datetime with an explicit offset or Z" }),
  end: z.string().trim().refine(isTimezoneAwareIsoDatetime, { message: "Event end must be an ISO datetime with an explicit offset or Z" }),
  /** The event's Google Calendar page. */
  url: z.string().trim().url().optional(),
}).refine((event) => Date.parse(event.end) >= Date.parse(event.start), { message: "Event end must not be before its start" });

export const OriTodoScheduleLaterInputSchema = z.object({
  path: z.string().min(1),
}).merge(OriClientDateContextSchema);

export const OriTodoScheduleLaterResultSchema = z.object({
  todo: z.lazy(() => OriTodoSchema),
  days: z.number().int().positive(),
});

export const OriTodoScheduleManyInputSchema = z.object({
  paths: z.array(z.string().min(1)).min(1),
  action: z.enum(["today", "tomorrow", "this-weekend", "next-week", "later"]),
}).merge(OriClientDateContextSchema);

export const OriTodoScheduleManyResultSchema = z.object({
  results: z.array(z.object({ todo: z.lazy(() => OriTodoSchema), days: z.number().int().positive().nullable() })),
  failures: z.array(z.object({ path: z.string(), error: z.string() })),
});

export const OriTodoBlockedSchema = z.object({
  reason: z.string().trim().min(1).optional(),
  /** Stable todo id, rather than a path that can change when a todo moves. */
  by: z.string().trim().min(1).optional(),
}).refine((value) => value.reason !== undefined || value.by !== undefined, {
  message: "A blocked todo needs a reason or another todo",
});

export const OriTodoReviewSchema = z.object({
  ask: z.string().trim().min(1),
  /** What to open to review: a web page or an `opencode://` session link. */
  url: z.string().trim().url().optional(),
});

export const OriTodoStatusesSchema = z.record(z.string(), z.string());

export const OriTodoSchema = z.object({
  path: z.string(),
  name: z.string(),
  parentPath: z.string().nullable(),
  id: z.string().nullable(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  status: z.string(),
  createdAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  upvotes: z.number().int().nonnegative(),
  schedule: OriTodoScheduleSchema.nullable(),
  reminder: OriTodoReminderSchema.nullable(),
  /** Calendar events that time-block the todo, earliest first. */
  events: z.array(OriTodoEventSchema),
  blocked: OriTodoBlockedSchema.nullable(),
  review: OriTodoReviewSchema.nullable(),
  assignee: z.string().nullable(),
  owner: z.string().nullable(),
  next: z.string().nullable(),
  url: z.string().nullable(),
  links: z.array(z.string()),
});

export type OriViewContext = z.infer<typeof OriViewContextSchema>;

export const OriViewDropInputSchema = z.object({
  paths: z.array(z.string().min(1)).min(1),
  group: z.object({ field: z.string().min(1), key: z.string() }),
  hostKind: z.enum(["listing", "query"]),
  hostPath: z.string(),
  relativeTo: z.string().optional(),
  position: z.enum(["above", "below", "end"]),
}).merge(OriClientDateContextSchema).strict();

export const OriViewDropResultSchema = z.object({ paths: z.array(z.string()) });

export const OriTodoCreateInputSchema = z.object({
  title: z.string().trim().min(1),
  parentPath: z.string().optional(),
  status: z.string().min(1).default("ready"),
  description: z.string().optional(),
  schedule: OriTodoScheduleInputSchema.optional(),
  blocked: OriTodoBlockedSchema.optional(),
  review: OriTodoReviewSchema.nullable().optional(),
  assignee: z.string().trim().url().optional(),
  owner: z.string().nullable().optional(),
  next: z.string().optional(),
  url: z.string().trim().url().optional(),
  links: z.array(z.string()).default([]),
  reminder: OriTodoReminderSchema.optional(),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
  view: OriViewContextSchema.optional(),
}).merge(OriClientDateContextSchema);

export const OriTodoUpdatePatchSchema = z.object({
  title: z.string().trim().min(1).optional(),
  description: z.string().nullable().optional(),
  status: z.string().min(1).optional(),
  schedule: OriTodoScheduleInputSchema.nullable().optional(),
  blocked: OriTodoBlockedSchema.nullable().optional(),
  review: OriTodoReviewSchema.nullable().optional(),
  assignee: z.string().trim().url().nullable().optional(),
  owner: z.string().nullable().optional(),
  next: z.string().nullable().optional(),
  url: z.string().trim().url().nullable().optional(),
  links: z.array(z.string()).optional(),
  upvotes: z.number().int().nonnegative().optional(),
  reminder: OriTodoReminderSchema.nullable().optional(),
  /** Replaces the linked calendar events; `null` or `[]` unlinks all. Linking never touches Google Calendar. */
  events: z.array(OriTodoEventSchema).nullable().optional(),
});

export const OriTodoUpdateInputSchema = z.object({
  path: z.string().min(1),
  patch: OriTodoUpdatePatchSchema,
}).merge(OriClientDateContextSchema);

export const OriTodoUpdateManyInputSchema = z.object({
  paths: z.array(z.string().min(1)).min(1),
  patch: OriTodoUpdatePatchSchema,
}).merge(OriClientDateContextSchema);

export const OriTodoUpdateManyResultSchema = z.object({
  results: z.array(z.lazy(() => OriTodoSchema)),
  failures: z.array(z.object({ path: z.string(), error: z.string() })),
});

export const OriTodoCompleteResultSchema = z.object({
  todo: OriTodoSchema,
  item: OriItemSchema,
  advanced: z.boolean(),
});

export const OriTodoMoveResultSchema = z.object({
  oldPath: z.string(),
  todo: OriTodoSchema,
});

export const OriTodoAssignInputSchema = z.object({
  path: z.string().min(1),
  assignee: z.string().trim().url(),
});

export const OriTodoStartAgentInputSchema = z.object({
  path: z.string().min(1),
  serverId: z.string().min(1),
  agent: z.string().min(1),
});

export const OriTodoStartAgentResultSchema = z.object({
  todo: OriTodoSchema,
  serverId: z.string(),
  sessionId: z.string(),
});

export const OriMessageAgentInputSchema = z.object({
  path: z.string().min(1),
  /** Empty only for a new session, which then receives the standard handoff or the naming line alone. */
  text: z.string().trim(),
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("session"), serverId: z.string().min(1), sessionId: z.string().min(1) }),
    z.object({ kind: z.literal("new"), serverId: z.string().min(1) }),
  ]),
}).refine((input) => input.text !== "" || input.target.kind === "new", { message: "A message to an existing session needs text", path: ["text"] });

export const OriMessageAgentResultSchema = z.object({
  item: OriItemSchema,
  serverId: z.string(),
  sessionId: z.string(),
  uri: z.string(),
  /** Whether sending assigned the todo to the session, which happens only when it is a todo with no assignee. */
  assigned: z.boolean(),
});

export const OriTodoBlockTimeInputSchema = z.object({
  path: z.string().min(1),
  start: OriTodoReminderSchema.shape.at,
  end: OriTodoReminderSchema.shape.at,
  calendarId: z.string().trim().min(1).default("primary"),
}).merge(OriClientDateContextSchema);

export const OriTodoLinkEventInputSchema = z.object({
  path: z.string().min(1),
  /** A Google Calendar event ID or event page URL. */
  event: z.string().trim().min(1),
  calendarId: z.string().trim().min(1).default("primary"),
}).merge(OriClientDateContextSchema);

export const OriTodoLogEntrySchema = z.object({
  path: z.string(),
  name: z.string(),
  createdAt: z.string().nullable(),
  summary: z.string().nullable(),
  author: z.string().nullable(),
  body: z.string(),
});

export const OriTodoLogListResultSchema = z.object({
  entries: z.array(OriTodoLogEntrySchema),
});

export const OriTodoLogAppendInputSchema = z.object({
  path: z.string().min(1),
  body: z.string(),
  summary: z.string().optional(),
  name: z.string().optional(),
  author: z.string().trim().url().nullable().optional(),
});

export const OriCommentSchema = z.object({
  path: z.string(),
  name: z.string(),
  directoryPath: z.string(),
  createdAt: z.string().nullable(),
  summary: z.string().nullable(),
  title: z.string().nullable(),
  author: z.string().nullable(),
  /** The live title of the authoring session, when the author is one and a server answers for it. */
  authorTitle: z.string().nullable().optional(),
  tag: z.string().nullable(),
  about: z.string().nullable(),
  body: z.string(),
});

export const OriCommentListInputSchema = z.object({
  path: z.string().default(""),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
});

export const OriCommentListResultSchema = z.object({
  total: z.number().int().nonnegative(),
  entries: z.array(OriCommentSchema),
});

const OriDecisionOptionInputSchema = z.union([
  z.string().trim().min(1),
  z.object({ label: z.string().trim().min(1), description: z.string().optional() }).strict(),
]);

export const OriDecisionCreateInputSchema = z.object({
  parentPath: z.string().default("").describe("The todo the decision is about, or a folder such as drawer"),
  title: z.string().trim().min(1).describe("What is being decided, shown on rows and the page"),
  context: z.string().optional().describe("Markdown shown above the questions: what Taylor needs to know to answer"),
  questions: z.array(z.object({
    title: z.string().trim().min(1),
    options: z.array(OriDecisionOptionInputSchema).default([]).describe("The first is the recommendation; none asks for free text"),
    multiple: z.boolean().optional().describe("Several options may be chosen"),
  }).strict()).min(1),
  links: z.array(z.string().trim().min(1)).optional().describe("Material to open: URLs, workspace paths, sessions"),
  about: z.string().trim().min(1).optional().describe("The item it is about, only when it does not live inside it"),
  author: z.string().trim().url().nullable().optional(),
  relativeTo: z.string().optional(),
  position: z.enum(["top", "end", "above", "below"]).optional(),
}).strict();

export const OriDecisionChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("choose"), question: z.number().int().min(0), option: z.number().int().min(0), chosen: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("note"), question: z.number().int().min(0), text: z.string() }).strict(),
  z.object({ action: z.literal("send") }).strict(),
  z.object({ action: z.literal("accept-recommendations") }).strict(),
  z.object({ action: z.literal("reopen") }).strict(),
  z.object({ action: z.literal("withdraw"), reason: z.string().optional(), supersededBy: z.string().optional() }).strict(),
  /** The delivery job's records (DCN-04). */
  z.object({ action: z.literal("delivered"), at: z.string() }).strict(),
  z.object({ action: z.literal("delivery-failed"), error: z.string() }).strict(),
]);

export const OriDecisionUpdateInputSchema = z.object({
  path: z.string().min(1),
  change: OriDecisionChangeSchema,
}).strict();

export const OriDecisionReadSchema = OriItemSchema.extend({
  answer: z.string().nullable().describe("The answer as the asking session receives it; null while the decision is open"),
});

export const OriDecisionWithdrawInputSchema = z.object({
  path: z.string().min(1),
  reason: z.string().optional().describe("Why it no longer needs an answer"),
  supersededBy: z.string().optional().describe("The decision that replaces it"),
}).strict();

export const OriCommentAddInputSchema = z.object({
  path: z.string().default(""),
  body: z.string().default(""),
  summary: z.string().optional(),
  tag: z.string().trim().min(1).optional(),
  about: z.string().min(1).optional(),
  author: z.string().trim().url().nullable().optional(),
}).refine((input) => Boolean(input.body.trim() || input.summary?.trim()), {
  message: "A comment needs a summary or a body",
});

export const OriCommentPathInputSchema = z.object({
  path: z.string().min(1),
});

export const OriCommentUpdateInputSchema = z.object({
  path: z.string().min(1),
  summary: z.string().nullable().optional(),
  body: z.string().optional(),
});

export const OriRemoveEntryResultSchema = z.object({
  path: z.string(),
  trashPath: z.string(),
});

export const OriRemoveFailureSchema = z.object({
  path: z.string(),
  error: z.string(),
  trashPath: z.string().optional(),
  id: z.string().uuid().optional(),
  changed: z.boolean().optional(),
});

export const OriRemoveInputSchema = z.object({
  paths: z.array(z.string().min(1)),
  command: z.enum(["Remove", "Cut"]).default("Remove"),
  targets: z.array(CapturedTargetSchema).optional(),
});

export const OriRemoveResultSchema = z.object({
  results: z.array(OriRemoveEntryResultSchema),
  failures: z.array(OriRemoveFailureSchema),
  records: z.array(OriTrashEntrySchema).default([]),
});

const OriRemoveEffectSchema = z.enum(["delete-link", "delete-item", "later", "clear-schedule", "clear-reminder", "unassign", "unblock", "set-ready", "remove-tag"]);

/** One row's Remove: the link or item it deletes, and the query match it takes a fact from (ORG-04). */
export const OriViewRemovalSchema = z.object({
  delete: z.string().min(1).optional(),
  link: z.boolean().optional(),
  unmatch: z.object({ path: z.string().min(1), query: z.string() }).optional(),
}).refine((row) => row.delete !== undefined || row.unmatch !== undefined, "A row needs delete or unmatch");

export const OriViewRemoveInputSchema = z.object({
  rows: z.array(OriViewRemovalSchema).min(1),
  command: z.enum(["Remove", "Cut"]).default("Remove"),
  targets: z.array(CapturedTargetSchema).optional(),
}).merge(OriClientDateContextSchema).strict();

/** One row's Move (ORI-213): the entry it moves, or the item it links at the destination and the query match it takes a fact from. */
export const OriViewMovingSchema = z.object({
  move: z.string().min(1).optional(),
  link: z.string().min(1).optional(),
  unmatch: z.object({ path: z.string().min(1), query: z.string() }).optional(),
}).refine((row) => row.move !== undefined || row.link !== undefined, "A row needs move or link");

export const OriViewMoveInputSchema = z.object({
  rows: z.array(OriViewMovingSchema).min(1),
  parentPath: z.string(),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
}).merge(OriClientDateContextSchema).strict();

export const OriViewMoveResultSchema = z.object({ message: z.string() });

export const OriViewRemoveResultSchema = OriRemoveResultSchema.extend({
  outcomes: z.array(z.object({ title: z.string(), effects: z.array(OriRemoveEffectSchema), date: z.string().optional() })),
  message: z.string(),
});

export const OriMoveItemInputSchema = z.object({
  path: z.string().min(1),
  parentPath: z.string().default(""),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
});

export const OriTodoMoveInputSchema = OriMoveItemInputSchema;

export const OriMoveItemResultSchema = z.object({
  oldPath: z.string(),
  item: OriItemSchema,
});

export const OriCopyItemInputSchema = z.object({
  path: z.string().min(1),
  parentPath: z.string().default(""),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
});

export const OriPasteItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("entry"),
    path: z.string(),
    targetPath: z.string().optional(),
    paste: z.enum(["copy", "link"]),
    sourcePath: z.string().optional(),
  }),
  z.object({
    kind: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("heading-link"),
    directoryPath: z.string(),
    entryPath: z.string().min(1),
    text: z.string(),
  }),
]);

export const OriPasteInputSchema = z.object({
  parentPath: z.string().default(""),
  items: z.array(OriPasteItemSchema).min(1),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
});

export type OriPasteItem = z.infer<typeof OriPasteItemSchema>;

export const OriMoveItemsInputSchema = z.object({
  paths: z.array(z.string().min(1)).min(1),
  parentPath: z.string().default(""),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
});

export const OriMoveItemsResultSchema = z.object({
  results: z.array(OriMoveItemResultSchema),
});

export const OriMoveAndLinkItemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("move"), path: z.string().min(1) }),
  z.object({ kind: z.literal("entry"), path: z.string(), targetPath: z.string().optional(), paste: z.literal("link") }),
  z.object({ kind: z.literal("heading-link"), directoryPath: z.string(), entryPath: z.string().min(1), text: z.string() }),
]);

export const OriMoveAndLinkInputSchema = z.object({
  parentPath: z.string(),
  items: z.array(OriMoveAndLinkItemSchema).min(1),
  relativeTo: z.string().optional(),
  position: OriPlacementPositionSchema.optional(),
  heading: OriPlacementHeadingSchema.optional(),
});

export const OriMoveAndLinkResultSchema = z.object({
  moved: z.array(OriMoveItemResultSchema),
  linked: z.array(OriItemSchema),
});

export const OriReorderInputSchema = z.object({
  hostKind: z.enum(["listing", "query"]),
  hostPath: z.string(),
  path: z.string(),
  relativeTo: z.string().optional(),
  position: z.enum(["above", "below", "end"]),
}).merge(OriClientDateContextSchema);

export const OriReorderItemsInputSchema = z.object({
  hostKind: z.enum(["listing", "query"]),
  hostPath: z.string(),
  paths: z.array(z.string().min(1)).min(1),
  relativeTo: z.string().optional(),
  position: z.enum(["above", "below", "end"]),
}).merge(OriClientDateContextSchema);

export const OriReorderItemsResultSchema = z.object({
  items: z.array(OriItemSchema),
});

export const OriQueryEvaluateInputSchema = z.object({
  expression: z.string(),
  queryPath: z.string().optional(),
}).merge(OriClientDateContextSchema);

export const OriListingUpdateInputSchema = z.object({
  path: z.string().min(1),
  field: z.enum(["query", "sort", "group"]),
  value: z.string().nullable(),
});

export const OriFieldOrderInputSchema = z.object({
  path: z.string().min(1),
  names: z.array(z.string()),
});

export const OriQueryClearOrderInputSchema = z.object({ path: z.string().min(1) }).strict();

export const OriQueryRemoveInputSchema = z.object({ path: z.string().min(1) }).strict();

export type OriTodo = z.infer<typeof OriTodoSchema>;
export type OriComment = z.infer<typeof OriCommentSchema>;
