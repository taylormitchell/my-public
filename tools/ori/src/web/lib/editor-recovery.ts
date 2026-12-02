import { z } from "zod";
import { activeBackend, hasBackendChoice } from "./backend";

const record = z.object({ text: z.string(), baseText: z.string(), baseVersion: z.string().nullable(), context: z.string(), stagedType: z.string().optional() });
export type EditorRecovery = z.infer<typeof record>;
const prefix = hasBackendChoice ? `ori:editor:${activeBackend.url}:` : "ori:editor:";

export function readRecovery(key: string): EditorRecovery | null {
  try {
    const raw = sessionStorage.getItem(`${prefix}${key}`);
    if (!raw) return null;
    const result = record.safeParse(JSON.parse(raw));
    if (result.success) return result.data;
    clearRecovery(key);
  } catch {}
  return null;
}

export function writeRecovery(key: string, value: EditorRecovery): void {
  try { sessionStorage.setItem(`${prefix}${key}`, JSON.stringify(value)); } catch {}
}

export function clearRecovery(key: string): void {
  try { sessionStorage.removeItem(`${prefix}${key}`); } catch {}
}

const guards = new Map<string, () => Promise<boolean>>();

export function registerEditorLeaveGuard(key: string, guard: () => Promise<boolean>): () => void {
  guards.set(key, guard);
  return () => { if (guards.get(key) === guard) guards.delete(key); };
}

export async function commitEditorsBeforeLeave(): Promise<boolean> {
  for (const guard of [...guards.values()]) if (!await guard()) return false;
  return true;
}
