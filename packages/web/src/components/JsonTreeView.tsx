import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { detectBsonKind, extractBsonDisplay } from '../lib/format';

interface JsonTreeViewProps {
  data: unknown;
  defaultExpandedDepth?: number;
  rootLabel?: string;
}

interface TreeNodeProps {
  name?: string;
  value: unknown;
  depth: number;
  defaultExpandedDepth: number;
}

function TreeNode({ name, value, depth, defaultExpandedDepth }: TreeNodeProps) {
  const kind = detectBsonKind(value);
  const isExpandable = kind === 'object' || kind === 'array';
  const [expanded, setExpanded] = useState(depth < defaultExpandedDepth);
  const [copied, setCopied] = useState(false);

  const handleCopyValue = (e: React.MouseEvent) => {
    e.stopPropagation();
    const text =
      typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  if (!isExpandable) {
    return (
      <div
        className="group flex items-baseline gap-1.5 py-[2px] pr-2 hover:bg-[var(--bg-hover)] font-mono-tabular text-[11.5px] leading-[1.45]"
        style={{ paddingLeft: `${depth * 16 + 22}px` }}
      >
        {name !== undefined && (
          <span className="text-[var(--text-secondary)] shrink-0">
            {name}
            <span className="text-[var(--text-muted)]">:</span>
          </span>
        )}
        <div className="flex items-baseline gap-1.5 min-w-0 flex-1">
          {(kind === 'null' || kind === 'undefined') && (
            <span className="italic text-[var(--text-muted)] opacity-75 select-none">
              {kind === 'null' ? 'null' : 'undef'}
            </span>
          )}
          {kind === 'boolean' && (
            <span
              style={{
                color: value
                  ? 'var(--syn-bool-true)'
                  : 'var(--syn-bool-false)',
              }}
            >
              {String(value)}
            </span>
          )}
          {kind === 'number' && (
            <span style={{ color: 'var(--syn-number)' }}>{String(value)}</span>
          )}
          {kind === 'string' && (
            <span className="text-[var(--text-primary)] break-all">
              <span className="text-[var(--text-muted)]">"</span>
              {String(value)}
              <span className="text-[var(--text-muted)]">"</span>
            </span>
          )}
          {kind === 'objectId' && (
            <span className="inline-flex items-baseline gap-1 min-w-0">
              <span className="text-[10px] text-[var(--text-muted)] select-none shrink-0">
                oid
              </span>
              <span className="truncate" style={{ color: 'var(--syn-oid)' }}>
                {extractBsonDisplay(value)}
              </span>
            </span>
          )}
          {kind === 'date' && (
            <span className="inline-flex items-baseline gap-1 min-w-0">
              <span className="text-[10px] text-[var(--text-muted)] select-none shrink-0">
                date
              </span>
              <span style={{ color: 'var(--syn-date)' }}>
                {extractBsonDisplay(value)}
              </span>
            </span>
          )}
          {kind === 'decimal128' && (
            <span className="inline-flex items-baseline gap-1 min-w-0">
              <span className="text-[10px] text-[var(--text-muted)] select-none shrink-0">
                dec
              </span>
              <span style={{ color: 'var(--syn-number)' }}>
                {extractBsonDisplay(value)}
              </span>
            </span>
          )}
          {(kind === 'binary' || kind === 'regex') && (
            <span className="inline-flex items-baseline gap-1 min-w-0">
              <span className="text-[10px] text-[var(--text-muted)] select-none shrink-0">
                {kind === 'binary' ? 'bin' : 're'}
              </span>
              <span className="text-[var(--text-secondary)]">
                {extractBsonDisplay(value)}
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleCopyValue}
          className="opacity-0 group-hover:opacity-100 p-0.5 rounded-[3px] hover:bg-[var(--bg-active)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-opacity shrink-0"
          title="Copy value"
        >
          {copied ? (
            <Check
              className="w-3 h-3"
              style={{ color: 'var(--success)' }}
              strokeWidth={1.75}
            />
          ) : (
            <Copy className="w-3 h-3" strokeWidth={1.5} />
          )}
        </button>
      </div>
    );
  }

  const entries: Array<[string, unknown]> =
    kind === 'array'
      ? (value as unknown[]).map((v, i) => [String(i), v])
      : Object.entries(value as Record<string, unknown>);

  const summaryText =
    kind === 'array' ? `[${entries.length}]` : `{${entries.length}}`;

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((prev) => !prev);
          }
        }}
        className="group flex items-center gap-1.5 py-[2px] pr-2 hover:bg-[var(--bg-hover)] font-mono-tabular text-[11.5px] leading-[1.45] select-none"
        style={{ paddingLeft: `${depth * 16 + 6}px` }}
      >
        {expanded ? (
          <ChevronDown
            className="w-3 h-3 text-[var(--text-muted)] shrink-0"
            strokeWidth={1.75}
          />
        ) : (
          <ChevronRight
            className="w-3 h-3 text-[var(--text-muted)] shrink-0"
            strokeWidth={1.75}
          />
        )}
        {name !== undefined && (
          <span className="text-[var(--text-secondary)]">
            {name}
            <span className="text-[var(--text-muted)]">:</span>
          </span>
        )}
        <span className="text-[11px] text-[var(--text-muted)]">
          {kind === 'array' ? 'Array' : 'Object'}
          <span className="text-[var(--accent)] ml-0.5">{summaryText}</span>
        </span>
        <button
          type="button"
          onClick={handleCopyValue}
          className="ml-auto opacity-0 group-hover:opacity-100 p-0.5 rounded-[3px] hover:bg-[var(--bg-active)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-opacity shrink-0"
          title="Copy subtree JSON"
        >
          {copied ? (
            <Check
              className="w-3 h-3"
              style={{ color: 'var(--success)' }}
              strokeWidth={1.75}
            />
          ) : (
            <Copy className="w-3 h-3" strokeWidth={1.5} />
          )}
        </button>
      </div>
      {expanded && (
        <div>
          {entries.length === 0 ? (
            <div
              className="text-[11px] italic text-[var(--text-muted)] py-[2px] font-mono-tabular"
              style={{ paddingLeft: `${(depth + 1) * 16 + 22}px` }}
            >
              empty
            </div>
          ) : (
            entries.map(([k, v]) => (
              <TreeNode
                key={k}
                name={k}
                value={v}
                depth={depth + 1}
                defaultExpandedDepth={defaultExpandedDepth}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function JsonTreeView({
  data,
  defaultExpandedDepth = 2,
  rootLabel,
}: JsonTreeViewProps) {
  return (
    <div className="py-1">
      <TreeNode
        name={rootLabel}
        value={data}
        depth={0}
        defaultExpandedDepth={defaultExpandedDepth}
      />
    </div>
  );
}
