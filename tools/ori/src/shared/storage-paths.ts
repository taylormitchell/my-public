/**
 * Where a directory keeps its Ori data, as workspace path predicates. Below
 * schema 3 its metadata is `.ori.json` and its comments are `log/*.md`; from
 * schema 3 they are `.ori/meta.json` and `.ori/comments/*.md`. Reads accept
 * both at every schema; `src/server/workspace-format.ts` decides which one a
 * write uses. No other module names these files.
 */
export const LEGACY_METADATA_NAME = ".ori.json";
export const STORAGE_FOLDER_NAME = ".ori";
export const METADATA_NAME = "meta.json";
export const LEGACY_COMMENTS_FOLDER = "log";
export const COMMENTS_FOLDER_NAME = "comments";
/** Both metadata files of a directory, relative to it: [old format, new format]. */
export const METADATA_FILES = [LEGACY_METADATA_NAME, `${STORAGE_FOLDER_NAME}/${METADATA_NAME}`] as const;
/** Both comment folders of a directory, relative to it: [old format, new format]. */
export const COMMENT_FOLDERS = [LEGACY_COMMENTS_FOLDER, `${STORAGE_FOLDER_NAME}/${COMMENTS_FOLDER_NAME}`] as const;

function parent(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

function base(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Whether a workspace path is a directory's metadata file in either format. */
export function isDirectoryMetadataPath(path: string): boolean {
  const name = base(path);
  return name === LEGACY_METADATA_NAME || (name === METADATA_NAME && base(parent(path)) === STORAGE_FOLDER_NAME);
}

/** The directory a metadata file describes. */
export function metadataDirectoryPath(path: string): string {
  return base(path) === LEGACY_METADATA_NAME ? parent(path) : parent(parent(path));
}

/** Whether a directory path is a comment folder: `<dir>/log` or `<dir>/.ori/comments`. */
export function isCommentFolderPath(path: string): boolean {
  if (base(path) === LEGACY_COMMENTS_FOLDER) return true;
  return base(path) === COMMENTS_FOLDER_NAME && base(parent(path)) === STORAGE_FOLDER_NAME;
}

/** Whether a workspace path is a comment file in either format. */
export function isCommentPath(path: string): boolean {
  return path.endsWith(".md") && parent(path) !== "" && isCommentFolderPath(parent(path));
}

/** The directory a comment belongs to. */
export function commentDirectoryPath(commentPath: string): string {
  const folder = parent(commentPath);
  return base(folder) === LEGACY_COMMENTS_FOLDER ? parent(folder) : parent(parent(folder));
}

/** Whether a comment path is in the new-format folder. */
export function isCurrentFormatCommentPath(commentPath: string): boolean {
  return base(parent(commentPath)) === COMMENTS_FOLDER_NAME && base(parent(parent(commentPath))) === STORAGE_FOLDER_NAME;
}

/**
 * Whether a path is Ori storage rather than an entry: a `.ori.json`, or a
 * `.ori` folder or anything in one, except the root's `.ori/views`. Comments
 * are storage too; `isCommentPath` tells them apart.
 */
export function isStoragePath(path: string): boolean {
  if (base(path) === LEGACY_METADATA_NAME) return true;
  if (path === ".ori/views" || path.startsWith(".ori/views/")) return false;
  return path === STORAGE_FOLDER_NAME || path.startsWith(".ori/") || path.endsWith("/.ori") || path.includes("/.ori/");
}

/** The path of a directory's child, `name` relative to the directory. */
export function directoryChildPath(directoryPath: string, name: string): string {
  return directoryPath ? `${directoryPath}/${name}` : name;
}
