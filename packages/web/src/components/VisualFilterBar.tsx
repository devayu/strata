import { useEffect, useMemo, useRef, useState } from 'react';
import {
  parseHumanFilter,
  type FilterGroup,
  type FilterOperator,
  type FilterRule,
  type FilterValueType,
  type ParsedHumanToken,
} from '@strata/shared';
import { Code2, Plus, Search, X } from 'lucide-react';
import { makeId } from '../lib/format';

interface VisualFilterBarProps {
  engine: 'postgres' | 'mongodb';
  fields: string[];
  fieldSamples?: Record<string, string[]>;
  filterGroup: FilterGroup;
  onChangeFilterGroup: (next: FilterGroup) => void;
  search: string;
  onChangeSearch: (next: string) => void;
  onApply: () => void;
  onApplyParsed?: (parsed: { filters: FilterGroup; search: string }) => void;
  onClear: () => void;
  generatedSql?: string;
}

const PG_OPERATORS: Array<{ value: FilterOperator; label: string; unary?: boolean }> = [
  { value: 'eq', label: '=' },
  { value: 'neq', label: '!=' },
  { value: 'gt', label: '>' },
  { value: 'gte', label: '>=' },
  { value: 'lt', label: '<' },
  { value: 'lte', label: '<=' },
  { value: 'contains', label: 'contains' },
  { value: 'startsWith', label: 'starts with' },
  { value: 'endsWith', label: 'ends with' },
  { value: 'in', label: 'in (csv)' },
  { value: 'notIn', label: 'not in (csv)' },
  { value: 'isNull', label: 'is null', unary: true },
  { value: 'isNotNull', label: 'is not null', unary: true },
];

const MONGO_OPERATORS: Array<{ value: FilterOperator; label: string; unary?: boolean }> = [
  ...PG_OPERATORS,
  { value: 'exists', label: 'exists' },
  { value: 'regex', label: 'regex' },
];

const VALUE_TYPES: Array<{ value: FilterValueType; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'string', label: 'String' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Bool' },
  { value: 'objectId', label: 'ObjectId' },
  { value: 'date', label: 'Date' },
  { value: 'json', label: 'JSON' },
];

const TOKEN_OP_LABELS: Record<FilterOperator, string> = {
  eq: '=',
  neq: '!=',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  contains: '~',
  startsWith: 'starts',
  endsWith: 'ends',
  in: 'in',
  notIn: 'not in',
  isNull: 'is null',
  isNotNull: 'is not null',
  exists: 'exists',
  regex: 'regex',
};

const VALUE_OPERATOR_HINTS: Array<{
  token: string;
  hint: string;
  complete: boolean;
}> = [
  { token: '!=', hint: 'not equal', complete: false },
  { token: '>=', hint: 'greater or equal', complete: false },
  { token: '>', hint: 'greater than', complete: false },
  { token: '<=', hint: 'less or equal', complete: false },
  { token: '<', hint: 'less than', complete: false },
  { token: '~', hint: 'contains', complete: false },
  { token: 'null', hint: 'is null', complete: true },
];

interface TokenSpan {
  start: number;
  end: number;
  raw: string;
  unquoted: string;
}

interface AutocompleteSuggestion {
  id: string;
  kind: 'field' | 'shorthand' | 'value' | 'operator';
  prefix?: string;
  label: string;
  meta?: string;
  insertText: string;
  keepOpen: boolean;
}

function scanTokenSpans(input: string): TokenSpan[] {
  const spans: TokenSpan[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    while (i < n && /\s/.test(input[i])) i += 1;
    if (i >= n) break;

    const start = i;
    let unquoted = '';
    let quote: '"' | "'" | null = null;

    while (i < n) {
      const ch = input[i];
      if (quote) {
        if (ch === '\\' && i + 1 < n) {
          unquoted += input[i + 1];
          i += 2;
        } else if (ch === quote) {
          quote = null;
          i += 1;
        } else {
          unquoted += ch;
          i += 1;
        }
        continue;
      }

      if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }

      if (/\s/.test(ch)) {
        break;
      }

      unquoted += ch;
      i += 1;
    }

    spans.push({
      start,
      end: i,
      raw: input.slice(start, i),
      unquoted,
    });
  }

  return spans;
}

