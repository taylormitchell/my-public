import { join } from "node:path";
import type { OriComment, OriItem, OriTodo } from "../contracts";
import { fetchHeldBack } from "../held-back";
import { OriRepositoryError } from "../repository-error";
import type { RustEngine } from "./engine";

/** An entry as the server's checks see it: the engine's item and where it is on disk. */
export interface OriStorageEntry {
  item: OriItem;
  absolutePath: string;
  isSymlink: boolean;
}

export interface OriFileContent {
  item: OriItem;
  body: string | null;
  mediaType: string;
  size: number;
  truncated: boolean;
  contentHash: string | null;
}

/** The workspace reads the server needs beside its routes, answered by the engine. */
export class RustFiles {
  constructor(private readonly engine: RustEngine) {}

  workspaceRoot(): string {
    return this.engine.root;
  }

  itemNotFoundError(path: string): OriRepositoryError {
    return new OriRepositoryError(`Item not found: ${path} (Ori root: ${this.engine.root}; expected an exact root-relative path)`, 404);
  }

  async getItem(path: string): Promise<OriItem | null> {
    try {
      return await this.engine.call<OriItem>("get", { path });
    } catch (error) {
      if (error instanceof OriRepositoryError && error.status === 404) return null;
      throw error;
    }
  }

  async getStorage(path: string): Promise<OriStorageEntry | null> {
    const item = await this.getItem(path);
    return item ? { item, absolutePath: join(this.engine.root, path), isSymlink: item.entryKind === "symlink" } : null;
  }

  /** `getStorage` for a read of the file's bytes: a file Tide holds back on this machine is fetched first. */
  async getStorageToRead(path: string): Promise<OriStorageEntry | null> {
    const storage = await this.getStorage(path).catch(() => null);
    if (storage) return storage;
    return await fetchHeldBack(this.engine, path) ? this.getStorage(path) : null;
  }

  async getContent(path: string): Promise<OriFileContent> {
    const { content, ...rest } = await this.engine.route<Omit<OriFileContent, "body"> & { content: string | null }>("/fs/read", { path });
    return { ...rest, body: content };
  }

  /** A directory's entries, hidden ones too; a text item carries its `rawText`. */
  async listChildren(path: string): Promise<Array<OriItem & { rawText: string | null }>> {
    const listing = await this.engine.call<{ entries: Array<OriItem & { rawText: string | null }> }>("list", { path, includeHidden: true });
    return listing.entries;
  }

  todo(path: string): Promise<OriTodo> {
    return this.engine.route<OriTodo>("/todo/get", { path });
  }

  comments(path: string, page: { limit?: number; offset?: number } = {}): Promise<{ total: number; entries: OriComment[] }> {
    return this.engine.route("/comments/list", { path, ...page });
  }

  comment(path: string): Promise<OriComment> {
    return this.engine.route<OriComment>("/comments/get", { path });
  }
}
