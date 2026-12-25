import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Copy,
  Eye,
  Filter,
  FilterX,
  FileJson,
  ArrowUpRight,
  Code2,
} from 'lucide-react';

export interface CellForeignTarget {
  schema?: string;
  table: string;
  column: string;
}

export interface CellContextMenuState {
  x: number;
  y: number;
  field: string;
  value: unknown;
  engine: 'postgres' | 'mongodb';
  foreignTarget?: CellForeignTarget;
  rowIndex: number;
}

interface CellContextMenuProps {
  menu: CellContextMenuState | null;
  onClose: () => void;
  onFilterEquals: (field: string, value: unknown) => void;
  onFilterNotEquals: (field: string, value: unknown) => void;
  onJumpForeignKey?(target: CellForeignTarget, value: unknown): void;
  onCopyRaw: (value: unknown) => void;
  onCopyJson: (field: string, value: unknown) => void;
  onCopyFilterSnippet: (field: string, value: unknown) => void;
  onInspectRow: (rowIndex: number) => void;
}

function summarizeValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('$oid' in rec && typeof rec.$oid === 'string') return rec.$oid.slice(0, 10) + '…';
    if ('$date' in rec && typeof rec.$date === 'string') return rec.$date.slice(0, 19);
    const s = JSON.stringify(value);
    return s.length > 22 ? s.slice(0, 22) + '…' : s;
  }
  const s = String(value);
  return s.length > 22 ? s.slice(0, 22) + '…' : s;
}

export function CellContextMenu({
  menu,
  onClose,
  onFilterEquals,
  onFilterNotEquals,
  onJumpForeignKey,
  onCopyRaw,
  onCopyJson,
  onCopyFilterSnippet,
  onInspectRow,
}: CellContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const handlePointer = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const menuWidth = 248;
  const menuHeight = 250;
  const left = Math.min(menu.x, window.innerWidth - menuWidth - 10);
  const top = Math.min(menu.y, window.innerHeight - menuHeight - 10);
  const valLabel = summarizeValue(menu.value);
  const isNullish = menu.value === null || menu.value === undefined;
  const isComplex =
    !isNullish &&
    typeof menu.value === 'object' &&
    !('$oid' in (menu.value as Record<string, unknown>)) &&
    !('$date' in (menu.value as Record<string, unknown>)) &&
    !('$numberDecimal' in (menu.value as Record<string, unknown>));

  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={{
        left: Math.max(8, left),
        top: Math.max(8, top),
        width: menuWidth,
        boxShadow: 'var(--shadow-popover)',
      }}
      className="fixed z-50 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1 text-[12px] select-none"
    >
      <div className="px-2.5 py-1 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] mb-1">
        <span className="font-mono-tabular text-[11px] text-[var(--text-primary)] truncate">
          {menu.field}
        </span>
        <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] truncate max-w-[110px]">
          {valLabel}
        </span>
      </div>

      {!isComplex && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onFilterEquals(menu.field, menu.value);
              onClose();
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Filter className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" strokeWidth={1.65} />
            <span className="truncate">
              Filter <span className="font-mono-tabular text-[var(--text-secondary)]">= {valLabel}</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onFilterNotEquals(menu.field, menu.value);
              onClose();
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <FilterX className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.65} />
            <span className="truncate">
              Exclude <span className="font-mono-tabular text-[var(--text-secondary)]">!= {valLabel}</span>
            </span>
          </button>
        </>
      )}

      {menu.foreignTarget && !isNullish && onJumpForeignKey && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onJumpForeignKey(menu.foreignTarget!, menu.value);
            onClose();
          }}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors"
        >
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          <span className="truncate">
            Jump to{' '}
            <span className="font-mono-tabular">
              {menu.foreignTarget.table}.{menu.foreignTarget.column}
            </span>
          </span>
        </button>
      )}

      <div className="my-1 border-t border-[var(--border-subtle)]" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCopyRaw(menu.value);
          onClose();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
      >
        <Copy className="w-3.5 h-3.5 shrink-0" strokeWidth={1.65} />
        <span>Copy value</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCopyJson(menu.field, menu.value);
          onClose();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
      >
        <FileJson className="w-3.5 h-3.5 shrink-0" strokeWidth={1.65} />
        <span>Copy as JSON</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCopyFilterSnippet(menu.field, menu.value);
          onClose();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
      >
        <Code2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.65} />
        <span>
          Copy {menu.engine === 'postgres' ? 'SQL WHERE' : 'Mongo filter'}
        </span>
      </button>

      <div className="my-1 border-t border-[var(--border-subtle)]" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onInspectRow(menu.rowIndex);
          onClose();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
      >
        <Eye className="w-3.5 h-3.5 shrink-0" strokeWidth={1.65} />
        <span className="flex-1">Inspect {menu.engine === 'postgres' ? 'row' : 'document'}</span>
        <kbd className="font-mono-tabular text-[10px] text-[var(--text-muted)]">Space</kbd>
      </button>
    </div>,
    document.body,
  );
}
