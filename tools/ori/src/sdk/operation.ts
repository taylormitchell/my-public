import type { OriClient } from "./client";

/** Call a generated SDK method by OpenAPI operation ID, such as `ori.todo.create`. */
export async function invokeOriOperation(
  client: OriClient,
  operationId: string,
  request: Record<string, unknown>,
): Promise<unknown> {
  let target: unknown = client;
  const segments = operationId.split(".");
  for (const segment of segments.slice(0, -1)) {
    if (!isRecord(target)) throw new Error(`Could not resolve SDK operation: ${operationId}`);
    target = Reflect.get(target, segment);
  }
  const methodName = segments.at(-1);
  if (methodName === undefined || !isRecord(target)) {
    throw new Error(`Could not resolve SDK operation: ${operationId}`);
  }
  const method = Reflect.get(target, methodName);
  if (typeof method !== "function") {
    throw new Error(`Could not resolve SDK operation: ${operationId}`);
  }
  return await Reflect.apply(method, target, [request]);
}

/** The generated client throws parsed API error bodies, which are `{ error }` objects. */
export function oriErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (isRecord(error) && typeof error.error === "string") return error.error;
  if (typeof error === "string") return error;
  return JSON.stringify(error) ?? String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
