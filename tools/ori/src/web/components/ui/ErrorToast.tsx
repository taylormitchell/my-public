import { useEffect, useState } from "react";
import { useOriStore } from "../../../client/store";

const TOAST_MS = 6000;

export function ErrorToast() {
  const error = useOriStore((state) => state.error ?? state.historyNotice);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setDismissed(error), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [error]);

  if (!error || dismissed === error) return null;
  return (
    <button type="button" className="toast" data-component="toast" data-variant="kind:error" role="alert" onClick={() => setDismissed(error)}>
      {error}
    </button>
  );
}
