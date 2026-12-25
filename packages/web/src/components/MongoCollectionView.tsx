import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  exportToCsv,
  exportToJson,
  extractObjectIdHex,
  flattenDocumentForTable,
  inferMongoReference,
  parseHumanFilter,
  type BrowseMongoResponse,
  type FilterGroup,
  type FilterRule,
  type FilterValueType,
  type MongoCollectionInfo,
  type MongoIndexInfo,
  type MongoSchemaAnalysis,
  type SafeConnection,
  type SortSpec,
} from '@strata/shared';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Braces,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  Filter,
  ListTree,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Table2,
  Trash2,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import {
  downloadTextFile,
  extractDocIdString,
  formatBytes,
  formatNumber,
  makeId,
} from '../lib/format';
import type { ThemeMode } from '../types/workspace';
import { AggregationBuilder } from './AggregationBuilder';
import { CellContextMenu, type CellContextMenuState } from './CellContextMenu';
import { DataCell } from './DataCell';
import { DocumentDrawer } from './DocumentDrawer';
import { JsonTreeView } from './JsonTreeView';
import { MongoRefPopover, type MongoRefPeekState } from './MongoRefPopover';
import { VisualFilterBar } from './VisualFilterBar';

interface MongoCollectionViewProps {
  connection: SafeConnection;
  database: string;
  collection: string;
  collections?: MongoCollectionInfo[];
  initialFilter?: FilterGroup;
  filterNonce?: number;
  theme: ThemeMode;
  onOpenReferencedCollection?: (targetCollection: string, oid: string) => void;
  onOpenInMongoConsole?: (collection: string, filterText: string) => void;
  onToast: (kind: 'info' | 'success' | 'error', message: string) => void;
}

const EMPTY_FILTERS: FilterGroup = { combinator: 'and', rules: [] };

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('.cm-editor'));
}

function buildMongoFilterRule(field: string, value: unknown, kind: 'eq' | 'neq'): FilterRule {
  if (value === null || value === undefined) {
    return {
      id: makeId('rule'),
      field,
      operator: kind === 'eq' ? 'isNull' : 'isNotNull',
      valueType: 'auto',
    };
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('$oid' in rec && typeof rec.$oid === 'string') {
      return {
        id: makeId('rule'),
        field,
        operator: kind,
        value: rec.$oid,
        valueType: 'objectId',
      };
    }
    if ('$date' in rec) {
      const rawDate = rec.$date;
      const dateVal =
        typeof rawDate === 'string'
          ? rawDate
          : rawDate && typeof rawDate === 'object' && '$numberLong' in rawDate
            ? new Date(Number((rawDate as Record<string, unknown>).$numberLong)).toISOString()
            : String(rawDate);
      return {
        id: makeId('rule'),
        field,
        operator: kind,
        value: dateVal,
        valueType: 'date',
      };
    }
    if ('$numberDecimal' in rec) {
      return {
        id: makeId('rule'),
        field,
        operator: kind,
        value: String(rec.$numberDecimal),
        valueType: 'number',
      };
    }
    return {
      id: makeId('rule'),
      field,
      operator: kind,
      value: JSON.stringify(value),
      valueType: 'json',
    };
  }
  let valueType: FilterValueType = 'string';
  if (typeof value === 'number') valueType = 'number';
  else if (typeof value === 'boolean') valueType = 'boolean';
  return {
    id: makeId('rule'),
    field,
    operator: kind,
    value: String(value),
    valueType,
  };
}

function formatMongoRawCopyValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return '';
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('$oid' in rec && typeof rec.$oid === 'string') return rec.$oid;
    if ('$date' in rec && typeof rec.$date === 'string') return rec.$date;
    if ('$numberDecimal' in rec) return String(rec.$numberDecimal);
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

const BSON_TYPE_TOKENS: Record<string, string> = {
  String: 'var(--text-secondary)',
  string: 'var(--text-secondary)',
  Number: 'var(--syn-number)',
  Int32: 'var(--syn-number)',
  Int64: 'var(--syn-number)',
  Double: 'var(--syn-number)',
  Decimal128: 'var(--syn-number)',
  Boolean: 'var(--syn-bool-true)',
  Date: 'var(--syn-date)',
  ObjectId: 'var(--syn-oid)',
  Array: 'var(--accent)',
  Object: 'var(--text-primary)',
  Null: 'var(--text-muted)',
  null: 'var(--text-muted)',
};

function getTypeColor(typeName: string): string {
  return BSON_TYPE_TOKENS[typeName] ?? 'var(--text-muted)';
}

