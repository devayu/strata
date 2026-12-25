import type { FilterGroup, FilterOperator, FilterRule } from './types.js';

export interface ParsedHumanToken {
  raw: string;
  field?: string;
  operator?: FilterOperator;
  value?: string;
  negated?: boolean;
  isSearch?: boolean;
}

export interface HumanFilterParseResult {
  filters: FilterGroup;
  search: string;
  tokens: ParsedHumanToken[];
}

function tokenizeInput(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && i + 1 < input.length) {
        current += input[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += ch;
  }

  if (current) tokens.push(current);
  return tokens;
}

function resolveFieldName(rawField: string, knownFields: readonly string[]): string {
  if (knownFields.length === 0) return rawField;
  const exact = knownFields.find((f) => f === rawField);
  if (exact) return exact;
  const lower = rawField.toLowerCase();
  const ci = knownFields.find((f) => f.toLowerCase() === lower);
  return ci ?? rawField;
}

/**
 * Parses a unified human-friendly query string into Strata's structured FilterGroup
 * (works identically for PostgreSQL and MongoDB):
 *
 * Examples:
 *   status:Pending role:EDITOR
 *   -status:Denied amount:>=500
 *   email:~gmail.com createdAt:>2026-10-01
 *   status:Pending,Accepted
 *   has:phone missing:deletedAt
 *   status:Pending OR status:Accepted
 *   alice (free-text search across columns)
 */
export function parseHumanFilter(
  input: string,
  knownFields: readonly string[] = [],
): HumanFilterParseResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      filters: { combinator: 'and', rules: [] },
      search: '',
      tokens: [],
    };
  }

  const rawTokens = tokenizeInput(trimmed);
  const rules: FilterRule[] = [];
  const searchTerms: string[] = [];
  const parsedTokens: ParsedHumanToken[] = [];
  let combinator: 'and' | 'or' = 'and';
  let ruleIdx = 0;

  for (const raw of rawTokens) {
    if (raw === 'OR' || raw === '||') {
      combinator = 'or';
      continue;
    }
    if (raw === 'AND' || raw === '&&') {
      continue;
    }

    // Special shorthands: has:field / missing:field
    const hasMatch = raw.match(/^(has|missing):([A-Za-z0-9_.-]+)$/i);
    if (hasMatch) {
      const mode = hasMatch[1].toLowerCase();
      const field = resolveFieldName(hasMatch[2], knownFields);
      const operator: FilterOperator = mode === 'has' ? 'isNotNull' : 'isNull';
      rules.push({ id: `hf_${ruleIdx++}`, field, operator });
      parsedTokens.push({ raw, field, operator });
      continue;
    }

    // Match structured filter expressions:
    //   [-]field:val, [-]field:>=val, field>=val, field!=val, field=val, field~val
    const exprMatch = raw.match(
      /^(-|!)?([A-Za-z_][A-Za-z0-9_.-]*)\s*(:|!=|>=|<=|>|<|=|~)\s*(.*)$/,
    );

    if (!exprMatch) {
      searchTerms.push(raw);
      parsedTokens.push({ raw, value: raw, isSearch: true });
      continue;
    }

    const negated = Boolean(exprMatch[1]);
    const field = resolveFieldName(exprMatch[2], knownFields);
    const sep = exprMatch[3];
    let val = exprMatch[4];

    if (val === '' && sep === ':') {
      // Incomplete token like `status:` — ignore silently while typing
      continue;
    }

    let operator: FilterOperator = 'eq';

    if (sep === '!=') {
      operator = 'neq';
    } else if (sep === '>=') {
      operator = 'gte';
    } else if (sep === '<=') {
      operator = 'lte';
    } else if (sep === '>') {
      operator = 'gt';
    } else if (sep === '<') {
      operator = 'lt';
    } else if (sep === '~') {
      operator = 'contains';
    } else if (sep === ':' || sep === '=') {
      if (val.startsWith('>=')) {
        operator = 'gte';
        val = val.slice(2);
      } else if (val.startsWith('<=')) {
        operator = 'lte';
        val = val.slice(2);
      } else if (val.startsWith('!=')) {
        operator = 'neq';
        val = val.slice(2);
      } else if (val.startsWith('!')) {
        operator = 'neq';
        val = val.slice(1);
      } else if (val.startsWith('>')) {
        operator = 'gt';
        val = val.slice(1);
      } else if (val.startsWith('<')) {
        operator = 'lt';
        val = val.slice(1);
      } else if (val.startsWith('~')) {
        operator = 'contains';
        val = val.slice(1);
      } else if (val.startsWith('*') && val.endsWith('*') && val.length > 2) {
        operator = 'contains';
        val = val.slice(1, -1);
      } else if (val.endsWith('*') && val.length > 1) {
        operator = 'startsWith';
        val = val.slice(0, -1);
      } else if (val.startsWith('*') && val.length > 1) {
        operator = 'endsWith';
        val = val.slice(1);
      } else if (val.toLowerCase() === 'null') {
        operator = negated ? 'isNotNull' : 'isNull';
        val = '';
      } else if (val.includes(',')) {
        operator = negated ? 'notIn' : 'in';
      } else {
        operator = negated ? 'neq' : 'eq';
      }
    }

    if (negated && operator === 'eq') operator = 'neq';

    const valueType = /^[0-9a-fA-F]{24}$/.test(val)
      ? 'objectId'
      : 'auto';

    rules.push({
      id: `hf_${ruleIdx++}`,
      field,
      operator,
      value: operator === 'isNull' || operator === 'isNotNull' ? undefined : val,
      valueType,
    });
    parsedTokens.push({ raw, field, operator, value: val, negated });
  }

  return {
    filters: { combinator, rules },
    search: searchTerms.join(' '),
    tokens: parsedTokens,
  };
}
