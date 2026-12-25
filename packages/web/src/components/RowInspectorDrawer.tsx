import { useEffect, useState } from 'react';
import type { ColumnInfo } from '@strata/shared';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Loader2,
  Lock,
  Trash2,
  X,
} from 'lucide-react';

interface RowInspectorDrawerProps {
  open: boolean;
  mode: 'edit' | 'insert';
  docked?: boolean;
  columns: ColumnInfo[];
  primaryKey: string[];
  row: Record<string, unknown> | null;
  readOnly: boolean;
  tableName: string;
  onClose: () => void;
  onSaveEdit: (
    primaryKeyValues: Record<string, unknown>,
    changes: Record<string, unknown>,
  ) => Promise<void>;
  onSaveInsert: (record: Record<string, unknown>) => Promise<void>;
  onDeleteRow?: (primaryKeyValues: Record<string, unknown>) => Promise<void>;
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

function serializeForInput(val: unknown, isJson: boolean): string {
  if (val === null || val === undefined) return '';
  if (isJson || typeof val === 'object') {
    try {
      return JSON.stringify(val, null, 2);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

export function RowInspectorDrawer({
  open,
  mode,
  docked = false,
  columns,
  primaryKey,
  row,
  readOnly,
  tableName,
  onClose,
  onSaveEdit,
  onSaveInsert,
  onDeleteRow,
}: RowInspectorDrawerProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [nullFlags, setNullFlags] = useState<Record<string, boolean>>({});
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDirtyMap({});
    const nextDrafts: Record<string, string> = {};
    const nextNulls: Record<string, boolean> = {};

    for (const col of columns) {
      if (mode === 'edit' && row) {
        const v = row[col.name];
        nextNulls[col.name] = v === null || v === undefined;
        nextDrafts[col.name] = serializeForInput(v, isJsonColumn(col));
      } else {
        nextNulls[col.name] = false;
        nextDrafts[col.name] = '';
      }
    }

    setDrafts(nextDrafts);
    setNullFlags(nextNulls);
  }, [open, mode, row, columns]);

  if (!open) return null;

  const hasPrimaryKey = primaryKey.length > 0;
  const canMutate = !readOnly && (mode === 'insert' || hasPrimaryKey);
  const dirtyCount = Object.values(dirtyMap).filter(Boolean).length;

  const setFieldValue = (colName: string, value: string) => {
    setDrafts((prev) => ({ ...prev, [colName]: value }));
    setNullFlags((prev) => ({ ...prev, [colName]: false }));
    setDirtyMap((prev) => ({ ...prev, [colName]: true }));
  };

  const toggleFieldNull = (colName: string, nextNull: boolean) => {
    setNullFlags((prev) => ({ ...prev, [colName]: nextNull }));
    setDirtyMap((prev) => ({ ...prev, [colName]: true }));
  };

  const formatJsonField = (colName: string) => {
    const raw = drafts[colName] ?? '';
    if (!raw.trim()) return;
    try {
      const parsed = JSON.parse(raw);
      setFieldValue(colName, JSON.stringify(parsed, null, 2));
      setError(null);
    } catch (err) {
      setError(
        `Invalid JSON in "${colName}": ${err instanceof Error ? err.message : 'parse error'}`,
      );
    }
  };

  const parseFieldValue = (col: ColumnInfo): unknown => {
    if (nullFlags[col.name]) return null;
    const raw = drafts[col.name] ?? '';

    if (isBooleanColumn(col)) {
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      return raw === '' ? null : Boolean(raw);
    }

    if (isJsonColumn(col)) {
      if (!raw.trim()) return null;
      return JSON.parse(raw);
    }

    if (isNumericColumn(col)) {
      if (raw.trim() === '') return null;
      const n = Number(raw);
      if (!Number.isFinite(n)) {
        throw new Error(`"${col.name}" must be a valid number`);
      }
      return n;
    }

    return raw;
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      if (mode === 'insert') {
        const record: Record<string, unknown> = {};
        for (const col of columns) {
          if (dirtyMap[col.name]) {
            record[col.name] = parseFieldValue(col);
          }
        }
        await onSaveInsert(record);
        onClose();
      } else if (row) {
        const changes: Record<string, unknown> = {};
        for (const col of columns) {
          if (dirtyMap[col.name]) {
            changes[col.name] = parseFieldValue(col);
          }
        }
        if (Object.keys(changes).length === 0) {
          onClose();
          return;
        }
        const pkValues: Record<string, unknown> = {};
        for (const pk of primaryKey) {
          pkValues[pk] = row[pk];
        }
        await onSaveEdit(pkValues, changes);
        if (docked) {
          setDirtyMap({});
        } else {
          onClose();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!row || !onDeleteRow || !hasPrimaryKey) return;
    setDeleting(true);
    setError(null);
    try {
      const pkValues: Record<string, unknown> = {};
      for (const pk of primaryKey) {
        pkValues[pk] = row[pk];
      }
      await onDeleteRow(pkValues);
      if (!docked) onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete row');
    } finally {
      setDeleting(false);
    }
  };

  const handleCopyRowJson = () => {
    if (!row) return;
    navigator.clipboard.writeText(JSON.stringify(row, null, 2)).catch(() => {});
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1400);
  };

  const panelContent = (
    <div
      role={docked ? 'complementary' : 'dialog'}
      aria-modal={docked ? undefined : true}
      aria-label={mode === 'insert' ? 'Insert Row' : 'Row Inspector'}
      className={
        docked
          ? 'w-[420px] shrink-0 h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] flex flex-col min-h-0'
          : 'relative w-full max-w-[520px] h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] flex flex-col z-10'
      }
      style={docked ? undefined : { boxShadow: 'var(--shadow-popover)' }}
    >
        {/* Crisp 38px header */}
        <div className="h-[38px] flex items-center justify-between gap-2 px-3.5 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)] shrink-0">
              {mode === 'insert' ? 'Insert Row' : 'Row Inspector'}
            </h2>
            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] truncate">
              {tableName}
            </span>
            {readOnly && (
              <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] shrink-0">
                <Lock className="w-2.5 h-2.5" strokeWidth={1.75} />
                RO
              </span>
            )}
            {dirtyCount > 0 && (
              <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[10.5px] text-[var(--text-secondary)] shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                {dirtyCount}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {mode === 'edit' && row && (
              <button
                type="button"
                onClick={handleCopyRowJson}
                title="Copy row as JSON"
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[11px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                {copiedJson ? (
                  <Check
                    className="w-3 h-3"
                    style={{ color: 'var(--success)' }}
                    strokeWidth={1.75}
                  />
                ) : (
                  <Copy className="w-3 h-3" strokeWidth={1.6} />
                )}
                JSON
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="h-6 w-6 inline-flex items-center justify-center rounded-[3px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Missing PK warning */}
        {mode === 'edit' && !hasPrimaryKey && !readOnly && (
          <div
            className="px-3.5 py-2 border-b border-[var(--border-subtle)] text-[11.5px] flex items-center gap-2 shrink-0"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            <span>
              No primary key defined — inline editing and deletion are disabled.
            </span>
          </div>
        )}

        {/* Hairline field list */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {columns.map((col) => {
            const isDirty = Boolean(dirtyMap[col.name]);
            const isNull = Boolean(nullFlags[col.name]);
            const isJson = isJsonColumn(col);
            const isBool = isBooleanColumn(col);
            const val = drafts[col.name] ?? '';

            return (
              <div key={col.name} className="px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isDirty && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0"
                        title="Modified"
                      />
                    )}
                    <span className="font-mono-tabular text-[11.5px] font-medium text-[var(--text-primary)] truncate">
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
                    <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] shrink-0">
                      {col.udtName || col.dataType}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    {isJson && !isNull && canMutate && (
                      <button
                        type="button"
                        onClick={() => formatJsonField(col.name)}
                        className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        <Code2 className="w-3 h-3" strokeWidth={1.6} />
                        Format
                      </button>
                    )}
                    {col.nullable && canMutate && (
                      <label className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={isNull}
                          onChange={(e) =>
                            toggleFieldNull(col.name, e.target.checked)
                          }
                          className="w-3 h-3 accent-[var(--accent)]"
                        />
                        null
                      </label>
                    )}
                  </div>
                </div>

                {isNull ? (
                  <div className="h-7 px-2 rounded-[3px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 flex items-center text-[11.5px] font-mono-tabular text-[var(--text-muted)] italic">
                    null
                  </div>
                ) : isBool ? (
                  <div className="inline-flex items-center h-7 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden font-mono-tabular text-[11.5px]">
                    {(['true', 'false'] as const).map((b, idx) => (
                      <button
                        key={b}
                        type="button"
                        disabled={!canMutate}
                        onClick={() => setFieldValue(col.name, b)}
                        className={`h-full px-3 transition-colors ${
                          idx > 0 ? 'border-l border-[var(--border-subtle)]' : ''
                        } ${
                          val === b
                            ? 'bg-[var(--bg-elevated)] font-medium'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                        style={
                          val === b
                            ? {
                                color:
                                  b === 'true'
                                    ? 'var(--syn-bool-true)'
                                    : 'var(--syn-bool-false)',
                              }
                            : undefined
                        }
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                ) : isJson || val.length > 80 || val.includes('\n') ? (
                  <textarea
                    rows={isJson ? 5 : 3}
                    value={val}
                    disabled={!canMutate}
                    onChange={(e) => setFieldValue(col.name, e.target.value)}
                    placeholder={
                      mode === 'insert' && col.defaultValue
                        ? `Default: ${col.defaultValue}`
                        : isJson
                          ? '{ }'
                          : ''
                    }
                    className="w-full px-2 py-1.5 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-65 resize-y"
                  />
                ) : (
                  <input
                    type="text"
                    value={val}
                    disabled={!canMutate}
                    onChange={(e) => setFieldValue(col.name, e.target.value)}
                    placeholder={
                      mode === 'insert' && col.defaultValue
                        ? `Default: ${col.defaultValue}`
                        : ''
                    }
                    className="w-full h-7 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-65"
                  />
                )}
              </div>
            );
          })}
        </div>

        {error && (
          <div
            className="px-3.5 py-2 border-t border-[var(--border-subtle)] text-[11.5px] flex items-start gap-2 shrink-0"
            style={{
              backgroundColor: 'var(--danger-soft)',
              color: 'var(--danger)',
            }}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>{error}</span>
          </div>
        )}

        {/* Crisp footer */}
        <div className="h-11 flex items-center justify-between gap-2 px-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
          <div>
            {mode === 'edit' && canMutate && onDeleteRow && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[3px] border border-[var(--border-subtle)] hover:border-[var(--danger)]/40 hover:bg-[var(--danger-soft)] text-[11.5px] font-medium disabled:opacity-45 transition-colors"
                style={{ color: 'var(--danger)' }}
              >
                {deleting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                )}
                Delete
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="h-7 px-2.5 rounded-[3px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              {canMutate ? 'Cancel' : 'Close'}
            </button>
            {canMutate && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || (mode === 'edit' && dirtyCount === 0)}
                className="inline-flex items-center gap-1.5 h-7 px-3 rounded-[3px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12px] font-medium disabled:opacity-40 transition-colors"
              >
                {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                {mode === 'insert' ? 'Insert' : 'Save'}
              </button>
            )}
          </div>
        </div>
      </div>
  );

  if (docked) return panelContent;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      {panelContent}
    </div>
  );
}
