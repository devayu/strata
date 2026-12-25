import pg from 'pg';
import {
  analyzeSqlSafety,
  type BrowsePostgresRequest,
  type BrowsePostgresResponse,
  type ColumnInfo,
  type ConnectionConfig,
  type ConnectionTestResult,
  type DatabaseInfo,
  type FilterGroup,
  type FilterRule,
  type IndexInfo,
  type MutationResult,
  type PostgresDeleteRequest,
  type PostgresInsertRequest,
  type PostgresSchemaInfo,
  type PostgresUpdateRequest,
  type SortSpec,
  type SqlQueryRequest,
  type SqlQueryResponse,
  type SqlResultColumn,
  type TableInfo,
  type TableSchemaDetail,
} from '@strata/shared';
import { ApiError, toErrorMessage } from '../errors.js';
import {
  buildPostgresPoolConfig,
  defaultPoolManager,
  type PoolManager,
} from '../pool-manager.js';

const { Client } = pg;

const PG_OID_TYPE_MAP: Record<number, string> = {
  16: 'bool',
  17: 'bytea',
  20: 'int8',
  21: 'int2',
  23: 'int4',
  25: 'text',
  114: 'json',
  142: 'xml',
  700: 'float4',
  701: 'float8',
  1042: 'bpchar',
  1043: 'varchar',
  1082: 'date',
  1083: 'time',
  1114: 'timestamp',
  1184: 'timestamptz',
  1186: 'interval',
  1700: 'numeric',
  2950: 'uuid',
  3802: 'jsonb',
};

export function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function formatSqlPreviewLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return `'${value.toISOString().replace(/'/g, "''")}'`;
  if (typeof value === 'object') {
    return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

function coerceFilterValue(rule: FilterRule, rawValue: unknown): unknown {
  if (rawValue === null || rawValue === undefined) return rawValue;
  const valueType = rule.valueType ?? 'auto';

  if (valueType === 'string') return String(rawValue);
  if (valueType === 'number') {
    const n = Number(rawValue);
    if (Number.isNaN(n)) {
      throw new ApiError(400, 'INVALID_FILTER_VALUE', `Expected a number for "${rule.field}"`);
    }
    return n;
  }
  if (valueType === 'boolean') {
    if (typeof rawValue === 'boolean') return rawValue;
    const str = String(rawValue).trim().toLowerCase();
    if (str === 'true' || str === '1' || str === 't' || str === 'yes') return true;
    if (str === 'false' || str === '0' || str === 'f' || str === 'no') return false;
    throw new ApiError(400, 'INVALID_FILTER_VALUE', `Expected a boolean for "${rule.field}"`);
  }
  if (valueType === 'json') {
    if (typeof rawValue === 'string') {
      try {
        return JSON.parse(rawValue);
      } catch {
        throw new ApiError(400, 'INVALID_FILTER_VALUE', `Expected valid JSON for "${rule.field}"`);
      }
    }
    return rawValue;
  }
  if (valueType === 'date') {
    return String(rawValue);
  }

  return rawValue;
}

function parseListValue(rule: FilterRule): unknown[] {
  const raw = rule.value;
  if (Array.isArray(raw)) {
    return raw.map((item) => coerceFilterValue(rule, item));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((item) => coerceFilterValue(rule, item));
        }
      } catch {
        // Fall through to CSV splitting
      }
    }
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((item) => coerceFilterValue(rule, item));
  }
  if (raw === null || raw === undefined) return [];
  return [coerceFilterValue(rule, raw)];
}

export interface CompiledPostgresQuery {
  whereClause: string;
  orderByClause: string;
  countSql: string;
  selectSql: string;
  countParams: unknown[];
  selectParams: unknown[];
  generatedSql: string;
}

