import { sValidator } from "@hono/standard-validator";
import type { MiddlewareHandler } from "hono";

export const validator = sValidator;

export function describeRoute(_spec: unknown): MiddlewareHandler {
  return async (_c, next) => {
    await next();
  };
}

export function resolver(_schema: unknown) {
  return {};
}
