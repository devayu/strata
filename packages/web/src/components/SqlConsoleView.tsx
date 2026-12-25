import { useEffect, useMemo, useState } from 'react';
import {
  exportToCsv,
  exportToJson,
  type DatabaseInfo,
  type PostgresSchemaInfo,
  type SafeConnection,
  type SqlQueryResponse,
} from '@strata/shared';
import {
  AlertCircle,
  AlertTriangle,
  Bookmark,
  Braces,
  Download,
  FileSearch,
  Loader2,
  Play,
  Table2,
  X,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import { downloadTextFile, formatNumber } from '../lib/format';
import type { ThemeMode } from '../types/workspace';
import { CodeEditor } from './CodeEditor';
import { DataCell } from './DataCell';

interface SqlConsoleViewProps {
  connection: SafeConnection;
  databases: DatabaseInfo[];
  defaultDatabase?: string;
  pgSchemas: PostgresSchemaInfo[];
  initialSql?: string;
  theme: ThemeMode;
  onToast: (kind: 'info' | 'success' | 'error', message: string) => void;
  onQuerySaved: () => void;
}

export function SqlConsoleView({
  connection,
  databases,
  defaultDatabase,
  pgSchemas,
  initialSql,
  theme,
  onToast,
  onQuerySaved,
}: SqlConsoleViewProps) {
  const [database, setDatabase] = useState(
    defaultDatabase || connection.database || databases[0]?.name || '',
  );
  const [sql, setSql] = useState(
    initialSql ||
      'SELECT table_schema, table_name\nFROM information_schema.tables\nWHERE table_schema NOT IN (\'pg_catalog\', \'information_schema\')\nLIMIT 50;',
  );
  const [limit, setLimit] = useState(500);
  const [explain, setExplain] = useState(false);

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SqlQueryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultView, setResultView] = useState<'grid' | 'json'>('grid');

  const [saveBarOpen, setSaveBarOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveTags, setSaveTags] = useState('');
  const [savingQuery, setSavingQuery] = useState(false);
  const [tableColumnsMap, setTableColumnsMap] = useState<Record<string, string[]>>({});

  // Preload real column names for tables in the active database so SQL autocomplete completes columns too
  useEffect(() => {
    const targets: Array<{ schema: string; table: string }> = [];
    for (const s of pgSchemas) {
      for (const t of s.tables) {
        targets.push({ schema: s.name, table: t.name });
        if (targets.length >= 25) break;
      }
      if (targets.length >= 25) break;
    }
    if (targets.length === 0) return;

    let cancelled = false;
    Promise.allSettled(
      targets.map((t) =>
        api
          .getPostgresTableDetail(connection.id, {
            database: database || undefined,
            schema: t.schema,
            table: t.table,
          })
          .then((detail) => ({
            schema: t.schema,
            table: t.table,
            cols: detail.columns.map((c) => c.name),
          })),
      ),
    ).then((results) => {
      if (cancelled) return;
      const next: Record<string, string[]> = {};
      for (const r of results) {
        if (r.status === 'fulfilled') {
          next[r.value.table] = r.value.cols;
          next[`${r.value.schema}.${r.value.table}`] = r.value.cols;
        }
      }
      setTableColumnsMap(next);
    });

    return () => {
      cancelled = true;
    };
  }, [connection.id, database, pgSchemas]);

  // Build schema autocomplete map (tables + real columns) for CodeMirror lang-sql
  const sqlSchema = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const schema of pgSchemas) {
      for (const table of schema.tables) {
        const cols =
          tableColumnsMap[`${schema.name}.${table.name}`] ??
          tableColumnsMap[table.name] ??
          [];
        map[table.name] = cols;
        map[`${schema.name}.${table.name}`] = cols;
      }
    }
    return map;
  }, [pgSchemas, tableColumnsMap]);

  const execute = async (confirmDestructive = false) => {
    const trimmed = sql.trim();
    if (!trimmed) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.runSqlQuery(connection.id, {
        database: database || undefined,
        sql: trimmed,
        limit,
        explain,
        confirmDestructive,
      });
      setResult(res);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const handleSaveQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveName.trim() || !sql.trim()) return;
    setSavingQuery(true);
    try {
      await api.createSavedQuery({
        name: saveName.trim(),
        engine: 'postgres',
        connectionId: connection.id,
        database: database || undefined,
        query: sql,
        tags: saveTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      onToast('success', `Saved query "${saveName.trim()}"`);
      setSaveName('');
      setSaveTags('');
      setSaveBarOpen(false);
      onQuerySaved();
    } catch (err) {
      onToast('error', extractErrorMessage(err));
    } finally {
      setSavingQuery(false);
    }
  };

  const handleExport = (format: 'csv' | 'json') => {
    if (!result || result.rows.length === 0) return;
    const cols = result.columns.map((c) => c.name);
    if (format === 'csv') {
      downloadTextFile(
        'query_result.csv',
        exportToCsv(result.rows, cols),
        'text/csv;charset=utf-8',
      );
    } else {
      downloadTextFile(
        'query_result.json',
        exportToJson(result.rows, true),
        'application/json',
      );
    }
    onToast(
      'info',
      `Exported ${result.rows.length} rows as ${format.toUpperCase()}`,
    );
  };

  const hasRows = Boolean(result && !result.requiresConfirmation && result.rows.length > 0);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[var(--bg-canvas)]">
      {/* Slim 36px Toolbar */}
      <div className="h-9 flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => execute(false)}
            disabled={running}
            className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11.5px] font-medium disabled:opacity-50 transition-colors shrink-0"
          >
            {running ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Play className="w-2.5 h-2.5 fill-current" strokeWidth={1.75} />
            )}
            Run
            <kbd className="ml-0.5 text-[10px] opacity-75 font-mono-tabular">
              ⌘↵
            </kbd>
          </button>

          <span className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          <button
            type="button"
            onClick={() => setExplain((v) => !v)}
            aria-pressed={explain}
            className={`inline-flex items-center gap-1.5 h-6 px-2 rounded border text-[11.5px] font-medium transition-colors shrink-0 ${
              explain
                ? 'border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <FileSearch className="w-3 h-3" strokeWidth={1.75} />
            Explain
          </button>

          <span className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          <select
            value={database}
            onChange={(e) => setDatabase(e.target.value)}
            aria-label="Target database"
            className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none max-w-[180px]"
          >
            {databases.length === 0 ? (
              <option value={database}>{database || 'default'}</option>
            ) : (
              databases.map((db) => (
                <option key={db.name} value={db.name}>
                  {db.name}
                </option>
              ))
            )}
          </select>

          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            aria-label="Row limit"
            className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] font-mono-tabular text-[11.5px] text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
          >
            {[100, 500, 1000, 2500, 5000].map((l) => (
              <option key={l} value={l}>
                Limit {formatNumber(l)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSaveBarOpen((o) => !o)}
            className={`inline-flex items-center gap-1.5 h-6 px-2 rounded border text-[11.5px] font-medium transition-colors ${
              saveBarOpen
                ? 'border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Bookmark className="w-3 h-3" strokeWidth={1.75} />
            Save
          </button>
        </div>
      </div>

      {/* Inline Save Query bar */}
      {saveBarOpen && (
        <form
          onSubmit={handleSaveQuery}
          className="h-9 flex items-center gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0"
        >
          <input
            type="text"
            required
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            placeholder="Query name..."
            autoFocus
            className="h-6 w-52 px-2 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <input
            type="text"
            value={saveTags}
            onChange={(e) => setSaveTags(e.target.value)}
            placeholder="Tags (comma-separated)"
            className="h-6 w-44 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={savingQuery}
            className="h-6 px-2.5 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11.5px] font-medium disabled:opacity-50 transition-colors"
          >
            {savingQuery ? 'Saving...' : 'Save Query'}
          </button>
          <button
            type="button"
            onClick={() => setSaveBarOpen(false)}
            aria-label="Cancel save"
            className="ml-auto p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </form>
      )}

      {/* Edge-to-edge Editor pane */}
      <div className="h-[38%] min-h-[150px] border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
        <CodeEditor
          value={sql}
          onChange={setSql}
          language="sql"
          theme={theme}
          sqlSchema={sqlSchema}
          placeholder="Write SQL query... Press ⌘↵ to run"
          minHeight="100%"
          borderless
          onRun={() => execute(false)}
          className="h-full"
        />
      </div>

      {/* Destructive confirmation hairline bar */}
      {result?.requiresConfirmation && (
        <div className="px-3 py-1.5 border-b border-[var(--danger)]/40 bg-[var(--danger-soft)] flex items-center justify-between gap-3 text-[12px] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle
              className="w-3.5 h-3.5 shrink-0 text-[var(--danger)]"
              strokeWidth={1.75}
            />
            <span className="font-medium text-[var(--danger)] shrink-0">
              Destructive query:
            </span>
            <span className="text-[var(--text-primary)] truncate">
              {result.warning ||
                'This statement may permanently modify or delete data.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => execute(true)}
            disabled={running}
            className="h-6 px-2.5 rounded bg-[var(--danger)] hover:opacity-90 text-white text-[11.5px] font-medium shrink-0 transition-opacity disabled:opacity-50"
          >
            Run Anyway
          </button>
        </div>
      )}

      {/* Edge-to-edge Results body */}
      <div className="flex-1 overflow-auto min-h-0 bg-[var(--bg-canvas)]">
        {error ? (
          <div className="p-3">
            <div className="px-3 py-2.5 rounded border border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)] flex items-start gap-2.5 text-[12px]">
              <AlertCircle
                className="w-3.5 h-3.5 shrink-0 mt-0.5"
                strokeWidth={1.75}
              />
              <pre className="font-mono-tabular whitespace-pre-wrap break-words flex-1 leading-relaxed">
                {error}
              </pre>
            </div>
          </div>
        ) : !result || result.requiresConfirmation ? (
          <div className="h-full flex items-center justify-center text-[12px] text-[var(--text-muted)] font-mono-tabular">
            Press ⌘↵ to run query
          </div>
        ) : result.explainPlan ? (
          <pre className="p-3.5 font-mono-tabular text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
            {typeof result.explainPlan === 'string'
              ? result.explainPlan
              : JSON.stringify(result.explainPlan, null, 2)}
          </pre>
        ) : result.rows.length === 0 ? (
          <div className="h-full flex items-center justify-center p-6 text-center text-[12px] text-[var(--text-muted)] font-mono-tabular">
            {result.command || 'OK'} · {result.affectedRows ?? 0} affected ·{' '}
            {result.executionMs} ms — no rows returned
          </div>
        ) : resultView === 'grid' ? (
          <table className="w-full strata-grid text-left">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="w-10 px-2.5 py-1.5 font-mono-tabular text-[10.5px] font-normal text-[var(--text-muted)] text-right select-none">
                  #
                </th>
                {result.columns.map((col) => (
                  <th
                    key={col.name}
                    className="px-3 py-1.5 font-mono-tabular text-[11.5px] font-medium text-[var(--text-primary)] whitespace-nowrap"
                  >
                    {col.name}
                    {col.dataType && (
                      <span className="ml-1.5 text-[10px] font-normal text-[var(--text-muted)]">
                        {col.dataType}
                      </span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, idx) => (
                <tr
                  key={idx}
                  className="hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <td className="px-2.5 py-1 font-mono-tabular text-[11px] text-[var(--text-muted)] text-right select-none bg-[var(--bg-surface)]/50">
                    {idx + 1}
                  </td>
                  {result.columns.map((col) => (
                    <td
                      key={col.name}
                      className="px-3 py-1 whitespace-nowrap max-w-[360px]"
                    >
                      <DataCell value={row[col.name]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <pre className="p-3.5 font-mono-tabular text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
            {JSON.stringify(result.rows, null, 2)}
          </pre>
        )}
      </div>

      {/* Crisp 28px Bottom Status Bar */}
      <div className="h-7 flex items-center justify-between gap-3 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 text-[11px]">
        <div className="font-mono-tabular text-[var(--text-secondary)] flex items-center gap-2 min-w-0 truncate">
          {result && !result.requiresConfirmation ? (
            <>
              <span className="text-[var(--text-primary)] font-medium">
                {formatNumber(result.rowCount)}{' '}
                {result.rowCount === 1 ? 'row' : 'rows'}
              </span>
              {result.command && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span>{result.command}</span>
                </>
              )}
              <span className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-muted)]">
                {result.executionMs} ms
              </span>
              {result.truncated && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--accent)]">
                    truncated at {formatNumber(limit)}
                  </span>
                </>
              )}
            </>
          ) : (
            <span className="text-[var(--text-muted)]">Ready</span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setResultView('grid')}
              className={`inline-flex items-center gap-1 px-1.5 py-0 rounded-sm font-medium transition-colors ${
                resultView === 'grid'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Table2 className="w-3 h-3" strokeWidth={1.75} />
              Table
            </button>
            <button
              type="button"
              onClick={() => setResultView('json')}
              className={`inline-flex items-center gap-1 px-1.5 py-0 rounded-sm font-medium transition-colors ${
                resultView === 'json'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Braces className="w-3 h-3" strokeWidth={1.75} />
              JSON
            </button>
          </div>

          <span className="h-3 w-px bg-[var(--border-subtle)]" />

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => handleExport('csv')}
              disabled={!hasRows}
              className="inline-flex items-center gap-1 h-5 px-1.5 rounded text-[10.5px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
            >
              <Download className="w-2.5 h-2.5" strokeWidth={1.75} />
              CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              disabled={!hasRows}
              className="inline-flex items-center gap-1 h-5 px-1.5 rounded text-[10.5px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
            >
              <Download className="w-2.5 h-2.5" strokeWidth={1.75} />
              JSON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