export function compilePostgresBrowseQuery(params: {
  schema: string;
  table: string;
  columns: ColumnInfo[];
  filters?: FilterGroup;
  search?: string;
  sort?: SortSpec[];
  page: number;
  pageSize: number;
}): CompiledPostgresQuery {
  const validColumns = new Set(params.columns.map((c) => c.name));
  const assertColumn = (field: string): string => {
    if (!validColumns.has(field)) {
      throw new ApiError(
        400,
        'INVALID_COLUMN',
        `Unknown column "${field}" on table "${params.schema}"."${params.table}"`,
      );
    }
    return quoteIdent(field);
  };

  const boundParams: unknown[] = [];
  const addParam = (val: unknown): { placeholder: string; preview: string } => {
    boundParams.push(val);
    return {
      placeholder: `$${boundParams.length}`,
      preview: formatSqlPreviewLiteral(val),
    };
  };

  const whereSegments: { paramSql: string; previewSql: string }[] = [];

  if (params.filters && params.filters.rules.length > 0) {
    const ruleSegments: { paramSql: string; previewSql: string }[] = [];

    for (const rule of params.filters.rules) {
      const col = assertColumn(rule.field);

      switch (rule.operator) {
        case 'eq': {
          const val = coerceFilterValue(rule, rule.value);
          if (val === null) {
            ruleSegments.push({ paramSql: `${col} IS NULL`, previewSql: `${col} IS NULL` });
          } else {
            const p = addParam(val);
            ruleSegments.push({
              paramSql: `${col} = ${p.placeholder}`,
              previewSql: `${col} = ${p.preview}`,
            });
          }
          break;
        }
        case 'neq': {
          const val = coerceFilterValue(rule, rule.value);
          if (val === null) {
            ruleSegments.push({
              paramSql: `${col} IS NOT NULL`,
              previewSql: `${col} IS NOT NULL`,
            });
          } else {
            const p = addParam(val);
            ruleSegments.push({
              paramSql: `${col} <> ${p.placeholder}`,
              previewSql: `${col} <> ${p.preview}`,
            });
          }
          break;
        }
        case 'gt': {
          const p = addParam(coerceFilterValue(rule, rule.value));
          ruleSegments.push({
            paramSql: `${col} > ${p.placeholder}`,
            previewSql: `${col} > ${p.preview}`,
          });
          break;
        }
        case 'gte': {
          const p = addParam(coerceFilterValue(rule, rule.value));
          ruleSegments.push({
            paramSql: `${col} >= ${p.placeholder}`,
            previewSql: `${col} >= ${p.preview}`,
          });
          break;
        }
        case 'lt': {
          const p = addParam(coerceFilterValue(rule, rule.value));
          ruleSegments.push({
            paramSql: `${col} < ${p.placeholder}`,
            previewSql: `${col} < ${p.preview}`,
          });
          break;
        }
        case 'lte': {
          const p = addParam(coerceFilterValue(rule, rule.value));
          ruleSegments.push({
            paramSql: `${col} <= ${p.placeholder}`,
            previewSql: `${col} <= ${p.preview}`,
          });
          break;
        }
        case 'contains': {
          const pattern = `%${String(rule.value ?? '')}%`;
          const p = addParam(pattern);
          ruleSegments.push({
            paramSql: `${col}::text ILIKE ${p.placeholder}`,
            previewSql: `${col}::text ILIKE ${p.preview}`,
          });
          break;
        }
        case 'startsWith': {
          const pattern = `${String(rule.value ?? '')}%`;
          const p = addParam(pattern);
          ruleSegments.push({
            paramSql: `${col}::text ILIKE ${p.placeholder}`,
            previewSql: `${col}::text ILIKE ${p.preview}`,
          });
          break;
        }
        case 'endsWith': {
          const pattern = `%${String(rule.value ?? '')}`;
          const p = addParam(pattern);
          ruleSegments.push({
            paramSql: `${col}::text ILIKE ${p.placeholder}`,
            previewSql: `${col}::text ILIKE ${p.preview}`,
          });
          break;
        }
        case 'in': {
          const list = parseListValue(rule);
          if (list.length === 0) {
            ruleSegments.push({ paramSql: 'FALSE', previewSql: 'FALSE' });
          } else {
            const items = list.map((item) => addParam(item));
            ruleSegments.push({
              paramSql: `${col} IN (${items.map((i) => i.placeholder).join(', ')})`,
              previewSql: `${col} IN (${items.map((i) => i.preview).join(', ')})`,
            });
          }
          break;
        }
        case 'notIn': {
          const list = parseListValue(rule);
          if (list.length === 0) {
            ruleSegments.push({ paramSql: 'TRUE', previewSql: 'TRUE' });
          } else {
            const items = list.map((item) => addParam(item));
            ruleSegments.push({
              paramSql: `${col} NOT IN (${items.map((i) => i.placeholder).join(', ')})`,
              previewSql: `${col} NOT IN (${items.map((i) => i.preview).join(', ')})`,
            });
          }
          break;
        }
        case 'isNull': {
          ruleSegments.push({
            paramSql: `${col} IS NULL`,
            previewSql: `${col} IS NULL`,
          });
          break;
        }
        case 'isNotNull':
        case 'exists': {
          ruleSegments.push({
            paramSql: `${col} IS NOT NULL`,
            previewSql: `${col} IS NOT NULL`,
          });
          break;
        }
        case 'regex': {
          const p = addParam(String(rule.value ?? ''));
          ruleSegments.push({
            paramSql: `${col}::text ~* ${p.placeholder}`,
            previewSql: `${col}::text ~* ${p.preview}`,
          });
          break;
        }
      }
    }

    if (ruleSegments.length > 0) {
      const joiner = params.filters.combinator === 'or' ? ' OR ' : ' AND ';
      const paramExpr = ruleSegments.map((s) => s.paramSql).join(joiner);
      const previewExpr = ruleSegments.map((s) => s.previewSql).join(joiner);
      whereSegments.push({
        paramSql: ruleSegments.length > 1 ? `(${paramExpr})` : paramExpr,
        previewSql: ruleSegments.length > 1 ? `(${previewExpr})` : previewExpr,
      });
    }
  }

  const trimmedSearch = params.search?.trim();
  if (trimmedSearch && params.columns.length > 0) {
    const searchableCols = params.columns.filter(
      (c) => c.udtName !== 'bytea',
    );
    const colsToSearch = searchableCols.length > 0 ? searchableCols : params.columns;
    const p = addParam(`%${trimmedSearch}%`);
    const paramSearch = colsToSearch
      .map((c) => `${quoteIdent(c.name)}::text ILIKE ${p.placeholder}`)
      .join(' OR ');
    const previewSearch = colsToSearch
      .map((c) => `${quoteIdent(c.name)}::text ILIKE ${p.preview}`)
      .join(' OR ');
    whereSegments.push({
      paramSql: `(${paramSearch})`,
      previewSql: `(${previewSearch})`,
    });
  }

  const whereClause =
    whereSegments.length > 0
      ? `WHERE ${whereSegments.map((s) => s.paramSql).join(' AND ')}`
      : '';
  const previewWhereClause =
    whereSegments.length > 0
      ? `WHERE ${whereSegments.map((s) => s.previewSql).join(' AND ')}`
      : '';

  const sortParts: string[] = [];
  if (params.sort && params.sort.length > 0) {
    for (const s of params.sort) {
      const col = assertColumn(s.field);
      const dir = s.direction === 'desc' ? 'DESC' : 'ASC';
      sortParts.push(`${col} ${dir}`);
    }
  }
  const orderByClause =
    sortParts.length > 0 ? `ORDER BY ${sortParts.join(', ')}` : '';

  const qualifiedTable = `${quoteIdent(params.schema)}.${quoteIdent(params.table)}`;
  const countParams = [...boundParams];

  const offset = (params.page - 1) * params.pageSize;
  const limitPlaceholder = `$${boundParams.length + 1}`;
  const offsetPlaceholder = `$${boundParams.length + 2}`;
  const selectParams = [...boundParams, params.pageSize, offset];

  const countSql = [
    `SELECT COUNT(*)::bigint AS total FROM ${qualifiedTable}`,
    whereClause,
  ]
    .filter(Boolean)
    .join(' ');

  const selectSql = [
    `SELECT * FROM ${qualifiedTable}`,
    whereClause,
    orderByClause,
    `LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
  ]
    .filter(Boolean)
    .join(' ');

  const generatedSql = [
    `SELECT * FROM ${qualifiedTable}`,
    previewWhereClause,
    orderByClause,
    `LIMIT ${params.pageSize} OFFSET ${offset}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    whereClause,
    orderByClause,
    countSql,
    selectSql,
    countParams,
    selectParams,
    generatedSql,
  };
}

function serializePgValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'bigint') {
    const asNum = Number(val);
    return Number.isSafeInteger(asNum) ? asNum : val.toString();
  }
  if (Buffer.isBuffer(val)) {
    return `\\x${val.toString('hex')}`;
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (Array.isArray(val)) {
    return val.map(serializePgValue);
  }
  return val;
}

function serializePgRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = serializePgValue(v);
  }
  return out;
}

function buildCreateTableDdl(
  schema: string,
  table: string,
  columns: ColumnInfo[],
  primaryKey: string[],
  indexes: IndexInfo[],
): string {
  const lines: string[] = [];

  for (const col of columns) {
    const parts = [`  ${quoteIdent(col.name)} ${col.dataType}`];
    if (!col.nullable) parts.push('NOT NULL');
    if (col.defaultValue !== null) parts.push(`DEFAULT ${col.defaultValue}`);
    lines.push(parts.join(' '));
  }

  if (primaryKey.length > 0) {
    lines.push(
      `  PRIMARY KEY (${primaryKey.map((pk) => quoteIdent(pk)).join(', ')})`,
    );
  }

  for (const col of columns) {
    if (col.isForeignKey && col.foreignTarget) {
      lines.push(
        `  FOREIGN KEY (${quoteIdent(col.name)}) REFERENCES ${quoteIdent(col.foreignTarget.schema)}.${quoteIdent(col.foreignTarget.table)} (${quoteIdent(col.foreignTarget.column)})`,
      );
    }
  }

  const createTable = `CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(table)} (\n${lines.join(',\n')}\n);`;
  const extraIndexes = indexes
    .filter((idx) => !idx.primary && idx.definition)
    .map((idx) => `${idx.definition};`);

  return extraIndexes.length > 0
    ? `${createTable}\n\n${extraIndexes.join('\n')}`
    : createTable;
}

