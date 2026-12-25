import { useEffect, useMemo, useState } from 'react';
import {
  flattenDocumentForTable,
  type AggregationOperator,
  type MongoCollectionInfo,
  type MongoFieldSchema,
  type MongoQueryResponse,
} from '@strata/shared';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Braces,
  Check,
  Code2,
  Copy,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import { makeId } from '../lib/format';
import { parseRelaxedMongoInput } from '../lib/mongoCompletion';
import type { ThemeMode } from '../types/workspace';
import { CodeEditor } from './CodeEditor';
import { DataCell } from './DataCell';

interface AggregationBuilderProps {
  connectionId: string;
  database: string;
  collection: string;
  collections?: MongoCollectionInfo[];
  schemaFields?: MongoFieldSchema[];
  theme: ThemeMode;
  onToast: (kind: 'info' | 'success' | 'error', message: string) => void;
}

type MatchOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'in' | 'exists';
type GroupAggOp = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'push' | 'addToSet';

interface MatchCondition {
  id: string;
  field: string;
  op: MatchOp;
  value: string;
}

interface GroupMetric {
  id: string;
  alias: string;
  op: GroupAggOp;
  field: string;
}

interface SortRow {
  id: string;
  field: string;
  dir: 1 | -1;
}

interface VisualStage {
  id: string;
  operator: AggregationOperator;
  enabled: boolean;
  mode: 'visual' | 'json';
  rawJson: string;
  // Structured visual state per operator
  matchRules: MatchCondition[];
  groupBy: string; // '' means null (all docs)
  groupMetrics: GroupMetric[];
  sortRows: SortRow[];
  projectFields: string[];
  limitValue: number;
  skipValue: number;
  unwindField: string;
  unwindPreserveEmpty: boolean;
  lookupFrom: string;
  lookupLocalField: string;
  lookupForeignField: string;
  lookupAs: string;
  countAlias: string;
}

const OPERATORS: Array<{ op: AggregationOperator; label: string; desc: string }> = [
  { op: '$match', label: 'Filter', desc: '$match' },
  { op: '$group', label: 'Group', desc: '$group' },
  { op: '$sort', label: 'Sort', desc: '$sort' },
  { op: '$project', label: 'Pick Fields', desc: '$project' },
  { op: '$lookup', label: 'Join', desc: '$lookup' },
  { op: '$limit', label: 'Limit', desc: '$limit' },
  { op: '$skip', label: 'Skip', desc: '$skip' },
  { op: '$unwind', label: 'Unwind Array', desc: '$unwind' },
  { op: '$count', label: 'Count', desc: '$count' },
  { op: '$addFields', label: 'Compute', desc: '$addFields' },
];

