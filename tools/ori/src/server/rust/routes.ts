import type { Context } from "hono";
import type { ZodType, ZodTypeDef } from "zod";
import {
  OriCommentListInputSchema,
  OriFacetsInputSchema,
  OriCommentPathInputSchema,
  OriItemContentInputSchema,
  OriDirectoryListInputSchema,
  OriDocumentReadInputSchema,
  OriItemPathInputSchema,
  OriItemSchema,
  OriItemSearchInputSchema,
  OriQueryEvaluateInputSchema,
  OriQueryGetInputSchema,
  type OriItem,
} from "../contracts";
import { hasQuerySource, renderedEntryText } from "../../shared/directory";
import { fetchHeldBack } from "../held-back";
import { OriRepositoryError } from "../repository-error";
import type { OriComment } from "../contracts";
import type { RustHost } from "./host";

export interface RustReadDependencies {
  host: RustHost;
  hydrate(items: OriItem[]): Promise<OriItem[]>;
  hydrateItems(items: OriItem[]): Promise<OriItem[]>;
  hydrateComments(comments: OriComment[]): Promise<OriComment[]>;
}

/** A handler answers the request, or returns null for an input it rejects (the route's own validation answers that first). */
export type RustReadHandler = (context: Context) => Promise<Response | null>;

interface RustEntry extends OriItem {
  target: OriItem | null;
  rawText: string | null;
  renderedText: string;
  isResult?: boolean;
  presentationKind?: string;
}

interface RustListing {
  directory: OriItem;
  entries: RustEntry[];
  display: unknown;
  hiddenPaths: string[];
  filteredPaths: string[];
  group?: unknown;
  notices: string[];
}