export async function testPostgresConnection(
  config: ConnectionConfig,
): Promise<ConnectionTestResult> {
  const startedAt = Date.now();
  const poolCfg = buildPostgresPoolConfig(config);
  const client = new Client({
    ...poolCfg,
    connectionTimeoutMillis: 8_000,
  });

  try {
    await client.connect();
    const res = await client.query<{ version: string }>('SELECT version() AS version');
    const serverVersion = res.rows[0]?.version;
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      serverVersion,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: toErrorMessage(err),
    };
  } finally {
    await client.end().catch(() => {});
  }
}

export async function listPostgresDatabases(
  config: ConnectionConfig,
  poolManager: PoolManager = defaultPoolManager,
): Promise<DatabaseInfo[]> {
  const pool = poolManager.getPostgresPool(config);
  const result = await pool.query<{ name: string; size_bytes: string | null }>(`
    SELECT
      datname AS name,
      CASE
        WHEN has_database_privilege(datname, 'CONNECT') THEN pg_database_size(datname)::bigint
        ELSE NULL
      END AS size_bytes
    FROM pg_database
    WHERE datistemplate = false
    ORDER BY datname ASC
  `);

  return result.rows.map((row) => ({
    name: row.name,
    sizeBytes: row.size_bytes !== null ? Number(row.size_bytes) : undefined,
  }));
}

