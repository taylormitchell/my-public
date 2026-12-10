import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { OriDatabaseSqlResponse } from "../../../sdk/client";
import { oriErrorMessage } from "../../../sdk/operation";
import { client } from "../../lib/api";

const PAGE_ROWS = 100;

type Value = OriDatabaseSqlResponse["rows"][number][number];
type Param = string | number | boolean | null;
type Table = { name: string; type: string; rows: number | null };
type Column = { name: string; type: string; notNull: boolean; primaryKey: boolean; defaulted: boolean };
type Outcome = { result: OriDatabaseSqlResponse } | { error: string };
/** One write and the statement that takes it back. */
type Change = { label: string; undo: { sql: string; params: Param[] } };
type Browse = { columns: string[]; rows: Value[][]; rowids: number[] | null; total: number };

const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;
const display = (value: Value) => value === null ? "NULL" : typeof value === "object" ? `<blob ${value.$blob} bytes>` : String(value);
const numeric = (type: string) => /INT|REAL|FLOA|DOUB|NUM|DEC/i.test(type);

/** What typed text stores in a column: a number where the column is numeric and the text is one, NULL for empty text in a nullable non-text column. */
function parseCell(text: string, column: Column | undefined): Param {
  if (text === "" && column && !column.notNull && !/CHAR|CLOB|TEXT/i.test(column.type)) return null;
  if (column && numeric(column.type) && text.trim() !== "" && !Number.isNaN(Number(text))) return Number(text);
  return text;
}

const asParam = (value: Value): Param => value !== null && typeof value === "object" ? null : value;

/**
 * The SQLite database a link file points at: its tables, a table's schema and rows a page at a time, sorted by a column and
 * filtered by text, and a box to run SQL. A table's cells edit in place (double-click or Enter, then Enter saves and Escape
 * cancels), Add row inserts one, and × deletes one. Each change is written at once; Undo (or Cmd+Z in the grid) takes the
 * last ones back in order.
 */
