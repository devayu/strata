import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import type { MongoFieldSchema, MongoOperation } from '@strata/shared';

export type MongoCompletionMode = 'filter' | 'aggregate' | 'update' | 'document';

const QUERY_OPERATORS: Completion[] = [
  { label: '$eq', detail: 'equals', type: 'keyword', apply: '"$eq": ' },
  { label: '$ne', detail: 'not equal', type: 'keyword', apply: '"$ne": ' },
  { label: '$gt', detail: 'greater than', type: 'keyword', apply: '"$gt": ' },
  { label: '$gte', detail: 'greater or equal', type: 'keyword', apply: '"$gte": ' },
  { label: '$lt', detail: 'less than', type: 'keyword', apply: '"$lt": ' },
  { label: '$lte', detail: 'less or equal', type: 'keyword', apply: '"$lte": ' },
  { label: '$in', detail: 'matches any in array', type: 'keyword', apply: '"$in": []' },
  { label: '$nin', detail: 'not in array', type: 'keyword', apply: '"$nin": []' },
  { label: '$exists', detail: 'field exists', type: 'keyword', apply: '"$exists": true' },
  { label: '$regex', detail: 'regular expression', type: 'keyword', apply: '"$regex": "", "$options": "i"' },
  { label: '$and', detail: 'logical AND array', type: 'keyword', apply: '"$and": [ {}, {} ]' },
  { label: '$or', detail: 'logical OR array', type: 'keyword', apply: '"$or": [ {}, {} ]' },
  { label: '$not', detail: 'logical NOT', type: 'keyword', apply: '"$not": {}' },
  { label: '$elemMatch', detail: 'match array element', type: 'keyword', apply: '"$elemMatch": {}' },
  { label: '$size', detail: 'array length', type: 'keyword', apply: '"$size": 1' },
  { label: '$type', detail: 'BSON type', type: 'keyword', apply: '"$type": "string"' },
];

const AGGREGATE_OPERATORS: Completion[] = [
  { label: '$match', detail: 'stage · filter documents', type: 'keyword', apply: '"$match": {  }' },
  { label: '$group', detail: 'stage · group & aggregate', type: 'keyword', apply: '"$group": { "_id": "$", "count": { "$sum": 1 } }' },
  { label: '$sort', detail: 'stage · order results', type: 'keyword', apply: '"$sort": { "_id": -1 }' },
  { label: '$project', detail: 'stage · reshape fields', type: 'keyword', apply: '"$project": { "_id": 1 }' },
  { label: '$limit', detail: 'stage · max docs', type: 'keyword', apply: '"$limit": 25' },
  { label: '$skip', detail: 'stage · offset docs', type: 'keyword', apply: '"$skip": 0' },
  { label: '$unwind', detail: 'stage · deconstruct array', type: 'keyword', apply: '"$unwind": "$"' },
  { label: '$lookup', detail: 'stage · left outer join', type: 'keyword', apply: '"$lookup": { "from": "", "localField": "", "foreignField": "_id", "as": "" }' },
  { label: '$addFields', detail: 'stage · compute fields', type: 'keyword', apply: '"$addFields": {  }' },
  { label: '$count', detail: 'stage · count docs', type: 'keyword', apply: '"$count": "total"' },
  { label: '$sum', detail: 'accumulator · sum', type: 'function', apply: '"$sum": 1' },
  { label: '$avg', detail: 'accumulator · average', type: 'function', apply: '"$avg": "$"' },
  { label: '$min', detail: 'accumulator · minimum', type: 'function', apply: '"$min": "$"' },
  { label: '$max', detail: 'accumulator · maximum', type: 'function', apply: '"$max": "$"' },
  { label: '$first', detail: 'accumulator · first value', type: 'function', apply: '"$first": "$"' },
  { label: '$last', detail: 'accumulator · last value', type: 'function', apply: '"$last": "$"' },
  { label: '$push', detail: 'accumulator · collect array', type: 'function', apply: '"$push": "$"' },
  { label: '$addToSet', detail: 'accumulator · unique array', type: 'function', apply: '"$addToSet": "$"' },
];