export async function listPostgresSchemas(
  config: ConnectionConfig,
  database?: string,
  poolManager: PoolManager = defaultPoolManager,
): Promise<PostgresSchemaInfo[]> {
  const pool = poolManager.getPostgresPool(config, database);

  const [schemasRes, tablesRes] = await Promise.all([
    pool.query<{ schema_name: string }>(`
      SELECT schema_name
      FROM information_schema.schemata
      WHERE schema_name NOT IN ('pg_catalog', 'information_schema')
        AND schema_name NOT LIKE 'pg_toast%'
        AND schema_name NOT LIKE 'pg_temp_%'
      ORDER BY (schema_name = 'public') DESC, schema_name ASC
    `),
    pool.query<{
      schema: string;
      name: string;
      relkind: string;
      estimated_rows: string | null;
      size_bytes: string | null;
    }>(`
      SELECT
        n.nspname AS schema,
        c.relname AS name,
        c.relkind::text AS relkind,
        GREATEST(c.reltuples::bigint, 0) AS estimated_rows,
        CASE
          WHEN c.relkind IN ('r', 'p', 'm') THEN pg_total_relation_size(c.oid)::bigint
          ELSE NULL
        END AS size_bytes
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND n.nspname NOT LIKE 'pg_temp_%'
      ORDER BY n.nspname ASC, c.relname ASC
    `),
  ]);

  const schemaMap = new Map<string, TableInfo[]>();
  for (const row of schemasRes.rows) {
    schemaMap.set(row.schema_name, []);
  }

  for (const row of tablesRes.rows) {
    if (!schemaMap.has(row.schema)) {
      schemaMap.set(row.schema, []);
    }
    const type: TableInfo['type'] =
      row.relkind === 'v'
        ? 'view'
        : row.relkind === 'm'
          ? 'materialized_view'
          : 'table';

    schemaMap.get(row.schema)!.push({
      schema: row.schema,
      name: row.name,
      type,
      estimatedRows:
        row.estimated_rows !== null ? Number(row.estimated_rows) : undefined,
      sizeBytes: row.size_bytes !== null ? Number(row.size_bytes) : undefined,
    });
  }

  return Array.from(schemaMap.entries()).map(([name, tables]) => ({
    name,
    tables,
  }));
}

