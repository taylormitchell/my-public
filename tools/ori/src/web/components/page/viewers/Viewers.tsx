import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { FileKind } from "../../../../client/view";

/** A file's raw bytes shown as what they are (FIL-11): a picture, a PDF, a player, or a font's specimen. */
export function MediaView({ kind, url, name, size, image, imageSrc }: { kind: FileKind; url: string; name: string; size: number | null; image?: ReactNode; imageSrc?: string }) {
  const [failed, setFailed] = useState(false);
  const open = <a className="media-open" href={url} target="_blank" rel="noreferrer">Open {name}</a>;
  if (failed) {
    const why = kind.mediaType === "image/heic" || kind.mediaType === "image/heif" ? "This browser cannot show HEIC images." : "This file cannot be shown here.";
    return <p className="page-note">{why}{size === null ? "" : ` ${formatBytes(size)}.`} {open}</p>;
  }
  switch (kind.viewer) {
    case "image":
      return <div className="media-view picture-view"><a href={url} target="_blank" rel="noreferrer">{image ?? <img src={imageSrc ?? url} alt={name} decoding="async" onError={() => setFailed(true)} />}</a></div>;
    case "pdf":
      return <div className="media-view"><iframe className="pdf-view" title={name} src={url} />{open}</div>;
    case "audio":
      return <div className="media-view"><audio controls preload="metadata" src={url} onError={() => setFailed(true)} /></div>;
    case "video":
      return <div className="media-view"><video controls preload="metadata" playsInline src={url} onError={() => setFailed(true)} /></div>;
    case "font":
      return <FontView url={url} name={name} onError={() => setFailed(true)} />;
    default:
      return <p className="page-note">{kind.mediaType}{size === null ? "" : ` · ${formatBytes(size)}`} · Ori cannot show or edit this file type.</p>;
  }
}

const SPECIMEN = "The quick brown fox jumps over the lazy dog";

function FontView({ url, name, onError }: { url: string; name: string; onError: () => void }) {
  const family = useMemo(() => `ori-font-${Math.random().toString(36).slice(2)}`, [url]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const face = new FontFace(family, `url(${JSON.stringify(url)})`);
    let current = true;
    face.load().then((font) => {
      if (!current) return;
      document.fonts.add(font);
      setLoaded(true);
    }, () => current && onError());
    return () => { current = false; document.fonts.delete(face); };
  }, [url]);
  if (!loaded) return <p className="page-note">Loading…</p>;
  return (
    <div className="media-view font-view" style={{ fontFamily: family }} aria-label={`${name} specimen`}>
      {[40, 28, 20, 15].map((size) => <p key={size} style={{ fontSize: size }}>{SPECIMEN}</p>)}
      <p style={{ fontSize: 20 }}>ABCDEFGHIJKLMNOPQRSTUVWXYZ<br />abcdefghijklmnopqrstuvwxyz<br />0123456789 !?&amp;@#%()[]</p>
    </div>
  );
}

