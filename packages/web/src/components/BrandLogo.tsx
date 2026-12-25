import type { DatabaseEngine } from '@strata/shared';
import { Database, Leaf } from 'lucide-react';

export function BrandLogo({
  size = 22,
  inverted = false,
}: {
  size?: number;
  inverted?: boolean;
}) {
  const topFill = inverted ? '#FAF6F2' : 'var(--accent)';
  const midFill = inverted ? '#FAF6F2' : 'var(--accent)';
  const lowFill = inverted ? '#E0471E' : 'var(--text-primary)';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      width={size}
      height={size}
      className="shrink-0 select-none"
      aria-hidden="true"
    >
      {/* Pure sheared architectural strata planes — zero container box */}
      <polygon points="5,17 31,4 31,11.5 5,24.5" fill={topFill} />
      <polygon
        points="5,26.5 27,15.5 27,22 5,33"
        fill={midFill}
        fillOpacity={inverted ? 0.72 : 0.78}
      />
      <polygon
        points="11,32.5 35,20.5 35,27 11,39"
        fill={lowFill}
        fillOpacity={inverted ? 1 : 0.88}
      />
    </svg>
  );
}

export function EngineIcon({
  engine,
  className = 'w-3.5 h-3.5',
}: {
  engine: DatabaseEngine;
  className?: string;
}) {
  if (engine === 'mongodb') {
    return (
      <Leaf
        className={`${className} shrink-0`}
        style={{ color: 'var(--syn-bool-true)' }}
        strokeWidth={1.65}
      />
    );
  }
  return (
    <Database
      className={`${className} shrink-0`}
      style={{ color: 'var(--syn-oid)' }}
      strokeWidth={1.65}
    />
  );
}

export function EngineBadge({ engine }: { engine: DatabaseEngine }) {
  const isMongo = engine === 'mongodb';
  return (
    <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
      {isMongo ? 'mongo' : 'pg'}
    </span>
  );
}