export async function getPostgresTableDetail(
  config: ConnectionConfig,
  database: string | undefined,
  schema: string,
  table: string,
  poolManager: PoolManager = defaultPoolManager,
): Promise<TableSchemaDetail> {
  const pool = poolManager.getPostgresPool(config, database);

  const [columnsRes, pkRes, fkRes, indexesRes, statsRes] = await Promise.all([
    pool.query<{
      column_name: string;
      data_type: string;
      udt_name: string;
      is_nullable: string;
      column_default: string | null;
      ordinal_position: number;
      character_maximum_length: number | null;
      numeric_precision: number | null;
      numeric_scale: number | null;
    }>(
      `
      SELECT
        column_name,
        data_type,
        udt_name,
        is_nullable,
        column_default,
        ordinal_position,
        character_maximum_length,
        numeric_precision,
        numeric_scale
      FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2
      ORDER BY ordinal_position ASC
      `,
      [schema, table],
    ),
    pool.query<{ column_name: string }>(
      `
      SELECT a.attname AS column_name
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
      WHERE i.indisprimary
        AND n.nspname = $1
        AND c.relname = $2
      ORDER BY k.ord ASC
      `,
      [schema, table],
    ),
    pool.query<{
      column_name: string;
      target_schema: string;
      target_table: string;
      target_column: string;
    }>(
      `
      SELECT
        a.attname AS column_name,
        fn.nspname AS target_schema,
        fc.relname AS target_table,
        fa.attname AS target_column
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_class fc ON fc.oid = con.confrelid
      JOIN pg_namespace fn ON fn.oid = fc.relnamespace
      JOIN LATERAL unnest(con.conkey, con.confkey) AS cols(src_attnum, dst_attnum) ON true
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = cols.src_attnum
      JOIN pg_attribute fa ON fa.attrelid = fc.oid AND fa.attnum = cols.dst_attnum
      WHERE con.contype = 'f'
        AND n.nspname = $1
        AND c.relname = $2
      `,
      [schema, table],
    ),
    pool.query<{
      name: string;
      is_unique: boolean;
      is_primary: boolean;
      definition: string;
      size_bytes: string | null;
      columns: string[] | null;
    }>(
      `
      SELECT
        i.relname AS name,
        ix.indisunique AS is_unique,
        ix.indisprimary AS is_primary,
        pg_get_indexdef(ix.indexrelid) AS definition,
        pg_relation_size(i.oid)::bigint AS size_bytes,
        ARRAY(
          SELECT a.attname
          FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
          WHERE k.attnum > 0
          ORDER BY k.ord
        ) AS columns
      FROM pg_index ix
      JOIN pg_class t ON t.oid = ix.indrelid
      JOIN pg_class i ON i.oid = ix.indexrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1 AND t.relname = $2
      ORDER BY ix.indisprimary DESC, i.relname ASC
      `,
      [schema, table],
    ),
    pool.query<{
      estimated_rows: string | null;
      size_bytes: string | null;
    }>(
      `
      SELECT
        GREATEST(c.reltuples::bigint, 0) AS estimated_rows,
        CASE
          WHEN c.relkind IN ('r', 'p', 'm') THEN pg_total_relation_size(c.oid)::bigint
          ELSE NULL
        END AS size_bytes
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relname = $2
      LIMIT 1
      `,
      [schema, table],
    ),
  ]);

  if (columnsRes.rows.length === 0 && statsRes.rows.length === 0) {
    throw new ApiError(
      404,
      'TABLE_NOT_FOUND',
      `Table "${schema}"."${table}" was not found`,
    );
  }

  const pkList = pkRes.rows.map((r) => r.column_name);
  const pkSet = new Set(pkList);
  const fkMap = new Map<
    string,
    { schema: string; table: string; column: string }
  >();
  for (const fk of fkRes.rows) {
    fkMap.set(fk.column_name, {
      schema: fk.target_schema,
      table: fk.target_table,
      column: fk.target_column,
    });
  }

  const columns: ColumnInfo[] = columnsRes.rows.map((row) => {
    let displayType = row.data_type;
    if (row.data_type === 'character varying' && row.character_maximum_length) {
      displayType = `varchar(${row.character_maximum_length})`;
    } else if (row.data_type === 'numeric' && row.numeric_precision) {
      displayType = row.numeric_scale
        ? `numeric(${row.numeric_precision},${row.numeric_scale})`
        : `numeric(${row.numeric_precision})`;
    } else if (row.data_type === 'USER-DEFINED') {
      displayType = row.udt_name;
    } else if (row.data_type === 'ARRAY') {
      displayType = `${row.udt_name.replace(/^_/, '')}[]`;
    }

    const fkTarget = fkMap.get(row.column_name);
    return {
      name: row.column_name,
      dataType: displayType,
      udtName: row.udt_name,
      nullable: row.is_nullable === 'YES',
      defaultValue: row.column_default,
      isPrimaryKey: pkSet.has(row.column_name),
      isForeignKey: Boolean(fkTarget),
      ...(fkTarget ? { foreignTarget: fkTarget } : {}),
      ordinalPosition: Number(row.ordinal_position),
    };
  });

  const indexes: IndexInfo[] = indexesRes.rows.map((row) => ({
    name: row.name,
    columns: Array.isArray(row.columns) ? row.columns : [],
    unique: Boolean(row.is_unique),
    primary: Boolean(row.is_primary),
    definition: row.definition,
    sizeBytes: row.size_bytes !== null ? Number(row.size_bytes) : undefined,
  }));

  const statsRow = statsRes.rows[0];
  const estimatedRows =
    statsRow?.estimated_rows !== null && statsRow?.estimated_rows !== undefined
      ? Number(statsRow.estimated_rows)
      : undefined;
  const sizeBytes =
    statsRow?.size_bytes !== null && statsRow?.size_bytes !== undefined
      ? Number(statsRow.size_bytes)
      : undefined;

  const ddl = buildCreateTableDdl(schema, table, columns, pkList, indexes);

  return {
    schema,
    table,
    columns,
    indexes,
    primaryKey: pkList,
    estimatedRows,
    sizeBytes,
    ddl,
  };
}

