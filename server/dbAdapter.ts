import { db } from './db';

export type DatabaseDialect = 'sqlite' | 'postgres';

export interface DatabaseAdapter {
  readonly dialect: DatabaseDialect;
  ping(): Promise<boolean>;
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  listTables(): Promise<string[]>;
}

export class SqliteDatabaseAdapter implements DatabaseAdapter {
  readonly dialect = 'sqlite' as const;

  async ping(): Promise<boolean> {
    try {
      db.prepare('SELECT 1').get();
      return true;
    } catch {
      return false;
    }
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return db.prepare(sql).all(...params) as T[];
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T | undefined> {
    return db.prepare(sql).get(...params) as T | undefined;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const res = db.prepare(sql).run(...params);
    return { changes: Number(res.changes || 0) };
  }

  async listTables(): Promise<string[]> {
    const rows = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         ORDER BY name ASC`,
      )
      .all() as { name: string }[];
    return rows.map((r) => r.name);
  }
}

export const dbAdapter: DatabaseAdapter = new SqliteDatabaseAdapter();

function translateSqliteCreateTableToPostgres(sqliteSql: string): string {
  let sql = sqliteSql.trim();
  sql = sql.replace(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/i, 'CREATE TABLE IF NOT EXISTS ');
  sql = sql.replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, 'BIGSERIAL PRIMARY KEY');
  sql = sql.replace(/\bDATETIME\b/gi, 'TIMESTAMPTZ');
  sql = sql.replace(/\bBLOB\b/gi, 'BYTEA');
  sql = sql.replace(/\bREAL\b/gi, 'DOUBLE PRECISION');
  sql = sql.replace(/DEFAULT\s+\(datetime\('now'\)\)/gi, 'DEFAULT NOW()');
  if (!sql.endsWith(';')) sql += ';';
  return sql;
}

function translateSqliteCreateIndexToPostgres(sqliteSql: string): string {
  let sql = sqliteSql.trim();
  sql = sql.replace(
    /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?/i,
    (_m, uniq) => `CREATE ${uniq ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS `,
  );
  if (!sql.endsWith(';')) sql += ';';
  return sql;
}

/**
 * Generates a deterministic PostgreSQL 15+ DDL schema script directly from the live SQLite schema,
 * including composite indexes and append-only audit_logs immutability trigger in PL/pgSQL.
 */
export function generatePostgresDdl(): string {
  const tables = db
    .prepare(
      `SELECT name, sql FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL
       ORDER BY rowid ASC`,
    )
    .all() as { name: string; sql: string }[];

  const indexes = db
    .prepare(
      `SELECT name, sql FROM sqlite_master
       WHERE type = 'index' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL
       ORDER BY name ASC`,
    )
    .all() as { name: string; sql: string }[];

  const lines: string[] = [
    '-- ContaCRM PostgreSQL 15+ Schema (auto-exported from canonical SQLite schema)',
    `-- Generated at: ${new Date().toISOString()}`,
    'BEGIN;',
    '',
  ];

  for (const t of tables) {
    lines.push(`-- Table: ${t.name}`);
    lines.push(translateSqliteCreateTableToPostgres(t.sql));
    lines.push('');
  }

  for (const idx of indexes) {
    lines.push(translateSqliteCreateIndexToPostgres(idx.sql));
  }

  lines.push('');
  lines.push('-- Append-only immutability trigger for audit_logs');
  lines.push(`CREATE OR REPLACE FUNCTION contacrm_prevent_audit_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs é imutável (append-only)';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
  BEFORE UPDATE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION contacrm_prevent_audit_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_delete ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_delete
  BEFORE DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION contacrm_prevent_audit_mutation();`);
  lines.push('');
  lines.push('COMMIT;');
  return lines.join('\n');
}
