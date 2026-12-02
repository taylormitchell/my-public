import { useEffect, useState, type KeyboardEvent } from "react";
import type { OriDatabaseSqlResponse } from "../../../sdk/client";
import { oriErrorMessage } from "../../../sdk/operation";
import { client } from "../../lib/api";

const PREVIEW_ROWS = 100;

type Table = { name: string; type: string; rows: number | null };
type Outcome = { result: OriDatabaseSqlResponse } | { error: string };

const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

/** Shows the SQLite database a link file points at: its tables, a table's first rows, and a box to run SQL. */
export function DatabaseView({ path }: { path: string }) {
  const [tables, setTables] = useState<Table[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Outcome | null>(null);
  const [sql, setSql] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [running, setRunning] = useState(false);
  const [version, setVersion] = useState(0);

  const query = (text: string) => client.ori.database.sql({ path, sql: text });

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const { rows } = await query("select name, type from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%' order by name");
        const found: Table[] = rows.map(([name, type]) => ({ name: String(name), type: String(type), rows: null }));
        if (!current) return;
        setTables(found);
        setSelected((name) => (name !== null && found.some((table) => table.name === name) ? name : found[0]?.name ?? null));
        if (!found.length) return;
        const counts = await query(found.map((table) => `select '${table.name.replace(/'/g, "''")}' as name, count(*) as n from ${quote(table.name)}`).join(" union all ")).catch(() => null);
        if (current && counts) setTables(found.map((table) => ({ ...table, rows: Number(counts.rows.find(([name]) => name === table.name)?.[1]) })));
      } catch (error) {
        if (current) setPreview({ error: oriErrorMessage(error) });
      }
    })();
    return () => { current = false; };
  }, [path, version]);

  useEffect(() => {
    if (selected === null) return setPreview(null);
    let current = true;
    query(`select * from ${quote(selected)} limit ${PREVIEW_ROWS}`)
      .then((result) => current && setPreview({ result }))
      .catch((error: unknown) => current && setPreview({ error: oriErrorMessage(error) }));
    return () => { current = false; };
  }, [path, selected, version]);

  const run = async () => {
    if (!sql.trim() || running) return;
    setRunning(true);
    try {
      setOutcome({ result: await query(sql) });
    } catch (error) {
      setOutcome({ error: oriErrorMessage(error) });
    }
    setRunning(false);
    setVersion((value) => value + 1);
  };

  const shown = tables?.find((table) => table.name === selected);
  return (
    <div className="database-view">
      {tables === null ? <p className="page-note">Loading…</p> : tables.length === 0 ? <p className="page-note">No tables yet.</p> : (
        <div className="database-tables" role="tablist" aria-label="Tables">
          {tables.map((table) => (
            <button key={table.name} type="button" role="tab" aria-selected={table.name === selected} className={`database-table${table.name === selected ? " selected" : ""}`} onClick={() => setSelected(table.name)}>
              {table.name}{table.type === "view" ? <span className="database-kind">view</span> : null}
              <span className="database-count">{table.rows ?? ""}</span>
            </button>
          ))}
        </div>
      )}
      {preview ? <Outcome outcome={preview} caption={shown?.rows != null && shown.rows > PREVIEW_ROWS ? `First ${PREVIEW_ROWS} of ${shown.rows} rows` : null} /> : null}
      <div className="database-sql">
        <textarea
          aria-label="SQL"
          placeholder="select * from …"
          value={sql}
          spellCheck={false}
          rows={4}
          onChange={(event) => setSql(event.target.value)}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void run();
            }
          }}
        />
        <button type="button" className="primary" disabled={running || !sql.trim()} aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => void run()}>Run</button>
      </div>
      {outcome ? <Outcome outcome={outcome} caption={null} /> : null}
    </div>
  );
}

function Outcome({ outcome, caption }: { outcome: Outcome; caption: string | null }) {
  if ("error" in outcome) return <p role="alert" className="database-error">{outcome.error}</p>;
  const { result } = outcome;
  if (result.columns.length === 0) return <p className="database-note" role="status">{result.changes} {result.changes === 1 ? "row" : "rows"} changed{result.lastInsertRowid ? `, last inserted rowid ${result.lastInsertRowid}` : ""}</p>;
  return (
    <>
      <Grid result={result} />
      <p className="database-note" role="status">{caption ?? (result.truncated ? `${result.rows.length} rows shown; more were left out` : `${result.rows.length} ${result.rows.length === 1 ? "row" : "rows"}`)}</p>
    </>
  );
}

/** Rows in a scrolling grid; a long cell is cut short, and a tap or click shows all of it. */
function Grid({ result }: { result: OriDatabaseSqlResponse }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="database-grid" tabIndex={0}>
      <table>
        <thead>
          <tr>{result.columns.map((column, index) => <th key={index}>{column}</th>)}</tr>
        </thead>
        <tbody>
          {result.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((value, columnIndex) => {
                const key = `${rowIndex}:${columnIndex}`;
                const text = value === null ? "NULL" : typeof value === "object" ? `<blob ${value.$blob} bytes>` : String(value);
                return <td key={columnIndex} className={`${value === null || typeof value === "object" ? "dim " : ""}${open === key ? "open" : ""}`} title={text} onClick={() => setOpen(open === key ? null : key)}>{text}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