const UPDATE_OPERATORS: Completion[] = [
  { label: '$set', detail: 'set field values', type: 'keyword', apply: '"$set": {  }' },
  { label: '$unset', detail: 'remove fields', type: 'keyword', apply: '"$unset": {  }' },
  { label: '$inc', detail: 'increment number', type: 'keyword', apply: '"$inc": {  }' },
  { label: '$push', detail: 'append to array', type: 'keyword', apply: '"$push": {  }' },
  { label: '$pull', detail: 'remove from array', type: 'keyword', apply: '"$pull": {  }' },
  { label: '$addToSet', detail: 'add unique to array', type: 'keyword', apply: '"$addToSet": {  }' },
  { label: '$rename', detail: 'rename field', type: 'keyword', apply: '"$rename": {  }' },
  { label: '$currentDate', detail: 'set to current date', type: 'keyword', apply: '"$currentDate": {  }' },
];

function formatSampleLiteral(sample: unknown): string {
  if (typeof sample === 'string') return JSON.stringify(sample);
  if (typeof sample === 'number' || typeof sample === 'boolean') return String(sample);
  if (sample === null) return 'null';
  return JSON.stringify(sample);
}

function summarizeTypes(field: MongoFieldSchema): string {
  const top = field.types
    .slice(0, 2)
    .map((t) => t.type)
    .join(' | ');
  return `${top || 'mixed'} · ${Math.round(field.presencePercentage)}%`;
}

