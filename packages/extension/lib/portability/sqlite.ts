/**
 * SQLite in WebAssembly (sql.js, MIT), for reading and writing Anki collections. It runs in the
 * settings page, never in the background: the whole collection is held in memory while it is read.
 *
 * In the extension the page tells it where its WebAssembly file was bundled (`setSqliteWasmUrl`);
 * under Node (tests) sql.js finds the file next to itself.
 */
import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';

export type { Database, SqlValue };

let wasmUrl: string | undefined;
let loading: Promise<SqlJsStatic> | undefined;

export function setSqliteWasmUrl(url: string): void {
  wasmUrl = url;
}

export function sqlite(): Promise<SqlJsStatic> {
  loading ??= initSqlJs(wasmUrl ? { locateFile: () => wasmUrl! } : undefined);
  loading.catch(() => (loading = undefined));
  return loading;
}

/** Every row of a query as an object keyed by column name. */
export function rows<T = Record<string, SqlValue>>(db: Database, sql: string, params: SqlValue[] = []): T[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const out: T[] = [];
    while (stmt.step()) out.push(stmt.getAsObject() as T);
    return out;
  } finally {
    stmt.free();
  }
}

export function tableNames(db: Database): Set<string> {
  return new Set(rows<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
}
