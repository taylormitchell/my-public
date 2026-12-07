import { useEffect } from "react";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";

/** What an opened query says about the index its results come from (ASY-06). */
export function IndexNotice({ path }: { path: string }) {
  const notices = useOriStore((state) => state.queriesByPath[path]?.notices);
  const status = useOriStore((state) => state.indexStatus);
  const expanded = useOriStore((state) => state.indexDetailsExpanded);
  useEffect(() => {
    void store.getState().refreshIndexStatus();
    const timer = setInterval(() => void store.getState().refreshIndexStatus(), 5_000);
    return () => clearInterval(timer);
  }, []);
  const error = status?.reconciliation.lastError;
  const unknown = notices?.map((notice) => <p key={notice} className="page-note" role="status">{notice}</p>);
  if (!error) return <>{unknown}{status?.reconciliation.building ? <p className="page-note" role="status">Building index… results may be incomplete</p> : null}</>;
  return (
    <>
      {unknown}
      <div className="page-note" role="status">
        Results may be stale — index refresh failed{" "}
        <button type="button" className="secondary" onClick={() => store.getState().toggleIndexDetails()}>{expanded ? "Hide details" : "Details"}</button>
        {expanded ? <pre className="page-error-detail">{error}</pre> : null}
      </div>
    </>
  );
}
