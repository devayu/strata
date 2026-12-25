import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastItem } from '../types/workspace';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex items-start gap-2.5 px-3 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-[12.5px] shadow-lg"
          style={{ boxShadow: 'var(--shadow-popover)' }}
        >
          {toast.kind === 'success' && (
            <CheckCircle2
              className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5"
              strokeWidth={1.75}
            />
          )}
          {toast.kind === 'error' && (
            <AlertCircle
              className="w-4 h-4 text-rose-500 shrink-0 mt-0.5"
              strokeWidth={1.75}
            />
          )}
          {toast.kind === 'info' && (
            <Info
              className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5"
              strokeWidth={1.75}
            />
          )}
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] p-0.5 rounded"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      ))}
    </div>
  );
}
