import { FIELD_ORDER_KEY, parseFieldOrder } from "../shared/field-order";
import { OriRepositoryError } from "./repository-error";
import { LEGACY_METADATA_NAME, readDirectoryMetadataSource } from "./workspace-format";

/** The old-format metadata file name, for the migration steps that predate `.ori/meta.json`. */
export const DIRECTORY_METADATA_NAME = LEGACY_METADATA_NAME;

export type TypedDirectory = "todo" | "folder";
export type DirectoryMetadata = Record<string, unknown>;

/**
 * Parse a directory metadata file without projecting or rewriting any fields.
 * Unknown fields are deliberately retained by callers that spread this object
 * before writing it back.
 */
export function parseDirectoryMetadata(
  source: string | Uint8Array,
  path = DIRECTORY_METADATA_NAME,
): DirectoryMetadata {
  let value: unknown;
  try {
    value = JSON.parse(typeof source === "string" ? source : Buffer.from(source).toString("utf8"));
  } catch {
    throw new OriRepositoryError(`Invalid directory metadata: ${path}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new OriRepositoryError(`Invalid directory metadata: ${path}`);
  return Object.fromEntries(Object.entries(value));
}

/**
 * Metadata makes a directory a todo through its explicit type, and gives a
 * folder a query through its `query` field. A legacy `type: "query"` reads as a
 * folder with a query, empty when the field is missing. Other fields are
 * deliberately optional: metadata can be authored outside Ori and a missing
 * title or ID must not make the directory disappear as a typed item. Fields
 * whose shape controls filesystem behavior are still validated so malformed
 * metadata cannot silently change ordering or query pinning. Plain folder
 * metadata is none of these and returns null.
 */
export function typedDirectoryMetadata(
  metadata: DirectoryMetadata,
  path = DIRECTORY_METADATA_NAME,
): { type: TypedDirectory; metadata: DirectoryMetadata } | null {
  const type = metadata.type;
  if (type !== undefined && type !== "todo" && type !== "query") {
    throw new OriRepositoryError(`Invalid directory metadata: unknown type ${String(type)} (${path})`);
  }
  const hasQuery = typeof metadata.query === "string";
  if (type === undefined && !hasQuery) return null;
  if (metadata.order !== undefined && !stringArray(metadata.order)) {
    throw new OriRepositoryError(
      `Invalid ${type ?? "query"} directory metadata: order must be an array of strings (${path})`,
    );
  }
  if (type === "todo") return { type, metadata };
  return { type: "folder", metadata: hasQuery ? metadata : { ...metadata, query: "" } };
}

/** The fields a plain folder's metadata contributes to its item: how its listing and icon are shown, and the order of its drawer's fields. */
export function listingFields(metadata: DirectoryMetadata | undefined): DirectoryMetadata {
  const fieldOrder = parseFieldOrder(metadata?.[FIELD_ORDER_KEY]);
  return {
    ...Object.fromEntries((["sort", "group", "icon"] as const).flatMap((field) => typeof metadata?.[field] === "string" ? [[field, metadata[field]]] : [])),
    ...(fieldOrder.length ? { [FIELD_ORDER_KEY]: fieldOrder } : {}),
  };
}

export async function readDirectoryMetadata(
  root: string,
  directoryPath: string,
  childNames?: ReadonlySet<string>,
): Promise<{ metadata: DirectoryMetadata; typed: TypedDirectory | null; path: string } | null> {
  const stored = await readDirectoryMetadataSource(root, directoryPath, childNames);
  if (!stored) return null;
  const metadata = parseDirectoryMetadata(stored.source, stored.path);
  const typed = typedDirectoryMetadata(metadata, stored.path);
  return { metadata: typed?.metadata ?? metadata, typed: typed?.type ?? null, path: stored.path };
}

export function serializeDirectoryMetadata(metadata: DirectoryMetadata): string {
  return `${JSON.stringify(metadata, null, 2)}\n`;
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}
