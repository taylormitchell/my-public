import { resolver } from "#route-docs";
import { z } from "zod";
import { OriHistoryReceiptSchema, OriHistoryUncapturedEffectSchema } from "../shared/history";

export const ErrorStringSchema = z.object({
  error: z.string(),
  receipt: OriHistoryReceiptSchema.nullable().optional(),
  uncapturedEffects: z.array(OriHistoryUncapturedEffectSchema).optional(),
});

export function jsonContent(schema: z.ZodTypeAny) {
  return {
    "application/json": {
      schema: resolver(schema),
    },
  };
}
