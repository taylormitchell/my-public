import { z } from "zod";
import { OriRepositoryError } from "./repository-error";
import { readWorkspaceJson, withWorkspaceStateWrite, writeWorkspaceJson } from "./workspace-state";
import { assertOffCriticalPath } from "./critical-path";
import { fromBySchedules } from "./migrate-schedules";
import { comments } from "./migrate-comments";
import { queryFolders } from "./migrate-query-folders";
import { standardFiles } from "./migrate-standard-files";
import { TODOS_MOVED_SCHEMA_VERSION } from "./workspace-format";

export const MigrationStatusSchema = z.object({
  schemaVersion: z.number().int().nonnegative(),
  currentVersion: z.number().int().nonnegative(),
  pending: z.array(z.object({ version: z.number(), name: z.string(), description: z.string(), affected: z.number().nullable() })),
});
export const MigrationResultSchema = z.object({ dryRun: z.boolean(), changed: z.number(), status: MigrationStatusSchema });
export interface WorkspaceMigration {
  name: string;
  description: string;
  /** Not pending and not offered until asked for by name, while a rollout across hosts is under way (MIG-07). */
  held?: boolean;
  run(root: string, apply: boolean): Promise<number>;
}

export const WORKSPACE_MIGRATIONS: WorkspaceMigration[] = [fromBySchedules, standardFiles, comments, queryFolders];

export class WorkspaceMigrations {
  constructor(private root: string, private steps = WORKSPACE_MIGRATIONS) {}

  async version(): Promise<number> {
    const stored = z.object({ schemaVersion: z.number().int().nonnegative().default(0) }).parse(
      await readWorkspaceJson(this.root, ".ori/schema.json"),
    );
    return stored.schemaVersion;
  }

  async assertWritable(): Promise<void> {
    if (await this.version() > Math.max(this.steps.length, TODOS_MOVED_SCHEMA_VERSION)) {
      throw new OriRepositoryError("This workspace uses a newer schema. Update Ori before making changes.", 409);
    }
  }

  private runnable(schemaVersion: number, includeHeld: boolean): WorkspaceMigration[] {
    const remaining = this.steps.slice(schemaVersion);
    const held = includeHeld ? -1 : remaining.findIndex((step) => step.held);
    return held < 0 ? remaining : remaining.slice(0, held);
  }

  async status(count = false, includeHeld = false): Promise<z.infer<typeof MigrationStatusSchema>> {
    if (count) assertOffCriticalPath("migration preview");
    const schemaVersion = await this.version();
    return {
      schemaVersion,
      currentVersion: this.steps.length,
      pending: await Promise.all(this.runnable(schemaVersion, includeHeld).map(async (step, i) => ({
        version: schemaVersion + i + 1, name: step.name, description: step.description,
        affected: count ? await step.run(this.root, false) : null,
      }))),
    };
  }

  async run(apply: boolean, includeHeld = false): Promise<z.infer<typeof MigrationResultSchema>> {
    assertOffCriticalPath("workspace migration");
    return withWorkspaceStateWrite(this.root, async () => {
      await this.assertWritable();
      const version = await this.version();
      let changed = 0;
      for (const [offset, step] of this.runnable(version, includeHeld).entries()) {
        changed += await step.run(this.root, apply);
        if (apply) await writeWorkspaceJson(this.root, ".ori/schema.json", { schemaVersion: version + offset + 1 });
      }
      return { dryRun: !apply, changed, status: await this.status() };
    });
  }
}
