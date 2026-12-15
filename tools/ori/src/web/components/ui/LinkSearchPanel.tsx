import { useEffect, useState } from "react";
import type { LinkResult } from "../../../client/plugins";
import { resultState } from "../../../client/plugins";
import { store } from "../../lib/api";
import { SearchPanel } from "./SearchPanel";

const DOTS: Record<string, string> = { working: " working", failed: " failed" };

/** A search over the things link providers can find, for the pickers of Link from… and Assign…: a provider's results, or every provider's. */
export function LinkSearchPanel({
  label,
  caption,
  placeholder,
  provider,
  send,
  disabled,
  onChoose,
  onClose,
}: {
  label: string;
  caption?: string;
  placeholder: string;
  provider?: string;
  send?: boolean;
  disabled?: boolean;
  onChoose(result: LinkResult): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LinkResult[] | null>(null);
  const providers = useProviderCount();

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void store.getState().searchLinks(provider, query, send).then((found) => {
        if (active) setResults(found);
      });
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, provider, send]);

  return (
    <SearchPanel label={label} caption={caption} placeholder={placeholder} query={query} onQuery={setQuery} onClose={onClose}>
      {results === null ? <p className="search-panel-empty">Searching…</p> : null}
      {results?.length === 0 ? <p className="search-panel-empty">Nothing found. Unavailable sources are omitted.</p> : null}
      {results?.map((result) => (
        <button
          key={result.uri}
          type="button"
          className="result session-result"
          disabled={disabled}
          title={[result.title, result.subtitle, resultState(result)].filter(Boolean).join("\n")}
          onClick={() => onChoose(result)}
        >
          <span className={`state-dot${DOTS[result.state ?? ""] ?? ""}`} />
          <span className="result-title">{result.title}</span>
          {result.subtitle ? <span className="session-result-directory">{result.subtitle}</span> : null}
          {providers > 1 ? <span className="result-path">{result.provider}</span> : null}
        </button>
      ))}
    </SearchPanel>
  );
}

function useProviderCount(): number {
  const [count] = useState(() => store.getState().plugins?.providers.filter((candidate) => candidate.search).length ?? 0);
  return count;
}
