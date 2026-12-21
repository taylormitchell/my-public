import { useEffect, useState } from "react";
import { syncLog } from "../../../client/sync-log";
import { useSheet } from "../../lib/sheet";
import { BottomSheet } from "../ui/BottomSheet";

/** Sync and diagnostics: what this browser's sync is doing and has done, from the record the `sync.*` telemetry reports, with Copy all for an agent. */
export function SyncInspectSheet() {
  const close = useSheet((state) => state.close);
  const [, tick] = useState(0);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const redraw = () => tick((count) => count + 1);
    const timer = window.setInterval(redraw, 1000);
    const unsubscribe = syncLog.subscribe(redraw);
    return () => {
      window.clearInterval(timer);
      unsubscribe();
    };
  }, []);
  const copy = async () => {
    await navigator.clipboard.writeText(syncLog.report());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <BottomSheet title="Sync and diagnostics" onClose={close} large>
      <div className="sheet-form-actions">
        <button type="button" onClick={() => void copy()}>{copied ? "Copied" : "Copy all"}</button>
      </div>
      {syncLog.sections().map((section) => (
        <section key={section.title} aria-label={section.title}>
          <h3 className="settings-section">{section.title}</h3>
          {section.rows.length === 0 ? <p>Nothing yet</p> : null}
          <dl>
            {section.rows.map((row, index) => <div key={`${row.label}:${index}`}><dt>{row.label}</dt><dd style={{ whiteSpace: "pre-wrap" }}>{row.value}</dd></div>)}
          </dl>
        </section>
      ))}
    </BottomSheet>
  );
}
