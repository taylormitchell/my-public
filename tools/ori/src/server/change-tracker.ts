import { AsyncLocalStorage } from "node:async_hooks";
import { Database } from "#sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { readDatabase, withIndexWriteTransaction } from "./index-lock";

const MAX_RETAINED_CHANGES = 1_024;


export interface OriChangeStatus {
  revision: number;
  changed: boolean;
}

const BoundsSchema = z.object({
  newest: z.number().int().nullable(),
  oldest: z.number().int().nullable(),
});

/**
 * A workspace-wide invalidation cursor stored in the index database, so every
 * process sees every other process's changes. Changes carry only their origin:
 * TUI clients always pull fresh resources rather than consuming payloads.
 */
export class OriChangeTracker {
  private readonly requestClient = new AsyncLocalStorage<string | null>();

  constructor(private readonly databasePath: string) {}

  /** The client whose request is running, which does not survive a native call, so a host reads it first. */
  currentClient(): string | null {
    return this.requestClient.getStore() ?? null;
  }

  withClient<T>(clientId: string | null, run: () => T): T {
    return this.requestClient.run(clientId, run);
  }

  /** Records a change made by the current request's client, or `clientId`. */
  async publish(
    clientId: string | null = this.requestClient.getStore() ?? null,
  ): Promise<void> {
    await mkdir(dirname(this.databasePath), { recursive: true });
    await withIndexWriteTransaction(this.databasePath, (database) => {
      createSchema(database);
      const { lastInsertRowid } = database
        .prepare("INSERT INTO changes (client_id) VALUES (?)")
        .run(clientId);
      database
        .prepare("DELETE FROM changes WHERE revision <= ?")
        .run(Number(lastInsertRowid) - MAX_RETAINED_CHANGES);
    });
  }

  status(after: number | undefined, clientId: string | null): OriChangeStatus {
    const database = this.openReadonly();
    if (!database) return { revision: 0, changed: after !== undefined && after !== 0 };
    const { newest, oldest } = BoundsSchema.parse(
      database
        .query("SELECT MAX(revision) AS newest, MIN(revision) AS oldest FROM changes")
        .get(),
    );
    const revision = newest ?? 0;
    if (after === undefined || after === revision) return { revision, changed: false };
    if (after > revision || oldest === null || after < oldest - 1) {
      return { revision, changed: true };
    }
    const other = database
      .query(
        "SELECT 1 FROM changes WHERE revision > ? AND (client_id IS NULL OR client_id IS NOT ?) LIMIT 1",
      )
      .get(after, clientId);
    return { revision, changed: other !== null };
  }

  private openReadonly(): Database | null {
    try {
      const database = readDatabase(this.databasePath);
      const table = database
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'changes'")
        .get();
      return table ? database : null;
    } catch {
      return null;
    }
  }
}

function createSchema(database: Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS changes (
      revision INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT
    );
  `);
}