export async function browsePostgresTable(
  config: ConnectionConfig,
  req: BrowsePostgresRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<BrowsePostgresResponse> {
  const startedAt = Date.now();
  const page = req.page ?? 1;
  const pageSize = req.pageSize ?? 50;

  const detail = await getPostgresTableDetail(
    config,
    req.database,
    req.schema,
    req.table,
    poolManager,
  );

  const compiled = compilePostgresBrowseQuery({
    schema: req.schema,
    table: req.table,
    columns: detail.columns,
    filters: req.filters,
    search: req.search,
    sort: req.sort,
    page,
    pageSize,
  });

  const pool = poolManager.getPostgresPool(config, req.database);
  const [countRes, rowsRes] = await Promise.all([
    pool.query<{ total: string }>(compiled.countSql, compiled.countParams),
    pool.query<Record<string, unknown>>(compiled.selectSql, compiled.selectParams),
  ]);

  return {
    columns: detail.columns,
    primaryKey: detail.primaryKey,
    rows: rowsRes.rows.map(serializePgRow),
    totalCount: Number(countRes.rows[0]?.total ?? 0),
    page,
    pageSize,
    executionMs: Date.now() - startedAt,
    generatedSql: compiled.generatedSql,
  };
}

export async function insertPostgresRow(
  config: ConnectionConfig,
  req: PostgresInsertRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MutationResult> {
  if (config.readOnly) {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Cannot insert rows on a read-only connection',
    );
  }

  const startedAt = Date.now();
  const detail = await getPostgresTableDetail(
    config,
    req.database,
    req.schema,
    req.table,
    poolManager,
  );
  const validCols = new Set(detail.columns.map((c) => c.name));
  const entries = Object.entries(req.record).filter(([, v]) => v !== undefined);

  for (const [col] of entries) {
    if (!validCols.has(col)) {
      throw new ApiError(400, 'INVALID_COLUMN', `Unknown column "${col}"`);
    }
  }

  const qualified = `${quoteIdent(req.schema)}.${quoteIdent(req.table)}`;
  const pool = poolManager.getPostgresPool(config, req.database);

  let sql: string;
  let values: unknown[] = [];

  if (entries.length === 0) {
    sql = `INSERT INTO ${qualified} DEFAULT VALUES RETURNING *`;
  } else {
    const colList = entries.map(([k]) => quoteIdent(k)).join(', ');
    const placeholders = entries.map((_, i) => `$${i + 1}`).join(', ');
    values = entries.map(([, v]) => v);
    sql = `INSERT INTO ${qualified} (${colList}) VALUES (${placeholders}) RETURNING *`;
  }

  const res = await pool.query<Record<string, unknown>>(sql, values);
  return {
    ok: true,
    affectedCount: res.rowCount ?? res.rows.length,
    record: res.rows[0] ? serializePgRow(res.rows[0]) : undefined,
    executionMs: Date.now() - startedAt,
  };
}

export async function updatePostgresRow(
  config: ConnectionConfig,
  req: PostgresUpdateRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MutationResult> {
  if (config.readOnly) {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Cannot update rows on a read-only connection',
    );
  }

  const startedAt = Date.now();
  const detail = await getPostgresTableDetail(
    config,
    req.database,
    req.schema,
    req.table,
    poolManager,
  );
  const validCols = new Set(detail.columns.map((c) => c.name));

  const changeEntries = Object.entries(req.changes).filter(
    ([, v]) => v !== undefined,
  );
  const pkEntries = Object.entries(req.primaryKeyValues);

  if (changeEntries.length === 0) {
    throw new ApiError(400, 'EMPTY_UPDATE', 'No column changes provided');
  }
  if (pkEntries.length === 0) {
    throw new ApiError(
      400,
      'MISSING_PRIMARY_KEY',
      'Primary key values are required to update a row',
    );
  }

  for (const [col] of [...changeEntries, ...pkEntries]) {
    if (!validCols.has(col)) {
      throw new ApiError(400, 'INVALID_COLUMN', `Unknown column "${col}"`);
    }
  }

  const values: unknown[] = [];
  const setClauses = changeEntries.map(([col, val]) => {
    values.push(val);
    return `${quoteIdent(col)} = $${values.length}`;
  });

  const whereClauses = pkEntries.map(([col, val]) => {
    if (val === null) {
      return `${quoteIdent(col)} IS NULL`;
    }
    values.push(val);
    return `${quoteIdent(col)} = $${values.length}`;
  });

  const qualified = `${quoteIdent(req.schema)}.${quoteIdent(req.table)}`;
  const sql = `UPDATE ${qualified} SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')} RETURNING *`;

  const pool = poolManager.getPostgresPool(config, req.database);
  const res = await pool.query<Record<string, unknown>>(sql, values);

  return {
    ok: true,
    affectedCount: res.rowCount ?? res.rows.length,
    record: res.rows[0] ? serializePgRow(res.rows[0]) : undefined,
    executionMs: Date.now() - startedAt,
  };
}

export async function deletePostgresRows(
  config: ConnectionConfig,
  req: PostgresDeleteRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MutationResult> {
  if (config.readOnly) {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Cannot delete rows on a read-only connection',
    );
  }

  const startedAt = Date.now();
  const detail = await getPostgresTableDetail(
    config,
    req.database,
    req.schema,
    req.table,
    poolManager,
  );
  const validCols = new Set(detail.columns.map((c) => c.name));

  for (const row of req.primaryKeyRows) {
    const keys = Object.keys(row);
    if (keys.length === 0) {
      throw new ApiError(
        400,
        'MISSING_PRIMARY_KEY',
        'Each row to delete must specify primary key values',
      );
    }
    for (const col of keys) {
      if (!validCols.has(col)) {
        throw new ApiError(400, 'INVALID_COLUMN', `Unknown column "${col}"`);
      }
    }
  }

  const qualified = `${quoteIdent(req.schema)}.${quoteIdent(req.table)}`;
  const pool = poolManager.getPostgresPool(config, req.database);
  const client = await pool.connect();

  let totalDeleted = 0;
  try {
    await client.query('BEGIN');
    for (const pkRow of req.primaryKeyRows) {
      const values: unknown[] = [];
      const whereParts = Object.entries(pkRow).map(([col, val]) => {
        if (val === null) {
          return `${quoteIdent(col)} IS NULL`;
        }
        values.push(val);
        return `${quoteIdent(col)} = $${values.length}`;
      });

      const res = await client.query(
        `DELETE FROM ${qualified} WHERE ${whereParts.join(' AND ')}`,
        values,
      );
      totalDeleted += res.rowCount ?? 0;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return {
    ok: true,
    affectedCount: totalDeleted,
    executionMs: Date.now() - startedAt,
  };
}

export async function executePostgresQuery(
  config: ConnectionConfig,
  req: SqlQueryRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<SqlQueryResponse> {
  const safety = analyzeSqlSafety(req.sql);

  if (config.readOnly && safety.level !== 'safe') {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Write or destructive SQL queries are disabled on read-only connections',
    );
  }

  if (safety.level === 'destructive' && !req.confirmDestructive) {
    return {
      columns: [],
      rows: [],
      rowCount: 0,
      executionMs: 0,
      truncated: false,
      requiresConfirmation: true,
      warning: safety.reason,
    };
  }

  const pool = poolManager.getPostgresPool(config, req.database);
  const startedAt = Date.now();
  const limit = req.limit ?? 500;

  if (req.explain) {
    const cleanSql = req.sql.trim().replace(/;+\s*$/, '');
    const explainRes = await pool.query<Record<string, unknown>>(
      `EXPLAIN (FORMAT JSON) ${cleanSql}`,
    );
    const executionMs = Date.now() - startedAt;
    const plan = explainRes.rows[0]?.['QUERY PLAN'] ?? explainRes.rows;

    return {
      columns: [{ name: 'QUERY PLAN', dataType: 'json' }],
      rows: explainRes.rows.map(serializePgRow),
      rowCount: explainRes.rows.length,
      executionMs,
      command: 'EXPLAIN',
      truncated: false,
      explainPlan: plan,
    };
  }

  const rawResult = await pool.query<Record<string, unknown>>(req.sql);
  const executionMs = Date.now() - startedAt;

  // `pg` returns an array of QueryResult if multiple statements were executed
  const results = (
    Array.isArray(rawResult) ? rawResult : [rawResult]
  ) as pg.QueryResult<Record<string, unknown>>[];
  const primaryResult =
    [...results].reverse().find((r) => r.fields && r.fields.length > 0) ??
    results[results.length - 1];

  const columns: SqlResultColumn[] = (primaryResult.fields ?? []).map((f) => ({
    name: f.name,
    dataType: PG_OID_TYPE_MAP[f.dataTypeID] ?? `oid:${f.dataTypeID}`,
  }));

  const allRows = primaryResult.rows ?? [];
  const truncated = allRows.length > limit;
  const rows = (truncated ? allRows.slice(0, limit) : allRows).map(
    serializePgRow,
  );

  return {
    columns,
    rows,
    rowCount: rows.length,
    affectedRows:
      typeof primaryResult.rowCount === 'number'
        ? primaryResult.rowCount
        : undefined,
    executionMs,
    command: primaryResult.command,
    truncated,
  };
}