function coerceLiteral(raw: string): unknown {
  const t = raw.trim();
  if (t === '') return '';
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  if (/^[0-9a-fA-F]{24}$/.test(t)) return { $oid: t };
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

function compileVisualStageBody(stage: VisualStage): unknown {
  switch (stage.operator) {
    case '$match': {
      const obj: Record<string, unknown> = {};
      for (const r of stage.matchRules) {
        const f = r.field.trim();
        if (!f) continue;
        if (r.op === 'exists') {
          obj[f] = { $exists: r.value.trim().toLowerCase() !== 'false' };
        } else if (r.op === 'eq') {
          obj[f] = coerceLiteral(r.value);
        } else if (r.op === 'neq') {
          obj[f] = { $ne: coerceLiteral(r.value) };
        } else if (r.op === 'contains') {
          obj[f] = { $regex: r.value, $options: 'i' };
        } else if (r.op === 'in') {
          const items = r.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map(coerceLiteral);
          obj[f] = { $in: items };
        } else {
          obj[f] = { [`$${r.op}`]: coerceLiteral(r.value) };
        }
      }
      return obj;
    }
    case '$group': {
      const obj: Record<string, unknown> = {
        _id: stage.groupBy.trim() ? `$${stage.groupBy.trim()}` : null,
      };
      for (const m of stage.groupMetrics) {
        const alias = m.alias.trim() || 'value';
        if (m.op === 'count') {
          obj[alias] = { $sum: 1 };
        } else {
          const f = m.field.trim();
          obj[alias] = { [`$${m.op}`]: f ? `$${f}` : 1 };
        }
      }
      return obj;
    }
    case '$sort': {
      const obj: Record<string, number> = {};
      for (const s of stage.sortRows) {
        if (s.field.trim()) obj[s.field.trim()] = s.dir;
      }
      return Object.keys(obj).length > 0 ? obj : { _id: -1 };
    }
    case '$project': {
      const obj: Record<string, number> = {};
      for (const f of stage.projectFields) {
        obj[f] = 1;
      }
      return Object.keys(obj).length > 0 ? obj : { _id: 1 };
    }
    case '$limit':
      return Math.max(1, Number(stage.limitValue) || 25);
    case '$skip':
      return Math.max(0, Number(stage.skipValue) || 0);
    case '$unwind': {
      const path = stage.unwindField.trim()
        ? `$${stage.unwindField.trim().replace(/^\$/, '')}`
        : '$items';
      return stage.unwindPreserveEmpty
        ? { path, preserveNullAndEmptyArrays: true }
        : path;
    }
    case '$lookup':
      return {
        from: stage.lookupFrom.trim() || 'other_collection',
        localField: stage.lookupLocalField.trim() || '_id',
        foreignField: stage.lookupForeignField.trim() || '_id',
        as: stage.lookupAs.trim() || stage.lookupFrom.trim() || 'joined',
      };
    case '$count':
      return stage.countAlias.trim() || 'total';
    case '$addFields':
    default:
      return parseRelaxedMongoInput(stage.rawJson, false);
  }
}

function makeStage(
  operator: AggregationOperator,
  fields: MongoFieldSchema[],
  collections: MongoCollectionInfo[],
  currentCollection: string,
): VisualStage {
  const defaultField =
    fields.find((f) => f.path !== '_id' && !f.path.startsWith('__'))?.path ??
    fields[0]?.path ??
    '_id';
  const refField =
    fields.find((f) => /Id$|_id$/i.test(f.path) && f.path !== '_id')?.path ??
    defaultField;
  const otherCollection =
    collections.find((c) => c.name !== currentCollection)?.name ?? '';

  const base: VisualStage = {
    id: makeId('stage'),
    operator,
    enabled: true,
    mode: operator === '$addFields' ? 'json' : 'visual',
    rawJson: '{\n  \n}',
    matchRules: [{ id: makeId('r'), field: defaultField, op: 'eq', value: '' }],
    groupBy: defaultField,
    groupMetrics: [{ id: makeId('m'), alias: 'count', op: 'count', field: '' }],
    sortRows: [{ id: makeId('s'), field: defaultField, dir: -1 }],
    projectFields: fields.slice(0, 5).map((f) => f.path),
    limitValue: 25,
    skipValue: 0,
    unwindField: defaultField,
    unwindPreserveEmpty: false,
    lookupFrom: otherCollection,
    lookupLocalField: refField,
    lookupForeignField: '_id',
    lookupAs: otherCollection || 'joined',
    countAlias: 'total',
  };
  base.rawJson = JSON.stringify(compileVisualStageBody(base), null, 2);
  return base;
}

export function AggregationBuilder({
  connectionId,
  database,
  collection,
  collections = [],
  schemaFields: externalFields,
  theme,
  onToast,
}: AggregationBuilderProps) {
  const [localFields, setLocalFields] = useState<MongoFieldSchema[]>([]);
  const fields = externalFields && externalFields.length > 0 ? externalFields : localFields;

  useEffect(() => {
    if (externalFields && externalFields.length > 0) return;
    let cancelled = false;
    api
      .analyzeMongoSchema(connectionId, database, collection, 40)
      .then((res) => {
        if (!cancelled) setLocalFields(res.fields);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [connectionId, database, collection, externalFields]);

  const [stages, setStages] = useState<VisualStage[]>(() => [
    makeStage('$group', externalFields ?? [], collections, collection),
    makeStage('$sort', externalFields ?? [], collections, collection),
  ]);

  // Once fields first load for a fresh collection, hydrate default blank field names
  useEffect(() => {
    if (fields.length === 0) return;
    const bestGroupField =
      fields.find(
        (f) =>
          f.path !== '_id' &&
          !f.path.startsWith('__') &&
          f.types.some((t) => t.type === 'String'),
      )?.path ??
      fields.find((f) => f.path !== '_id')?.path ??
      '_id';
    setStages((prev) =>
      prev.map((st) => {
        if (st.operator === '$group' && st.groupBy === '_id') {
          return { ...st, groupBy: bestGroupField };
        }
        if (st.operator === '$sort' && st.sortRows.length === 1 && st.sortRows[0].field === '_id') {
          return {
            ...st,
            sortRows: [{ ...st.sortRows[0], field: 'count', dir: -1 }],
          };
        }
        return st;
      }),
    );
  }, [fields]);

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MongoQueryResponse | null>(null);
  const [resultView, setResultView] = useState<'table' | 'json'>('table');
  const [copiedPipeline, setCopiedPipeline] = useState(false);

  const activeStageCount = stages.filter((s) => s.enabled).length;
  const fieldNames = useMemo(() => fields.map((f) => f.path), [fields]);
  const sampleMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const f of fields) {
      const vals = f.sampleValues
        .filter((v) => v !== null && v !== undefined && typeof v !== 'object')
        .map((v) => String(v));
      if (vals.length > 0) map.set(f.path, vals);
    }
    return map;
  }, [fields]);

  const addStage = (op: AggregationOperator = '$match') => {
    setStages((prev) => [
      ...prev,
      makeStage(op, fields, collections, collection),
    ]);
  };

  const updateStage = (id: string, updater: (s: VisualStage) => VisualStage) => {
    setStages((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  };

  const toggleStageMode = (stage: VisualStage) => {
    if (stage.mode === 'visual') {
      const compiled = compileVisualStageBody(stage);
      updateStage(stage.id, (s) => ({
        ...s,
        mode: 'json',
        rawJson: JSON.stringify(compiled, null, 2),
      }));
    } else {
      updateStage(stage.id, (s) => ({ ...s, mode: 'visual' }));
    }
  };

  const moveStage = (index: number, delta: -1 | 1) => {
    setStages((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeStage = (id: string) => {
    setStages((prev) => prev.filter((s) => s.id !== id));
  };

  const applyRecipe = (recipe: 'group-count' | 'filter-sort' | 'lookup-join') => {
    setError(null);
    if (recipe === 'group-count') {
      const g = makeStage('$group', fields, collections, collection);
      const s = makeStage('$sort', fields, collections, collection);
      s.sortRows = [{ id: makeId('s'), field: 'count', dir: -1 }];
      setStages([g, s]);
    } else if (recipe === 'filter-sort') {
      const m = makeStage('$match', fields, collections, collection);
      const s = makeStage('$sort', fields, collections, collection);
      const l = makeStage('$limit', fields, collections, collection);
      setStages([m, s, l]);
    } else {
      const j = makeStage('$lookup', fields, collections, collection);
      const l = makeStage('$limit', fields, collections, collection);
      setStages([j, l]);
    }
  };

  const compilePipeline = (): Record<string, unknown>[] => {
    const pipeline: Record<string, unknown>[] = [];
    for (let i = 0; i < stages.length; i += 1) {
      const stage = stages[i];
      if (!stage.enabled) continue;
      let body: unknown;
      if (stage.mode === 'json') {
        try {
          body = parseRelaxedMongoInput(stage.rawJson, false);
        } catch (err) {
          throw new Error(
            `Stage ${String(i + 1).padStart(2, '0')} (${stage.operator}) has invalid JSON: ${
              err instanceof Error ? err.message : 'parse error'
            }`,
          );
        }
      } else {
        body = compileVisualStageBody(stage);
      }
      pipeline.push({ [stage.operator]: body });
    }
    return pipeline;
  };

  const handleRun = async () => {
    setError(null);
    let pipeline: Record<string, unknown>[];
    try {
      pipeline = compilePipeline();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid pipeline');
      return;
    }

    setRunning(true);
    try {
      const res = await api.runMongoQuery(connectionId, {
        database,
        collection,
        operation: 'aggregate',
        pipeline,
      });
      setResult(res);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const handleCopyPipeline = () => {
    try {
      const pipeline = compilePipeline();
      navigator.clipboard
        .writeText(JSON.stringify(pipeline, null, 2))
        .catch(() => {});
      setCopiedPipeline(true);
      setTimeout(() => setCopiedPipeline(false), 1400);
      onToast('info', 'Copied compiled pipeline JSON');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot copy pipeline');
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

  const inputCls =
    'h-7 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none';

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-[var(--bg-canvas)]">
      {/* Left pane: Visual Pipeline Builder */}
      <div className="w-full lg:w-[48%] xl:w-[46%] border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] flex flex-col min-h-0 bg-[var(--bg-canvas)]">
        {/* Toolbar */}
        <div className="h-9 flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRun}
              disabled={running}
              className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11.5px] font-medium disabled:opacity-50 transition-colors"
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

            <span className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5" />

            <button
              type="button"
              onClick={() => addStage('$match')}
              className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <Plus className="w-3 h-3" strokeWidth={1.75} />
              Stage
            </button>

            <button
              type="button"
              onClick={handleCopyPipeline}
              className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              {copiedPipeline ? (
                <Check className="w-3 h-3 text-[var(--success)]" strokeWidth={1.75} />
              ) : (
                <Copy className="w-3 h-3" strokeWidth={1.75} />
              )}
              Copy JSON
            </button>
          </div>

          <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
            {activeStageCount}/{stages.length} active
          </span>
        </div>

        {/* Quick 1-click starter recipes */}
        <div className="h-8 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 flex items-center gap-1.5 overflow-x-auto shrink-0 text-[11px]">
          <Sparkles className="w-3 h-3 text-[var(--accent)] shrink-0" strokeWidth={1.75} />
          <span className="text-[var(--text-muted)] shrink-0">Recipes:</span>
          <button
            type="button"
            onClick={() => applyRecipe('group-count')}
            className="h-5 px-2 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
          >
            Count by field
          </button>
          <button
            type="button"
            onClick={() => applyRecipe('filter-sort')}
            className="h-5 px-2 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
          >
            Filter &amp; sort
          </button>
          <button
            type="button"
            onClick={() => applyRecipe('lookup-join')}
            className="h-5 px-2 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
          >
            Join collection
          </button>
        </div>

        {/* Visual stages list */}
        <div className="flex-1 overflow-y-auto px-3 py-3">
          {stages.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-[12px] text-[var(--text-muted)]">
                No stages yet. Pick a recipe above or add a stage.
              </p>
              <button
                type="button"
                onClick={() => addStage('$group')}
                className="inline-flex items-center gap-1 h-7 px-3 rounded border border-[var(--border-strong)] text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Plus className="w-3 h-3" /> Add Stage
              </button>
            </div>
          ) : (
            <div className="relative pl-4 space-y-2.5">
              <div
                aria-hidden="true"
                className="absolute left-[5px] top-3 bottom-3 w-px bg-[var(--border-subtle)]"
              />

              {stages.map((stage, idx) => (
                <div
                  key={stage.id}
                  className={`relative rounded-md border transition-opacity ${
                    stage.enabled
                      ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                      : 'border-[var(--border-subtle)]/60 bg-[var(--bg-canvas)] opacity-55'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`absolute -left-[14px] top-[11px] w-[7px] h-[7px] rounded-full border ${
                      stage.enabled
                        ? 'bg-[var(--accent)] border-[var(--accent)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-strong)]'
                    }`}
                  />

                  {/* Stage header */}
                  <div className="h-[32px] px-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] select-none">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <select
                        value={stage.operator}
                        onChange={(e) => {
                          const nextOp = e.target.value as AggregationOperator;
                          const fresh = makeStage(nextOp, fields, collections, collection);
                          updateStage(stage.id, (s) => ({
                            ...fresh,
                            id: s.id,
                            enabled: s.enabled,
                          }));
                        }}
                        aria-label={`Stage ${idx + 1} operator`}
                        className="h-6 px-1.5 rounded bg-transparent hover:bg-[var(--bg-hover)] text-[12px] font-medium text-[var(--text-primary)] focus:outline-none cursor-pointer"
                      >
                        {OPERATORS.map((o) => (
                          <option key={o.op} value={o.op}>
                            {o.label} ({o.desc})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {stage.operator !== '$addFields' && (
                        <button
                          type="button"
                          onClick={() => toggleStageMode(stage)}
                          title={stage.mode === 'visual' ? 'Edit raw JSON' : 'Switch to visual controls'}
                          className={`h-5 px-1.5 rounded inline-flex items-center gap-1 font-mono-tabular text-[10px] transition-colors ${
                            stage.mode === 'json'
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <Code2 className="w-3 h-3" strokeWidth={1.7} />
                          {stage.mode === 'json' ? 'JSON' : 'Visual'}
                        </button>
                      )}

                      <button
                        type="button"
                        role="switch"
                        aria-checked={stage.enabled}
                        aria-label={stage.enabled ? 'Disable stage' : 'Enable stage'}
                        onClick={() =>
                          updateStage(stage.id, (s) => ({ ...s, enabled: !s.enabled }))
                        }
                        className={`relative w-6 h-3.5 rounded-full transition-colors ${
                          stage.enabled ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                        }`}
                      >
                        <span
                          className={`block w-2.5 h-2.5 rounded-full bg-white transition-transform ${
                            stage.enabled ? 'translate-x-[12px]' : 'translate-x-[2px]'
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveStage(idx, -1)}
                        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-25"
                        title="Move up"
                      >
                        <ArrowUp className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === stages.length - 1}
                        onClick={() => moveStage(idx, 1)}
                        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-25"
                        title="Move down"
                      >
                        <ArrowDown className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeStage(stage.id)}
                        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                        title="Remove stage"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>

                  {/* Stage Body: Visual Form OR Raw JSON */}
                  {stage.mode === 'json' ? (
                    <CodeEditor
                      value={stage.rawJson}
                      onChange={(next) =>
                        updateStage(stage.id, (s) => ({ ...s, rawJson: next }))
                      }
                      language="json"
                      theme={theme}
                      mongoFields={fields}
                      mongoMode="aggregate"
                      showLineNumbers={false}
                      borderless
                      minHeight="60px"
                      maxHeight="150px"
                      onRun={handleRun}
                    />
                  ) : (
                    <div className="p-2.5 space-y-2 text-[12px]">
                      {/* $match visual */}
                      {stage.operator === '$match' && (
                        <>
                          {stage.matchRules.map((rule) => {
                            const samples = sampleMap.get(rule.field) ?? [];
                            const listId = `samples-${rule.id}`;
                            return (
                              <div key={rule.id} className="flex items-center gap-1.5">
                                <select
                                  value={rule.field}
                                  onChange={(e) =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      matchRules: s.matchRules.map((r) =>
                                        r.id === rule.id
                                          ? { ...r, field: e.target.value }
                                          : r,
                                      ),
                                    }))
                                  }
                                  className={`${inputCls} w-[34%]`}
                                >
                                  {fieldNames.length === 0 && (
                                    <option value={rule.field}>{rule.field || 'field'}</option>
                                  )}
                                  {fieldNames.map((fn) => (
                                    <option key={fn} value={fn}>
                                      {fn}
                                    </option>
                                  ))}
                                </select>

                                <select
                                  value={rule.op}
                                  onChange={(e) =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      matchRules: s.matchRules.map((r) =>
                                        r.id === rule.id
                                          ? { ...r, op: e.target.value as MatchOp }
                                          : r,
                                      ),
                                    }))
                                  }
                                  className={`${inputCls} w-[24%]`}
                                >
                                  <option value="eq">=</option>
                                  <option value="neq">!=</option>
                                  <option value="contains">contains</option>
                                  <option value="gt">&gt;</option>
                                  <option value="gte">&gt;=</option>
                                  <option value="lt">&lt;</option>
                                  <option value="lte">&lt;=</option>
                                  <option value="in">in list</option>
                                  <option value="exists">exists</option>
                                </select>

                                <input
                                  type="text"
                                  list={samples.length > 0 ? listId : undefined}
                                  value={rule.value}
                                  onChange={(e) =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      matchRules: s.matchRules.map((r) =>
                                        r.id === rule.id
                                          ? { ...r, value: e.target.value }
                                          : r,
                                      ),
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleRun();
                                  }}
                                  placeholder={
                                    rule.op === 'in'
                                      ? 'val1, val2'
                                      : rule.op === 'exists'
                                        ? 'true / false'
                                        : samples[0]
                                          ? `e.g. ${samples[0]}`
                                          : 'value…'
                                  }
                                  className={`${inputCls} flex-1 min-w-0`}
                                />
                                {samples.length > 0 && (
                                  <datalist id={listId}>
                                    {samples.map((sv) => (
                                      <option key={sv} value={sv} />
                                    ))}
                                  </datalist>
                                )}

                                {stage.matchRules.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateStage(stage.id, (s) => ({
                                        ...s,
                                        matchRules: s.matchRules.filter(
                                          (r) => r.id !== rule.id,
                                        ),
                                      }))
                                    }
                                    className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() =>
                              updateStage(stage.id, (s) => ({
                                ...s,
                                matchRules: [
                                  ...s.matchRules,
                                  {
                                    id: makeId('r'),
                                    field: fieldNames[0] ?? '_id',
                                    op: 'eq',
                                    value: '',
                                  },
                                ],
                              }))
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors"
                          >
                            <Plus className="w-3 h-3" /> Add condition
                          </button>
                        </>
                      )}

                      {/* $group visual */}
                      {stage.operator === '$group' && (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-[var(--text-muted)] w-16 shrink-0">
                              Group by
                            </span>
                            <select
                              value={stage.groupBy}
                              onChange={(e) =>
                                updateStage(stage.id, (s) => ({
                                  ...s,
                                  groupBy: e.target.value,
                                }))
                              }
                              className={`${inputCls} flex-1`}
                            >
                              <option value="">All documents (null)</option>
                              {fieldNames.map((fn) => (
                                <option key={fn} value={fn}>
                                  {fn}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1.5">
                            {stage.groupMetrics.map((m) => (
                              <div key={m.id} className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={m.alias}
                                  onChange={(e) =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      groupMetrics: s.groupMetrics.map((item) =>
                                        item.id === m.id
                                          ? { ...item, alias: e.target.value }
                                          : item,
                                      ),
                                    }))
                                  }
                                  placeholder="output"
                                  className={`${inputCls} w-24`}
                                />
                                <span className="text-[var(--text-muted)] text-[11px]">=</span>
                                <select
                                  value={m.op}
                                  onChange={(e) =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      groupMetrics: s.groupMetrics.map((item) =>
                                        item.id === m.id
                                          ? { ...item, op: e.target.value as GroupAggOp }
                                          : item,
                                      ),
                                    }))
                                  }
                                  className={`${inputCls} w-24`}
                                >
                                  <option value="count">Count</option>
                                  <option value="sum">Sum</option>
                                  <option value="avg">Average</option>
                                  <option value="min">Min</option>
                                  <option value="max">Max</option>
                                  <option value="push">List</option>
                                  <option value="addToSet">Unique</option>
                                </select>
                                {m.op !== 'count' && (
                                  <select
                                    value={m.field}
                                    onChange={(e) =>
                                      updateStage(stage.id, (s) => ({
                                        ...s,
                                        groupMetrics: s.groupMetrics.map((item) =>
                                          item.id === m.id
                                            ? { ...item, field: e.target.value }
                                            : item,
                                        ),
                                      }))
                                    }
                                    className={`${inputCls} flex-1 min-w-0`}
                                  >
                                    <option value="">pick field…</option>
                                    {fieldNames.map((fn) => (
                                      <option key={fn} value={fn}>
                                        {fn}
                                      </option>
                                    ))}
                                  </select>
                                )}
                                {stage.groupMetrics.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateStage(stage.id, (s) => ({
                                        ...s,
                                        groupMetrics: s.groupMetrics.filter(
                                          (item) => item.id !== m.id,
                                        ),
                                      }))
                                    }
                                    className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            ))}
                            <button
                              type="button"
                              onClick={() =>
                                updateStage(stage.id, (s) => ({
                                  ...s,
                                  groupMetrics: [
                                    ...s.groupMetrics,
                                    {
                                      id: makeId('m'),
                                      alias: 'total',
                                      op: 'sum',
                                      field: fieldNames[0] ?? '',
                                    },
                                  ],
                                }))
                              }
                              className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)]"
                            >
                              <Plus className="w-3 h-3" /> Add metric
                            </button>
                          </div>
                        </div>
                      )}

                      {/* $sort visual */}
                      {stage.operator === '$sort' && (
                        <div className="space-y-1.5">
                          {stage.sortRows.map((sr) => (
                            <div key={sr.id} className="flex items-center gap-1.5">
                              <input
                                type="text"
                                list={`sort-fields-${sr.id}`}
                                value={sr.field}
                                onChange={(e) =>
                                  updateStage(stage.id, (s) => ({
                                    ...s,
                                    sortRows: s.sortRows.map((item) =>
                                      item.id === sr.id
                                        ? { ...item, field: e.target.value }
                                        : item,
                                    ),
                                  }))
                                }
                                placeholder="field or alias (e.g. count)"
                                className={`${inputCls} flex-1`}
                              />
                              <datalist id={`sort-fields-${sr.id}`}>
                                <option value="count" />
                                {fieldNames.map((fn) => (
                                  <option key={fn} value={fn} />
                                ))}
                              </datalist>

                              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden text-[11px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      sortRows: s.sortRows.map((item) =>
                                        item.id === sr.id ? { ...item, dir: 1 } : item,
                                      ),
                                    }))
                                  }
                                  className={`h-7 px-2 transition-colors ${
                                    sr.dir === 1
                                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                                      : 'text-[var(--text-muted)]'
                                  }`}
                                >
                                  Asc ↑
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      sortRows: s.sortRows.map((item) =>
                                        item.id === sr.id ? { ...item, dir: -1 } : item,
                                      ),
                                    }))
                                  }
                                  className={`h-7 px-2 border-l border-[var(--border-subtle)] transition-colors ${
                                    sr.dir === -1
                                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                                      : 'text-[var(--text-muted)]'
                                  }`}
                                >
                                  Desc ↓
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* $project visual */}
                      {stage.operator === '$project' && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Click fields to include in output:
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {fieldNames.map((fn) => {
                              const picked = stage.projectFields.includes(fn);
                              return (
                                <button
                                  key={fn}
                                  type="button"
                                  onClick={() =>
                                    updateStage(stage.id, (s) => ({
                                      ...s,
                                      projectFields: picked
                                        ? s.projectFields.filter((x) => x !== fn)
                                        : [...s.projectFields, fn],
                                    }))
                                  }
                                  className={`h-6 px-2 rounded border font-mono-tabular text-[11px] transition-colors ${
                                    picked
                                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {picked ? '✓ ' : ''}
                                  {fn}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* $limit / $skip visual */}
                      {(stage.operator === '$limit' || stage.operator === '$skip') && (
                        <div className="flex items-center gap-2">
                          <span className="text-[11.5px] text-[var(--text-secondary)]">
                            {stage.operator === '$limit' ? 'Return max' : 'Skip first'}
                          </span>
                          <input
                            type="number"
                            min={stage.operator === '$limit' ? 1 : 0}
                            value={
                              stage.operator === '$limit'
                                ? stage.limitValue
                                : stage.skipValue
                            }
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              updateStage(stage.id, (s) =>
                                stage.operator === '$limit'
                                  ? { ...s, limitValue: n }
                                  : { ...s, skipValue: n },
                              );
                            }}
                            className={`${inputCls} w-20`}
                          />
                          <div className="flex items-center gap-1">
                            {[10, 25, 50, 100].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() =>
                                  updateStage(stage.id, (s) =>
                                    stage.operator === '$limit'
                                      ? { ...s, limitValue: n }
                                      : { ...s, skipValue: n },
                                  )
                                }
                                className="h-6 px-1.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] font-mono-tabular text-[10.5px] text-[var(--text-secondary)]"
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* $unwind visual */}
                      {stage.operator === '$unwind' && (
                        <div className="flex items-center gap-3">
                          <select
                            value={stage.unwindField}
                            onChange={(e) =>
                              updateStage(stage.id, (s) => ({
                                ...s,
                                unwindField: e.target.value,
                              }))
                            }
                            className={`${inputCls} flex-1`}
                          >
                            {fieldNames.map((fn) => (
                              <option key={fn} value={fn}>
                                {fn}
                              </option>
                            ))}
                          </select>
                          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={stage.unwindPreserveEmpty}
                              onChange={(e) =>
                                updateStage(stage.id, (s) => ({
                                  ...s,
                                  unwindPreserveEmpty: e.target.checked,
                                }))
                              }
                              className="accent-[var(--accent)]"
                            />
                            Keep empty
                          </label>
                        </div>
                      )}

                      {/* $lookup visual (Join collection!) */}
                      {stage.operator === '$lookup' && (
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">
                              Join collection
                            </label>
                            {collections.length > 0 ? (
                              <select
                                value={stage.lookupFrom}
                                onChange={(e) =>
                                  updateStage(stage.id, (s) => ({
                                    ...s,
                                    lookupFrom: e.target.value,
                                    lookupAs: e.target.value,
                                  }))
                                }
                                className={`${inputCls} w-full`}
                              >
                                <option value="">select collection…</option>
                                {collections.map((c) => (
                                  <option key={c.name} value={c.name}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={stage.lookupFrom}
                                onChange={(e) =>
                                  updateStage(stage.id, (s) => ({
                                    ...s,
                                    lookupFrom: e.target.value,
                                  }))
                                }
                                placeholder="users"
                                className={`${inputCls} w-full`}
                              />
                            )}
                          </div>
                          <div>
                            <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">
                              Local field
                            </label>
                            <select
                              value={stage.lookupLocalField}
                              onChange={(e) =>
                                updateStage(stage.id, (s) => ({
                                  ...s,
                                  lookupLocalField: e.target.value,
                                }))
                              }
                              className={`${inputCls} w-full`}
                            >
                              {fieldNames.map((fn) => (
                                <option key={fn} value={fn}>
                                  {fn}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">
                              Foreign field
                            </label>
                            <input
                              type="text"
                              value={stage.lookupForeignField}
                              onChange={(e) =>
                                updateStage(stage.id, (s) => ({
                                  ...s,
                                  lookupForeignField: e.target.value,
                                }))
                              }
                              placeholder="_id"
                              className={`${inputCls} w-full`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">
                              Output field name
                            </label>
                            <input
                              type="text"
                              value={stage.lookupAs}
                              onChange={(e) =>
                                updateStage(stage.id, (s) => ({
                                  ...s,
                                  lookupAs: e.target.value,
                                }))
                              }
                              placeholder="joined"
                              className={`${inputCls} w-full`}
                            />
                          </div>
                        </div>
                      )}

                      {/* $count visual */}
                      {stage.operator === '$count' && (
                        <div className="flex items-center gap-2">
                          <span className="text-[11.5px] text-[var(--text-secondary)]">
                            Count field name
                          </span>
                          <input
                            type="text"
                            value={stage.countAlias}
                            onChange={(e) =>
                              updateStage(stage.id, (s) => ({
                                ...s,
                                countAlias: e.target.value,
                              }))
                            }
                            placeholder="total"
                            className={`${inputCls} w-40`}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {/* Append stage quick buttons */}
              <div className="relative pt-1 flex flex-wrap items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="absolute -left-[13px] top-[12px] w-[5px] h-[5px] rounded-full bg-[var(--border-strong)]"
                />
                {(['$match', '$group', '$sort', '$lookup', '$limit'] as AggregationOperator[]).map(
                  (op) => (
                    <button
                      key={op}
                      type="button"
                      onClick={() => addStage(op)}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded border border-dashed border-[var(--border-strong)] hover:border-[var(--accent)] text-[11px] font-mono-tabular text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      <Plus className="w-2.5 h-2.5" strokeWidth={1.75} />
                      {op}
                    </button>
                  ),
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right pane: Live Results */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--bg-canvas)]">
        <div className="flex-1 overflow-auto min-h-0">
          {error ? (
            <div className="p-4">
              <div className="p-3 rounded-md border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] flex items-start gap-2 text-[12px]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span className="font-mono-tabular">{error}</span>
              </div>
            </div>
          ) : !result ? (
            <div className="h-full flex items-center justify-center p-6 text-center text-[12px] text-[var(--text-muted)]">
              Pick a recipe or configure stages on the left, then click Run.
            </div>
          ) : result.documents.length === 0 ? (
            <div className="h-full flex items-center justify-center p-6 text-[12px] text-[var(--text-muted)]">
              Pipeline returned 0 documents.
            </div>
          ) : resultView === 'table' ? (
            <table className="strata-grid w-full text-left">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className="w-10 px-2 py-1.5 text-right font-mono-tabular text-[10.5px] font-normal text-[var(--text-muted)] select-none">
                    #
                  </th>
                  {flattened.cols.map((col) => (
                    <th
                      key={col}
                      className="px-2.5 py-1.5 font-mono-tabular text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {flattened.rows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className="h-[30px] hover:bg-[var(--bg-hover)]/65 transition-colors"
                  >
                    <td className="px-2 py-1 text-right font-mono-tabular text-[10.5px] text-[var(--text-muted)] select-none">
                      {rIdx + 1}
                    </td>
                    {flattened.cols.map((col) => (
                      <td
                        key={col}
                        className="px-2.5 py-1 whitespace-nowrap max-w-[300px]"
                      >
                        <DataCell value={row[col]} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <pre className="p-4 font-mono-tabular text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
              {JSON.stringify(result.documents, null, 2)}
            </pre>
          )}
        </div>

        {/* 28px bottom status bar */}
        <div className="h-7 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 shrink-0 text-[11px] font-mono-tabular text-[var(--text-muted)]">
          <div className="flex items-center gap-2 min-w-0 truncate">
            {result ? (
              <>
                <span className="text-[var(--text-primary)]">
                  {result.documents.length} result{result.documents.length === 1 ? '' : 's'}
                </span>
                <span>·</span>
                <span>{result.executionMs} ms</span>
              </>
            ) : (
              <span>Pipeline output</span>
            )}
          </div>

          <div className="inline-flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden text-[11px]">
            <button
              type="button"
              onClick={() => setResultView('table')}
              className={`inline-flex items-center gap-1 h-5 px-2 transition-colors ${
                resultView === 'table'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Table2 className="w-3 h-3" strokeWidth={1.75} />
              Table
            </button>
            <button
              type="button"
              onClick={() => setResultView('json')}
              className={`inline-flex items-center gap-1 h-5 px-2 border-l border-[var(--border-subtle)] transition-colors ${
                resultView === 'json'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Braces className="w-3 h-3" strokeWidth={1.75} />
              JSON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
