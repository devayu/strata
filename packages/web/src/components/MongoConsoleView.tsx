import { useEffect, useMemo, useState } from 'react';
import {
  exportToCsv,
  exportToJson,
  flattenDocumentForTable,
  type MongoCollectionInfo,
  type MongoFieldSchema,
  type MongoOperation,
  type MongoQueryRequest,
  type MongoQueryResponse,
  type SafeConnection,
} from '@strata/shared';
import {
  AlertCircle,
  AlertTriangle,
  Bookmark,
  Braces,
  Code2,
  Download,
  ListTree,
  Loader2,
  Play,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import { downloadTextFile, formatNumber } from '../lib/format';
import {
  extractMongoshSnippet,
  parseRelaxedMongoInput,
} from '../lib/mongoCompletion';
import type { ThemeMode } from '../types/workspace';
import { CodeEditor } from './CodeEditor';
import { DataCell } from './DataCell';
import { JsonTreeView } from './JsonTreeView';

interface MongoConsoleViewProps {
  connection: SafeConnection;
  database: string;
  collections: MongoCollectionInfo[];
  initialCollection?: string;
  initialOperation?: MongoOperation;
  initialBody?: string;
  theme: ThemeMode;
  onToast: (kind: 'info' | 'success' | 'error', message: string) => void;
  onQuerySaved: () => void;
}

const OPERATIONS: Array<{ value: MongoOperation; label: string; hint: string }> =
  [
    { value: 'find', label: 'find', hint: 'Filter JSON { ... }' },
    {
      value: 'aggregate',
      label: 'aggregate',
      hint: 'Pipeline Array [ { "$match": {} } ]',
    },
    { value: 'count', label: 'count', hint: 'Filter JSON { ... }' },
    {
      value: 'distinct',
      label: 'distinct',
      hint: 'Filter JSON { ... } + field name',
    },
    { value: 'insertOne', label: 'insertOne', hint: 'Document JSON { ... }' },
    {
      value: 'updateMany',
      label: 'updateMany',
      hint: 'Filter JSON + Update JSON',
    },
    { value: 'deleteMany', label: 'deleteMany', hint: 'Filter JSON { ... }' },
  ];

const DEFAULT_BODIES: Record<MongoOperation, string> = {
  find: '{\n  \n}',
  aggregate: '[\n  { "$match": {} },\n  { "$limit": 25 }\n]',
  count: '{\n  \n}',
  distinct: '{\n  \n}',
  insertOne: '{\n  "name": "example"\n}',
  updateMany: '{\n  \n}',
  deleteMany: '{\n  \n}',
};

export function MongoConsoleView({
  connection,
  database,
  collections,
  initialCollection,
  initialOperation = 'find',
  initialBody,
  theme,
  onToast,
  onQuerySaved,
}: MongoConsoleViewProps) {
  const [collection, setCollection] = useState(
    initialCollection || collections[0]?.name || '',
  );
  const [operation, setOperation] = useState<MongoOperation>(initialOperation);
  const [bodyText, setBodyText] = useState(
    initialBody || DEFAULT_BODIES[initialOperation],
  );
  const [updateText, setUpdateText] = useState('{\n  "$set": {}\n}');
  const [distinctField, setDistinctField] = useState('_id');
  const [sortText, setSortText] = useState('');
  const [limit, setLimit] = useState(100);
  const [schemaFields, setSchemaFields] = useState<MongoFieldSchema[]>([]);
  const [loadingSchema, setLoadingSchema] = useState(false);

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<MongoQueryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultView, setResultView] = useState<'table' | 'tree' | 'json'>(
    'table',
  );

  const [saveBarOpen, setSaveBarOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveTags, setSaveTags] = useState('');
  const [savingQuery, setSavingQuery] = useState(false);

  // Auto-sample collection schema for live field + sample-value autocomplete
  useEffect(() => {
    if (!collection.trim()) {
      setSchemaFields([]);
      return;
    }
    let cancelled = false;
    setLoadingSchema(true);
    api
      .analyzeMongoSchema(connection.id, database, collection.trim(), 40)
      .then((res) => {
        if (!cancelled) setSchemaFields(res.fields);
      })
      .catch(() => {
        if (!cancelled) setSchemaFields([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSchema(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connection.id, database, collection]);

  const currentOpMeta = OPERATIONS.find((o) => o.value === operation);

  const handleOpChange = (nextOp: MongoOperation) => {
    setOperation(nextOp);
    setBodyText(DEFAULT_BODIES[nextOp]);
    setError(null);
  };

  const handleInsertField = (field: MongoFieldSchema) => {
    if (operation === 'distinct') {
      setDistinctField(field.path);
      return;
    }
    const sample = field.sampleValues.find(
      (v) => v !== undefined && typeof v !== 'object',
    );
    const valLiteral =
      sample !== undefined
        ? typeof sample === 'string'
          ? JSON.stringify(sample)
          : String(sample)
        : '""';

    if (operation === 'aggregate') {
      setBodyText(
        `[\n  { "$match": { "${field.path}": ${valLiteral} } },\n  { "$limit": 25 }\n]`,
      );
      return;
    }

    // Merge cleanly into current filter object when possible
    try {
      const current = parseRelaxedMongoInput(bodyText, false);
      if (current && typeof current === 'object' && !Array.isArray(current)) {
        const nextObj = {
          ...(current as Record<string, unknown>),
          [field.path]: sample !== undefined ? sample : '',
        };
        setBodyText(JSON.stringify(nextObj, null, 2));
        setError(null);
        return;
      }
    } catch {
      // fall through
    }
    setBodyText(`{\n  "${field.path}": ${valLiteral}\n}`);
    setError(null);
  };

  const handleFormat = () => {
    try {
      const parsed = parseRelaxedMongoInput(bodyText, operation === 'aggregate');
      setBodyText(JSON.stringify(parsed, null, 2));
      setError(null);
    } catch (err) {
      setError(
        `Could not format: ${err instanceof Error ? err.message : 'invalid syntax'}`,
      );
    }
  };

  const execute = async (confirmDestructive = false) => {
    let targetCollection = collection.trim();
    let targetOp = operation;
    let payloadSource = bodyText;

    // Support pasting full mongosh commands like `db.users.find({ role: "admin" })`
    const shellCmd = extractMongoshSnippet(bodyText);
    if (shellCmd) {
      if (shellCmd.collection) {
        targetCollection = shellCmd.collection;
        setCollection(shellCmd.collection);
      }
      if (shellCmd.operation) {
        targetOp = shellCmd.operation;
        setOperation(shellCmd.operation);
      }
      payloadSource = shellCmd.payloadText;
      setBodyText(shellCmd.payloadText);
    }

    if (!targetCollection) {
      setError('Select or enter a collection name.');
      return;
    }

    setError(null);
    let parsedPrimary: unknown;
    try {
      // Empty editor cleanly defaults to {} (or [] for aggregate) — never crashes!
      parsedPrimary = parseRelaxedMongoInput(
        payloadSource,
        targetOp === 'aggregate',
      );
    } catch (err) {
      setError(
        `Invalid query syntax: ${err instanceof Error ? err.message : 'parse error'}. Tip: use { field: "value" } or leave empty for all documents.`,
      );
      return;
    }

    const req: MongoQueryRequest = {
      database,
      collection: targetCollection,
      operation: targetOp,
      limit,
      confirmDestructive,
    };

    if (targetOp === 'aggregate') {
      if (!Array.isArray(parsedPrimary)) {
        setError('Aggregation pipeline must be an array, e.g. [ { "$match": {} } ]');
        return;
      }
      req.pipeline = parsedPrimary as Record<string, unknown>[];
    } else if (targetOp === 'insertOne') {
      if (
        !parsedPrimary ||
        typeof parsedPrimary !== 'object' ||
        Array.isArray(parsedPrimary)
      ) {
        setError('Document to insert must be an object { ... }');
        return;
      }
      req.document = parsedPrimary as Record<string, unknown>;
    } else {
      if (
        !parsedPrimary ||
        typeof parsedPrimary !== 'object' ||
        Array.isArray(parsedPrimary)
      ) {
        setError('Filter must be an object, e.g. { "status": "active" } or empty for all.');
        return;
      }
      req.filter = parsedPrimary as Record<string, unknown>;
      if (targetOp === 'find' && sortText.trim()) {
        try {
          const parsedSort = parseRelaxedMongoInput(sortText, false);
          if (parsedSort && typeof parsedSort === 'object' && !Array.isArray(parsedSort)) {
            req.sort = parsedSort as Record<string, number>;
          }
        } catch (err) {
          setError(
            `Invalid sort syntax: ${err instanceof Error ? err.message : 'expected { "_id": -1 }'}`,
          );
          return;
        }
      }
      if (targetOp === 'distinct') {
        if (!distinctField.trim()) {
          setError('Specify a field name for distinct().');
          return;
        }
        req.field = distinctField.trim();
      }
      if (targetOp === 'updateMany') {
        try {
          const parsedUpdate = parseRelaxedMongoInput(updateText, false);
          if (
            !parsedUpdate ||
            typeof parsedUpdate !== 'object' ||
            Array.isArray(parsedUpdate)
          ) {
            setError(
              'Update expression must be an object, e.g. { "$set": { "active": true } }',
            );
            return;
          }
          req.update = parsedUpdate as Record<string, unknown>;
        } catch (err) {
          setError(
            `Invalid update syntax: ${err instanceof Error ? err.message : 'parse error'}`,
          );
          return;
        }
      }
    }

    setRunning(true);
    try {
      const res = await api.runMongoQuery(connection.id, req);
      setResult(res);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const handleSaveQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveName.trim()) return;
    setSavingQuery(true);
    try {
      await api.createSavedQuery({
        name: saveName.trim(),
        engine: 'mongodb',
        connectionId: connection.id,
        database,
        collection: collection.trim() || undefined,
        query: bodyText,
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

  const flattened = useMemo(() => {
    const docs = result?.documents ?? [];
    const rows = docs.map((d) => flattenDocumentForTable(d, 2));
    const colSet = new Set<string>();
    for (const r of rows) {
      for (const k of Object.keys(r)) colSet.add(k);
    }
    return { rows, cols: Array.from(colSet) };
  }, [result]);

  const handleExport = (format: 'csv' | 'json') => {
    const docs = result?.documents ?? [];
    if (docs.length === 0) return;
    if (format === 'csv') {
      downloadTextFile(
        `${collection || 'mongo'}_result.csv`,
        exportToCsv(flattened.rows, flattened.cols),
        'text/csv;charset=utf-8',
      );
    } else {
      downloadTextFile(
        `${collection || 'mongo'}_result.json`,
        exportToJson(docs, true),
        'application/json',
      );
    }
    onToast(
      'info',
      `Exported ${docs.length} documents as ${format.toUpperCase()}`,
    );
  };

  const hasDocs = Boolean(
    result && !result.requiresConfirmation && result.documents.length > 0,
  );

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

          <div className="flex items-center gap-1 min-w-0">
            <select
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
              aria-label="Target collection"
              className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none max-w-[170px]"
            >
              {collections.length === 0 ? (
                <option value={collection}>
                  {collection || 'No collections'}
                </option>
              ) : (
                collections.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))
              )}
            </select>

            <span className="font-mono-tabular text-[var(--text-muted)] text-[12px] select-none">
              .
            </span>

            <select
              value={operation}
              onChange={(e) =>
                handleOpChange(e.target.value as MongoOperation)
              }
              aria-label="MongoDB operation"
              className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] font-mono-tabular text-[11.5px] font-medium text-[var(--accent)] focus:border-[var(--accent)] focus:outline-none"
            >
              {OPERATIONS.map((op) => (
                <option key={op.value} value={op.value}>
                  {op.label}()
                </option>
              ))}
            </select>
          </div>

          {operation === 'distinct' && (
            <input
              type="text"
              value={distinctField}
              onChange={(e) => setDistinctField(e.target.value)}
              placeholder="field"
              aria-label="Distinct field"
              className="h-6 w-32 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          )}

          {operation === 'find' && (
            <>
              <input
                type="text"
                value={sortText}
                onChange={(e) => setSortText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') execute(false);
                }}
                placeholder="Sort { _id: -1 }"
                aria-label="Sort expression"
                className="hidden lg:block h-6 w-36 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                aria-label="Document limit"
                className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] font-mono-tabular text-[11.5px] text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
              >
                {[25, 50, 100, 250, 500, 1000].map((l) => (
                  <option key={l} value={l}>
                    Limit {formatNumber(l)}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleFormat}
            title="Format query JSON"
            className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Code2 className="w-3 h-3" strokeWidth={1.75} />
            <span className="hidden sm:inline">Format</span>
          </button>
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

      {/* Live interactive schema fields strip (click any field to insert; powers editor autocomplete) */}
      {(schemaFields.length > 0 || loadingSchema) && (
        <div className="h-7 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center gap-1.5 overflow-x-auto shrink-0">
          <span className="inline-flex items-center gap-1 text-[10px] font-mono-tabular uppercase tracking-wider text-[var(--text-muted)] shrink-0 pr-1">
            <Sparkles className="w-2.5 h-2.5 text-[var(--accent)]" strokeWidth={1.75} />
            {loadingSchema ? 'sampling…' : 'fields'}
          </span>
          {schemaFields.slice(0, 24).map((f) => {
            const topType = f.types[0]?.type ?? 'any';
            const samples = f.sampleValues
              .slice(0, 3)
              .map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v)))
              .join(', ');
            return (
              <button
                key={f.path}
                type="button"
                onClick={() => handleInsertField(f)}
                title={`${f.path} (${topType}, ${Math.round(f.presencePercentage)}% present)${samples ? `\nSamples: ${samples}` : ''}\nClick to insert`}
                className="inline-flex items-center gap-1 h-5 px-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] font-mono-tabular text-[11px] text-[var(--text-secondary)] transition-colors shrink-0"
              >
                <span>{f.path}</span>
                <span className="text-[9.5px] text-[var(--text-muted)]">
                  {topType.slice(0, 3).toLowerCase()}
                </span>
              </button>
            );
          })}
        </div>
      )}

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
      <div
        className={`h-[36%] min-h-[150px] border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0 ${
          operation === 'updateMany'
            ? 'grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border-subtle)]'
            : 'flex flex-col'
        }`}
      >
        <div className="h-full flex flex-col min-h-0">
          <div className="h-6 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--text-muted)]">
              {operation === 'aggregate'
                ? 'Pipeline (Ctrl+Space for stages & fields)'
                : operation === 'insertOne'
                  ? 'Document (Ctrl+Space for fields)'
                  : 'Filter — leave empty for all · relaxed { key: "val" } supported'}
            </span>
            {currentOpMeta && operation !== 'updateMany' && (
              <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] truncate hidden sm:inline">
                {schemaFields.length > 0
                  ? `${schemaFields.length} fields autocompleted`
                  : currentOpMeta.hint}
              </span>
            )}
          </div>
          <CodeEditor
            value={bodyText}
            onChange={setBodyText}
            language="json"
            theme={theme}
            placeholder={
              operation === 'aggregate'
                ? '[ { "$match": {} }, { "$limit": 25 } ]'
                : '{ }  — type a field name or $ for autocomplete, or press ⌘↵ to fetch all'
            }
            mongoFields={schemaFields}
            mongoMode={
              operation === 'aggregate'
                ? 'aggregate'
                : operation === 'insertOne'
                  ? 'document'
                  : 'filter'
            }
            minHeight="96px"
            borderless
            onRun={() => execute(false)}
            className="flex-1"
          />
        </div>

        {operation === 'updateMany' && (
          <div className="h-full flex flex-col min-h-0">
            <div className="h-6 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 flex items-center justify-between shrink-0">
              <span className="text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--text-muted)]">
                Update Expression JSON
              </span>
              <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                {'{ "$set": ... }'}
              </span>
            </div>
            <CodeEditor
              value={updateText}
              onChange={setUpdateText}
              language="json"
              theme={theme}
              minHeight="96px"
              borderless
              onRun={() => execute(false)}
              className="flex-1"
            />
          </div>
        )}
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
              Destructive operation:
            </span>
            <span className="text-[var(--text-primary)] truncate">
              {result.warning ||
                'This operation may permanently modify or delete documents.'}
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
            Press ⌘↵ to run MongoDB operation
          </div>
        ) : result.documents.length === 0 ? (
          <div className="h-full flex items-center justify-center p-6 text-center text-[12px] text-[var(--text-muted)] font-mono-tabular">
            Completed in {result.executionMs} ms
            {result.totalCount !== undefined
              ? ` · count ${formatNumber(result.totalCount)}`
              : ''}
            {result.affectedCount !== undefined
              ? ` · affected ${formatNumber(result.affectedCount)}`
              : ''}
            {' — no documents returned'}
          </div>
        ) : resultView === 'table' ? (
          <table className="w-full strata-grid text-left">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="w-10 px-2.5 py-1.5 font-mono-tabular text-[10.5px] font-normal text-[var(--text-muted)] text-right select-none">
                  #
                </th>
                {flattened.cols.map((col) => (
                  <th
                    key={col}
                    className="px-3 py-1.5 font-mono-tabular text-[11.5px] font-medium text-[var(--text-primary)] whitespace-nowrap"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {flattened.rows.map((row, idx) => (
                <tr
                  key={idx}
                  className="hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <td className="px-2.5 py-1 font-mono-tabular text-[11px] text-[var(--text-muted)] text-right select-none bg-[var(--bg-surface)]/50">
                    {idx + 1}
                  </td>
                  {flattened.cols.map((col) => (
                    <td
                      key={col}
                      className="px-3 py-1 whitespace-nowrap max-w-[360px]"
                    >
                      <DataCell value={row[col]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : resultView === 'tree' ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {result.documents.map((doc, idx) => (
              <div key={idx} className="flex items-start gap-3 px-3.5 py-2.5">
                <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] pt-0.5 select-none w-6 text-right shrink-0">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <div className="min-w-0 flex-1">
                  <JsonTreeView data={doc} defaultExpandedDepth={2} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <pre className="p-3.5 font-mono-tabular text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
            {JSON.stringify(result.documents, null, 2)}
          </pre>
        )}
      </div>

      {/* Crisp 28px Bottom Status Bar */}
      <div className="h-7 flex items-center justify-between gap-3 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 text-[11px]">
        <div className="font-mono-tabular text-[var(--text-secondary)] flex items-center gap-2 min-w-0 truncate">
          {result && !result.requiresConfirmation ? (
            <>
              <span className="text-[var(--text-primary)] font-medium">
                {result.totalCount !== undefined
                  ? `${formatNumber(result.totalCount)} matched`
                  : `${formatNumber(result.documents.length)} ${
                      result.documents.length === 1 ? 'doc' : 'docs'
                    }`}
              </span>
              {result.affectedCount !== undefined && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span>{formatNumber(result.affectedCount)} affected</span>
                </>
              )}
              <span className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-muted)]">
                {result.executionMs} ms
              </span>
            </>
          ) : (
            <span className="text-[var(--text-muted)]">Ready</span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setResultView('table')}
              className={`inline-flex items-center gap-1 px-1.5 py-0 rounded-sm font-medium transition-colors ${
                resultView === 'table'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Table2 className="w-3 h-3" strokeWidth={1.75} />
              Table
            </button>
            <button
              type="button"
              onClick={() => setResultView('tree')}
              className={`inline-flex items-center gap-1 px-1.5 py-0 rounded-sm font-medium transition-colors ${
                resultView === 'tree'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ListTree className="w-3 h-3" strokeWidth={1.75} />
              Tree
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
              disabled={!hasDocs}
              className="inline-flex items-center gap-1 h-5 px-1.5 rounded text-[10.5px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
            >
              <Download className="w-2.5 h-2.5" strokeWidth={1.75} />
              CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              disabled={!hasDocs}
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