export function DatabaseView({ path }: { path: string }) {
  const [tables, setTables] = useState<Table[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const [browse, setBrowse] = useState<Browse | { error: string } | null>(null);
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ column: string; descending: boolean } | null>(null);
  const [filter, setFilter] = useState("");
  const [schemaOpen, setSchemaOpen] = useState(false);
  const [sql, setSql] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [running, setRunning] = useState(false);
  const [version, setVersion] = useState(0);
  const [changes, setChanges] = useState<Change[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const query = (text: string, params?: Param[]) => client.ori.database.sql({ path, sql: text, ...(params ? { params } : {}) });
  const table = tables?.find((each) => each.name === selected) ?? null;
  const editable = table?.type === "table" && browse !== null && "rows" in browse && browse.rowids !== null;

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const { rows } = await query("select name, type from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%' order by name");
        const found: Table[] = rows.map(([name, type]) => ({ name: String(name), type: String(type), rows: null }));
        if (!current) return;
        setTables(found);
        setSelected((name) => (name !== null && found.some((each) => each.name === name) ? name : found[0]?.name ?? null));
        if (!found.length) return;
        const counts = await query(found.map((each) => `select '${each.name.replace(/'/g, "''")}' as name, count(*) as n from ${quote(each.name)}`).join(" union all ")).catch(() => null);
        if (current && counts) setTables(found.map((each) => ({ ...each, rows: Number(counts.rows.find(([name]) => name === each.name)?.[1]) })));
      } catch (error) {
        if (current) setBrowse({ error: oriErrorMessage(error) });
      }
    })();
    return () => { current = false; };
  }, [path, version]);

  useEffect(() => {
    if (selected === null) return setColumns([]);
    let current = true;
    query(`select name, type, "notnull", pk, dflt_value from pragma_table_info(?)`, [selected])
      .then(({ rows }) => current && setColumns(rows.map(([name, type, notNull, pk, defaulted]) => ({ name: String(name), type: String(type ?? ""), notNull: notNull === 1, primaryKey: Number(pk) > 0, defaulted: defaulted !== null }))))
      .catch(() => current && setColumns([]));
    return () => { current = false; };
  }, [path, selected, version]);

  useEffect(() => {
    if (selected === null) return setBrowse(null);
    let current = true;
    const names = columns.map((column) => column.name);
    const where = filter.trim() && names.length ? ` where ${names.map((name) => `cast(${quote(name)} as text) like ?`).join(" or ")}` : "";
    const params: Param[] = where ? names.map(() => `%${filter.trim()}%`) : [];
    const order = sort ? ` order by ${quote(sort.column)}${sort.descending ? " desc" : ""}` : "";
    const tail = `from ${quote(selected)}${where}`;
    const page_ = ` limit ${PAGE_ROWS} offset ${page * PAGE_ROWS}`;
    void (async () => {
      try {
        const [rows, total] = await Promise.all([
          query(`select rowid as "__ori_rowid", * ${tail}${order}${page_}`, params).catch(() => query(`select * ${tail}${order}${page_}`, params)),
          query(`select count(*) ${tail}`, params),
        ]);
        if (!current) return;
        const withRowid = rows.columns[0] === "__ori_rowid";
        setBrowse({
          columns: withRowid ? rows.columns.slice(1) : rows.columns,
          rows: withRowid ? rows.rows.map((row) => row.slice(1)) : rows.rows,
          rowids: withRowid ? rows.rows.map((row) => Number(row[0])) : null,
          total: Number(total.rows[0]?.[0] ?? 0),
        });
      } catch (error) {
        if (current) setBrowse({ error: oriErrorMessage(error) });
      }
    })();
    return () => { current = false; };
  }, [path, selected, version, page, sort, filter, columns]);

  const pick = (name: string) => {
    setSelected(name);
    setPage(0);
    setSort(null);
    setFilter("");
  };

  /** Writes one change and remembers how to take it back. */
  const write = async (label: string, sql_: string, params: Param[], undo: Change["undo"] | null) => {
    try {
      await query(sql_, params);
      if (undo) setChanges((list) => [...list, { label, undo }]);
      setStatus(label);
      setFailure(null);
      setVersion((value) => value + 1);
      return true;
    } catch (error) {
      setFailure(oriErrorMessage(error));
      return false;
    }
  };

  const undo = async () => {
    const last = changes.at(-1);
    if (!last) return;
    try {
      await query(last.undo.sql, last.undo.params);
      setChanges((list) => list.slice(0, -1));
      setStatus(`Undid: ${last.label}`);
      setFailure(null);
      setVersion((value) => value + 1);
    } catch (error) {
      setFailure(oriErrorMessage(error));
    }
  };

  const saveCell = (rowid: number, column: string, before: Value, text: string) => {
    const value = parseCell(text, columns.find((each) => each.name === column));
    if (value === before) return Promise.resolve(true);
    return write(`Edited ${column}`, `update ${quote(selected!)} set ${quote(column)} = ? where rowid = ?`, [value, rowid], { sql: `update ${quote(selected!)} set ${quote(column)} = ? where rowid = ?`, params: [asParam(before), rowid] });
  };

  const deleteRow = (rowid: number, row: Value[], names: string[]) => {
    const kept = names.map((name, index) => [name, row[index]] as const).filter(([, value]) => value === null || typeof value !== "object");
    return write("Deleted a row", `delete from ${quote(selected!)} where rowid = ?`, [rowid], {
      sql: `insert into ${quote(selected!)} (rowid${kept.map(([name]) => `, ${quote(name)}`).join("")}) values (?${kept.map(() => ", ?").join("")})`,
      params: [rowid, ...kept.map(([, value]) => asParam(value))],
    });
  };

  const addRow = async (values: Record<string, string>) => {
    const given = columns.filter((column) => values[column.name] !== undefined && values[column.name] !== "");
    const statement = given.length
      ? `insert into ${quote(selected!)} (${given.map((column) => quote(column.name)).join(", ")}) values (${given.map(() => "?").join(", ")})`
      : `insert into ${quote(selected!)} default values`;
    try {
      const result = await query(statement, given.map((column) => parseCell(values[column.name]!, column)));
      setChanges((list) => [...list, { label: "Added a row", undo: { sql: `delete from ${quote(selected!)} where rowid = ?`, params: [result.lastInsertRowid] } }]);
      setStatus("Added a row");
      setFailure(null);
      setVersion((value) => value + 1);
      return true;
    } catch (error) {
      setFailure(oriErrorMessage(error));
      return false;
    }
  };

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

  const pages = browse && "total" in browse ? Math.max(1, Math.ceil(browse.total / PAGE_ROWS)) : 1;
  return (
    <div className="database-view">
      {tables === null ? <p className="page-note">Loading…</p> : tables.length === 0 ? <p className="page-note">No tables yet.</p> : (
        <div className="database-tables" role="tablist" aria-label="Tables">
          {tables.map((each) => (
            <button key={each.name} type="button" role="tab" aria-selected={each.name === selected} className={`database-table${each.name === selected ? " selected" : ""}`} onClick={() => pick(each.name)}>
              {each.name}{each.type === "view" ? <span className="database-kind">view</span> : null}
              <span className="database-count">{each.rows ?? ""}</span>
            </button>
          ))}
        </div>
      )}
      {table ? (
        <div className="database-toolbar">
          <input type="search" className="database-filter" aria-label="Filter rows" placeholder="Filter rows" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }} />
          <button type="button" className="secondary" aria-expanded={schemaOpen} onClick={() => setSchemaOpen(!schemaOpen)}>Schema</button>
          {changes.length ? <button type="button" className="secondary" onClick={() => void undo()} title={`Undo: ${changes.at(-1)!.label}`}>Undo</button> : null}
        </div>
      ) : null}
      {table && schemaOpen ? (
        <ul className="database-schema" aria-label="Schema">
          {columns.map((column) => <li key={column.name}><b>{column.name}</b> <span className="database-kind">{[column.type || "any", column.primaryKey ? "primary key" : "", column.notNull ? "not null" : ""].filter(Boolean).join(" · ")}</span></li>)}
        </ul>
      ) : null}
      {failure ? <p role="alert" className="database-error">{failure}</p> : null}
      {browse === null ? null : "error" in browse ? <p role="alert" className="database-error">{browse.error}</p> : (
        <>
          <EditableGrid
            key={selected}
            browse={browse}
            columns={columns}
            editable={editable}
            sort={sort}
            onSort={(column) => { setSort(sort?.column === column ? sort.descending ? null : { column, descending: true } : { column, descending: false }); setPage(0); }}
            onSave={saveCell}
            onDelete={deleteRow}
            onAdd={addRow}
            onUndo={() => void undo()}
          />
          <p className="database-note" role="status">
            {browse.total} {browse.total === 1 ? "row" : "rows"}{filter.trim() ? " match" : ""}
            {pages > 1 ? <> · page {page + 1} of {pages} <button type="button" className="link-button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button> <button type="button" className="link-button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button></> : null}
            {status ? ` · ${status}` : ""}
          </p>
        </>
      )}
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
      {outcome ? <Result outcome={outcome} /> : null}
    </div>
  );
}

