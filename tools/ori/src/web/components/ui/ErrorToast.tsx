import { useEffect, useState } from "react";
import { useOriStore } from "../../../client/store";

const TOAST_MS = 6000;

// PA-27: Exception: the web shows no success messages (a live region announces them), shows failures and history warnings as a dismissible toast, and puts Undo in the header menu, search panel, and keyboard; iOS shows short notices with Undo or Redo at the bottom, and Undo and Redo in the `···` menus and on shake. Why: ORI-27. Reason: a phone has no room for a message bar.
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
