import {
  detectBsonKind,
  extractBsonDisplay,
  formatIsoTimestamp,
  isIsoDateString,
} from '../lib/format';

interface DataCellProps {
  value: unknown;
  onInspectJson?: (value: unknown) => void;
}

export function DataCell({ value, onInspectJson }: DataCellProps) {
  const kind = detectBsonKind(value);

  if (kind === 'null' || kind === 'undefined') {
    return (
      <span className="font-mono-tabular text-[11.5px] italic text-[var(--text-muted)] opacity-70 select-none">
        {kind === 'null' ? 'null' : 'undef'}
      </span>
    );
  }

  if (kind === 'boolean') {
    const boolVal = Boolean(value);
    return (
      <span
        className="font-mono-tabular text-[12px]"
        style={{
          color: boolVal ? 'var(--syn-bool-true)' : 'var(--syn-bool-false)',
        }}
      >
        {boolVal ? 'true' : 'false'}
      </span>
    );
  }

  if (kind === 'number') {
    return (
      <span
        className="font-mono-tabular text-[12px]"
        style={{ color: 'var(--syn-number)' }}
      >
        {String(value)}
      </span>
    );
  }

  if (kind === 'objectId') {
    const oid = extractBsonDisplay(value);
    return (
      <span
        className="inline-flex items-baseline gap-1 font-mono-tabular text-[11.5px] max-w-[190px]"
        title={`ObjectId("${oid}")`}
      >
        <span className="text-[10px] text-[var(--text-muted)] select-none">
          oid
        </span>
        <span className="truncate" style={{ color: 'var(--syn-oid)' }}>
          {oid}
        </span>
      </span>
    );
  }

  if (kind === 'date') {
    return (
      <span
        className="font-mono-tabular text-[11.5px]"
        style={{ color: 'var(--syn-date)' }}
      >
        {extractBsonDisplay(value)}
      </span>
    );
  }

  if (kind === 'decimal128') {
    return (
      <span
        className="font-mono-tabular text-[12px]"
        style={{ color: 'var(--syn-number)' }}
      >
        {extractBsonDisplay(value)}
      </span>
    );
  }

  if (kind === 'binary' || kind === 'regex') {
    return (
      <span className="font-mono-tabular text-[11.5px] text-[var(--text-secondary)]">
        {extractBsonDisplay(value)}
      </span>
    );
  }

  if (kind === 'array' || kind === 'object') {
    const label = extractBsonDisplay(value);
    const preview = (() => {
      try {
        const s = JSON.stringify(value);
        return s.length > 56 ? `${s.slice(0, 56)}…` : s;
      } catch {
        return label;
      }
    })();

    return (
      <button
        type="button"
        onClick={(e) => {
          if (onInspectJson) {
            e.stopPropagation();
            onInspectJson(value);
          }
        }}
        title={preview}
        className="inline-flex items-baseline gap-1.5 max-w-[260px] text-left font-mono-tabular text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
      >
        <span className="text-[var(--accent)] shrink-0">{label}</span>
        <span className="truncate text-[var(--text-muted)]">{preview}</span>
      </button>
    );
  }

  const str = String(value);
  if (isIsoDateString(str)) {
    return (
      <span
        className="font-mono-tabular text-[11.5px]"
        style={{ color: 'var(--syn-date)' }}
        title={str}
      >
        {formatIsoTimestamp(str)}
      </span>
    );
  }

  return (
    <span
      className="font-mono-tabular text-[12px] text-[var(--text-primary)] truncate block max-w-[320px]"
      title={str.length > 42 ? str : undefined}
    >
      {str}
    </span>
  );
}
