import { useEffect, useState } from 'react';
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
import type { ThemeMode } from '../types/workspace';
import { extractDocIdString } from '../lib/format';
import { CodeEditor } from './CodeEditor';

interface DocumentDrawerProps {
  open: boolean;
  mode: 'edit' | 'insert';
  docked?: boolean;
  document: Record<string, unknown> | null;
  collectionPath: string;
  readOnly: boolean;
  theme: ThemeMode;
  onClose: () => void;
  onSaveEdit: (id: unknown, replacement: Record<string, unknown>) => Promise<void>;
  onSaveInsert: (doc: Record<string, unknown>) => Promise<void>;
  onDelete?: (id: unknown) => Promise<void>;
}

export function DocumentDrawer({
  open,
  mode,
  docked = false,
  document: doc,
  collectionPath,
  readOnly,
  theme,
  onClose,
  onSaveEdit,
  onSaveInsert,
  onDelete,
}: DocumentDrawerProps) {
  const [initialText, setInitialText] = useState('{\n  \n}');
  const [text, setText] = useState('{\n  \n}');
  const [parseError, setParseError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setParseError(null);
    setSaveError(null);
    const seed =
      mode === 'edit' && doc
        ? JSON.stringify(doc, null, 2)
        : '{\n  "name": "",\n  "createdAt": { "$date": "' +
          new Date().toISOString() +
          '" }\n}';
    setInitialText(seed);
    setText(seed);
  }, [open, mode, doc]);

  if (!open) return null;

  const isDirty = text !== initialText;

  const validateJson = (raw: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setParseError('Root value must be a JSON object { ... }');
        return null;
      }
      setParseError(null);
      return parsed as Record<string, unknown>;
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Invalid JSON');
      return null;
    }
  };

  const handleChange = (next: string) => {
    setText(next);
    validateJson(next);
  };

  const handleFormat = () => {
    const parsed = validateJson(text);
    if (parsed) {
      setText(JSON.stringify(parsed, null, 2));
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleSave = async () => {
    const parsed = validateJson(text);
    if (!parsed) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (mode === 'insert') {
        await onSaveInsert(parsed);
        onClose();
      } else if (doc) {
        await onSaveEdit(doc._id, parsed);
        if (docked) {
          setInitialText(text);
        } else {
          onClose();
        }
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save document');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!doc || !onDelete) return;
    setDeleting(true);
    setSaveError(null);
    try {
      await onDelete(doc._id);
      if (!docked) onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to delete document');
    } finally {
      setDeleting(false);
    }
  };

  const docIdLabel =
    mode === 'edit' && doc?._id !== undefined
      ? extractDocIdString(doc._id)
      : null;

  const panelContent = (
    <div
      role={docked ? 'complementary' : 'dialog'}
      aria-modal={docked ? undefined : true}
      aria-label={mode === 'insert' ? 'Insert Document' : 'Document Inspector'}
      className={
        docked
          ? 'w-[420px] shrink-0 h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] flex flex-col min-h-0 min-w-0'
          : 'relative w-full max-w-[580px] h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] flex flex-col z-10'
      }
      style={docked ? undefined : { boxShadow: 'var(--shadow-popover)' }}
    >
        {/* Crisp 38px header */}
        <div className="h-[38px] flex items-center justify-between gap-2 px-3.5 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)] shrink-0">
              {mode === 'insert' ? 'Insert Document' : 'Document'}
            </h2>
            {isDirty && !readOnly && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0"
                title="Unsaved changes"
              />
            )}
            {readOnly && (
              <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] shrink-0">
                <Lock className="w-2.5 h-2.5" strokeWidth={1.75} />
                RO
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!readOnly && (
              <button
                type="button"
                onClick={handleFormat}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[11px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <Code2 className="w-3 h-3" strokeWidth={1.6} />
                Format
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[11px] font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              {copied ? (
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
              onClick={onClose}
              aria-label="Close drawer"
              className="h-6 w-6 inline-flex items-center justify-center rounded-[3px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Hairline metadata strip */}
        <div className="px-3.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11px] text-[var(--text-muted)] flex items-center gap-2 truncate shrink-0">
          <span className="truncate">{collectionPath}</span>
          {docIdLabel && (
            <>
              <span className="opacity-45">·</span>
              <span className="truncate" style={{ color: 'var(--syn-oid)' }}>
                {docIdLabel}
              </span>
            </>
          )}
        </div>

        {/* Editor viewport */}
        <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg-canvas)]">
          <div className="flex-1 min-h-0 p-2.5 flex flex-col">
            <CodeEditor
              value={text}
              onChange={handleChange}
              language="json"
              theme={theme}
              readOnly={readOnly}
              onRun={readOnly ? undefined : handleSave}
              minHeight="100%"
              className="flex-1"
            />
          </div>

          {parseError && (
            <div
              className="flex items-start gap-2 px-3.5 py-2 border-t border-[var(--border-subtle)] text-[11.5px] font-mono-tabular shrink-0"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>JSON syntax: {parseError}</span>
            </div>
          )}

          {saveError && (
            <div
              className="flex items-start gap-2 px-3.5 py-2 border-t border-[var(--border-subtle)] text-[11.5px] shrink-0"
              style={{
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>{saveError}</span>
            </div>
          )}
        </div>

        {/* Crisp footer */}
        <div className="h-11 flex items-center justify-between gap-2 px-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
          <div>
            {mode === 'edit' && !readOnly && onDelete && doc && (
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
              {readOnly ? 'Close' : 'Cancel'}
            </button>
            {!readOnly && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || Boolean(parseError)}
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
