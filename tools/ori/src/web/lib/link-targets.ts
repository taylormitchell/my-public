import { create } from "zustand";
import { store } from "./api";

const missing = create<Record<string, true>>(() => ({}));
const requested = new Set<string>();
let pending: string[] = [];

async function flush(): Promise<void> {
  const paths = pending;
  pending = [];
  const failed = await store.getState().loadItems(paths);
  if (failed.length) missing.setState(Object.fromEntries(failed.map((path) => [path, true as const])));
}

/** Loads a link's target once; paths asked for in the same tick share one batch. */
export function requestLinkTarget(path: string): void {
  if (requested.has(path)) return;
  requested.add(path);
  pending.push(path);
  if (pending.length === 1) queueMicrotask(() => void flush());
}

export function useLinkTargetMissing(path: string): boolean {
  return missing((state) => path in state);
}