/** The read routes the Rust engine answers; the engine's items get link providers' details laid over them here. */
export function createRustReadHandlers({ host, hydrate, hydrateItems, hydrateComments }: RustReadDependencies): Record<string, RustReadHandler> {
  const engine = host.engine;
  const handle = <Input>(schema: ZodType<Input, ZodTypeDef, unknown>, answer: (input: Input, context: Context) => Promise<unknown>): RustReadHandler =>
    async (context) => {
      const parsed = schema.safeParse(await context.req.json().catch(() => ({})));
      if (!parsed.success) return null;
      return context.json(await answer(parsed.data, context) as object);
    };

  const indexStatus = async () => {
    const status = await host.coordinator.indexStatus();
    return {
      ...status,
      references: {
        state: status.state,
        schemaVersion: status.schemaVersion,
        generation: status.generation,
        indexedAt: status.indexedAt,
        lastDurationMs: status.lastDurationMs,
        sourceCount: status.itemCount,
        referenceCount: status.referenceCount,
        changedCount: status.changedCount,
      },
      reconciliation: host.coordinator.status(),
    };
  };

  const hydrateListing = async (listing: RustListing) => {
      const targets = listing.entries.flatMap((entry) => (entry.target ? [entry.target] : []));
      const hydrated = await hydrate([listing.directory, ...listing.entries, ...targets]);
      const targetsByPath = new Map(hydrated.slice(1 + listing.entries.length).map((item) => [item.path, OriItemSchema.parse(item)]));
      const entries = listing.entries.map((entry, index) => {
        const hydratedEntry = hydrated[index + 1]!;
        const target = entry.target ? targetsByPath.get(entry.target.path)! : null;
        return {
          ...entry,
          ...hydratedEntry,
          renderedText: entry.rawText === null ? renderedEntryText(hydratedEntry, target) : entry.renderedText,
          target,
        };
      });
      return { directory: OriItemSchema.parse(hydrated[0]), entries };
  };

  return {
    "/list": handle(OriDirectoryListInputSchema, async (input) => {
      const listing = await engine.call<RustListing>("list", input);
      const { directory, entries } = await hydrateListing(listing);
      return {
        truncated: false,
        directory,
        entries,
        display: listing.display,
        hiddenPaths: listing.hiddenPaths,
        filteredPaths: listing.filteredPaths,
        ...(listing.group ? { group: listing.group } : {}),
        notices: listing.notices,
      };
    }),
    "/get": handle(OriItemPathInputSchema, async ({ path }) => {
      const [hydrated] = await hydrateItems([await engine.route<OriItem>("/get", { path })]);
      return hydrated;
    }),
    "/query/get": handle(OriQueryGetInputSchema, async ({ path, asOf, timeZone, entryPaths }) => {
      const query = await engine.call<OriItem>("get", { path });
      if (!hasQuerySource(query)) throw new OriRepositoryError(`Item is not a query: ${path}`);
      const listing = await engine.call<RustListing>("list", { path, includeHidden: true, asOf, timeZone, entryPaths });
      const { directory, entries } = await hydrateListing(listing);
      const own = entries.filter((entry) => !entry.isResult);
      const results = entries.filter((entry) => entry.isResult).map(({ target: _target, rawText: _rawText, renderedText: _renderedText, isResult: _isResult, presentationKind: _kind, ...item }) => item);
      const stringField = (value: unknown) => (typeof value === "string" && value ? value : null);
      return {
        query: directory,
        generation: (await host.coordinator.indexStatus()).generation,
        expression: stringField(directory.frontmatter.query) ?? "",
        sort: stringField(directory.frontmatter.sort),
        group: stringField(directory.frontmatter.group),
        children: own.map(({ isResult: _isResult, ...entry }) => entry),
        display: listing.display,
        items: results,
        hiddenPaths: listing.hiddenPaths,
        filteredPaths: listing.filteredPaths,
        notices: listing.notices,
      };
    }),
    "/query/evaluate": handle(OriQueryEvaluateInputSchema, async (input) => {
      const { items } = await engine.call<{ items: OriItem[] }>("evaluate", input);
      return { items: await hydrateItems(items) };
    }),
    "/search": handle(OriItemSearchInputSchema, async ({ query, limit }) => {
      const { items } = await engine.call<{ items: OriItem[] }>("search", { text: query, limit });
      return { items: await hydrateItems(items) };
    }),
    "/comments/list": handle(OriCommentListInputSchema, async (input) => {
      const result = await engine.route<{ total: number; entries: OriComment[] }>("/comments/list", input);
      return { ...result, entries: await hydrateComments(result.entries) };
    }),
    "/comments/get": handle(OriCommentPathInputSchema, async (input) => {
      const [comment] = await hydrateComments([await engine.route<OriComment>("/comments/get", input)]);
      return comment!;
    }),
    "/fs/read": handle(OriItemContentInputSchema, async (input) => {
      const result = await engine.route<{ item: OriItem }>("/fs/read", input).catch(async (error: unknown) => {
        if (!(error instanceof OriRepositoryError) || error.status !== 404 || !await fetchHeldBack(engine, input.path)) throw error;
        return engine.route<{ item: OriItem }>("/fs/read", input);
      });
      return { ...result, item: (await hydrateItems([result.item]))[0] };
    }),
    "/document/read": handle(OriDocumentReadInputSchema, async (input) => {
      await host.coordinator.ensureFresh();
      return engine.route("/document/read", input);
    }),
    "/todo/get": handle(OriItemPathInputSchema, (input) => engine.route("/todo/get", input)),
    "/facets": handle(OriFacetsInputSchema, (input) => engine.route("/facets", input)),
    "/todo/statuses": async (context) => context.json(await engine.call<Record<string, string>>("todo-statuses")),
    "/index/status": async (context) => context.json(await indexStatus()),
    "/index/refresh": async (context) => {
      await host.coordinator.requestRefresh("explicit");
      return context.json(await indexStatus());
    },
    "/index/rebuild": async (context) => {
      await host.coordinator.rebuild("explicit");
      return context.json(await indexStatus());
    },
  };
}
