import { z } from "zod";

export const CapturedTargetSchema = z.object({
  path: z.string(),
  entryKind: z.enum(["file", "directory", "symlink"]),
  type: z.string(),
  todoId: z.string().optional(),
  field: z.string().optional(),
});

export type CapturedTarget = z.infer<typeof CapturedTargetSchema>;

export function targetMismatch(target: CapturedTarget, item: {
  path: string;
  entryKind: string;
  type: string;
  frontmatter: Record<string, unknown>;
}): string | null {
  if (item.path !== target.path || item.entryKind !== target.entryKind || item.type !== target.type) {
    return `/${target.path} changed kind or location`;
  }
  if (target.todoId !== undefined && item.frontmatter.id !== target.todoId) {
    return `/${target.path} is no longer the same todo`;
  }
  return null;
}
