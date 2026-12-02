import { useEffect, useRef } from "react";
import { captureTarget } from "../../../client/interaction";
import type { OriItem } from "../../../client/types";
import { store } from "../../lib/api";

export function todoFieldOwner(path: string, field: string): string {
  return `todo-meta:${path}:${field}`;
}

export function captureTodoField(item: OriItem, field: string): string {
  const owner = todoFieldOwner(item.path, field);
  const state = store.getState();
  state.captureTargets(owner, [captureTarget(item, field)]);
  state.protectInteraction(owner, [owner]);
  return owner;
}

export function releaseTodoField(owner: string): void {
  const state = store.getState();
  state.releaseTargets(owner);
  state.releaseInteraction(owner);
}

export async function revalidateTodoField(owner: string): Promise<OriItem | null> {
  const targets = store.getState().capturedTargets[owner];
  if (!targets?.length) return null;
  return (await store.getState().revalidateTargets(targets))?.[0] ?? null;
}

/** Captures one field on every todo in `items` for a form that edits them together. */
export function useCapturedTodoFields(items: OriItem[], field: string): () => Promise<OriItem[] | null> {
  const initialItems = useRef(items);
  const owner = useRef<string | null>(null);

  useEffect(() => {
    const captured = initialItems.current.filter((item) => item.entryKind === "directory");
    if (!captured.length) return;
    const key = todoFieldOwner(captured.map((item) => item.path).join("\u0000"), field);
    const state = store.getState();
    state.captureTargets(key, captured.map((item) => captureTarget(item, field)));
    state.protectInteraction(key, [key]);
    owner.current = key;
    return () => {
      releaseTodoField(key);
      owner.current = null;
    };
  }, []);

  return async () => {
    const targets = owner.current ? store.getState().capturedTargets[owner.current] : undefined;
    if (!targets?.length) return null;
    return (await store.getState().revalidateTargets(targets)) ?? null;
  };
}

export function useCapturedTodoField(item: OriItem | undefined, field: string): () => Promise<OriItem | null> {
  const initialItem = useRef(item);
  const owner = useRef<string | null>(null);

  useEffect(() => {
    const captured = initialItem.current;
    if (!captured || captured.entryKind !== "directory") return;
    owner.current = captureTodoField(captured, field);
    return () => {
      if (owner.current) releaseTodoField(owner.current);
      owner.current = null;
    };
  }, []);

  return async () => {
    if (!owner.current) return null;
    return revalidateTodoField(owner.current);
  };
}
