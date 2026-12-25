import type { EnvironmentTag } from '@strata/shared';

export function formatNumber(n?: number | null): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en-US').format(n);
}

export function formatCompactNumber(n?: number | null): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function formatBytes(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatRelativeTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString();
}

export function formatIsoTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function isIsoDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.test(value);
}

export type BsonTagKind =
  | 'null'
  | 'undefined'
  | 'boolean'
  | 'number'
  | 'string'
  | 'objectId'
  | 'date'
  | 'decimal128'
  | 'binary'
  | 'regex'
  | 'array'
  | 'object';

export function detectBsonKind(value: unknown): BsonTagKind {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'string';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('$oid' in obj) return 'objectId';
    if ('$date' in obj) return 'date';
    if ('$numberDecimal' in obj) return 'decimal128';
    if ('$binary' in obj) return 'binary';
    if ('$regularExpression' in obj || '$regex' in obj) return 'regex';
    return 'object';
  }
  return 'string';
}

export function extractBsonDisplay(value: unknown): string {
  const kind = detectBsonKind(value);
  if (kind === 'null') return 'NULL';
  if (kind === 'undefined') return 'undefined';
  if (kind === 'objectId') return String((value as Record<string, unknown>).$oid);
  if (kind === 'date') {
    const raw = (value as Record<string, unknown>).$date;
    if (typeof raw === 'string') return formatIsoTimestamp(raw);
    if (raw && typeof raw === 'object' && '$numberLong' in raw) {
      const ms = Number((raw as Record<string, unknown>).$numberLong);
      return Number.isFinite(ms) ? formatIsoTimestamp(new Date(ms).toISOString()) : String(raw);
    }
    return String(raw);
  }
  if (kind === 'decimal128') return String((value as Record<string, unknown>).$numberDecimal);
  if (kind === 'binary') return 'Binary';
  if (kind === 'regex') {
    const obj = value as Record<string, unknown>;
    if ('$regularExpression' in obj && obj.$regularExpression && typeof obj.$regularExpression === 'object') {
      const re = obj.$regularExpression as { pattern?: string; options?: string };
      return `/${re.pattern ?? ''}/${re.options ?? ''}`;
    }
    return `/${String(obj.$regex ?? '')}/${String(obj.$options ?? '')}`;
  }
  if (kind === 'array') return `Array(${(value as unknown[]).length})`;
  if (kind === 'object') return `Object{${Object.keys(value as Record<string, unknown>).length}}`;
  return String(value);
}

export function extractDocIdString(id: unknown): string {
  if (id === null || id === undefined) return '';
  if (typeof id === 'string' || typeof id === 'number') return String(id);
  if (typeof id === 'object' && '$oid' in (id as Record<string, unknown>)) {
    return String((id as Record<string, unknown>).$oid);
  }
  return JSON.stringify(id);
}

export function getEnvStyle(env: EnvironmentTag): {
  label: string;
  colorVar: string;
  softVar: string;
} {
  switch (env) {
    case 'local':
      return { label: 'LOCAL', colorVar: 'var(--env-local)', softVar: 'var(--env-local-soft)' };
    case 'development':
      return { label: 'DEV', colorVar: 'var(--env-dev)', softVar: 'var(--env-dev-soft)' };
    case 'staging':
      return { label: 'STAGING', colorVar: 'var(--env-staging)', softVar: 'var(--env-staging-soft)' };
    case 'production':
      return { label: 'PRODUCTION', colorVar: 'var(--env-prod)', softVar: 'var(--env-prod-soft)' };
  }
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function makeId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}
