let startPolling: (() => void) | null = null;
let stopPolling: (() => void) | null = null;

export function registerPollingControl(start: () => void, stop: () => void): () => void {
  startPolling = start;
  stopPolling = stop;
  return () => {
    if (stopPolling === stop) {
      startPolling = null;
      stopPolling = null;
    }
  };
}

export function stopWebPolling(): void {
  stopPolling?.();
}

export function resumeWebPolling(): void {
  startPolling?.();
}