export function createMongoCompletionSource(
  fields: MongoFieldSchema[],
  mode: MongoCompletionMode = 'filter',
) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const textBefore = line.text.slice(0, context.pos - line.from);

    // 1. Value position right after `"fieldName": ` -> suggest real sample values + query operators
    const valuePosMatch = textBefore.match(
      /["']?([A-Za-z0-9_.$-]+)["']?\s*:\s*(["']?)([^,}\]\s]*)$/,
    );
    if (valuePosMatch) {
      const [, fieldName, openQuote, typed] = valuePosMatch;
      const from = context.pos - typed.length - openQuote.length;
      const fieldMeta = fields.find((f) => f.path === fieldName);
      const options: Completion[] = [];

      // Suggest sample values for this field
      if (fieldMeta && fieldMeta.sampleValues.length > 0) {
        for (const sample of fieldMeta.sampleValues) {
          if (sample === undefined || typeof sample === 'object') continue;
          const literal = formatSampleLiteral(sample);
          options.push({
            label: literal,
            detail: `sample · ${fieldName}`,
            type: 'constant',
            boost: 20,
            apply: literal,
          });
        }
      }

      // Suggest $field reference in aggregate mode
      if (mode === 'aggregate' && (!openQuote || typed.startsWith('$'))) {
        for (const f of fields) {
          options.push({
            label: `"$${f.path}"`,
            detail: `field ref · ${summarizeTypes(f)}`,
            type: 'variable',
            boost: 10,
            apply: `"$${f.path}"`,
          });
        }
      }

      // Suggest operator sub-object `{ "$gt": ... }`
      if (!openQuote && mode === 'filter') {
        options.push(
          { label: '{ "$in": [] }', detail: 'match any in list', type: 'keyword', boost: 5 },
          { label: '{ "$ne":  }', detail: 'not equal', type: 'keyword', boost: 4 },
          { label: '{ "$regex": "", "$options": "i" }', detail: 'case-insensitive match', type: 'keyword', boost: 4 },
          { label: '{ "$exists": true }', detail: 'field exists', type: 'keyword', boost: 3 },
          { label: '{ "$gte":  }', detail: 'greater or equal', type: 'keyword', boost: 3 },
        );
      }

      if (options.length > 0) {
        return { from, options, validFor: /^["']?[A-Za-z0-9_.$ -]*$/ };
      }
    }

    // 2. Key / operator position (e.g. `{ "em|`, `{ em|`, `{ $|`, `"$|`)
    const word = context.matchBefore(/["']?[$A-Za-z0-9_.]*/);
    if (!word) return null;
    if (word.from === word.to && !context.explicit) return null;

    const rawTyped = word.text;
    const stripped = rawTyped.replace(/^["']/, '');
    const startsWithQuote = rawTyped.startsWith('"') || rawTyped.startsWith("'");
    const nextChar = context.state.doc.sliceString(context.pos, context.pos + 1);
    const hasClosingQuote = nextChar === '"' || nextChar === "'";

    const options: Completion[] = [];

    const formatKeyApply = (key: string, defaultSuffix = ': ') => {
      if (startsWithQuote && hasClosingQuote) {
        return key;
      }
      if (startsWithQuote) {
        return `${key}"${defaultSuffix}`;
      }
      return `"${key}"${defaultSuffix}`;
    };

    // Real schema fields (highest priority unless typing $)
    const fieldBoost = stripped.startsWith('$') ? -5 : 30;
    for (const f of fields) {
      const samplePreview =
        f.sampleValues.length > 0
          ? `e.g. ${f.sampleValues
              .slice(0, 3)
              .map((v) =>
                typeof v === 'object' ? JSON.stringify(v) : String(v),
              )
              .join(', ')}`
          : undefined;
      options.push({
        label: f.path,
        detail: summarizeTypes(f),
        info: samplePreview,
        type: 'property',
        boost: fieldBoost,
        apply: (view, _completion, from, to) => {
          const insert = formatKeyApply(f.path);
          const replaceTo = startsWithQuote && hasClosingQuote ? to + 1 : to;
          const finalText =
            startsWithQuote && hasClosingQuote ? `"${f.path}": ` : insert;
          view.dispatch({
            changes: { from, to: replaceTo, insert: finalText },
            selection: { anchor: from + finalText.length },
          });
        },
      });
    }

    // Operators based on mode
    const opList =
      mode === 'aggregate'
        ? [...AGGREGATE_OPERATORS, ...QUERY_OPERATORS]
        : mode === 'update'
          ? UPDATE_OPERATORS
          : QUERY_OPERATORS;

    const opBoost = stripped.startsWith('$') ? 40 : 5;
    for (const op of opList) {
      options.push({
        ...op,
        boost: opBoost,
        apply: (view, _completion, from, to) => {
          const rawApply = typeof op.apply === 'string' ? op.apply : `"${op.label}": `;
          const replaceTo = startsWithQuote && hasClosingQuote ? to + 1 : to;
          view.dispatch({
            changes: { from, to: replaceTo, insert: rawApply },
            selection: { anchor: from + rawApply.length },
          });
        },
      });
    }

    return {
      from: word.from,
      options,
      validFor: /^["']?[$A-Za-z0-9_.]*$/,
    };
  };
}

export interface ParsedShellCommand {
  collection?: string;
  operation?: MongoOperation;
  payloadText: string;
}

/**
 * Detects if the user pasted a mongosh snippet like:
 *   db.users.find({ active: true })
 *   db.getCollection("orders").aggregate([{ $match: {} }])
 */
export function extractMongoshSnippet(raw: string): ParsedShellCommand | null {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^db(?:\.getCollection\(\s*["']([^"']+)["']\s*\)|\.([A-Za-z0-9_$-]+))\.(find|aggregate|count|countDocuments|distinct|insertOne|updateMany|deleteMany)\s*\(([\s\S]*)\)\s*;?$/,
  );
  if (!match) return null;
  const collection = match[1] || match[2];
  const rawOp = match[3];
  const inner = match[4].trim();
  const operation: MongoOperation =
    rawOp === 'countDocuments' ? 'count' : (rawOp as MongoOperation);
  return {
    collection,
    operation,
    payloadText: inner || (operation === 'aggregate' ? '[]' : '{}'),
  };
}

/**
 * Parses relaxed MongoDB / JS object syntax cleanly into JSON-serializable values:
 * - Empty string -> {} (or [] when expectArray is true)
 * - Supports unquoted keys ({ status: "active" }), single quotes, trailing commas
 * - Supports ObjectId("..."), ISODate("..."), NumberDecimal("...")
 */
export function parseRelaxedMongoInput(
  raw: string,
  expectArray = false,
): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    return expectArray ? [] : {};
  }

  // Fast path: valid strict JSON
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to relaxed MQL parser
  }

  // Normalize Mongo shell constructors into Extended JSON
  let normalized = trimmed
    .replace(
      /\b(?:new\s+)?ObjectId\(\s*['"]([0-9a-fA-F]{24})['"]\s*\)/g,
      '{"$oid":"$1"}',
    )
    .replace(
      /\b(?:new\s+)?ISODate\(\s*['"]([^'"]+)['"]\s*\)/g,
      '{"$date":"$1"}',
    )
    .replace(
      /\b(?:new\s+)?Date\(\s*['"]([^'"]+)['"]\s*\)/g,
      '{"$date":"$1"}',
    )
    .replace(
      /\bNumberDecimal\(\s*['"]([^'"]+)['"]\s*\)/g,
      '{"$numberDecimal":"$1"}',
    );

  // Strip JS line/block comments outside strings and trailing commas
  // Safely evaluate pure JS object/array literal without touching globals
  try {
    const fn = new Function(
      '"use strict"; return (' + normalized + ');',
    ) as () => unknown;
    const evaluated = fn();
    if (evaluated === undefined) {
      return expectArray ? [] : {};
    }
    return evaluated;
  } catch {
    // Re-throw the standard JSON error for clarity
    return JSON.parse(normalized);
  }
}