export function MongoCollectionView({
  connection,
  database,
  collection,
  collections,
  initialFilter,
  filterNonce,
  theme,
  onOpenReferencedCollection,
  onOpenInMongoConsole,
  onToast,
}: MongoCollectionViewProps) {
  const [subTab, setSubTab] = useState<'documents' | 'schema' | 'aggregation' | 'indexes'>('documents');
  const [docView, setDocView] = useState<'table' | 'tree' | 'json'>('table');
  const [filterMode, setFilterMode] = useState<'visual' | 'raw'>('visual');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [filterGroup, setFilterGroup] = useState<FilterGroup>(
    () => initialFilter ?? EMPTY_FILTERS,
  );
  const [appliedFilters, setAppliedFilters] = useState<FilterGroup>(
    () => initialFilter ?? EMPTY_FILTERS,
  );
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  const [rawFilter, setRawFilter] = useState('{ }');
  const [appliedRawFilter, setAppliedRawFilter] = useState('');
  const [rawSort, setRawSort] = useState('');
  const [appliedRawSort, setAppliedRawSort] = useState('');
  const [projection, setProjection] = useState('');
  const [appliedProjection, setAppliedProjection] = useState('');
  const [sort, setSort] = useState<SortSpec[]>([]);

  const [data, setData] = useState<BrowseMongoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [schemaAnalysis, setSchemaAnalysis] = useState<MongoSchemaAnalysis | null>(null);
  const [schemaSampleSize, setSchemaSampleSize] = useState(100);
  const [loadingSchema, setLoadingSchema] = useState(false);

  const [indexes, setIndexes] = useState<MongoIndexInfo[]>([]);
  const [loadingIndexes, setLoadingIndexes] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'edit' | 'insert'>('edit');
  const [copiedCardIdx, setCopiedCardIdx] = useState<number | null>(null);
  const [cellMenu, setCellMenu] = useState<CellContextMenuState | null>(null);
  const [refPeek, setRefPeek] = useState<MongoRefPeekState | null>(null);

  const appliedNonceRef = useRef<number | undefined>(filterNonce);

  useEffect(() => {
    if (
      filterNonce !== undefined &&
      filterNonce !== appliedNonceRef.current &&
      initialFilter
    ) {
      appliedNonceRef.current = filterNonce;
      setSubTab('documents');
      setFilterMode('visual');
      setFilterGroup(initialFilter);
      setAppliedFilters(initialFilter);
      setSearch('');
      setAppliedSearch('');
      setPage(1);
      setRefPeek(null);
    }
  }, [filterNonce, initialFilter]);

  const collectionNames = useMemo(
    () => (collections ?? []).map((c) => c.name),
    [collections],
  );

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let computedSort: SortSpec[] | undefined = sort.length > 0 ? sort : undefined;
      if (filterMode === 'raw' && appliedRawSort.trim()) {
        try {
          const parsedSort = JSON.parse(appliedRawSort) as Record<string, number>;
          computedSort = Object.entries(parsedSort).map(([field, dir]) => ({
            field,
            direction: dir < 0 ? 'desc' : 'asc',
          }));
        } catch {
          throw new Error('Sort must be valid JSON, e.g. { "createdAt": -1 }');
        }
      }

      const validRules = appliedFilters.rules.filter((r) => r.field.trim() !== '');
      const res = await api.browseMongo(connection.id, {
        database,
        collection,
        page,
        pageSize,
        filters:
          filterMode === 'visual' && validRules.length > 0
            ? { combinator: appliedFilters.combinator, rules: validRules }
            : undefined,
        rawFilter:
          filterMode === 'raw' && appliedRawFilter.trim() && appliedRawFilter.trim() !== '{}'
            ? appliedRawFilter.trim()
            : undefined,
        projection:
          filterMode === 'raw' && appliedProjection.trim()
            ? appliedProjection.trim()
            : undefined,
        sort: computedSort,
        search: filterMode === 'visual' ? appliedSearch.trim() || undefined : undefined,
      });
      setData(res);
      setSelectedIds(new Set());
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [
    connection.id,
    database,
    collection,
    page,
    pageSize,
    filterMode,
    appliedFilters,
    appliedRawFilter,
    appliedRawSort,
    appliedProjection,
    sort,
    appliedSearch,
  ]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const fetchSchema = useCallback(async () => {
    setLoadingSchema(true);
    try {
      const res = await api.analyzeMongoSchema(
        connection.id,
        database,
        collection,
        schemaSampleSize,
      );
      setSchemaAnalysis(res);
    } catch (err) {
      onToast('error', extractErrorMessage(err));
    } finally {
      setLoadingSchema(false);
    }
  }, [connection.id, database, collection, schemaSampleSize, onToast]);

  useEffect(() => {
    if (subTab === 'schema') {
      fetchSchema();
    }
  }, [subTab, fetchSchema]);

  useEffect(() => {
    if (subTab !== 'indexes') return;
    let cancelled = false;
    setLoadingIndexes(true);
    api
      .listMongoIndexes(connection.id, database, collection)
      .then((res) => {
        if (!cancelled) setIndexes(res.indexes);
      })
      .catch((err) => {
        if (!cancelled) onToast('error', extractErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingIndexes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, connection.id, database, collection, onToast]);

  const documents = useMemo(() => data?.documents ?? [], [data]);
  const totalCount = data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // Keep focusedRowIndex valid when documents reload
  useEffect(() => {
    if (documents.length === 0) {
      setFocusedRowIndex(null);
      if (drawerMode === 'edit') setDrawerOpen(false);
      return;
    }
    setFocusedRowIndex((prev) => {
      if (prev === null) return null;
      return prev >= documents.length ? documents.length - 1 : prev;
    });
  }, [documents.length, drawerMode]);

  const activeInspectDoc =
    drawerMode === 'edit' && focusedRowIndex !== null
      ? documents[focusedRowIndex] ?? null
      : null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        if (subTab === 'documents') fetchDocuments();
        if (subTab === 'schema') fetchSchema();
        return;
      }

      if (subTab !== 'documents' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      if (e.key === ' ') {
        if (documents.length === 0) return;
        e.preventDefault();
        if (drawerOpen && drawerMode === 'edit') {
          setDrawerOpen(false);
        } else {
          const targetIdx = focusedRowIndex ?? 0;
          setFocusedRowIndex(targetIdx);
          setDrawerMode('edit');
          setDrawerOpen(true);
        }
        return;
      }

      if (e.key === 'ArrowDown') {
        if (documents.length === 0) return;
        e.preventDefault();
        setFocusedRowIndex((prev) =>
          prev === null ? 0 : Math.min(documents.length - 1, prev + 1),
        );
        return;
      }

      if (e.key === 'ArrowUp') {
        if (documents.length === 0) return;
        e.preventDefault();
        setFocusedRowIndex((prev) => (prev === null ? 0 : Math.max(0, prev - 1)));
        return;
      }

      if (e.key === 'Escape') {
        if (cellMenu || refPeek) return;
        if (drawerOpen) {
          e.preventDefault();
          setDrawerOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    subTab,
    fetchDocuments,
    fetchSchema,
    documents.length,
    drawerOpen,
    drawerMode,
    focusedRowIndex,
    cellMenu,
    refPeek,
  ]);

  const mergeWithManualFilters = useCallback(
    (manual: FilterGroup, parsedFilters: FilterGroup): FilterGroup => {
      if (parsedFilters.rules.length === 0) return manual;
      const combinator =
        manual.rules.length === 0 ? parsedFilters.combinator : manual.combinator;
      return {
        combinator,
        rules: [...manual.rules, ...parsedFilters.rules],
      };
    },
    [],
  );

  const handleCellFilterEquals = useCallback(
    (field: string, value: unknown) => {
      const newRule = buildMongoFilterRule(field, value, 'eq');
      const next: FilterGroup = {
        ...filterGroup,
        rules: [
          ...filterGroup.rules.filter(
            (r) => !(r.field === field && (r.operator === 'eq' || r.operator === 'isNull')),
          ),
          newRule,
        ],
      };
      const parsed = parseHumanFilter(search, data?.inferredFields ?? []);
      setFilterMode('visual');
      setFilterGroup(next);
      setAppliedFilters(mergeWithManualFilters(next, parsed.filters));
      setAppliedSearch(parsed.search);
      setPage(1);
    },
    [filterGroup, search, data?.inferredFields, mergeWithManualFilters],
  );

  const handleCellFilterNotEquals = useCallback(
    (field: string, value: unknown) => {
      const newRule = buildMongoFilterRule(field, value, 'neq');
      const next: FilterGroup = {
        ...filterGroup,
        rules: [...filterGroup.rules, newRule],
      };
      const parsed = parseHumanFilter(search, data?.inferredFields ?? []);
      setFilterMode('visual');
      setFilterGroup(next);
      setAppliedFilters(mergeWithManualFilters(next, parsed.filters));
      setAppliedSearch(parsed.search);
      setPage(1);
    },
    [filterGroup, search, data?.inferredFields, mergeWithManualFilters],
  );

  const handleCopyRaw = useCallback(
    (value: unknown) => {
      navigator.clipboard.writeText(formatMongoRawCopyValue(value)).catch(() => {});
      onToast('info', 'Copied value to clipboard');
    },
    [onToast],
  );

  const handleCopyJson = useCallback(
    (field: string, value: unknown) => {
      navigator.clipboard
        .writeText(JSON.stringify({ [field]: value }, null, 2))
        .catch(() => {});
      onToast('info', `Copied "${field}" as JSON`);
    },
    [onToast],
  );

  const handleCopyFilterSnippet = useCallback(
    (field: string, value: unknown) => {
      const snippet = `{ ${JSON.stringify(field)}: ${JSON.stringify(value)} }`;
      navigator.clipboard.writeText(snippet).catch(() => {});
      onToast('info', 'Copied Mongo filter snippet');
    },
    [onToast],
  );

  const handleInspectRowIndex = useCallback((rowIndex: number) => {
    setFocusedRowIndex(rowIndex);
    setDrawerMode('edit');
    setDrawerOpen(true);
  }, []);

  const handleJumpReference = useCallback(
    (target: { schema?: string; table: string; column: string }, value: unknown) => {
      const oid = extractObjectIdHex(value);
      if (!oid) return;
      onOpenReferencedCollection?.(target.table, oid);
    },
    [onOpenReferencedCollection],
  );

  const flattenedTable = useMemo(() => {
    const rows = documents.map((doc) => flattenDocumentForTable(doc, 2));
    const colSet = new Set<string>();
    if (rows.some((r) => '_id' in r)) colSet.add('_id');
    for (const r of rows) {
      for (const k of Object.keys(r)) colSet.add(k);
    }
    return { rows, columns: Array.from(colSet) };
  }, [documents]);

  const inferredFields = useMemo(
    () => data?.inferredFields ?? flattenedTable.columns,
    [data?.inferredFields, flattenedTable.columns],
  );

  const fieldSamples = useMemo(() => {
    const map: Record<string, string[]> = {};
    const sets = new Map<string, Set<string>>();

    const addSample = (field: string, raw: unknown) => {
      if (raw === null || raw === undefined) return;
      let str: string | null = null;
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed.length > 0 && trimmed.length <= 64) str = trimmed;
      } else if (typeof raw === 'number' || typeof raw === 'boolean') {
        str = String(raw);
      } else if (typeof raw === 'object') {
        const rec = raw as Record<string, unknown>;
        if ('$numberDecimal' in rec && rec.$numberDecimal !== undefined) {
          str = String(rec.$numberDecimal);
        }
      }
      if (!str) return;
      let set = sets.get(field);
      if (!set) {
        set = new Set<string>();
        sets.set(field, set);
      }
      if (set.size < 12) {
        set.add(str);
      }
    };

    if (schemaAnalysis?.fields) {
      for (const f of schemaAnalysis.fields) {
        for (const sv of f.sampleValues) {
          addSample(f.path, sv);
        }
      }
    }

    for (const row of flattenedTable.rows) {
      for (const [col, val] of Object.entries(row)) {
        addSample(col, val);
      }
    }

    for (const [field, set] of sets.entries()) {
      if (set.size > 0) {
        map[field] = Array.from(set);
      }
    }
    return map;
  }, [schemaAnalysis, flattenedTable.rows]);

  const toggleSort = (field: string) => {
    setPage(1);
    setSort((prev) => {
      const existing = prev[0];
      if (!existing || existing.field !== field) {
        return [{ field, direction: 'asc' }];
      }
      if (existing.direction === 'asc') {
        return [{ field, direction: 'desc' }];
      }
      return [];
    });
  };

  const handleApplyParsed = useCallback(
    (parsed: { filters: FilterGroup; search: string }) => {
      setPage(1);
      setAppliedFilters(mergeWithManualFilters(filterGroup, parsed.filters));
      setAppliedSearch(parsed.search);
    },
    [filterGroup, mergeWithManualFilters],
  );

  const handleApplyVisual = useCallback(() => {
    setPage(1);
    const parsed = parseHumanFilter(search, inferredFields);
    setAppliedFilters(mergeWithManualFilters(filterGroup, parsed.filters));
    setAppliedSearch(parsed.search);
  }, [search, inferredFields, filterGroup, mergeWithManualFilters]);

  const handleClearVisual = () => {
    setFilterGroup(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setSearch('');
    setAppliedSearch('');
    setPage(1);
  };

  const handleApplyRaw = () => {
    setPage(1);
    setAppliedRawFilter(rawFilter);
    setAppliedRawSort(rawSort);
    setAppliedProjection(projection);
  };

  const handleSaveEdit = async (id: unknown, replacement: Record<string, unknown>) => {
    const res = await api.updateMongoDoc(connection.id, {
      database,
      collection,
      id,
      replacement,
    });
    onToast('success', `Updated document in ${res.executionMs} ms`);
    fetchDocuments();
  };

  const handleSaveInsert = async (doc: Record<string, unknown>) => {
    const res = await api.insertMongoDoc(connection.id, {
      database,
      collection,
      document: doc,
    });
    onToast('success', `Inserted document in ${res.executionMs} ms`);
    fetchDocuments();
  };

  const handleDeleteSingle = async (id: unknown) => {
    const res = await api.deleteMongoDocs(connection.id, {
      database,
      collection,
      ids: [id],
    });
    onToast('success', `Deleted document in ${res.executionMs} ms`);
    fetchDocuments();
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds)
      .map((idx) => documents[idx]?._id)
      .filter((id) => id !== undefined);
    if (ids.length === 0) return;
    try {
      const res = await api.deleteMongoDocs(connection.id, {
        database,
        collection,
        ids,
      });
      onToast('success', `Deleted ${res.affectedCount} document(s) in ${res.executionMs} ms`);
      fetchDocuments();
    } catch (err) {
      onToast('error', extractErrorMessage(err));
    }
  };

  const handleExport = (format: 'csv' | 'json') => {
    if (documents.length === 0) return;
    if (format === 'csv') {
      downloadTextFile(
        `${database}_${collection}.csv`,
        exportToCsv(flattenedTable.rows, flattenedTable.columns),
        'text/csv;charset=utf-8',
      );
    } else {
      downloadTextFile(
        `${database}_${collection}.json`,
        exportToJson(documents, true),
        'application/json',
      );
    }
    onToast('info', `Exported ${documents.length} documents as ${format.toUpperCase()}`);
  };

  const handleFilterBySample = (path: string, sample: unknown) => {
    if (sample === null || sample === undefined || typeof sample === 'object') return;
    const nextGroup: FilterGroup = {
      combinator: 'and',
      rules: [
        {
          id: makeId('rule'),
          field: path,
          operator: 'eq',
          value: String(sample),
          valueType:
            typeof sample === 'number'
              ? 'number'
              : typeof sample === 'boolean'
                ? 'boolean'
                : 'auto',
        },
      ],
    };
    setFilterMode('visual');
    setFilterGroup(nextGroup);
    setAppliedFilters(nextGroup);
    setPage(1);
    setSubTab('documents');
  };

  const SUB_TABS: Array<{ id: typeof subTab; label: string }> = [
    { id: 'documents', label: 'Documents' },
    { id: 'schema', label: 'Schema' },
    { id: 'aggregation', label: 'Aggregation' },
    { id: 'indexes', label: 'Indexes' },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[var(--bg-canvas)]">
      {/* Razor-slim 36px view bar */}
      <div className="h-9 flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
        <div className="flex items-center gap-4 h-full min-w-0">
          {SUB_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`relative h-full inline-flex items-center text-[12px] font-medium whitespace-nowrap transition-colors ${
                subTab === tab.id
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
              {subTab === tab.id && (
                <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-[var(--accent)]" />
              )}
            </button>
          ))}
        </div>

        {/* Quiet monochrome controls for Documents sub-tab */}
        {subTab === 'documents' && (
          <div className="flex items-center gap-1.5 shrink-0">
            {/* View switcher: Table / Tree / JSON */}
            <div className="inline-flex items-center h-6 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden text-[11px]">
              <button
                type="button"
                onClick={() => setDocView('table')}
                className={`inline-flex items-center gap-1 h-full px-2 transition-colors ${
                  docView === 'table'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Table2 className="w-3 h-3" strokeWidth={1.65} />
                Table
              </button>
              <span className="h-full w-px bg-[var(--border-subtle)]" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setDocView('tree')}
                className={`inline-flex items-center gap-1 h-full px-2 transition-colors ${
                  docView === 'tree'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <ListTree className="w-3 h-3" strokeWidth={1.65} />
                Tree
              </button>
              <span className="h-full w-px bg-[var(--border-subtle)]" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setDocView('json')}
                className={`inline-flex items-center gap-1 h-full px-2 transition-colors ${
                  docView === 'json'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Braces className="w-3 h-3" strokeWidth={1.65} />
                JSON
              </button>
            </div>

            {/* Filter mode toggle */}
            <div className="inline-flex items-center h-6 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden text-[11px]">
              <button
                type="button"
                onClick={() => setFilterMode('visual')}
                className={`inline-flex items-center gap-1 h-full px-2 transition-colors ${
                  filterMode === 'visual'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Filter className="w-2.5 h-2.5" strokeWidth={1.65} />
                Visual
              </button>
              <span className="h-full w-px bg-[var(--border-subtle)]" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setFilterMode('raw')}
                className={`inline-flex items-center gap-1 h-full px-2 transition-colors ${
                  filterMode === 'raw'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Code2 className="w-3 h-3" strokeWidth={1.65} />
                Raw
              </button>
            </div>

            <span className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5" aria-hidden="true" />

            {!connection.readOnly && selectedIds.size > 0 && (
              <button
                type="button"
                onClick={handleDeleteSelected}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--danger)]/35 text-[11.5px] font-medium transition-colors"
                style={{
                  backgroundColor: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                Delete ({selectedIds.size})
              </button>
            )}

            {onOpenInMongoConsole && (
              <button
                type="button"
                onClick={() =>
                  onOpenInMongoConsole(
                    collection,
                    JSON.stringify(data?.appliedFilter ?? {}, null, 2),
                  )
                }
                title="Open current filter in Mongo Console"
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-transparent hover:bg-[var(--bg-hover)] text-[11.5px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <span>Console</span>
                <ArrowUpRight className="w-3 h-3 text-[var(--text-muted)]" strokeWidth={1.75} />
              </button>
            )}

            {!connection.readOnly && (
              <button
                type="button"
                onClick={() => {
                  setDrawerMode('insert');
                  setDrawerOpen(true);
                }}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-strong)] bg-transparent hover:bg-[var(--bg-hover)] hover:border-[var(--accent)]/60 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors"
              >
                <Plus className="w-3 h-3 text-[var(--accent)]" strokeWidth={2} />
                Insert
              </button>
            )}

            <button
              type="button"
              onClick={fetchDocuments}
              title="Refresh (⌘R)"
              className="h-6 w-6 inline-flex items-center justify-center rounded-[3px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                strokeWidth={1.65}
              />
            </button>
          </div>
        )}
      </div>

      {/* DOCUMENTS SUB-TAB */}
      {subTab === 'documents' && (
        <>
          {filterMode === 'visual' ? (
            <VisualFilterBar
              engine="mongodb"
              fields={inferredFields}
              fieldSamples={fieldSamples}
              filterGroup={filterGroup}
              onChangeFilterGroup={setFilterGroup}
              search={search}
              onChangeSearch={setSearch}
              onApply={handleApplyVisual}
              onApplyParsed={handleApplyParsed}
              onClear={handleClearVisual}
            />
          ) : (
            <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex-1 min-w-[200px] flex items-center gap-1.5">
                <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] shrink-0">
                  filter
                </span>
                <input
                  type="text"
                  value={rawFilter}
                  onChange={(e) => setRawFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyRaw();
                  }}
                  placeholder='{ "tier": "enterprise" }'
                  className="flex-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div className="w-44 flex items-center gap-1.5">
                <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] shrink-0">
                  sort
                </span>
                <input
                  type="text"
                  value={rawSort}
                  onChange={(e) => setRawSort(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyRaw();
                  }}
                  placeholder='{ "_id": -1 }'
                  className="flex-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div className="w-44 flex items-center gap-1.5">
                <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] shrink-0">
                  project
                </span>
                <input
                  type="text"
                  value={projection}
                  onChange={(e) => setProjection(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyRaw();
                  }}
                  placeholder='{ "email": 1 }'
                  className="flex-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleApplyRaw}
                className="inline-flex items-center gap-1 h-6 px-2.5 rounded-[3px] border border-[var(--accent)]/50 bg-[var(--accent-soft)] hover:bg-[var(--accent)] text-[var(--accent)] hover:text-[var(--accent-fg)] text-[11.5px] font-medium transition-colors"
              >
                <Play className="w-2.5 h-2.5 fill-current" strokeWidth={1.75} />
                Find
              </button>
            </div>
          )}

          {/* Document content area + non-blocking quick-peek inspector */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <div className="flex-1 overflow-auto min-h-0 min-w-0">
              {error ? (
                <div className="p-6 max-w-xl mx-auto">
                  <div
                    className="p-3.5 rounded-[4px] border border-[var(--danger)]/30 flex items-start gap-2.5"
                    style={{
                      backgroundColor: 'var(--danger-soft)',
                      color: 'var(--danger)',
                    }}
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                    <div className="space-y-2 text-[12px]">
                      <p className="font-medium">Query failed</p>
                      <p className="font-mono-tabular text-[11.5px] opacity-90">{error}</p>
                      <button
                        type="button"
                        onClick={fetchDocuments}
                        className="h-6 px-2.5 rounded-[3px] border border-[var(--danger)]/40 hover:bg-[var(--danger)]/15 text-[11.5px] font-medium"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                </div>
              ) : loading && !data ? (
                <div className="p-3 space-y-1.5">
                  {Array.from({ length: 12 }).map((_, idx) => (
                    <div key={idx} className="h-[26px] skeleton" />
                  ))}
                </div>
              ) : documents.length === 0 ? (
                <div className="py-16 text-center text-[12px] text-[var(--text-muted)]">
                  No documents match the current filter.
                </div>
              ) : docView === 'table' ? (
                /* TABLE VIEW (edge-to-edge strata-grid) */
                <table className="strata-grid w-full text-left">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="w-[74px] min-w-[74px] px-2 py-1.5 select-none">
                        <div className="flex items-center justify-between gap-1.5">
                          <input
                            type="checkbox"
                            checked={documents.length > 0 && selectedIds.size === documents.length}
                            onChange={() => {
                              if (selectedIds.size === documents.length) setSelectedIds(new Set());
                              else setSelectedIds(new Set(documents.map((_, i) => i)));
                            }}
                            aria-label="Select all documents"
                            className="w-3 h-3 accent-[var(--accent)]"
                          />
                          <span className="font-mono-tabular text-[10px] font-normal text-[var(--text-muted)]">
                            #
                          </span>
                        </div>
                      </th>
                      {flattenedTable.columns.map((col) => {
                        const activeSort = sort.find((s) => s.field === col);
                        return (
                          <th
                            key={col}
                            onClick={() => toggleSort(col)}
                            className="px-2.5 py-1.5 cursor-pointer hover:bg-[var(--bg-hover)] whitespace-nowrap select-none transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-baseline gap-1.5 min-w-0">
                                <span className="font-mono-tabular text-[11.5px] font-medium text-[var(--text-primary)]">
                                  {col}
                                </span>
                                {col === '_id' && (
                                  <span
                                    className="font-mono-tabular text-[9.5px] font-semibold tracking-wider"
                                    style={{ color: 'var(--syn-oid)' }}
                                  >
                                    ID
                                  </span>
                                )}
                              </div>
                              <span className="text-[var(--text-muted)] shrink-0">
                                {activeSort?.direction === 'asc' ? (
                                  <ArrowUp className="w-3 h-3 text-[var(--accent)]" strokeWidth={2} />
                                ) : activeSort?.direction === 'desc' ? (
                                  <ArrowDown className="w-3 h-3 text-[var(--accent)]" strokeWidth={2} />
                                ) : (
                                  <ArrowUpDown className="w-2.5 h-2.5 opacity-25" strokeWidth={1.5} />
                                )}
                              </span>
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {flattenedTable.rows.map((flatRow, idx) => {
                      const isSelected = selectedIds.has(idx);
                      const isFocused = focusedRowIndex === idx;
                      const rowNum = (page - 1) * pageSize + idx + 1;
                      return (
                        <tr
                          key={idx}
                          onClick={() => setFocusedRowIndex(idx)}
                          className={`group h-[30px] cursor-pointer transition-colors ${
                            isFocused
                              ? 'shadow-[inset_2px_0_0_var(--accent)] bg-[var(--bg-hover)]/70'
                              : isSelected
                                ? 'bg-[var(--accent-soft)]'
                                : 'hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <td
                            className={`w-[74px] min-w-[74px] px-2 py-1 bg-[var(--bg-surface)]/45 select-none ${
                              isFocused ? 'shadow-[inset_2px_0_0_var(--accent)]' : ''
                            }`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => {
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(idx)) next.delete(idx);
                                    else next.add(idx);
                                    return next;
                                  });
                                }}
                                aria-label={`Select document ${rowNum}`}
                                className="w-3 h-3 accent-[var(--accent)]"
                              />
                              <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] text-right flex-1">
                                {rowNum}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setFocusedRowIndex(idx);
                                  setDrawerMode('edit');
                                  setDrawerOpen(true);
                                }}
                                title="Inspect document (Space)"
                                aria-label={`Inspect document ${rowNum}`}
                                className={`h-4 w-4 inline-flex items-center justify-center rounded-[2px] text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-opacity ${
                                  isFocused
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                                }`}
                              >
                                <Eye className="w-3 h-3" strokeWidth={1.65} />
                              </button>
                            </div>
                          </td>
                          {flattenedTable.columns.map((col) => {
                            const cellVal = flatRow[col];
                            const inferredRef = inferMongoReference(
                              col,
                              cellVal,
                              collectionNames,
                            );
                            return (
                              <td
                                key={col}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  setFocusedRowIndex(idx);
                                  setCellMenu({
                                    x: e.clientX,
                                    y: e.clientY,
                                    field: col,
                                    value: cellVal,
                                    engine: 'mongodb',
                                    foreignTarget: inferredRef
                                      ? {
                                          table: inferredRef.targetCollection,
                                          column: '_id',
                                        }
                                      : undefined,
                                    rowIndex: idx,
                                  });
                                }}
                                className="px-2.5 py-1 whitespace-nowrap max-w-[340px]"
                              >
                                {inferredRef ? (
                                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                                    <div className="min-w-0 truncate">
                                      <DataCell
                                        value={cellVal}
                                        onInspectJson={() => {
                                          setFocusedRowIndex(idx);
                                          setDrawerMode('edit');
                                          setDrawerOpen(true);
                                        }}
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const rect =
                                          e.currentTarget.getBoundingClientRect();
                                        setRefPeek({
                                          x: rect.left,
                                          y: rect.bottom,
                                          ref: inferredRef,
                                        });
                                      }}
                                      title={`Peek referenced document in ${inferredRef.targetCollection}`}
                                      aria-label={`Peek referenced document in ${inferredRef.targetCollection}`}
                                      className="inline-flex items-center gap-0.5 shrink-0 h-[18px] px-1 rounded-[3px] font-mono-tabular text-[10.5px] text-[var(--text-muted)] opacity-60 group-hover:opacity-100 hover:opacity-100 hover:text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-all"
                                    >
                                      <ArrowUpRight
                                        className="w-2.5 h-2.5 shrink-0"
                                        strokeWidth={1.85}
                                      />
                                      <span className="max-w-[90px] truncate">
                                        {inferredRef.targetCollection}
                                      </span>
                                    </button>
                                  </div>
                                ) : (
                                  <DataCell
                                    value={cellVal}
                                    onInspectJson={() => {
                                      setFocusedRowIndex(idx);
                                      setDrawerMode('edit');
                                      setDrawerOpen(true);
                                    }}
                                  />
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : docView === 'tree' ? (
              /* TREE VIEW — flat hairline-divided sections */
              <div className="divide-y divide-[var(--border-subtle)]">
                {documents.map((doc, idx) => (
                  <div key={idx} className="bg-[var(--bg-canvas)]">
                    <div className="h-7 flex items-center justify-between px-3 border-b border-[var(--border-grid)] bg-[var(--bg-surface)]/70 font-mono-tabular text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[var(--text-muted)] shrink-0">
                          {(page - 1) * pageSize + idx + 1}
                        </span>
                        <span className="truncate" style={{ color: 'var(--syn-oid)' }}>
                          {extractDocIdString(doc._id) || 'Document'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard
                              .writeText(JSON.stringify(doc, null, 2))
                              .catch(() => {});
                            setCopiedCardIdx(idx);
                            setTimeout(() => setCopiedCardIdx(null), 1200);
                          }}
                          className="h-5 px-1.5 inline-flex items-center gap-1 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                          title="Copy JSON"
                        >
                          {copiedCardIdx === idx ? (
                            <Check
                              className="w-3 h-3"
                              style={{ color: 'var(--success)' }}
                              strokeWidth={1.75}
                            />
                          ) : (
                            <Copy className="w-3 h-3" strokeWidth={1.6} />
                          )}
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFocusedRowIndex(idx);
                            setDrawerMode('edit');
                            setDrawerOpen(true);
                          }}
                          className="h-5 px-1.5 inline-flex items-center gap-1 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                          title={connection.readOnly ? 'Inspect document' : 'Edit document'}
                        >
                          <Pencil className="w-2.5 h-2.5" strokeWidth={1.65} />
                          {connection.readOnly ? 'Inspect' : 'Edit'}
                        </button>
                      </div>
                    </div>
                    <div className="px-2 py-1">
                      <JsonTreeView data={doc} defaultExpandedDepth={2} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              /* JSON VIEW — flat hairline-divided sections */
              <div className="divide-y divide-[var(--border-subtle)]">
                {documents.map((doc, idx) => (
                  <div key={idx} className="bg-[var(--bg-canvas)]">
                    <div className="h-7 flex items-center justify-between px-3 border-b border-[var(--border-grid)] bg-[var(--bg-surface)]/70 font-mono-tabular text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[var(--text-muted)] shrink-0">
                          {(page - 1) * pageSize + idx + 1}
                        </span>
                        <span className="truncate" style={{ color: 'var(--syn-oid)' }}>
                          {extractDocIdString(doc._id) || 'Document'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard
                              .writeText(JSON.stringify(doc, null, 2))
                              .catch(() => {});
                            setCopiedCardIdx(idx);
                            setTimeout(() => setCopiedCardIdx(null), 1200);
                          }}
                          className="h-5 px-1.5 inline-flex items-center gap-1 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          {copiedCardIdx === idx ? (
                            <Check
                              className="w-3 h-3"
                              style={{ color: 'var(--success)' }}
                              strokeWidth={1.75}
                            />
                          ) : (
                            <Copy className="w-3 h-3" strokeWidth={1.6} />
                          )}
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFocusedRowIndex(idx);
                            setDrawerMode('edit');
                            setDrawerOpen(true);
                          }}
                          className="h-5 px-1.5 inline-flex items-center gap-1 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <Pencil className="w-2.5 h-2.5" strokeWidth={1.65} />
                          {connection.readOnly ? 'Inspect' : 'Edit'}
                        </button>
                      </div>
                    </div>
                    <pre className="px-3.5 py-2.5 font-mono-tabular text-[11.5px] leading-[1.5] text-[var(--text-primary)] overflow-x-auto whitespace-pre-wrap">
                      {JSON.stringify(doc, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
            </div>

            {drawerOpen && drawerMode === 'edit' && (
              <DocumentDrawer
                open={drawerOpen}
                mode="edit"
                docked
                document={activeInspectDoc}
                collectionPath={`${database}.${collection}`}
                readOnly={connection.readOnly}
                theme={theme}
                onClose={() => setDrawerOpen(false)}
                onSaveEdit={handleSaveEdit}
                onSaveInsert={handleSaveInsert}
                onDelete={handleDeleteSingle}
              />
            )}
          </div>

          {/* 28px bottom status bar */}
          <div className="h-7 shrink-0 flex items-center justify-between gap-3 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono-tabular text-[11px] text-[var(--text-secondary)]">
            <div className="flex items-center gap-2 min-w-0">
              <span>{formatNumber(totalCount)} docs</span>
              {data && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-muted)]">
                    {data.executionMs} ms
                  </span>
                </>
              )}
              {selectedIds.size > 0 && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--accent)]">
                    {selectedIds.size} selected
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  disabled={documents.length === 0}
                  className="inline-flex items-center gap-1 h-5 px-1.5 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
                  title="Export visible documents to CSV"
                >
                  <Download className="w-2.5 h-2.5" strokeWidth={1.75} />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('json')}
                  disabled={documents.length === 0}
                  className="inline-flex items-center gap-1 h-5 px-1.5 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
                  title="Export visible documents to JSON"
                >
                  <Download className="w-2.5 h-2.5" strokeWidth={1.75} />
                  JSON
                </button>
              </div>

              <span className="h-3 w-px bg-[var(--border-subtle)]" aria-hidden="true" />

              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Documents per page"
                className="h-5 px-1 rounded-[3px] bg-transparent hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] focus:outline-none cursor-pointer"
              >
                {[25, 50, 100, 200].map((size) => (
                  <option key={size} value={size}>
                    {size} / page
                  </option>
                ))}
              </select>

              <span className="h-3 w-px bg-[var(--border-subtle)]" aria-hidden="true" />

              <span className="text-[var(--text-muted)]">
                Page <span className="text-[var(--text-primary)]">{page}</span> of{' '}
                {formatNumber(totalPages)}
              </span>

              <div className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-5 w-5 inline-flex items-center justify-center rounded-[3px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-5 w-5 inline-flex items-center justify-center rounded-[3px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* SCHEMA ANALYZER SUB-TAB — compact, calm, scannable architectural table */}
      {subTab === 'schema' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="h-8 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 flex items-center justify-between gap-2 shrink-0">
            <div className="font-mono-tabular text-[11px] text-[var(--text-secondary)] truncate">
              {schemaAnalysis ? (
                <>
                  <strong className="font-medium text-[var(--text-primary)]">
                    {schemaAnalysis.fields.length}
                  </strong>{' '}
                  fields · sampled {formatNumber(schemaAnalysis.sampledCount)} of{' '}
                  {formatNumber(schemaAnalysis.totalCount)} docs
                </>
              ) : (
                'Analyzing schema…'
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <select
                value={schemaSampleSize}
                onChange={(e) => setSchemaSampleSize(Number(e.target.value))}
                className="h-6 px-1.5 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11px] text-[var(--text-secondary)] focus:outline-none"
              >
                <option value={100}>100 docs</option>
                <option value={250}>250 docs</option>
                <option value={500}>500 docs</option>
                <option value={1000}>1,000 docs</option>
              </select>
              <button
                type="button"
                onClick={fetchSchema}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <RefreshCw
                  className={`w-3 h-3 ${loadingSchema ? 'animate-spin' : ''}`}
                  strokeWidth={1.7}
                />
                Refresh
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto min-h-0">
            {loadingSchema && !schemaAnalysis ? (
              <div className="p-3 space-y-1.5">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-7 skeleton" />
                ))}
              </div>
            ) : schemaAnalysis && schemaAnalysis.fields.length === 0 ? (
              <div className="py-12 text-center text-[12px] text-[var(--text-muted)]">
                No documents to analyze in this collection.
              </div>
            ) : (
              <table className="strata-grid w-full text-left text-[12px]">
                <thead className="sticky top-0 z-10">
                  <tr className="text-[11px] font-medium text-[var(--text-muted)]">
                    <th className="px-3 py-1.5 font-medium w-[22%]">Field</th>
                    <th className="px-3 py-1.5 font-medium w-[18%]">Type</th>
                    <th className="px-3 py-1.5 font-medium w-[14%]">Presence</th>
                    <th className="px-3 py-1.5 font-medium">Example values (click to filter)</th>
                  </tr>
                </thead>
                <tbody>
                  {(schemaAnalysis?.fields ?? []).map((field) => {
                    const isMixed = field.types.length > 1;
                    const formatCleanSample = (sv: unknown): string => {
                      if (sv === null) return 'null';
                      if (typeof sv === 'object') {
                        const rec = sv as Record<string, unknown>;
                        if ('$oid' in rec && typeof rec.$oid === 'string') {
                          return `${rec.$oid.slice(0, 8)}…${rec.$oid.slice(-4)}`;
                        }
                        if ('$date' in rec && typeof rec.$date === 'string') {
                          return rec.$date.replace('T', ' ').slice(0, 16);
                        }
                        if ('$numberDecimal' in rec) {
                          return String(rec.$numberDecimal);
                        }
                        const s = JSON.stringify(sv);
                        return s.length > 28 ? `${s.slice(0, 28)}…` : s;
                      }
                      const s = String(sv);
                      return s.length > 32 ? `${s.slice(0, 32)}…` : s;
                    };

                    return (
                      <tr
                        key={field.path}
                        className="h-[34px] hover:bg-[var(--bg-hover)]/55 transition-colors"
                      >
                        <td className="px-3 py-1.5 font-mono-tabular text-[12px] font-medium text-[var(--text-primary)] whitespace-nowrap">
                          {field.path}
                        </td>
                        <td className="px-3 py-1.5 font-mono-tabular text-[11.5px] whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-2">
                            {field.types.map((t) => (
                              <span
                                key={t.type}
                                className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: getTypeColor(t.type) }}
                                />
                                <span>{t.type}</span>
                                {isMixed && (
                                  <span className="text-[10.5px] text-[var(--text-muted)]">
                                    {t.percentage.toFixed(0)}%
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-1.5 font-mono-tabular text-[11px] whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div className="w-12 h-1 rounded-full bg-[var(--bg-elevated)] overflow-hidden shrink-0">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(4, field.presencePercentage)}%`,
                                  backgroundColor:
                                    field.presencePercentage < 100
                                      ? 'var(--accent)'
                                      : 'var(--text-muted)',
                                }}
                              />
                            </div>
                            <span className="text-[var(--text-secondary)]">
                              {field.presencePercentage.toFixed(0)}%
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {field.sampleValues.slice(0, 3).map((sv, idx) => {
                              const label = formatCleanSample(sv);
                              const clickable =
                                sv !== null &&
                                sv !== undefined &&
                                typeof sv !== 'object';
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  disabled={!clickable}
                                  onClick={() => handleFilterBySample(field.path, sv)}
                                  title={
                                    clickable
                                      ? `Filter Documents where ${field.path} = ${String(sv)}`
                                      : label
                                  }
                                  className={`max-w-[200px] truncate px-1.5 py-0.5 rounded-[3px] font-mono-tabular text-[11px] transition-colors ${
                                    clickable
                                      ? 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]'
                                      : 'text-[var(--text-muted)] cursor-default'
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* AGGREGATION SUB-TAB */}
      {subTab === 'aggregation' && (
        <AggregationBuilder
          connectionId={connection.id}
          database={database}
          collection={collection}
          collections={collections}
          schemaFields={schemaAnalysis?.fields}
          theme={theme}
          onToast={onToast}
        />
      )}

      {/* INDEXES SUB-TAB — flush edge-to-edge strata-grid */}
      {subTab === 'indexes' && (
        <div className="flex-1 overflow-auto min-h-0">
          {loadingIndexes ? (
            <div className="p-4 space-y-1.5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-7 skeleton" />
              ))}
            </div>
          ) : (
            <table className="strata-grid w-full text-left text-[12px]">
              <thead className="sticky top-0 z-10">
                <tr className="text-[11px] font-medium text-[var(--text-muted)]">
                  <th className="px-3 py-1.5 font-medium">Index Name</th>
                  <th className="px-3 py-1.5 font-medium">Keys</th>
                  <th className="px-3 py-1.5 font-medium">Properties</th>
                  <th className="px-3 py-1.5 font-medium text-right">Size</th>
                </tr>
              </thead>
              <tbody className="font-mono-tabular text-[11.5px]">
                {indexes.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-3 py-8 text-center text-[var(--text-muted)]"
                    >
                      No indexes found.
                    </td>
                  </tr>
                ) : (
                  indexes.map((idx) => (
                    <tr key={idx.name} className="h-[30px] hover:bg-[var(--bg-hover)]">
                      <td className="px-3 py-1 font-medium text-[var(--text-primary)]">
                        {idx.name}
                      </td>
                      <td className="px-3 py-1 text-[var(--text-secondary)]">
                        {JSON.stringify(idx.keys)}
                      </td>
                      <td className="px-3 py-1">
                        <div className="flex items-center gap-2">
                          {idx.unique && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider"
                              style={{ color: 'var(--syn-bool-true)' }}
                            >
                              Unique
                            </span>
                          )}
                          {idx.sparse && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider"
                              style={{ color: 'var(--accent)' }}
                            >
                              Sparse
                            </span>
                          )}
                          {!idx.unique && !idx.sparse && (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-1 text-right text-[var(--text-muted)]">
                        {formatBytes(idx.sizeBytes)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      )}

      {drawerOpen && drawerMode === 'insert' && (
        <DocumentDrawer
          open={drawerOpen}
          mode="insert"
          document={null}
          collectionPath={`${database}.${collection}`}
          readOnly={connection.readOnly}
          theme={theme}
          onClose={() => setDrawerOpen(false)}
          onSaveEdit={handleSaveEdit}
          onSaveInsert={handleSaveInsert}
          onDelete={handleDeleteSingle}
        />
      )}

      <CellContextMenu
        menu={cellMenu}
        onClose={() => setCellMenu(null)}
        onFilterEquals={handleCellFilterEquals}
        onFilterNotEquals={handleCellFilterNotEquals}
        onJumpForeignKey={onOpenReferencedCollection ? handleJumpReference : undefined}
        onCopyRaw={handleCopyRaw}
        onCopyJson={handleCopyJson}
        onCopyFilterSnippet={handleCopyFilterSnippet}
        onInspectRow={handleInspectRowIndex}
      />

      <MongoRefPopover
        peek={refPeek}
        connectionId={connection.id}
        database={database}
        onClose={() => setRefPeek(null)}
        onJumpToCollection={(targetCollection, oid) => {
          onOpenReferencedCollection?.(targetCollection, oid);
        }}
      />
    </div>
  );
}