function EditableGrid({ browse, columns, editable, sort, onSort, onSave, onDelete, onAdd, onUndo }: {
  browse: Browse;
  columns: Column[];
  editable: boolean;
  sort: { column: string; descending: boolean } | null;
  onSort: (column: string) => void;
  onSave: (rowid: number, column: string, before: Value, text: string) => Promise<boolean>;
  onDelete: (rowid: number, row: Value[], names: string[]) => Promise<boolean>;
  onAdd: (values: Record<string, string>) => Promise<boolean>;
  onUndo: () => void;
}) {
  const [editing, setEditing] = useState<{ row: number; column: number; text: string } | null>(null);
  const [adding, setAdding] = useState<Record<string, string> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [editing?.row, editing?.column]);

  const start = (row: number, column: number) => {
    const value = browse.rows[row]![column]!;
    if (!editable || (value !== null && typeof value === "object")) return;
    setEditing({ row, column, text: value === null ? "" : String(value) });
  };
  // Enter and the blur that follows both commit, so the edit closes before the write and comes back if it fails.
  const commit = async () => {
    if (!editing) return;
    const edit = editing;
    setEditing(null);
    if (!await onSave(browse.rowids![edit.row]!, browse.columns[edit.column]!, browse.rows[edit.row]![edit.column]!, edit.text)) setEditing(edit);
  };

  return (
    <div className="database-grid" tabIndex={0} onKeyDown={(event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "z" && !editing && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        onUndo();
      }
    }}>
      <table>
        <thead>
          <tr>
            {browse.columns.map((column) => (
              <th key={column} aria-sort={sort?.column === column ? sort.descending ? "descending" : "ascending" : undefined} onClick={() => onSort(column)}>
                {column}{sort?.column === column ? sort.descending ? " ↓" : " ↑" : ""}
              </th>
            ))}
            {editable ? <th className="database-actions" aria-label="Row actions" /> : null}
          </tr>
        </thead>
        <tbody>
          {browse.rows.map((row, rowIndex) => (
            <tr key={browse.rowids?.[rowIndex] ?? rowIndex}>
              {row.map((value, columnIndex) => {
                const key = `${rowIndex}:${columnIndex}`;
                if (editing?.row === rowIndex && editing.column === columnIndex) {
                  return (
                    <td key={columnIndex} className="editing">
                      <input
                        ref={input}
                        aria-label={`Edit ${browse.columns[columnIndex]}`}
                        value={editing.text}
                        onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                        onBlur={() => void commit()}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") { event.preventDefault(); void commit(); }
                          else if (event.key === "Escape") { event.preventDefault(); setEditing(null); }
                        }}
                      />
                    </td>
                  );
                }
                const text = display(value);
                return (
                  <td
                    key={columnIndex}
                    className={`${value === null || typeof value === "object" ? "dim " : ""}${open === key ? "open" : ""}`}
                    title={editable ? `${text}\nDouble-click to edit` : text}
                    tabIndex={editable ? 0 : undefined}
                    onClick={() => setOpen(open === key ? null : key)}
                    onDoubleClick={() => start(rowIndex, columnIndex)}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); start(rowIndex, columnIndex); } }}
                  >{text}</td>
                );
              })}
              {editable ? <td className="database-actions"><button type="button" className="icon-button" aria-label="Delete row" title="Delete row" onClick={() => void onDelete(browse.rowids![rowIndex]!, row, browse.columns)}>×</button></td> : null}
            </tr>
          ))}
          {editable && adding ? (
            <tr className="database-adding">
              {browse.columns.map((column) => {
                const declared = columns.find((each) => each.name === column);
                return (
                  <td key={column} className="editing">
                    <input
                      aria-label={`New ${column}`}
                      placeholder={declared?.primaryKey || declared?.defaulted ? "auto" : declared?.notNull ? "required" : "NULL"}
                      value={adding[column] ?? ""}
                      onChange={(event) => setAdding({ ...adding, [column]: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") { event.preventDefault(); void onAdd(adding).then((ok) => ok && setAdding(null)); }
                        else if (event.key === "Escape") { event.preventDefault(); setAdding(null); }
                      }}
                    />
                  </td>
                );
              })}
              <td className="database-actions"><button type="button" className="icon-button" aria-label="Save row" title="Save row (Enter)" onClick={() => void onAdd(adding).then((ok) => ok && setAdding(null))}>✓</button></td>
            </tr>
          ) : null}
        </tbody>
      </table>
      {editable && !adding ? <button type="button" className="link-button database-add" onClick={() => setAdding({})}>+ Add row</button> : null}
    </div>
  );
}

function Result({ outcome }: { outcome: Outcome }) {
  if ("error" in outcome) return <p role="alert" className="database-error">{outcome.error}</p>;
  const { result } = outcome;
  if (result.columns.length === 0) return <p className="database-note" role="status">{result.changes} {result.changes === 1 ? "row" : "rows"} changed{result.lastInsertRowid ? `, last inserted rowid ${result.lastInsertRowid}` : ""}</p>;
  return (
    <>
      <EditableGrid browse={{ columns: result.columns, rows: result.rows, rowids: null, total: result.rows.length }} columns={[]} editable={false} sort={null} onSort={() => {}} onSave={async () => false} onDelete={async () => false} onAdd={async () => false} onUndo={() => {}} />
      <p className="database-note" role="status">{result.truncated ? `${result.rows.length} rows shown; more were left out` : `${result.rows.length} ${result.rows.length === 1 ? "row" : "rows"}`}</p>
    </>
  );
}