function getActiveTokenAtCaret(
  input: string,
  caret: number,
): { start: number; end: number; text: string } {
  const safeCaret = Math.max(0, Math.min(caret, input.length));
  const spans = scanTokenSpans(input);
  for (const span of spans) {
    if (safeCaret >= span.start && safeCaret <= span.end) {
      return { start: span.start, end: span.end, text: span.raw };
    }
  }
  return { start: safeCaret, end: safeCaret, text: '' };
}

function removeParsedTokenFromInput(input: string, targetParsedIndex: number): string {
  const spans = scanTokenSpans(input);
  const parsedSpans: TokenSpan[] = [];

  for (const span of spans) {
    const raw = span.unquoted;
    if (raw === 'OR' || raw === '||' || raw === 'AND' || raw === '&&') {
      continue;
    }
    const exprMatch = raw.match(
      /^(-|!)?([A-Za-z_][A-Za-z0-9_.-]*)\s*(:|!=|>=|<=|>|<|=|~)\s*(.*)$/,
    );
    if (exprMatch && exprMatch[3] === ':' && exprMatch[4] === '') {
      continue;
    }
    parsedSpans.push(span);
  }

  const target = parsedSpans[targetParsedIndex];
  if (!target) return input;

  const before = input.slice(0, target.start);
  const after = input.slice(target.end);
  let next = `${before} ${after}`.replace(/\s+/g, ' ').trim();
  // Clean up orphaned boolean connectors at edges or doubled connectors
  next = next
    .replace(/^(OR|AND|\|\||&&)\s+/i, '')
    .replace(/\s+(OR|AND|\|\||&&)$/i, '')
    .replace(/\s+(OR|AND|\|\||&&)\s+(OR|AND|\|\||&&)\s+/gi, ' $1 ')
    .trim();
  return next;
}

