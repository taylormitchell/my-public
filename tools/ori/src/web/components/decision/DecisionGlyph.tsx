/** A decision's diamond (DCN-05): an outline in the attention colour while open, filled grey once answered, dashed once withdrawn. */
export function DecisionGlyph({ status, size = 16 }: { status: "open" | "answered" | "withdrawn"; size?: number }) {
  return (
    <svg className={`decision-glyph ${status}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.6 14.4 8 8 14.4 1.6 8Z" strokeWidth="1.5" strokeLinejoin="round" strokeDasharray={status === "withdrawn" ? "2 2" : undefined} />
    </svg>
  );
}
