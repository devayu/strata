import type { MongoOperation, SafetyAnalysis } from './types.js';

function stripSqlCommentsAndStrings(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/\s+/g, ' ')
    .trim();
}

export function analyzeSqlSafety(sql: string): SafetyAnalysis {
  const cleaned = stripSqlCommentsAndStrings(sql);
  const upper = cleaned.toUpperCase();

  if (!upper) {
    return { level: 'safe' };
  }

  if (/\bDROP\s+(TABLE|DATABASE|SCHEMA|VIEW|INDEX|MATERIALIZED\s+VIEW|FUNCTION|ROLE)\b/.test(upper)) {
    return {
      level: 'destructive',
      reason: 'Statement drops database objects (DROP). Confirm before running.',
    };
  }

  if (/\bTRUNCATE\b/.test(upper)) {
    return {
      level: 'destructive',
      reason: 'TRUNCATE permanently removes all rows from the table. Confirm before running.',
    };
  }

  if (/\bDELETE\s+FROM\b/.test(upper) && !/\bWHERE\b/.test(upper)) {
    return {
      level: 'destructive',
      reason: 'DELETE without a WHERE clause will remove every row in the table.',
    };
  }

  if (/\bUPDATE\s+\S+[\s\S]*\bSET\b/.test(upper) && !/\bWHERE\b/.test(upper)) {
    return {
      level: 'destructive',
      reason: 'UPDATE without a WHERE clause will modify every row in the table.',
    };
  }

  if (/\bALTER\s+(TABLE|DATABASE|SCHEMA)\b/.test(upper)) {
    return {
      level: 'destructive',
      reason: 'ALTER statement changes database schema structure. Confirm before running.',
    };
  }

  if (/\b(INSERT|UPDATE|DELETE|CREATE|MERGE|GRANT|REVOKE)\b/.test(upper)) {
    return {
      level: 'write',
      reason: 'Statement mutates data or schema.',
    };
  }

  return { level: 'safe' };
}

export function analyzeMongoSafety(
  operation: MongoOperation,
  filter?: Record<string, unknown>,
  pipeline?: Record<string, unknown>[],
): SafetyAnalysis {
  if (operation === 'find' || operation === 'count' || operation === 'distinct') {
    return { level: 'safe' };
  }

  if (operation === 'aggregate') {
    const hasWriteStage = (pipeline ?? []).some(
      (stage) => '$out' in stage || '$merge' in stage,
    );
    if (hasWriteStage) {
      return {
        level: 'destructive',
        reason: 'Aggregation pipeline contains $out or $merge, which writes to or replaces a collection.',
      };
    }
    return { level: 'safe' };
  }

  if (operation === 'deleteMany') {
    const isEmptyFilter = !filter || Object.keys(filter).length === 0;
    if (isEmptyFilter) {
      return {
        level: 'destructive',
        reason: 'deleteMany with an empty filter {} will delete EVERY document in the collection.',
      };
    }
    return {
      level: 'destructive',
      reason: 'deleteMany permanently removes matching documents.',
    };
  }

  if (operation === 'updateMany') {
    const isEmptyFilter = !filter || Object.keys(filter).length === 0;
    if (isEmptyFilter) {
      return {
        level: 'destructive',
        reason: 'updateMany with an empty filter {} will update EVERY document in the collection.',
      };
    }
    return {
      level: 'write',
      reason: 'updateMany modifies matching documents.',
    };
  }

  if (operation === 'insertOne') {
    return {
      level: 'write',
      reason: 'insertOne inserts a new document.',
    };
  }

  return { level: 'safe' };
}
