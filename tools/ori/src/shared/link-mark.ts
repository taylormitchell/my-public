import { z } from "zod";

/**
 * Shapes every client knows how to draw in a todo's checkbox in place of the live state's own: merge (merging, in a merge queue),
 * queue (waiting its turn) and review (awaiting someone's review). The state still decides whether it shows, its color and its grouping.
 */
export const LinkMarkSchema = z.enum(["merge", "queue", "review"]);
export type LinkMark = z.infer<typeof LinkMarkSchema>;
