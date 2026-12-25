import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InferredMongoReference } from '@strata/shared';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  Loader2,
  X,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import { JsonTreeView } from './JsonTreeView';

export interface MongoRefPeekState {
  x: number;
  y: number;
  ref: InferredMongoReference;
}

interface MongoRefPopoverProps {
  peek: MongoRefPeekState | null;
  connectionId: string;
  database: string;
  onClose: () => void;
  onJumpToCollection: (targetCollection: string, oid: string) => void;
}

const SUMMARY_KEYS = [
  'name',
  'fullName',
  'full_name',
  'title',
  'email',
  'status',
  'role',
  'slug',
  'sku',
];

function extractHeadline(doc: Record<string, unknown>): string | null {
  for (const key of SUMMARY_KEYS) {
    const val = doc[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

export function MongoRefPopover({
  peek,
  connectionId,
  database,
  onClose,
  onJumpToCollection,
}: MongoRefPopoverProps) {
  const refEl = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [doc, setDoc] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!peek) return;
    let cancelled = false;
    setLoading(true);
    setDoc(null);
    setError(null);

    api
      .runMongoQuery(connectionId, {
        database,
        collection: peek.ref.targetCollection,
        operation: 'find',
        filter: { _id: { $oid: peek.ref.oid } },
        limit: 1,
      })
      .then((res) => {
        if (cancelled) return;
        setDoc(res.documents[0] ?? null);
      })
      .catch((err) => {
        if (!cancelled) setError(extractErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [peek, connectionId, database]);

  useEffect(() => {
    if (!peek) return;
    const onPointer = (e: MouseEvent) => {
      if (refEl.current && !refEl.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [peek, onClose]);

  if (!peek) return null;

  const width = 380;
  const maxHeight = 360;
  const left = Math.max(12, Math.min(peek.x, window.innerWidth - width - 14));
  const top = Math.max(12, Math.min(peek.y + 8, window.innerHeight - maxHeight - 14));
  const headline = doc ? extractHeadline(doc) : null;

  return createPortal(
    <div
      ref={refEl}
      role="dialog"
      aria-label={`Referenced document in ${peek.ref.targetCollection}`}
      style={{
        left,
        top,
        width,
        maxHeight,
        boxShadow: 'var(--shadow-popover)',
      }}
      className="fixed z-50 flex flex-col rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden"
    >
      {/* Header */}
      <div className="h-9 px-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 font-mono-tabular text-[11.5px]">
          <span className="text-[var(--accent)] font-medium truncate">
            {peek.ref.targetCollection}
          </span>
          <span className="text-[var(--text-muted)]">·</span>
          <span className="text-[var(--text-muted)] truncate">
            {peek.ref.oid.slice(0, 8)}…{peek.ref.oid.slice(-4)}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard
                .writeText(doc ? JSON.stringify(doc, null, 2) : peek.ref.oid)
                .catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
            title="Copy JSON"
            className="h-6 w-6 inline-flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            {copied ? (
              <Check className="w-3 h-3 text-[var(--success)]" strokeWidth={1.75} />
            ) : (
              <Copy className="w-3 h-3" strokeWidth={1.65} />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onJumpToCollection(peek.ref.targetCollection, peek.ref.oid);
              onClose();
            }}
            className="inline-flex items-center gap-1 h-6 px-2 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[11px] font-medium text-[var(--text-primary)] transition-colors"
          >
            <span>Open</span>
            <ArrowUpRight className="w-3 h-3 text-[var(--accent)]" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close peek"
            className="h-6 w-6 inline-flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Headline banner when a human-readable field exists */}
      {headline && (
        <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 text-[12px] font-medium text-[var(--text-primary)] truncate shrink-0">
          {headline}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-auto p-3 bg-[var(--bg-canvas)] min-h-[120px]">
        {loading ? (
          <div className="h-24 flex items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Loading from {peek.ref.targetCollection}…</span>
          </div>
        ) : error ? (
          <div className="flex items-start gap-2 text-[12px] text-[var(--danger)]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : !doc ? (
          <div className="py-8 text-center text-[12px] text-[var(--text-muted)]">
            No matching document found in{' '}
            <span className="font-mono-tabular text-[var(--text-secondary)]">
              {peek.ref.targetCollection}
            </span>
            .
          </div>
        ) : (
          <JsonTreeView data={doc} defaultExpandedDepth={2} />
        )}
      </div>
    </div>,
    document.body,
  );
}
