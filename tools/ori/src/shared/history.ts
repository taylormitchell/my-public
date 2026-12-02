import { z } from "zod";

export const OriHistoryReceiptSchema = z.object({
  id: z.string().uuid(),
  label: z.string(),
  direction: z.enum(["undo", "redo"]),
});

export const OriHistoryUncapturedEffectSchema = z.object({
  effect: z.string(),
  error: z.string(),
});

export interface OriHistoryReceipt {
  id: string;
  label: string;
  direction: "undo" | "redo";
}

export interface OriHistoryConflict {
  effect: string;
  reason: string;
}

export interface OriHistoryResult {
  receipt: OriHistoryReceipt;
  applied: string[];
  conflicts: OriHistoryConflict[];
  residualEffects: string[];
  retryable: boolean;
  error?: string;
  nextReceipt: OriHistoryReceipt | null;
}

export interface OriHistoryLatest {
  receipt: OriHistoryReceipt | null;
  error: string | null;
  uncapturedEffects: Array<{ effect: string; error: string }>;
}
