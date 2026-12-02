export type HistoryStep = { receiptId: string; label: string };

export type HistoryUncapturedEffect = { effect: string; error: string };

export type ApiResponseFields<T> = {
  data: T | undefined;
  error: unknown;
  response: Response;
};

export function apiResponseFields<T>(value: unknown): ApiResponseFields<T> | null {
  if (typeof value !== "object" || value === null) return null;
  const response = Reflect.get(value, "response");
  if (!(response instanceof Response)) return null;
  const data = Reflect.get(value, "data");
  return {
    data: data as T | undefined,
    error: Reflect.get(value, "error"),
    response,
  };
}

export function responseErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const message = Reflect.get(error, "error");
    if (typeof message === "string") return message;
  }
  return String(error);
}

export function responseReceipt(response: Response, fallbackLabel: string): HistoryStep | null {
  const receiptId = response.headers.get("x-ori-history-receipt");
  if (!receiptId) return null;
  const encodedLabel = response.headers.get("x-ori-history-label");
  let label = fallbackLabel;
  if (encodedLabel) {
    try {
      label = decodeURIComponent(encodedLabel);
    } catch {
      label = encodedLabel;
    }
  }
  return { receiptId, label };
}

export function responseUncapturedEffects(response: Response): HistoryUncapturedEffect[] {
  const encoded = response.headers.get("x-ori-history-uncaptured");
  if (!encoded) return [];
  try {
    const value: unknown = JSON.parse(decodeURIComponent(encoded));
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry): HistoryUncapturedEffect[] => {
      if (typeof entry !== "object" || entry === null) return [];
      const effect = Reflect.get(entry, "effect");
      const error = Reflect.get(entry, "error");
      return typeof effect === "string" && typeof error === "string"
        ? [{ effect, error }]
        : [];
    });
  } catch {
    return [];
  }
}

export function historyResultMessage(input: {
  verb: "Undid" | "Redid";
  label: string;
  applied: string[];
  conflicts: Array<{ effect: string; reason: string }>;
  residualEffects: string[];
  error?: string;
}): string {
  const parts = [
    `${input.verb} ${input.label}`,
    ...(input.applied.length ? [`applied ${input.applied.join(", ")}`] : []),
    ...input.conflicts.map(({ effect, reason }) => `${effect}: ${reason}`),
    ...input.residualEffects,
    ...(input.error ? [input.error] : []),
  ];
  return parts.join("; ");
}
