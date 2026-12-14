export type Chunk<T> = { id: number; rows: T[] };

/**
 * Groups rows, in order, into runs of about `size`. A row keeps its chunk across
 * edits (`assigned` remembers it), so an insert or remove never moves the rows
 * after it into another chunk, and React never remounts them. Chunks only grow
 * and shrink at the edit; only a row that was itself moved can change chunk.
 */
export function chunkRows<T>(rows: T[], keyOf: (row: T) => string, assigned: Map<string, number>, size: number, newId: () => number): Chunk<T>[] {
  const chunks: Chunk<T>[] = [];
  const closed = new Set<number>();
  const next = new Map<string, number>();
  // The chunk of the first remembered row after each row.
  const after: Array<number | undefined> = new Array(rows.length);
  for (let index = rows.length - 1; index >= 0; index--) after[index] = assigned.get(index + 1 < rows.length ? keyOf(rows[index + 1]!) : "") ?? after[index + 1];
  let current: Chunk<T> | null = null;
  rows.forEach((row, index) => {
    let id = assigned.get(keyOf(row));
    // A remembered chunk holds only while its rows are still together: a row apart from its chunk is one that moved.
    if (id !== undefined && (closed.has(id) || (id !== current?.id && after[index] !== undefined && after[index] !== id))) id = undefined;
    if (id === undefined) {
      const ahead = after[index] !== undefined && !closed.has(after[index]!) ? after[index] : undefined;
      if (current === null) id = ahead ?? newId();
      else if (ahead === current.id) id = current.id;
      else if (current.rows.length >= size) id = ahead ?? newId();
      else id = current.id;
    }
    if (current === null || id !== current.id) {
      if (current) closed.add(current.id);
      current = { id, rows: [] };
      chunks.push(current);
    }
    current.rows.push(row);
    next.set(keyOf(row), id);
  });
  assigned.clear();
  for (const [key, id] of next) assigned.set(key, id);
  return chunks;
}
