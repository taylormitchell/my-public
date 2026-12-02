type SQLInputValue = null | number | bigint | string | Uint8Array;
type Binding = SQLInputValue | boolean | undefined;

interface StatementSync {
  all(...params: SQLInputValue[]): unknown[];
  get(...params: SQLInputValue[]): unknown;
  run(...params: SQLInputValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

interface DatabaseSync {
  prepare(sql: string): StatementSync;
  exec(sql: string): void;
  close(): void;
}

interface NodeSqlite {
  DatabaseSync: new (
    path: string,
    options: { readOnly: boolean; enableForeignKeyConstraints: boolean; enableDoubleQuotedStringLiterals: boolean },
  ) => DatabaseSync;
}

function bind(params: Binding[]): SQLInputValue[] {
  return params.map((value) =>
    value === undefined ? null : typeof value === "boolean" ? Number(value) : value,
  );
}

class Statement {
  constructor(private readonly statement: StatementSync) {}

  all(...params: Binding[]): unknown[] {
    return this.statement.all(...bind(params));
  }

  get(...params: Binding[]): unknown {
    return this.statement.get(...bind(params)) ?? null;
  }

  run(...params: Binding[]): { changes: number; lastInsertRowid: number } {
    const result = this.statement.run(...bind(params));
    return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
  }
}

export class Database {
  private readonly database: DatabaseSync;
  private readonly cache = new Map<string, Statement>();

  constructor(path: string, options: { readonly?: boolean; create?: boolean } = {}) {
    const sqlite = (process as unknown as { getBuiltinModule(id: string): unknown }).getBuiltinModule("node:sqlite") as NodeSqlite;
    this.database = new sqlite.DatabaseSync(path, {
      readOnly: Boolean(options.readonly),
      enableForeignKeyConstraints: false,
      enableDoubleQuotedStringLiterals: true,
    });
  }

  query(sql: string): Statement {
    let statement = this.cache.get(sql);
    if (!statement) {
      statement = this.prepare(sql);
      this.cache.set(sql, statement);
    }
    return statement;
  }

  prepare(sql: string): Statement {
    return new Statement(this.database.prepare(sql));
  }

  exec(sql: string): void {
    this.database.exec(sql);
  }

  close(): void {
    this.cache.clear();
    this.database.close();
  }
}
