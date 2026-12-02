import { useEffect } from "react";
import { create } from "zustand";
import { openExternalUri } from "../../lib/item";

const TOAST_MS = 6000;

const useSent = create<{ message: string; uri: string; at: number } | null>(() => null);

/** Confirms a sent message, with Open for the session that received it. */
export function showSentToast(message: string, uri: string): void {
  useSent.setState({ message, uri, at: Date.now() }, true);
}

export function SentToast() {
  const sent = useSent();
  useEffect(() => {
    if (!sent) return;
    const timer = window.setTimeout(() => useSent.setState(null, true), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [sent]);
  if (!sent) return null;
  return (
    <div className="toast notice" data-component="toast" data-variant="kind:notice" role="status">
      <span className="toast-message">{sent.message}</span>
      <button type="button" className="toast-action" onClick={() => { openExternalUri(sent.uri); useSent.setState(null, true); }}>Open</button>
    </div>
  );
}
