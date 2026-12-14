import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { OriHistoryReceipt, OriHistoryResult } from "../../shared/history";
import type { OriItem, OriViewContext } from "../contracts";
import { OriRepositoryError } from "../repository-error";
import type { OriChangeSourceOptions } from "../change-source";
import { RustIndexCoordinator } from "./coordinator";
import { RustEngine, type RustHistoryResult, type RustOutcome } from "./engine";

/** What an action did: its value or error, and the receipt that undoes it when it recorded steps. */
export interface OriHistoryExecution<Result> {
  value?: Result;
  error?: unknown;
  receipt: OriHistoryReceipt | null;
  uncapturedEffects: Array<{ effect: string; error: string }>;
}

interface RustAction {
  clientId: string;
  /** The engine's undo steps the action recorded, oldest first. */
  steps: number[];
  /** What undo leaves in place, such as a started agent session. */
  residual: string[];
}

/** What an action tells its receipt beside the engine's steps. */
export interface OriHistoryCapture {
  externalEffect(description: string): void;
}

interface StoredReceipt {
  clientId: string;
  label: string;
  direction: "undo" | "redo";
  /** The engine's steps the action recorded, in the order the action made them. */
  steps: number[];
  residual: string[];
}

export interface RustHostOptions {
  root: string;
  changeSource: OriChangeSourceOptions;
  hasHistorySession(clientId: string): boolean;
  currentClient(): string | null;
  publishChange(clientId: string | null): Promise<void>;
  /** Called with each mutation before the engine applies it, from the request that makes it; the function it returns is called with the outcome. */
  observeMutation?(mutation: { op: string } & Record<string, unknown>): (outcome: RustOutcome) => void;
}

/** The Rust engine as the server uses it: the engine, its index coordinator and the undo history of each client. */
export class RustHost {
  readonly engine: RustEngine;
  readonly coordinator: RustIndexCoordinator;
  private readonly action = new AsyncLocalStorage<RustAction>();
  private readonly receipts = new Map<string, StoredReceipt>();

  constructor(private readonly options: RustHostOptions) {
    this.engine = RustEngine.open(options.root);
    this.coordinator = new RustIndexCoordinator(this.engine, options.changeSource, () => options.publishChange(null));
  }

  async mutate(mutation: { op: string } & Record<string, unknown>): Promise<RustOutcome> {
    const action = this.action.getStore();
    const clientId = this.options.currentClient();
    const session = action && this.options.hasHistorySession(action.clientId) ? action.clientId : null;
    const observed = this.options.observeMutation?.(mutation);
    let outcome: RustOutcome & { step?: number | null };
    try {
      outcome = await this.engine.mutate(mutation, session);
    } catch (error) {
      const step = Reflect.get(error as object, "step");
      if (action && typeof step === "number") action.steps.push(step);
      throw error;
    }
    if (action && typeof outcome.step === "number") action.steps.push(outcome.step);
    await this.changed(outcome.changedPaths, clientId);
    observed?.(outcome);
    return outcome;
  }

  async changed(_paths: string[], clientId: string | null): Promise<void> {
    await this.options.publishChange(clientId);
  }

  async todoReferences(ids: string[]): Promise<Array<{ id: string; path: string; title: string | null; status: string }>> {
    return ids.length ? this.engine.call("todo-references", { ids }) : [];
  }

  /** A todo made in a view (QRY-13, QRY-14): the engine fills it from the view, places it, and records one undo step. */
  async createTodoInView(input: {
    parentPath: string;
    title: string;
    description?: string;
    fields: Record<string, unknown>;
    relativeTo?: string;
    position: string;
    asOf?: string;
    timeZone?: string;
    view?: OriViewContext;
  }, todoParent: string): Promise<OriItem> {
    const by = (input.fields.blocked as { by?: unknown } | undefined)?.by;
    if (typeof by === "string" && !(await this.todoReferences([by]))[0]) throw new OriRepositoryError(`Blocking todo not found: ${by}`);
    return (await this.mutate({ op: input.view ? "create-in-view" : "create", type: "todo", todoParent, ...input })).item!;
  }

