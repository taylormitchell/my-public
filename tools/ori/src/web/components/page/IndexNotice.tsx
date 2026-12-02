import { useEffect } from "react";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";

/** What an opened query says about the index its results come from (ASY-06). */
export function IndexNotice() {
  const status = useOriStore((state) => state.indexStatus);
  const expanded = useOriStore((state) => state.indexDetailsExpanded);
  useEffect(() => {
    void store.getState().refreshIndexStatus();
    const timer = setInterval(() => void store.getState().refreshIndexStatus(), 5_000);
    return () => clearInterval(timer);
  }, []);
  const error = status?.reconciliation.lastError;
  if (!error) return status?.reconciliation.building ? <p className="page-note" role="status">Building index… results may be incomplete</p> : null;
  return (
    <div className="page-note" role="status">
      Results may be stale — index refresh failed{" "}
      <button type="button" className="secondary" onClick={() => store.getState().toggleIndexDetails()}>{expanded ? "Hide details" : "Details"}</button>
      {expanded ? <pre className="page-error-detail">{error}</pre> : null}
    </div>
  );
}
