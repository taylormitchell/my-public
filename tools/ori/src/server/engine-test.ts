import type { createOriDependencies } from "./app";
import type { OriItem } from "./contracts";

/** The items a query matches, from the engine's index. */
export async function evaluateQuery(deps: ReturnType<typeof createOriDependencies>, expression: string): Promise<OriItem[]> {
  return (await deps.rust.engine.call<{ items: OriItem[] }>("evaluate", { expression })).items;
}