/** Splits CSV (or TSV with a tab) into rows of cells, honouring quoted cells with commas, quotes and line breaks. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const TABLE_PAGE = 500;

/** A CSV or TSV file as a table: its first row as the header, a click on a column sorts by it, e or Enter edits the text. */
export function TableView({ text, tabs, onEdit }: { text: string; tabs: boolean; onEdit: () => void }) {
  const rows = useMemo(() => parseDelimited(text, tabs ? "\t" : ","), [text, tabs]);
  const [sort, setSort] = useState<{ column: number; descending: boolean } | null>(null);
  const [shown, setShown] = useState(TABLE_PAGE);
  const [header, ...body] = rows;
  const sorted = useMemo(() => {
    if (!sort) return body;
    const numeric = body.every((row) => row[sort.column] === undefined || row[sort.column] === "" || !Number.isNaN(Number(row[sort.column])));
    const compare = (a: string[], b: string[]) => {
      const left = a[sort.column] ?? "";
      const right = b[sort.column] ?? "";
      return numeric ? Number(left) - Number(right) : left.localeCompare(right, undefined, { numeric: true });
    };
    return [...body].sort((a, b) => sort.descending ? compare(b, a) : compare(a, b));
  }, [rows, sort]);
  if (!header) return <p className="page-note">This file is empty.</p>;
  const columns = Math.max(header.length, ...body.slice(0, 1000).map((row) => row.length));
  return (
    <div className="table-view" tabIndex={0} aria-label="File table" onKeyDown={(event) => {
      if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "e" || event.key === "Enter") { event.preventDefault(); onEdit(); }
    }}>
      <div className="database-grid">
        <table>
          <thead>
            <tr>
              {Array.from({ length: columns }, (_, column) => (
                <th key={column} aria-sort={sort?.column === column ? sort.descending ? "descending" : "ascending" : undefined} onClick={() => setSort(sort?.column === column ? sort.descending ? null : { column, descending: true } : { column, descending: false })}>
                  {header[column] ?? ""}{sort?.column === column ? sort.descending ? " ↓" : " ↑" : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, shown).map((row, index) => (
              <tr key={index}>{Array.from({ length: columns }, (_, column) => <td key={column} title={row[column]}>{row[column] ?? ""}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="database-note" role="status">
        {body.length} {body.length === 1 ? "row" : "rows"}{shown < body.length ? `, ${shown} shown ` : ""}
        {shown < body.length ? <button type="button" className="link-button" onClick={() => setShown(shown + TABLE_PAGE)}>Show more</button> : null}
      </p>
    </div>
  );
}

const JSON_CHILDREN = 200;

/** A JSON file as a tree: objects and arrays fold, the first two levels start open. Text that is not JSON shows why. */
export function JsonView({ text, onEdit, fallback }: { text: string; onEdit: () => void; fallback: ReactNode }) {
  const parsed = useMemo(() => {
    try {
      return { value: JSON.parse(text) as unknown };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [text]);
  if ("error" in parsed) return <>{text.trim() ? <p className="page-note">Not valid JSON: {parsed.error}</p> : null}{fallback}</>;
  return (
    <div className="json-view" tabIndex={0} aria-label="JSON tree" onKeyDown={(event) => {
      if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "e" || event.key === "Enter") { event.preventDefault(); onEdit(); }
    }}>
      <JsonNode value={parsed.value} depth={0} label={null} />
    </div>
  );
}

function JsonNode({ value, depth, label }: { value: unknown; depth: number; label: ReactNode }) {
  const [more, setMore] = useState(JSON_CHILDREN);
  const key = label === null ? null : <span className="json-key">{label}: </span>;
  if (value === null || typeof value !== "object") {
    const kind = value === null ? "null" : typeof value;
    return <div className="json-leaf">{key}<span className={`json-${kind}`}>{JSON.stringify(value)}</span></div>;
  }
  const entries: [string, unknown][] = Array.isArray(value) ? value.map((item, index) => [String(index), item]) : Object.entries(value);
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  const summary = Array.isArray(value) ? `${entries.length} ${entries.length === 1 ? "item" : "items"}` : `${entries.length} ${entries.length === 1 ? "key" : "keys"}`;
  if (!entries.length) return <div className="json-leaf">{key}<span className="json-punct">{open}{close}</span></div>;
  return (
    <details className="json-node" open={depth < 2}>
      <summary>{key}<span className="json-punct">{open}</span><span className="json-summary"> {summary} </span><span className="json-punct json-close">{close}</span></summary>
      <div className="json-children">
        {entries.slice(0, more).map(([name, child]) => <JsonNode key={name} value={child} depth={depth + 1} label={Array.isArray(value) ? <span className="json-index">{name}</span> : JSON.stringify(name)} />)}
        {entries.length > more ? <button type="button" className="link-button" onClick={() => setMore(more + JSON_CHILDREN)}>{entries.length - more} more</button> : null}
      </div>
    </details>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
