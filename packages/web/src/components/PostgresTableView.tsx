import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  exportToCsv,
  exportToJson,
  parseHumanFilter,
  type BrowsePostgresResponse,
  type ColumnInfo,
  type FilterGroup,
  type FilterRule,
  type FilterValueType,
  type SafeConnection,
  type SortSpec,
  type TableSchemaDetail,
} from '@strata/shared';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import { downloadTextFile, formatBytes, formatNumber, makeId } from '../lib/format';
import { CellContextMenu, type CellContextMenuState } from './CellContextMenu';
import { DataCell } from './DataCell';
import { RowInspectorDrawer } from './RowInspectorDrawer';
import { VisualFilterBar } from './VisualFilterBar';

interface PostgresTableViewProps {
  connection: SafeConnection;
  database?: string;
  schema: string;
  table: string;
  initialFilter?: FilterGroup;
  filterNonce?: number;
  onOpenForeignTable: (schema: string, table: string, initialFilter?: FilterGroup) => void;
  onOpenInSqlConsole?: (sql: string, title?: string) => void;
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

function isJsonColumn(col: ColumnInfo): boolean {
  const dt = `${col.dataType} ${col.udtName}`.toLowerCase();
  return dt.includes('json');
}

function isBooleanColumn(col: ColumnInfo): boolean {
  const dt = `${col.dataType} ${col.udtName}`.toLowerCase();
  return dt.includes('bool');
}

function isNumericColumn(col: ColumnInfo): boolean {
  const dt = `${col.dataType} ${col.udtName}`.toLowerCase();
  return (
    dt.includes('int') ||
    dt.includes('numeric') ||
    dt.includes('decimal') ||
    dt.includes('float') ||
    dt.includes('double') ||
    dt.includes('real') ||
    dt.includes('serial')
  );
}

function buildPgFilterRule(field: string, value: unknown, kind: 'eq' | 'neq'): FilterRule {
  if (value === null || value === undefined) {
    return {
      id: makeId('rule'),
      field,
      operator: kind === 'eq' ? 'isNull' : 'isNotNull',
      valueType: 'auto',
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

function formatRawCopyValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function formatPgWhereSnippet(field: string, value: unknown): string {
  const quotedCol = `"${field.replace(/"/g, '""')}"`;
  if (value === null || value === undefined) {
    return `${quotedCol} IS NULL`;
  }
  if (typeof value === 'number') {
    return `${quotedCol} = ${value}`;
  }
  if (typeof value === 'boolean') {
    return `${quotedCol} = ${value ? 'TRUE' : 'FALSE'}`;
  }
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `${quotedCol} = '${str.replace(/'/g, "''")}'`;
}

function formatInlineDiffValue(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function isSameCellValue(nextVal: unknown, origVal: unknown): boolean {
  if (Object.is(nextVal, origVal)) return true;
  if ((nextVal === null || nextVal === undefined) && (origVal === null || origVal === undefined)) {
    return true;
  }
  if (typeof origVal === 'number' && typeof nextVal === 'number' && nextVal === origVal) {
    return true;
  }
  if (typeof origVal === 'string' && typeof nextVal === 'string' && nextVal === origVal) {
    return true;
  }
  return false;
}

export function PostgresTableView({
  connection,
  database,
  schema,
  table,
  initialFilter,
  filterNonce,
  onOpenForeignTable,
  onOpenInSqlConsole,
  onToast,
}: PostgresTableViewProps) {
  const [subTab, setSubTab] = useState<'data' | 'structure'>('data');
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
  const [sort, setSort] = useState<SortSpec[]>([]);

  const [data, setData] = useState<BrowsePostgresResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detail, setDetail] = useState<TableSchemaDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [copiedDdl, setCopiedDdl] = useState(false);

  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'edit' | 'insert'>('edit');

  const [cellMenu, setCellMenu] = useState<CellContextMenuState | null>(null);
  const [editingCell, setEditingCell] = useState<{
    rowIndex: number;
    colName: string;
    draft: string;
  } | null>(null);
  const [stagedEdits, setStagedEdits] = useState<Record<number, Record<string, unknown>>>({});
  const [committingStaged, setCommittingStaged] = useState(false);
  const cancelInlineRef = useRef(false);
  const appliedNonceRef = useRef<number | undefined>(filterNonce);

  useEffect(() => {
    if (
      filterNonce !== undefined &&
      filterNonce !== appliedNonceRef.current &&
      initialFilter
    ) {
      appliedNonceRef.current = filterNonce;
      setSubTab('data');
      setFilterGroup(initialFilter);
      setAppliedFilters(initialFilter);
      setSearch('');
      setAppliedSearch('');
      setPage(1);
    }
  }, [filterNonce, initialFilter]);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const validRules = appliedFilters.rules.filter((r) => r.field.trim() !== '');
      const res = await api.browsePostgres(connection.id, {
        database,
        schema,
        table,
        page,
        pageSize,
        filters:
          validRules.length > 0
            ? { combinator: appliedFilters.combinator, rules: validRules }
            : undefined,
        sort: sort.length > 0 ? sort : undefined,
        search: appliedSearch.trim() || undefined,
      });
      setData(res);
      setSelectedIndices(new Set());
      setStagedEdits({});
      setEditingCell(null);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [connection.id, database, schema, table, page, pageSize, appliedFilters, sort, appliedSearch]);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  useEffect(() => {
    setStagedEdits({});
    setEditingCell(null);
  }, [schema, table, page, pageSize, appliedFilters, appliedSearch, sort]);

  useEffect(() => {
    if (subTab !== 'structure') return;
    let cancelled = false;
    setLoadingDetail(true);
    api
      .getPostgresTableDetail(connection.id, { database, schema, table })
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled) onToast('error', extractErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, connection.id, database, schema, table, onToast]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const columns = useMemo(() => data?.columns ?? [], [data]);
  const columnNames = useMemo(() => columns.map((c) => c.name), [columns]);
  const primaryKey = useMemo(() => data?.primaryKey ?? [], [data]);
  const totalCount = data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // Keep up to 6 distinct short primitive sample values per column for instant autocomplete
  const sampleCacheRef = useRef<{
    key: string;
    map: Record<string, string[]>;
  }>({ key: '', map: {} });

  const fieldSamples = useMemo(() => {
    const tableKey = `${connection.id}:${database ?? ''}:${schema}.${table}`;
    const prevMap =
      sampleCacheRef.current.key === tableKey ? sampleCacheRef.current.map : {};
    const nextMap: Record<string, string[]> = {};

    for (const col of columns) {
      const seen = new Set<string>();
      const samples: string[] = [];

      for (const row of rows) {
        if (samples.length >= 6) break;
        const raw = row[col.name];
        if (raw === null || raw === undefined || typeof raw === 'object') continue;
        const str = typeof raw === 'string' ? raw.trim() : String(raw);
        if (!str || str.length > 48 || seen.has(str)) continue;
        seen.add(str);
        samples.push(str);
      }

      // Preserve previously seen samples from this table if current filtered page has fewer than 6
      const cached = prevMap[col.name];
      if (cached && samples.length < 6) {
        for (const item of cached) {
          if (samples.length >= 6) break;
          if (!seen.has(item)) {
            seen.add(item);
            samples.push(item);
          }
        }
      }

      if (samples.length > 0) {
        nextMap[col.name] = samples;
      }
    }

    sampleCacheRef.current = { key: tableKey, map: nextMap };
    return nextMap;
  }, [connection.id, database, schema, table, columns, rows]);

  // Keep focusedRowIndex valid when rows reload
  useEffect(() => {
    if (rows.length === 0) {
      setFocusedRowIndex(null);
      if (drawerMode === 'edit') setDrawerOpen(false);
      return;
    }
    setFocusedRowIndex((prev) => {
      if (prev === null) return null;
      return prev >= rows.length ? rows.length - 1 : prev;
    });
  }, [rows.length, drawerMode]);

  const activeInspectRow =
    drawerMode === 'edit' && focusedRowIndex !== null
      ? rows[focusedRowIndex] ?? null
      : null;

  const stagedSummary = useMemo(() => {
    const entries = Object.entries(stagedEdits);
    let editCount = 0;
    let rowCount = 0;
    for (const [, changes] of entries) {
      const keys = Object.keys(changes);
      if (keys.length > 0) {
        rowCount += 1;
        editCount += keys.length;
      }
    }
    return { editCount, rowCount };
  }, [stagedEdits]);

  const stageInlineEdit = useCallback(
    (cell: { rowIndex: number; colName: string; draft: string }): Record<number, Record<string, unknown>> => {
      const row = rows[cell.rowIndex];
      const col = columns.find((c) => c.name === cell.colName);
      if (!row || !col) return stagedEdits;

      const origVal = row[col.name];
      const raw = cell.draft;
      let parsed: unknown = raw;

      if (isBooleanColumn(col)) {
        const lower = raw.trim().toLowerCase();
        if (lower === '' && col.nullable) {
          parsed = null;
        } else if (lower === 'true' || lower === 't' || lower === '1') {
          parsed = true;
        } else if (lower === 'false' || lower === 'f' || lower === '0') {
          parsed = false;
        } else {
          onToast('error', `"${col.name}" must be true or false`);
          return stagedEdits;
        }
      } else if (isNumericColumn(col)) {
        if (raw.trim() === '' && col.nullable) {
          parsed = null;
        } else {
          const n = Number(raw);
          if (raw.trim() === '' || !Number.isFinite(n)) {
            onToast('error', `"${col.name}" must be a valid number`);
            return stagedEdits;
          }
          parsed = n;
        }
      } else if (raw === '' && (origVal === null || origVal === undefined)) {
        parsed = null;
      }

      const next: Record<number, Record<string, unknown>> = { ...stagedEdits };
      const existingRow = { ...(next[cell.rowIndex] ?? {}) };
      if (isSameCellValue(parsed, origVal)) {
        delete existingRow[col.name];
        if (Object.keys(existingRow).length === 0) {
          delete next[cell.rowIndex];
        } else {
          next[cell.rowIndex] = existingRow;
        }
      } else {
        existingRow[col.name] = parsed;
        next[cell.rowIndex] = existingRow;
      }
      setStagedEdits(next);
      return next;
    },
    [rows, columns, stagedEdits, onToast],
  );

  const handleCommitStagedEdits = useCallback(
    async (overrideStaged?: Record<number, Record<string, unknown>>) => {
      const source = overrideStaged ?? stagedEdits;
      const entries = Object.entries(source).filter(
        ([, changes]) => Object.keys(changes).length > 0,
      );
      if (entries.length === 0 || primaryKey.length === 0 || committingStaged) return;

      setCommittingStaged(true);
      let totalMs = 0;
      let committedEdits = 0;
      let committedRows = 0;
      const remaining: Record<number, Record<string, unknown>> = { ...source };

      try {
        for (const [rowIndexStr, changes] of entries) {
          const rowIndex = Number(rowIndexStr);
          const row = rows[rowIndex];
          if (!row) continue;
          const pkValues: Record<string, unknown> = {};
          for (const pk of primaryKey) {
            pkValues[pk] = row[pk];
          }
          const res = await api.updatePostgresRow(connection.id, {
            database,
            schema,
            table,
            primaryKeyValues: pkValues,
            changes,
          });
          totalMs += res.executionMs;
          committedEdits += Object.keys(changes).length;
          committedRows += 1;
          delete remaining[rowIndex];
        }
        setStagedEdits({});
        setEditingCell(null);
        onToast(
          'success',
          `Committed ${committedEdits} edit${committedEdits === 1 ? '' : 's'} across ${committedRows} row${committedRows === 1 ? '' : 's'} in ${totalMs} ms`,
        );
        await fetchRows();
      } catch (err) {
        setStagedEdits(remaining);
        onToast('error', extractErrorMessage(err));
      } finally {
        setCommittingStaged(false);
      }
    },
    [
      stagedEdits,
      primaryKey,
      committingStaged,
      rows,
      connection.id,
      database,
      schema,
      table,
      onToast,
      fetchRows,
    ],
  );

  // Keyboard shortcuts: ⌘R refresh, ⌘S commit staged edits, Space quick-peek, ↑/↓ navigate rows, Esc dismiss
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        fetchRows();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (subTab === 'data' && !committingStaged) {
          if (editingCell) {
            e.preventDefault();
            cancelInlineRef.current = true;
            const nextStaged = stageInlineEdit(editingCell);
            setEditingCell(null);
            if (Object.keys(nextStaged).length > 0) {
              void handleCommitStagedEdits(nextStaged);
            }
            return;
          }
          if (stagedSummary.editCount > 0) {
            e.preventDefault();
            void handleCommitStagedEdits();
            return;
          }
        }
        return;
      }

      if (subTab !== 'data' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      if (e.key === ' ') {
        if (rows.length === 0) return;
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
        if (rows.length === 0) return;
        e.preventDefault();
        setFocusedRowIndex((prev) =>
          prev === null ? 0 : Math.min(rows.length - 1, prev + 1),
        );
        return;
      }

      if (e.key === 'ArrowUp') {
        if (rows.length === 0) return;
        e.preventDefault();
        setFocusedRowIndex((prev) => (prev === null ? 0 : Math.max(0, prev - 1)));
        return;
      }

      if (e.key === 'Escape') {
        if (cellMenu) return;
        if (drawerOpen) {
          e.preventDefault();
          setDrawerOpen(false);
        } else if (stagedSummary.editCount > 0) {
          e.preventDefault();
          setStagedEdits({});
          setEditingCell(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    fetchRows,
    subTab,
    committingStaged,
    editingCell,
    stageInlineEdit,
    handleCommitStagedEdits,
    stagedSummary.editCount,
    rows.length,
    drawerOpen,
    drawerMode,
    focusedRowIndex,
    cellMenu,
  ]);

  const mergeWithManualFilters = useCallback(
    (manualGroup: FilterGroup, incoming: FilterGroup): FilterGroup => {
      const incomingIds = new Set(incoming.rules.map((r) => r.id));
      const manualRules = manualGroup.rules.filter(
        (r) => !r.id.startsWith('hf_') && !incomingIds.has(r.id),
      );
      const rules = [...manualRules, ...incoming.rules];
      const combinator =
        manualRules.length === 0 ? incoming.combinator : manualGroup.combinator;
      return { combinator, rules };
    },
    [],
  );

  const handleCellFilterEquals = useCallback(
    (field: string, value: unknown) => {
      const newRule = buildPgFilterRule(field, value, 'eq');
      const next: FilterGroup = {
        ...filterGroup,
        rules: [
          ...filterGroup.rules.filter(
            (r) => !(r.field === field && (r.operator === 'eq' || r.operator === 'isNull')),
          ),
          newRule,
        ],
      };
      const parsed = parseHumanFilter(search, columnNames);
      setFilterGroup(next);
      setAppliedFilters(mergeWithManualFilters(next, parsed.filters));
      setAppliedSearch(parsed.search);
      setPage(1);
    },
    [filterGroup, search, columnNames, mergeWithManualFilters],
  );

  const handleCellFilterNotEquals = useCallback(
    (field: string, value: unknown) => {
      const newRule = buildPgFilterRule(field, value, 'neq');
      const next: FilterGroup = {
        ...filterGroup,
        rules: [...filterGroup.rules, newRule],
      };
      const parsed = parseHumanFilter(search, columnNames);
      setFilterGroup(next);
      setAppliedFilters(mergeWithManualFilters(next, parsed.filters));
      setAppliedSearch(parsed.search);
      setPage(1);
    },
    [filterGroup, search, columnNames, mergeWithManualFilters],
  );

  const handleJumpForeignKey = useCallback(
    (target: { schema: string; table: string; column: string }, value: unknown) => {
      const nextFilter: FilterGroup = {
        combinator: 'and',
        rules: [buildPgFilterRule(target.column, value, 'eq')],
      };
      onOpenForeignTable(target.schema, target.table, nextFilter);
    },
    [onOpenForeignTable],
  );

  const handleCopyRaw = useCallback(
    (value: unknown) => {
      navigator.clipboard.writeText(formatRawCopyValue(value)).catch(() => {});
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
      navigator.clipboard
        .writeText(formatPgWhereSnippet(field, value))
        .catch(() => {});
      onToast('info', 'Copied SQL WHERE snippet');
    },
    [onToast],
  );

  const handleInspectRowIndex = useCallback((rowIndex: number) => {
    setFocusedRowIndex(rowIndex);
    setDrawerMode('edit');
    setDrawerOpen(true);
  }, []);

  const handleApplyParsed = useCallback(
    (parsed: { filters: FilterGroup; search: string }) => {
      const merged = mergeWithManualFilters(filterGroup, parsed.filters);
      setPage(1);
      setAppliedFilters(merged);
      setAppliedSearch(parsed.search);
    },
    [filterGroup, mergeWithManualFilters],
  );

  const handleApplyFilters = useCallback(() => {
    const parsed = parseHumanFilter(search, columnNames);
    const merged = mergeWithManualFilters(filterGroup, parsed.filters);
    setPage(1);
    setAppliedFilters(merged);
    setAppliedSearch(parsed.search);
  }, [search, columnNames, filterGroup, mergeWithManualFilters]);

  const handleClearFilters = () => {
    setFilterGroup(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setSearch('');
    setAppliedSearch('');
    setPage(1);
  };

  const toggleSort = (colName: string) => {
    setPage(1);
    setSort((prev) => {
      const existing = prev[0];
      if (!existing || existing.field !== colName) {
        return [{ field: colName, direction: 'asc' }];
      }
      if (existing.direction === 'asc') {
        return [{ field: colName, direction: 'desc' }];
      }
      return [];
    });
  };

  const toggleSelectRow = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIndices.size === rows.length && rows.length > 0) {
      setSelectedIndices(new Set());
    } else {
      setSelectedIndices(new Set(rows.map((_, i) => i)));
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedIndices.size === 0 || primaryKey.length === 0) return;
    const pkRows = Array.from(selectedIndices).map((idx) => {
      const r = rows[idx];
      const pkObj: Record<string, unknown> = {};
      for (const pk of primaryKey) pkObj[pk] = r[pk];
      return pkObj;
    });
    try {
      const res = await api.deletePostgresRows(connection.id, {
        database,
        schema,
        table,
        primaryKeyRows: pkRows,
      });
      onToast('success', `Deleted ${res.affectedCount} row(s) in ${res.executionMs} ms`);
      fetchRows();
    } catch (err) {
      onToast('error', extractErrorMessage(err));
    }
  };

  const handleSaveEdit = async (
    pkValues: Record<string, unknown>,
    changes: Record<string, unknown>,
  ) => {
    const res = await api.updatePostgresRow(connection.id, {
      database,
      schema,
      table,
      primaryKeyValues: pkValues,
      changes,
    });
    onToast('success', `Updated row in ${res.executionMs} ms`);
    fetchRows();
  };

  const handleSaveInsert = async (record: Record<string, unknown>) => {
    const res = await api.insertPostgresRow(connection.id, {
      database,
      schema,
      table,
      record,
    });
    onToast('success', `Inserted row in ${res.executionMs} ms`);
    fetchRows();
  };

  const handleDeleteSingleRow = async (pkValues: Record<string, unknown>) => {
    const res = await api.deletePostgresRows(connection.id, {
      database,
      schema,
      table,
      primaryKeyRows: [pkValues],
    });
    onToast('success', `Deleted row in ${res.executionMs} ms`);
    fetchRows();
  };

  const handleExport = (format: 'csv' | 'json') => {
    if (rows.length === 0) return;
    const colNames = columns.map((c) => c.name);
    if (format === 'csv') {
      downloadTextFile(
        `${schema}_${table}.csv`,
        exportToCsv(rows, colNames),
        'text/csv;charset=utf-8',
      );
    } else {
      downloadTextFile(
        `${schema}_${table}.json`,
        exportToJson(rows, true),
        'application/json',
      );
    }
    onToast('info', `Exported ${rows.length} rows as ${format.toUpperCase()}`);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[var(--bg-canvas)]">
      {/* Razor-slim 36px view bar */}
      <div className="h-9 flex items-center justify-between gap-3 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
        <div className="flex items-center gap-4 h-full min-w-0">
          <div className="flex items-center gap-4 h-full">
            <button
              type="button"
              onClick={() => setSubTab('data')}
              className={`relative h-full inline-flex items-center text-[12px] font-medium transition-colors ${
                subTab === 'data'
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Data
              {subTab === 'data' && (
                <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-[var(--accent)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('structure')}
              className={`relative h-full inline-flex items-center text-[12px] font-medium transition-colors ${
                subTab === 'structure'
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Structure
              {subTab === 'structure' && (
                <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-[var(--accent)]" />
              )}
            </button>
          </div>

          <span className="h-3.5 w-px bg-[var(--border-subtle)] hidden sm:block" aria-hidden="true" />

          <span className="font-mono-tabular text-[11.5px] text-[var(--text-muted)] truncate hidden sm:inline">
            {schema}.{table}
          </span>
        </div>

        {/* Quiet monochrome right controls */}
        {subTab === 'data' && (
          <div className="flex items-center gap-1.5 shrink-0">
            {!connection.readOnly && selectedIndices.size > 0 && primaryKey.length > 0 && (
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
                Delete ({selectedIndices.size})
              </button>
            )}

            {data?.generatedSql && onOpenInSqlConsole && (
              <button
                type="button"
                onClick={() => onOpenInSqlConsole(data.generatedSql, `${table} SQL`)}
                title="Open current query in SQL Console"
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-transparent hover:bg-[var(--bg-hover)] text-[11.5px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <span>SQL</span>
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
              onClick={fetchRows}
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

      {/* DATA SUB-TAB */}
      {subTab === 'data' ? (
        <>
          <VisualFilterBar
            engine="postgres"
            fields={columnNames}
            fieldSamples={fieldSamples}
            filterGroup={filterGroup}
            onChangeFilterGroup={setFilterGroup}
            search={search}
            onChangeSearch={setSearch}
            onApply={handleApplyFilters}
            onApplyParsed={handleApplyParsed}
            onClear={handleClearFilters}
            generatedSql={data?.generatedSql}
          />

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
                      <p className="font-medium">Failed to load rows</p>
                      <p className="font-mono-tabular text-[11.5px] opacity-90">{error}</p>
                      <button
                        type="button"
                        onClick={fetchRows}
                        className="h-6 px-2.5 rounded-[3px] border border-[var(--danger)]/40 hover:bg-[var(--danger)]/15 text-[11.5px] font-medium"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                </div>
              ) : loading && !data ? (
                <div className="p-3 space-y-1.5">
                  {Array.from({ length: 14 }).map((_, idx) => (
                    <div key={idx} className="h-[26px] skeleton" />
                  ))}
                </div>
              ) : (
                <table className="strata-grid w-full text-left">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="w-[74px] min-w-[74px] px-2 py-1.5 select-none">
                        <div className="flex items-center justify-between gap-1.5">
                          <input
                            type="checkbox"
                            checked={rows.length > 0 && selectedIndices.size === rows.length}
                            onChange={toggleSelectAll}
                            aria-label="Select all rows"
                            className="w-3 h-3 accent-[var(--accent)]"
                          />
                          <span className="font-mono-tabular text-[10px] font-normal text-[var(--text-muted)]">
                            #
                          </span>
                        </div>
                      </th>
                      {columns.map((col) => {
                        const activeSort = sort.find((s) => s.field === col.name);
                        return (
                          <th
                            key={col.name}
                            onClick={() => toggleSort(col.name)}
                            className="px-2.5 py-1.5 cursor-pointer hover:bg-[var(--bg-hover)] select-none whitespace-nowrap transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-baseline gap-1.5 min-w-0">
                                <span className="font-mono-tabular text-[11.5px] font-medium text-[var(--text-primary)]">
                                  {col.name}
                                </span>
                                {col.isPrimaryKey && (
                                  <span
                                    className="font-mono-tabular text-[9.5px] font-semibold tracking-wider shrink-0"
                                    style={{ color: 'var(--accent)' }}
                                    title="Primary Key"
                                  >
                                    PK
                                  </span>
                                )}
                                {col.isForeignKey && (
                                  <span
                                    className="font-mono-tabular text-[9.5px] font-semibold tracking-wider shrink-0"
                                    style={{ color: 'var(--syn-oid)' }}
                                    title="Foreign Key"
                                  >
                                    FK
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
                            <div className="font-mono-tabular text-[10px] font-normal text-[var(--text-muted)] leading-tight mt-0.5">
                              {col.udtName || col.dataType}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={Math.max(columns.length + 1, 2)}
                          className="py-12 text-center text-[12px] text-[var(--text-muted)]"
                        >
                          No rows match the current filter.
                        </td>
                      </tr>
                    ) : (
                      rows.map((row, idx) => {
                        const isSelected = selectedIndices.has(idx);
                        const isFocused = focusedRowIndex === idx;
                        const rowNum = (page - 1) * pageSize + idx + 1;
                        const stagedRow = stagedEdits[idx];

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
                                  onChange={() => toggleSelectRow(idx)}
                                  aria-label={`Select row ${rowNum}`}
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
                                  title="Inspect row (Space)"
                                  aria-label={`Inspect row ${rowNum}`}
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
                            {columns.map((col) => {
                              const isEditing =
                                editingCell?.rowIndex === idx &&
                                editingCell?.colName === col.name;
                              const hasStaged =
                                Boolean(stagedRow) &&
                                Object.prototype.hasOwnProperty.call(stagedRow, col.name);
                              const canInlineEdit =
                                !connection.readOnly &&
                                primaryKey.length > 0 &&
                                !col.isPrimaryKey &&
                                !primaryKey.includes(col.name) &&
                                !isJsonColumn(col);
                              const cellVal = hasStaged ? stagedRow[col.name] : row[col.name];

                              return (
                                <td
                                  key={col.name}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    setFocusedRowIndex(idx);
                                    setCellMenu({
                                      x: e.clientX,
                                      y: e.clientY,
                                      field: col.name,
                                      value: cellVal,
                                      engine: 'postgres',
                                      foreignTarget: col.foreignTarget,
                                      rowIndex: idx,
                                    });
                                  }}
                                  onDoubleClick={(e) => {
                                    if (!canInlineEdit) return;
                                    e.stopPropagation();
                                    setFocusedRowIndex(idx);
                                    cancelInlineRef.current = false;
                                    setEditingCell({
                                      rowIndex: idx,
                                      colName: col.name,
                                      draft:
                                        cellVal === null || cellVal === undefined
                                          ? ''
                                          : String(cellVal),
                                    });
                                  }}
                                  className={`px-2.5 py-1 whitespace-nowrap max-w-[340px] ${
                                    hasStaged && !isEditing ? 'bg-[var(--accent-soft)]/55' : ''
                                  }`}
                                >
                                  {isEditing ? (
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingCell.draft}
                                      onChange={(e) =>
                                        setEditingCell((prev) =>
                                          prev ? { ...prev, draft: e.target.value } : null,
                                        )
                                      }
                                      onClick={(e) => e.stopPropagation()}
                                      onDoubleClick={(e) => e.stopPropagation()}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          cancelInlineRef.current = true;
                                          stageInlineEdit(editingCell);
                                          setEditingCell(null);
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          cancelInlineRef.current = true;
                                          setEditingCell(null);
                                        }
                                      }}
                                      onBlur={() => {
                                        if (cancelInlineRef.current) {
                                          cancelInlineRef.current = false;
                                          return;
                                        }
                                        stageInlineEdit(editingCell);
                                        setEditingCell(null);
                                      }}
                                      className="h-[22px] w-full min-w-[96px] px-1.5 rounded-[2px] border border-[var(--accent)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] focus:outline-none"
                                    />
                                  ) : hasStaged ? (
                                    <div
                                      className="inline-flex items-baseline gap-1.5 font-mono-tabular text-[12px] max-w-[320px] truncate"
                                      title={`${formatInlineDiffValue(row[col.name])} → ${formatInlineDiffValue(stagedRow[col.name])}`}
                                    >
                                      <span className="line-through text-[var(--text-muted)] truncate max-w-[140px]">
                                        {formatInlineDiffValue(row[col.name])}
                                      </span>
                                      <span className="text-[var(--accent)] font-medium truncate max-w-[160px]">
                                        {formatInlineDiffValue(stagedRow[col.name])}
                                      </span>
                                    </div>
                                  ) : (
                                    <DataCell
                                      value={row[col.name]}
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
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {drawerOpen && drawerMode === 'edit' && (
              <RowInspectorDrawer
                open={drawerOpen}
                mode="edit"
                docked
                columns={columns}
                primaryKey={primaryKey}
                row={activeInspectRow}
                readOnly={connection.readOnly}
                tableName={`${schema}.${table}`}
                onClose={() => setDrawerOpen(false)}
                onSaveEdit={handleSaveEdit}
                onSaveInsert={handleSaveInsert}
                onDeleteRow={handleDeleteSingleRow}
              />
            )}
          </div>

          {/* 34px Staged Changes Bar */}
          {stagedSummary.editCount > 0 && (
            <div className="h-[34px] shrink-0 flex items-center justify-between gap-3 px-3 border-t border-[var(--accent)]/30 bg-[var(--accent-soft)]">
              <div className="flex items-center gap-2 font-mono-tabular text-[11.5px] text-[var(--text-primary)] min-w-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" />
                <span className="truncate">
                  <strong className="font-semibold text-[var(--accent)]">
                    {stagedSummary.editCount}
                  </strong>{' '}
                  staged {stagedSummary.editCount === 1 ? 'edit' : 'edits'} across{' '}
                  <strong className="font-semibold">{stagedSummary.rowCount}</strong>{' '}
                  {stagedSummary.rowCount === 1 ? 'row' : 'rows'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={committingStaged}
                  onClick={() => {
                    setStagedEdits({});
                    setEditingCell(null);
                  }}
                  className="inline-flex items-center gap-1.5 h-6 px-2 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 transition-colors"
                >
                  <span>Discard</span>
                  <kbd className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                    Esc
                  </kbd>
                </button>
                <button
                  type="button"
                  disabled={committingStaged}
                  onClick={() => void handleCommitStagedEdits()}
                  style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-fg)' }}
                  className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-[3px] text-[11.5px] font-medium hover:opacity-90 disabled:opacity-45 transition-opacity"
                >
                  {committingStaged && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>Commit (⌘S)</span>
                </button>
              </div>
            </div>
          )}

          {/* 28px bottom status bar */}
          <div className="h-7 shrink-0 flex items-center justify-between gap-3 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono-tabular text-[11px] text-[var(--text-secondary)]">
            <div className="flex items-center gap-2 min-w-0">
              <span>{formatNumber(totalCount)} rows</span>
              {data && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-muted)]">
                    {data.executionMs} ms
                  </span>
                </>
              )}
              {selectedIndices.size > 0 && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--accent)]">
                    {selectedIndices.size} selected
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  disabled={rows.length === 0}
                  className="inline-flex items-center gap-1 h-5 px-1.5 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
                  title="Export visible rows to CSV"
                >
                  <Download className="w-2.5 h-2.5" strokeWidth={1.75} />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('json')}
                  disabled={rows.length === 0}
                  className="inline-flex items-center gap-1 h-5 px-1.5 rounded-[3px] text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
                  title="Export visible rows to JSON"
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
                aria-label="Rows per page"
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
      ) : (
        /* STRUCTURE SUB-TAB */
        <div className="flex-1 overflow-y-auto min-h-0">
          {loadingDetail && !detail ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-7 skeleton" />
              ))}
            </div>
          ) : detail ? (
            <div className="divide-y divide-[var(--border-subtle)]">
              {/* Hairline summary metrics strip */}
              <div className="px-4 py-2 bg-[var(--bg-surface)] flex flex-wrap items-center gap-5 font-mono-tabular text-[11.5px] text-[var(--text-muted)]">
                <span>
                  Columns{' '}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {detail.columns.length}
                  </strong>
                </span>
                <span>
                  Indexes{' '}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {detail.indexes.length}
                  </strong>
                </span>
                {detail.estimatedRows !== undefined && (
                  <span>
                    Est. Rows{' '}
                    <strong className="font-medium text-[var(--text-primary)]">
                      {formatNumber(detail.estimatedRows)}
                    </strong>
                  </span>
                )}
                {detail.sizeBytes !== undefined && (
                  <span>
                    Size{' '}
                    <strong className="font-medium text-[var(--text-primary)]">
                      {formatBytes(detail.sizeBytes)}
                    </strong>
                  </span>
                )}
              </div>

              {/* Columns section (flush edge-to-edge strata-grid) */}
              <section>
                <div className="px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Columns
                </div>
                <div className="overflow-x-auto">
                  <table className="strata-grid w-full text-left text-[12px]">
                    <thead>
                      <tr className="text-[11px] font-medium text-[var(--text-muted)]">
                        <th className="w-10 px-3 py-1.5 font-mono-tabular font-normal text-right">
                          #
                        </th>
                        <th className="px-3 py-1.5 font-medium">Name</th>
                        <th className="px-3 py-1.5 font-medium">Type</th>
                        <th className="px-3 py-1.5 font-medium">Nullable</th>
                        <th className="px-3 py-1.5 font-medium">Default</th>
                        <th className="px-3 py-1.5 font-medium">Keys / Foreign Target</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono-tabular text-[11.5px]">
                      {detail.columns.map((col) => (
                        <tr key={col.name} className="h-[30px] hover:bg-[var(--bg-hover)]">
                          <td className="px-3 py-1 text-[10.5px] text-[var(--text-muted)] text-right">
                            {col.ordinalPosition}
                          </td>
                          <td className="px-3 py-1 font-medium text-[var(--text-primary)]">
                            {col.name}
                          </td>
                          <td className="px-3 py-1" style={{ color: 'var(--syn-oid)' }}>
                            {col.dataType}
                            {col.udtName && col.udtName !== col.dataType && (
                              <span className="text-[var(--text-muted)] ml-1">
                                ({col.udtName})
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1">
                            {col.nullable ? (
                              <span className="text-[var(--text-muted)]">nullable</span>
                            ) : (
                              <span style={{ color: 'var(--accent)' }}>not null</span>
                            )}
                          </td>
                          <td className="px-3 py-1 text-[var(--text-secondary)] max-w-[240px] truncate">
                            {col.defaultValue ?? '—'}
                          </td>
                          <td className="px-3 py-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {col.isPrimaryKey && (
                                <span
                                  className="text-[10px] font-semibold tracking-wider"
                                  style={{ color: 'var(--accent)' }}
                                >
                                  PK
                                </span>
                              )}
                              {col.isForeignKey && col.foreignTarget && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenForeignTable(
                                      col.foreignTarget!.schema,
                                      col.foreignTarget!.table,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] hover:underline transition-colors"
                                  style={{ color: 'var(--syn-oid)' }}
                                >
                                  <span className="text-[10px] font-semibold tracking-wider">
                                    FK
                                  </span>
                                  <span>
                                    → {col.foreignTarget.schema}.{col.foreignTarget.table}.
                                    {col.foreignTarget.column}
                                  </span>
                                </button>
                              )}
                              {!col.isPrimaryKey && !col.isForeignKey && (
                                <span className="text-[var(--text-muted)]">—</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Indexes section */}
              <section>
                <div className="px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Indexes
                </div>
                <div className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-surface)]/40">
                  {detail.indexes.length === 0 ? (
                    <div className="px-4 py-4 text-[12px] text-[var(--text-muted)]">
                      No indexes defined.
                    </div>
                  ) : (
                    detail.indexes.map((idx) => (
                      <div key={idx.name} className="px-4 py-2.5 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
                          <span className="text-[12px] font-medium text-[var(--text-primary)]">
                            {idx.name}
                          </span>
                          {idx.primary && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider"
                              style={{ color: 'var(--accent)' }}
                            >
                              Primary
                            </span>
                          )}
                          {idx.unique && (
                            <span
                              className="text-[10px] font-semibold uppercase tracking-wider"
                              style={{ color: 'var(--syn-bool-true)' }}
                            >
                              Unique
                            </span>
                          )}
                          {idx.sizeBytes !== undefined && (
                            <span className="ml-auto text-[11px] text-[var(--text-muted)]">
                              {formatBytes(idx.sizeBytes)}
                            </span>
                          )}
                        </div>
                        <pre className="font-mono-tabular text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-all">
                          {idx.definition}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              </section>

              {/* DDL section */}
              {detail.ddl && (
                <section>
                  <div className="px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      CREATE TABLE DDL
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(detail.ddl ?? '').catch(() => {});
                        setCopiedDdl(true);
                        setTimeout(() => setCopiedDdl(false), 1400);
                      }}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      {copiedDdl ? (
                        <Check
                          className="w-3 h-3"
                          style={{ color: 'var(--success)' }}
                          strokeWidth={1.75}
                        />
                      ) : (
                        <Copy className="w-3 h-3" strokeWidth={1.6} />
                      )}
                      {copiedDdl ? 'Copied' : 'Copy DDL'}
                    </button>
                  </div>
                  <pre className="px-4 py-3 bg-[var(--bg-surface)]/40 font-mono-tabular text-[11.5px] text-[var(--text-primary)] overflow-x-auto leading-relaxed">
                    {detail.ddl}
                  </pre>
                </section>
              )}
            </div>
          ) : null}
        </div>
      )}

      {drawerOpen && drawerMode === 'insert' && (
        <RowInspectorDrawer
          open={drawerOpen}
          mode="insert"
          columns={columns}
          primaryKey={primaryKey}
          row={null}
          readOnly={connection.readOnly}
          tableName={`${schema}.${table}`}
          onClose={() => setDrawerOpen(false)}
          onSaveEdit={handleSaveEdit}
          onSaveInsert={handleSaveInsert}
          onDeleteRow={handleDeleteSingleRow}
        />
      )}

      <CellContextMenu
        menu={cellMenu}
        onClose={() => setCellMenu(null)}
        onFilterEquals={handleCellFilterEquals}
        onFilterNotEquals={handleCellFilterNotEquals}
        onJumpForeignKey={handleJumpForeignKey}
        onCopyRaw={handleCopyRaw}
        onCopyJson={handleCopyJson}
        onCopyFilterSnippet={handleCopyFilterSnippet}
        onInspectRow={handleInspectRowIndex}
      />
    </div>
  );
}