function quoteIfNeeded(value: string): string {
  if (/[\s"']/.test(value)) {
    return `"${value.replace(/"/g, '\\"')}"`;
  }
  return value;
}

function resolveCanonicalField(raw: string, fields: string[]): string | undefined {
  const exact = fields.find((f) => f === raw);
  if (exact) return exact;
  const lower = raw.toLowerCase();
  return fields.find((f) => f.toLowerCase() === lower);
}

function filterFieldsByQuery(fields: string[], query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return fields;
  const prefixMatches: string[] = [];
  const subMatches: string[] = [];
  for (const f of fields) {
    const lower = f.toLowerCase();
    if (lower.startsWith(q)) prefixMatches.push(f);
    else if (lower.includes(q)) subMatches.push(f);
  }
  return [...prefixMatches, ...subMatches];
}

function formatPillText(token: ParsedHumanToken): {
  lead?: string;
  field?: string;
  op?: string;
  value?: string;
} {
  if (token.isSearch) {
    return { lead: 'search', value: token.value ?? token.raw };
  }
  if (token.operator === 'isNotNull') {
    return { lead: 'has', field: token.field };
  }
  if (token.operator === 'isNull') {
    return { lead: 'missing', field: token.field };
  }
  return {
    field: token.field,
    op: token.operator ? TOKEN_OP_LABELS[token.operator] : '=',
    value: token.value ?? '',
  };
}

export function VisualFilterBar({
  engine,
  fields,
  fieldSamples,
  filterGroup,
  onChangeFilterGroup,
  search,
  onChangeSearch,
  onApply,
  onApplyParsed,
  onClear,
  generatedSql,
}: VisualFilterBarProps) {
  const [showSql, setShowSql] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [caretPos, setCaretPos] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const operators = engine === 'postgres' ? PG_OPERATORS : MONGO_OPERATORS;
  const listId = `filter-fields-${engine}`;

  const parsed = useMemo(() => parseHumanFilter(search, fields), [search, fields]);
  const hasStructuredTokens = parsed.filters.rules.length > 0;

  const activeToken = useMemo(
    () => getActiveTokenAtCaret(search, caretPos),
    [search, caretPos],
  );

  const { headerLabel, suggestions, autoHighlightFirst } = useMemo(() => {
    const text = activeToken.text;

    // 1. Shorthand mode: has:<field> or missing:<field>
    const shorthandMatch = text.match(/^(has|missing):(.*)$/i);
    if (shorthandMatch) {
      const mode = shorthandMatch[1].toLowerCase();
      const fieldQuery = shorthandMatch[2];
      const matched = filterFieldsByQuery(fields, fieldQuery).slice(0, 12);
      const items: AutocompleteSuggestion[] = matched.map((f) => ({
        id: `sh-${mode}-${f}`,
        kind: 'field',
        prefix: `${mode}:`,
        label: f,
        meta: mode === 'has' ? 'is not null' : 'is null',
        insertText: `${mode}:${f} `,
        keepOpen: false,
      }));
      return {
        headerLabel: `${mode.toUpperCase()} · FIELD`,
        suggestions: items,
        autoHighlightFirst: fieldQuery === '',
      };
    }

    // 2. Value / Operator mode: [-]field:<val>
    const valueMatch = text.match(/^(-|!)?([A-Za-z_][A-Za-z0-9_.-]*):(.*)$/);
    if (valueMatch) {
      const negPrefix = valueMatch[1] ?? '';
      const rawField = valueMatch[2];
      const rawAfterColon = valueMatch[3];
      const canonical = resolveCanonicalField(rawField, fields) ?? rawField;

      // Strip leading quote if user opened quotes
      const cleanedAfter = rawAfterColon.replace(/^["']/, '');
      const opPrefixMatch = cleanedAfter.match(/^(>=|<=|!=|>|<|~|!)(.*)$/);
      const opPrefix = opPrefixMatch ? opPrefixMatch[1] : '';
      const valQuery = opPrefixMatch ? opPrefixMatch[2] : cleanedAfter;
      const valLower = valQuery.toLowerCase();

      const samples = fieldSamples?.[canonical] ?? [];
      const matchedSamples = samples.filter((s) => {
        if (!valLower) return true;
        return s.toLowerCase().includes(valLower);
      });
      // Sort prefix matches first
      matchedSamples.sort((a, b) => {
        const aStarts = a.toLowerCase().startsWith(valLower) ? 0 : 1;
        const bStarts = b.toLowerCase().startsWith(valLower) ? 0 : 1;
        return aStarts - bStarts;
      });

      const items: AutocompleteSuggestion[] = [];

      for (const sample of matchedSamples.slice(0, 6)) {
        const formatted = quoteIfNeeded(sample);
        items.push({
          id: `val-${canonical}-${sample}`,
          kind: 'value',
          prefix: `${negPrefix}${canonical}:${opPrefix}`,
          label: formatted,
          meta: 'sample',
          insertText: `${negPrefix}${canonical}:${opPrefix}${formatted} `,
          keepOpen: false,
        });
      }

      // Show operator hints when no operator is committed yet
      if (!opPrefix) {
        const rawLower = cleanedAfter.toLowerCase();
        const matchingOps = VALUE_OPERATOR_HINTS.filter((op) => {
          if (!rawLower) return true;
          return (
            op.token.toLowerCase().startsWith(rawLower) ||
            op.hint.toLowerCase().includes(rawLower)
          );
        });
        for (const op of matchingOps) {
          items.push({
            id: `op-${canonical}-${op.token}`,
            kind: 'operator',
            prefix: `${negPrefix}${canonical}:`,
            label: op.token,
            meta: op.hint,
            insertText: op.complete
              ? `${negPrefix}${canonical}:${op.token} `
              : `${negPrefix}${canonical}:${op.token}`,
            keepOpen: !op.complete,
          });
        }
      }

      return {
        headerLabel: `${canonical} · VALUES & OPERATORS`,
        suggestions: items,
        autoHighlightFirst: valQuery === '' && items.length > 0,
      };
    }

    // 3. Field prefix mode (empty or typing field name)
    const negMatch = text.match(/^(-|!)?(.*)$/);
    const negPrefix = negMatch?.[1] ?? '';
    const fieldQuery = negMatch?.[2] ?? '';
    const qLower = fieldQuery.toLowerCase();

    const matchedFields = filterFieldsByQuery(fields, fieldQuery).slice(0, 12);
    const items: AutocompleteSuggestion[] = matchedFields.map((f) => {
      const sampleList = fieldSamples?.[f];
      const preview =
        sampleList && sampleList.length > 0
          ? sampleList.slice(0, 2).join(', ')
          : undefined;
      return {
        id: `field-${f}`,
        kind: 'field',
        prefix: negPrefix || undefined,
        label: `${f}:`,
        meta: preview,
        insertText: `${negPrefix}${f}:`,
        keepOpen: true,
      };
    });

    if (!negPrefix) {
      if (!qLower || 'has'.startsWith(qLower)) {
        items.push({
          id: 'sh-has',
          kind: 'shorthand',
          label: 'has:',
          meta: 'field is not null',
          insertText: 'has:',
          keepOpen: true,
        });
      }
      if (!qLower || 'missing'.startsWith(qLower)) {
        items.push({
          id: 'sh-missing',
          kind: 'shorthand',
          label: 'missing:',
          meta: 'field is null',
          insertText: 'missing:',
          keepOpen: true,
        });
      }
    }

    return {
      headerLabel: fieldQuery ? `FIELDS MATCHING "${fieldQuery}"` : 'FILTER BY FIELD',
      suggestions: items,
      autoHighlightFirst: false,
    };
  }, [activeToken.text, fields, fieldSamples]);

  // Reset highlighted index when token or suggestion list changes
  useEffect(() => {
    if (autoHighlightFirst && suggestions.length > 0) {
      setActiveIndex(0);
    } else {
      setActiveIndex(-1);
    }
  }, [activeToken.text, autoHighlightFirst, suggestions.length]);

  // Scroll active suggestion into view
  useEffect(() => {
    if (!popoverOpen || activeIndex < 0 || !listRef.current) return;
    const el = listRef.current.children[activeIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [popoverOpen, activeIndex]);

  const buildMergedParsed = (rawSearch: string) => {
    const res = parseHumanFilter(rawSearch, fields);
    const manualRules = filterGroup.rules.filter((r) => !r.id.startsWith('hf_'));
    const rules = [...manualRules, ...res.filters.rules];
    const combinator =
      manualRules.length === 0 ? res.filters.combinator : filterGroup.combinator;
    return {
      filters: { combinator, rules },
      search: res.search,
    };
  };

  const triggerApply = (overrideSearch?: string) => {
    const targetSearch = overrideSearch !== undefined ? overrideSearch : search;
    if (onApplyParsed) {
      onApplyParsed(buildMergedParsed(targetSearch));
    } else {
      onApply();
    }
  };

  const applySuggestion = (item: AutocompleteSuggestion) => {
    const before = search.slice(0, activeToken.start);
    const after = search.slice(activeToken.end);
    const needsTrailingSpace =
      !item.keepOpen &&
      !item.insertText.endsWith(' ') &&
      after.length > 0 &&
      !/^\s/.test(after);
    const inserted = needsTrailingSpace ? `${item.insertText} ` : item.insertText;
    // Avoid double spaces when insertText ends with space and `after` starts with space
    const trimmedAfter =
      inserted.endsWith(' ') && after.startsWith(' ') ? after.slice(1) : after;
    const nextValue = `${before}${inserted}${trimmedAfter}`;
    const nextCaret = before.length + inserted.length;

    onChangeSearch(nextValue);
    setCaretPos(nextCaret);
    setPopoverOpen(item.keepOpen);
    setActiveIndex(-1);

    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleRemovePill = (tokenIndex: number) => {
    const nextSearch = removeParsedTokenFromInput(search, tokenIndex);
    onChangeSearch(nextSearch);
    triggerApply(nextSearch);
  };

  const addRule = () => {
    const nextRule: FilterRule = {
      id: makeId('rule'),
      field: fields[0] ?? '',
      operator: 'eq',
      value: '',
      valueType: 'auto',
    };
    onChangeFilterGroup({
      ...filterGroup,
      rules: [...filterGroup.rules, nextRule],
    });
  };

  const updateRule = (id: string, patch: Partial<FilterRule>) => {
    onChangeFilterGroup({
      ...filterGroup,
      rules: filterGroup.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const removeRule = (id: string) => {
    onChangeFilterGroup({
      ...filterGroup,
      rules: filterGroup.rules.filter((r) => r.id !== id),
    });
  };

  const hasActiveFilters = filterGroup.rules.length > 0 || search.trim().length > 0;
  const showPopover = popoverOpen && suggestions.length > 0;

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
      <datalist id={listId}>
        {fields.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>

      {/* Primary slim unified filter line */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5">
        <div className="relative flex-1 min-w-[220px] max-w-2xl">
          <Search
            className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.6}
          />
          <input
            ref={inputRef}
            type="text"
            value={search}
            role="combobox"
            aria-expanded={showPopover}
            aria-autocomplete="list"
            aria-label="Unified filter and search"
            onFocus={(e) => {
              setCaretPos(e.currentTarget.selectionStart ?? search.length);
              setPopoverOpen(true);
            }}
            onBlur={() => {
              setPopoverOpen(false);
            }}
            onClick={(e) => {
              setCaretPos(e.currentTarget.selectionStart ?? search.length);
              setPopoverOpen(true);
            }}
            onKeyUp={(e) => {
              if (
                e.key === 'ArrowLeft' ||
                e.key === 'ArrowRight' ||
                e.key === 'Home' ||
                e.key === 'End'
              ) {
                setCaretPos(e.currentTarget.selectionStart ?? search.length);
              }
            }}
            onChange={(e) => {
              const nextVal = e.target.value;
              onChangeSearch(nextVal);
              setCaretPos(e.target.selectionStart ?? nextVal.length);
              setPopoverOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (popoverOpen) {
                  e.preventDefault();
                  e.stopPropagation();
                  setPopoverOpen(false);
                }
                return;
              }

              if (showPopover && e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((prev) =>
                  prev < suggestions.length - 1 ? prev + 1 : 0,
                );
                return;
              }

              if (showPopover && e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((prev) =>
                  prev > 0 ? prev - 1 : suggestions.length - 1,
                );
                return;
              }

              if (showPopover && e.key === 'Tab') {
                const pick = suggestions[activeIndex >= 0 ? activeIndex : 0];
                if (pick) {
                  e.preventDefault();
                  applySuggestion(pick);
                }
                return;
              }

              if (e.key === 'Enter') {
                if (showPopover && activeIndex >= 0 && suggestions[activeIndex]) {
                  e.preventDefault();
                  applySuggestion(suggestions[activeIndex]);
                  return;
                }
                e.preventDefault();
                setPopoverOpen(false);
                triggerApply();
              }
            }}
            placeholder="Filter with status:Pending amount:>500 or search…"
            className="w-full h-6 pl-7 pr-6 rounded-[3px] border border-transparent hover:border-[var(--border-subtle)] focus:border-[var(--border-strong)] bg-transparent focus:bg-[var(--bg-surface)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] placeholder:font-sans placeholder:text-[12px] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors"
          />
          {search && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChangeSearch('');
                setCaretPos(0);
                setPopoverOpen(false);
                triggerApply('');
              }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="Clear filter input"
            >
              <X className="w-3 h-3" strokeWidth={1.75} />
            </button>
          )}

          {/* Crisp field + sample-value autocomplete popover */}
          {showPopover && (
            <div
              role="listbox"
              className="absolute left-0 right-0 top-full mt-1 z-40 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] overflow-hidden"
              style={{ boxShadow: 'var(--shadow-popover)' }}
            >
              <div className="px-2.5 py-1 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 font-mono-tabular text-[10px] text-[var(--text-muted)] select-none">
                <span className="truncate tracking-wider">{headerLabel}</span>
                <span className="shrink-0 hidden sm:inline">
                  ↑↓ · Tab complete · ↵ apply
                </span>
              </div>
              <div ref={listRef} className="max-h-[228px] overflow-y-auto py-0.5">
                {suggestions.map((item, idx) => {
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applySuggestion(item);
                      }}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-1 text-left transition-colors ${
                        isActive
                          ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="font-mono-tabular text-[11.5px] truncate">
                        {item.prefix && (
                          <span className="text-[var(--text-muted)]">{item.prefix}</span>
                        )}
                        <span
                          className={
                            item.kind === 'operator' || item.kind === 'shorthand'
                              ? 'font-semibold text-[var(--accent)]'
                              : 'font-medium text-[var(--text-primary)]'
                          }
                        >
                          {item.label}
                        </span>
                      </span>
                      {item.meta && (
                        <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] truncate max-w-[180px] shrink-0">
                          {item.meta}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <span className="h-3.5 w-px bg-[var(--border-subtle)] mx-0.5" aria-hidden="true" />

        <button
          type="button"
          onClick={addRule}
          className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <Plus className="w-3 h-3" strokeWidth={1.75} />
          Rule
        </button>

        {filterGroup.rules.length > 1 && (
          <div className="inline-flex items-center h-6 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden font-mono-tabular text-[10.5px]">
            <button
              type="button"
              onClick={() =>
                onChangeFilterGroup({ ...filterGroup, combinator: 'and' })
              }
              className={`h-full px-1.5 transition-colors ${
                filterGroup.combinator === 'and'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              AND
            </button>
            <span className="h-full w-px bg-[var(--border-subtle)]" aria-hidden="true" />
            <button
              type="button"
              onClick={() =>
                onChangeFilterGroup({ ...filterGroup, combinator: 'or' })
              }
              className={`h-full px-1.5 transition-colors ${
                filterGroup.combinator === 'or'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              OR
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            setPopoverOpen(false);
            triggerApply();
          }}
          className={`inline-flex items-center h-6 px-2.5 rounded-[3px] border text-[11.5px] font-medium transition-colors ${
            hasActiveFilters
              ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          Apply
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setPopoverOpen(false);
              onClear();
            }}
            className="inline-flex items-center gap-0.5 h-6 px-1.5 rounded-[3px] text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X className="w-3 h-3" strokeWidth={1.75} />
            Clear
          </button>
        )}

        {generatedSql && (
          <button
            type="button"
            onClick={() => setShowSql((v) => !v)}
            className={`ml-auto inline-flex items-center gap-1 h-6 px-2 rounded-[3px] border text-[11px] font-mono-tabular transition-colors ${
              showSql
                ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-transparent hover:border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Code2 className="w-3 h-3" strokeWidth={1.75} />
            SQL
          </button>
        )}
      </div>

      {/* Live parsed human-filter token pills */}
      {hasStructuredTokens && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-1 border-t border-[var(--border-grid)] bg-[var(--bg-surface)]/45">
          <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] select-none">
            {parsed.filters.combinator === 'or' ? 'any' : 'parsed'}
          </span>
          {parsed.tokens.map((token, idx) => {
            const parts = formatPillText(token);
            return (
              <span
                key={`${token.raw}-${idx}`}
                className="inline-flex items-center gap-1 h-[20px] pl-1.5 pr-1 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11px] leading-none"
              >
                {parts.lead && (
                  <span className="text-[var(--text-muted)]">{parts.lead}</span>
                )}
                {parts.field && (
                  <span className="font-medium text-[var(--text-primary)]">
                    {parts.field}
                  </span>
                )}
                {parts.op && (
                  <span className="text-[var(--accent)] font-medium">{parts.op}</span>
                )}
                {parts.value !== undefined && parts.value !== '' && (
                  <span className="text-[var(--text-secondary)] max-w-[180px] truncate">
                    {parts.value}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleRemovePill(idx)}
                  className="ml-0.5 p-0.5 rounded-[2px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                  aria-label={`Remove ${token.raw}`}
                >
                  <X className="w-2.5 h-2.5" strokeWidth={1.75} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Flat structured filter rows */}
      {filterGroup.rules.length > 0 && (
        <div className="border-t border-[var(--border-grid)] divide-y divide-[var(--border-grid)] bg-[var(--bg-surface)]/50">
          {filterGroup.rules.map((rule, index) => {
            const opMeta = operators.find((o) => o.value === rule.operator);
            const isUnary = Boolean(opMeta?.unary);
            return (
              <div
                key={rule.id}
                className="flex flex-wrap items-center gap-1.5 px-3 py-1 text-[11.5px]"
              >
                <span className="w-11 text-right font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--text-muted)] shrink-0 select-none">
                  {index === 0 ? 'where' : filterGroup.combinator}
                </span>

                <input
                  type="text"
                  list={listId}
                  value={rule.field}
                  onChange={(e) => updateRule(rule.id, { field: e.target.value })}
                  placeholder="column"
                  className="h-6 w-40 px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />

                <select
                  value={rule.operator}
                  onChange={(e) =>
                    updateRule(rule.id, {
                      operator: e.target.value as FilterOperator,
                    })
                  }
                  className="h-6 px-1.5 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11.5px] text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  {operators.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label}
                    </option>
                  ))}
                </select>

                {!isUnary && (
                  <input
                    type="text"
                    value={
                      rule.value === undefined || rule.value === null
                        ? ''
                        : String(rule.value)
                    }
                    onChange={(e) => updateRule(rule.id, { value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') triggerApply();
                    }}
                    placeholder={
                      rule.operator === 'in' || rule.operator === 'notIn'
                        ? 'val1, val2, val3'
                        : rule.operator === 'exists'
                          ? 'true | false'
                          : 'value'
                    }
                    className="h-6 flex-1 min-w-[140px] max-w-xs px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                )}

                {engine === 'mongodb' && !isUnary && (
                  <select
                    value={rule.valueType ?? 'auto'}
                    onChange={(e) =>
                      updateRule(rule.id, {
                        valueType: e.target.value as FilterValueType,
                      })
                    }
                    className="h-6 px-1.5 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[11px] text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    title="Value type"
                  >
                    {VALUE_TYPES.map((vt) => (
                      <option key={vt.value} value={vt.value}>
                        {vt.label}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => removeRule(rule.id)}
                  className="ml-auto p-1 rounded-[3px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] transition-colors"
                  aria-label="Remove rule"
                >
                  <X className="w-3 h-3" strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Flat SQL preview strip */}
      {showSql && generatedSql && (
        <div className="border-t border-[var(--border-grid)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono-tabular text-[11px] text-[var(--text-secondary)] overflow-x-auto whitespace-pre-wrap">
          {generatedSql}
        </div>
      )}
    </div>
  );
}