  openHistory(clientId: string): Promise<unknown> {
    return this.engine.call("history-open", { session: clientId });
  }

  closeHistory(clientId: string): Promise<unknown> {
    for (const [id, receipt] of this.receipts) if (receipt.clientId === clientId) this.receipts.delete(id);
    return this.engine.call("history-close", { session: clientId });
  }

  /** Runs `run` outside any action, so its writes join no client's undo history; for work a request starts but does not wait for. */
  detached<Result>(run: () => Result): Result {
    return this.action.exit(run);
  }

  /** Runs an action and gives it one receipt for the engine's steps it recorded. */
  async execute<Result>(clientId: string, label: string | ((value: Result | undefined) => string), run: (capture: OriHistoryCapture) => Promise<Result>): Promise<OriHistoryExecution<Result>> {
    const action: RustAction = { clientId, steps: [], residual: [] };
    const capture = { externalEffect: (description: string) => void action.residual.push(description) };
    const execution: OriHistoryExecution<Result> = await this.action.run(action, async () => {
      try {
        return { value: await run(capture), receipt: null, uncapturedEffects: [] };
      } catch (error) {
        return { error, receipt: null, uncapturedEffects: [] };
      }
    });
    if (!action.steps.length) return execution;
    const text = typeof label === "string" ? label : label(execution.value);
    const receipt: OriHistoryReceipt = { id: randomUUID(), label: text, direction: "undo" };
    this.receipts.set(receipt.id, { clientId, label: text, direction: "undo", steps: action.steps, residual: action.residual });
    return { ...execution, receipt };
  }

  /** Undoes or redoes an action's steps, newest first for undo. */
  async reverse(direction: "undo" | "redo", clientId: string, receiptId: string): Promise<OriHistoryResult> {
    const stored = this.receipts.get(receiptId);
    if (!stored || stored.clientId !== clientId || stored.direction !== direction) throw new OriRepositoryError("Unknown history receipt for this session or direction", 404);
    const applied: string[] = [];
    const conflicts: OriHistoryResult["conflicts"] = [];
    const residualEffects: string[] = [...stored.residual];
    const changedPaths: string[] = [];
    const inverses: number[] = [];
    const steps = direction === "undo" ? [...stored.steps].reverse() : stored.steps;
    for (const step of steps) {
      const result = await this.engine.call<RustHistoryResult>(direction, { session: clientId, step });
      applied.push(...result.applied);
      conflicts.push(...result.conflicts);
      residualEffects.push(...result.residualEffects.filter((effect) => !residualEffects.includes(effect)));
      changedPaths.push(...result.changedPaths);
      if (result.next !== null) inverses.push(result.next);
    }
    await this.changed(changedPaths, clientId);
    this.receipts.delete(receiptId);
    const opposite = direction === "undo" ? "redo" : "undo";
    const nextReceipt = inverses.length ? { id: randomUUID(), label: stored.label, direction: opposite } as const : null;
    if (nextReceipt) this.receipts.set(nextReceipt.id, { clientId, label: stored.label, direction: opposite, steps: direction === "undo" ? inverses.reverse() : inverses, residual: stored.residual });
    return {
      receipt: { id: receiptId, label: stored.label, direction },
      applied,
      conflicts,
      residualEffects,
      retryable: false,
      nextReceipt,
    };
  }

  /** Forgets the receipts a client no longer offers, in the engine too. */
  async release(clientId: string, receiptIds: string[]): Promise<void> {
    const steps: number[] = [];
    for (const id of receiptIds) {
      const stored = this.receipts.get(id);
      if (stored?.clientId !== clientId) continue;
      this.receipts.delete(id);
      steps.push(...stored.steps);
    }
    if (steps.length) await this.engine.call("history-release", { session: clientId, steps });
  }
}
