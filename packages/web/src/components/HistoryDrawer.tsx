import { useCallback, useEffect, useState } from 'react';
import type { QueryHistoryEntry, SavedQuery } from '@strata/shared';
import {
  ArrowUpRight,
  Bookmark,
  History,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import { formatRelativeTime } from '../lib/format';

interface HistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenHistoryEntry: (entry: QueryHistoryEntry) => void;
  onOpenSavedQuery: (saved: SavedQuery) => void;
  onToast: (kind: 'info' | 'success' | 'error', message: string) => void;
  refreshSignal: number;
}

export function HistoryDrawer({
  open,
  onClose,
  onOpenHistoryEntry,
  onOpenSavedQuery,
  onToast,
  refreshSignal,
}: HistoryDrawerProps) {
  const [tab, setTab] = useState<'history' | 'saved'>('history');
  const [history, setHistory] = useState<QueryHistoryEntry[]>([]);
  const [saved, setSaved] = useState<SavedQuery[]>([]);
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [hRes, sRes] = await Promise.all([
        api.listHistory({ limit: 80 }),
        api.listSavedQueries(),
      ]);
      setHistory(hRes.history);
      setSaved(sRes.queries);
    } catch (err) {
      onToast('error', extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (open) {
      loadData();
    }
  }, [open, refreshSignal, loadData]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleClearHistory = async () => {
    try {
      await api.clearHistory();
      setHistory([]);
      onToast('info', 'Query history cleared');
    } catch (err) {
      onToast('error', extractErrorMessage(err));
    }
  };

  const handleDeleteSaved = async (
    e: React.MouseEvent,
    id: string,
  ) => {
    e.stopPropagation();
    try {
      await api.deleteSavedQuery(id);
      setSaved((prev) => prev.filter((q) => q.id !== id));
      onToast('info', 'Deleted saved query');
    } catch (err) {
      onToast('error', extractErrorMessage(err));
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[1px]">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="History & Saved Queries"
        className="relative w-full max-w-[460px] h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] flex flex-col z-10"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Slim Header */}
        <div className="h-10 flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] shrink-0">
          <div className="inline-flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-sm font-medium transition-colors ${
                tab === 'history'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <History className="w-3 h-3" strokeWidth={1.75} />
              Recent
              <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                {history.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('saved')}
              className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-sm font-medium transition-colors ${
                tab === 'saved'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Bookmark className="w-3 h-3" strokeWidth={1.75} />
              Saved
              <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                {saved.length}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-0.5">
            {tab === 'history' && history.length > 0 && (
              <button
                type="button"
                onClick={handleClearHistory}
                className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] transition-colors"
              >
                <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={loadData}
              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
              title="Refresh"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Hairline-Divided Query List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {tab === 'history' ? (
            history.length === 0 ? (
              <div className="py-14 text-center font-mono-tabular text-[12px] text-[var(--text-muted)]">
                Queries you run will appear here
              </div>
            ) : (
              history.map((entry) => (
                <div
                  key={entry.id}
                  onClick={() => {
                    onOpenHistoryEntry(entry);
                    onClose();
                  }}
                  className="group px-3.5 py-2.5 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          entry.status === 'success'
                            ? 'bg-[var(--success)]'
                            : 'bg-[var(--danger)]'
                        }`}
                      />
                      <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] px-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
                        {entry.engine === 'mongodb' ? 'mongo' : 'pg'}
                      </span>
                      <span className="font-medium text-[var(--text-primary)] truncate">
                        {entry.connectionName}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                        {entry.executionMs} ms ·{' '}
                        {formatRelativeTime(entry.createdAt)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenHistoryEntry(entry);
                          onClose();
                        }}
                        className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[10.5px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                      >
                        Open
                        <ArrowUpRight className="w-2.5 h-2.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>

                  <pre className="mt-1.5 font-mono-tabular text-[11.5px] leading-[1.45] text-[var(--text-secondary)] max-h-[52px] overflow-hidden whitespace-pre-wrap break-all">
                    {entry.query}
                  </pre>

                  {entry.error && (
                    <p className="mt-1 font-mono-tabular text-[11px] text-[var(--danger)] truncate">
                      {entry.error}
                    </p>
                  )}
                </div>
              ))
            )
          ) : saved.length === 0 ? (
            <div className="py-14 text-center font-mono-tabular text-[12px] text-[var(--text-muted)]">
              Save queries from any SQL or Mongo console
            </div>
          ) : (
            saved.map((q) => (
              <div
                key={q.id}
                onClick={() => {
                  onOpenSavedQuery(q);
                  onClose();
                }}
                className="group px-3.5 py-2.5 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] px-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
                      {q.engine === 'mongodb' ? 'mongo' : 'pg'}
                    </span>
                    <span className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                      {q.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] mr-1">
                      {formatRelativeTime(q.updatedAt)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSavedQuery(q);
                        onClose();
                      }}
                      className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[10.5px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      Open
                      <ArrowUpRight className="w-2.5 h-2.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteSaved(e, q.id)}
                      title="Delete saved query"
                      className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-active)] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                {q.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {q.tags.map((tag) => (
                      <span
                        key={tag}
                        className="font-mono-tabular text-[10px] text-[var(--text-muted)]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                <pre className="mt-1.5 font-mono-tabular text-[11.5px] leading-[1.45] text-[var(--text-secondary)] max-h-[52px] overflow-hidden whitespace-pre-wrap break-all">
                  {q.query}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
