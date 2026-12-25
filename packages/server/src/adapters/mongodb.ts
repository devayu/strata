import {
  BSON,
  MongoClient,
  ObjectId,
  type Document,
  type Sort,
} from 'mongodb';
import {
  analyzeMongoSafety,
  type BrowseMongoRequest,
  type BrowseMongoResponse,
  type ConnectionConfig,
  type ConnectionTestResult,
  type DatabaseInfo,
  type FilterGroup,
  type FilterRule,
  type MongoCollectionInfo,
  type MongoDeleteRequest,
  type MongoFieldSchema,
  type MongoIndexInfo,
  type MongoInsertRequest,
  type MongoQueryRequest,
  type MongoQueryResponse,
  type MongoSchemaAnalysis,
  type MongoUpdateRequest,
  type MutationResult,
} from '@strata/shared';
import { ApiError, toErrorMessage } from '../errors.js';
import {
  buildMongoClientOptions,
  buildMongoUri,
  defaultPoolManager,
  type PoolManager,
} from '../pool-manager.js';

const { EJSON } = BSON;
const OBJECT_ID_HEX_RE = /^[a-fA-F0-9]{24}$/;
const SYSTEM_DATABASES = new Set(['admin', 'config', 'local']);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function serializeMongoDocument(doc: Document): Record<string, unknown> {
  return EJSON.serialize(doc, { relaxed: true }) as Record<string, unknown>;
}

export function serializeMongoValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  const wrapped = EJSON.serialize({ v: value }, { relaxed: true }) as {
    v: unknown;
  };
  return wrapped.v;
}

export function reviveMongoId(id: unknown): unknown {
  if (id instanceof ObjectId) return id;
  if (typeof id === 'string' && OBJECT_ID_HEX_RE.test(id)) {
    return new ObjectId(id);
  }
  if (
    id &&
    typeof id === 'object' &&
    '$oid' in id &&
    typeof (id as { $oid: unknown }).$oid === 'string'
  ) {
    const oid = (id as { $oid: string }).$oid;
    if (OBJECT_ID_HEX_RE.test(oid)) {
      return new ObjectId(oid);
    }
  }
  return id;
}

export function reviveMongoObject(input: unknown): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input !== 'object') return input;
  return EJSON.deserialize(input as Document, { relaxed: true });
}

function normalizeShellLiterals(rawJson: string): string {
  return rawJson
    .replace(
      /ObjectId\(\s*["']([a-fA-F0-9]{24})["']\s*\)/g,
      '{"$oid":"$1"}',
    )
    .replace(
      /ISODate\(\s*["']([^"']+)["']\s*\)/g,
      '{"$date":"$1"}',
    );
}

export function parseMongoJson(
  rawText: string,
  label = 'JSON filter',
): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) return {};

  const normalized = normalizeShellLiterals(trimmed);
  let parsed: unknown;
  try {
    parsed = EJSON.parse(normalized, { relaxed: true });
  } catch (err) {
    throw new ApiError(
      400,
      'INVALID_MONGO_JSON',
      `Invalid ${label}: ${toErrorMessage(err)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError(
      400,
      'INVALID_MONGO_JSON',
      `${label} must be a JSON object`,
    );
  }

  return parsed as Record<string, unknown>;
}

function coerceMongoRuleValue(rule: FilterRule, rawValue: unknown): unknown {
  if (rawValue === null || rawValue === undefined) return rawValue;
  const valueType = rule.valueType ?? 'auto';

  if (valueType === 'objectId') {
    const revived = reviveMongoId(rawValue);
    if (!(revived instanceof ObjectId)) {
      throw new ApiError(
        400,
        'INVALID_OBJECT_ID',
        `Invalid ObjectId value for "${rule.field}"`,
      );
    }
    return revived;
  }

  if (valueType === 'string') return String(rawValue);

  if (valueType === 'number') {
    const n = Number(rawValue);
    if (Number.isNaN(n)) {
      throw new ApiError(
        400,
        'INVALID_FILTER_VALUE',
        `Expected a number for "${rule.field}"`,
      );
    }
    return n;
  }

  if (valueType === 'boolean') {
    if (typeof rawValue === 'boolean') return rawValue;
    const lower = String(rawValue).trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
    throw new ApiError(
      400,
      'INVALID_FILTER_VALUE',
      `Expected a boolean for "${rule.field}"`,
    );
  }

  if (valueType === 'date') {
    const d = rawValue instanceof Date ? rawValue : new Date(String(rawValue));
    if (Number.isNaN(d.getTime())) {
      throw new ApiError(
        400,
        'INVALID_FILTER_VALUE',
        `Expected a valid date for "${rule.field}"`,
      );
    }
    return d;
  }

  if (valueType === 'json') {
    if (typeof rawValue === 'string') {
      try {
        return EJSON.parse(normalizeShellLiterals(rawValue), {
          relaxed: true,
        });
      } catch (err) {
        throw new ApiError(
          400,
          'INVALID_FILTER_VALUE',
          `Invalid JSON for "${rule.field}": ${toErrorMessage(err)}`,
        );
      }
    }
    return reviveMongoObject(rawValue);
  }

  // 'auto' coercion
  if (rule.field === '_id') {
    return reviveMongoId(rawValue);
  }

  if (typeof rawValue === 'object') {
    return reviveMongoObject(rawValue);
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    if (trimmed === 'null') return null;
    if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return n;
    }
    return rawValue;
  }

  return rawValue;
}

function parseMongoListValue(rule: FilterRule): unknown[] {
  const raw = rule.value;
  if (Array.isArray(raw)) {
    return raw.map((item) => coerceMongoRuleValue(rule, item));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = EJSON.parse(normalizeShellLiterals(trimmed), {
          relaxed: true,
        });
        if (Array.isArray(parsed)) {
          return parsed.map((item) => coerceMongoRuleValue(rule, item));
        }
      } catch {
        // Fallback to CSV splitting
      }
    }
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((item) => coerceMongoRuleValue(rule, item));
  }
  if (raw === null || raw === undefined) return [];
  return [coerceMongoRuleValue(rule, raw)];
}

export function compileMongoFilter(options: {
  filters?: FilterGroup;
  rawFilter?: string;
  search?: string;
  searchFields?: string[];
}): Record<string, unknown> {
  const parts: Record<string, unknown>[] = [];

  if (options.filters && options.filters.rules.length > 0) {
    const compiledRules: Record<string, unknown>[] = [];

    for (const rule of options.filters.rules) {
      const field = rule.field;
      switch (rule.operator) {
        case 'eq':
          compiledRules.push({
            [field]: coerceMongoRuleValue(rule, rule.value),
          });
          break;
        case 'neq':
          compiledRules.push({
            [field]: { $ne: coerceMongoRuleValue(rule, rule.value) },
          });
          break;
        case 'gt':
          compiledRules.push({
            [field]: { $gt: coerceMongoRuleValue(rule, rule.value) },
          });
          break;
        case 'gte':
          compiledRules.push({
            [field]: { $gte: coerceMongoRuleValue(rule, rule.value) },
          });
          break;
        case 'lt':
          compiledRules.push({
            [field]: { $lt: coerceMongoRuleValue(rule, rule.value) },
          });
          break;
        case 'lte':
          compiledRules.push({
            [field]: { $lte: coerceMongoRuleValue(rule, rule.value) },
          });
          break;
        case 'contains':
          compiledRules.push({
            [field]: {
              $regex: escapeRegex(String(rule.value ?? '')),
              $options: 'i',
            },
          });
          break;
        case 'startsWith':
          compiledRules.push({
            [field]: {
              $regex: `^${escapeRegex(String(rule.value ?? ''))}`,
              $options: 'i',
            },
          });
          break;
        case 'endsWith':
          compiledRules.push({
            [field]: {
              $regex: `${escapeRegex(String(rule.value ?? ''))}$`,
              $options: 'i',
            },
          });
          break;
        case 'in':
          compiledRules.push({
            [field]: { $in: parseMongoListValue(rule) },
          });
          break;
        case 'notIn':
          compiledRules.push({
            [field]: { $nin: parseMongoListValue(rule) },
          });
          break;
        case 'isNull':
          compiledRules.push({ [field]: null });
          break;
        case 'isNotNull':
          compiledRules.push({ [field]: { $ne: null } });
          break;
        case 'exists': {
          const existsFlag =
            rule.value === undefined
              ? true
              : rule.value === true ||
                String(rule.value).trim().toLowerCase() === 'true';
          compiledRules.push({ [field]: { $exists: existsFlag } });
          break;
        }
        case 'regex':
          compiledRules.push({
            [field]: {
              $regex: String(rule.value ?? ''),
              $options: 'i',
            },
          });
          break;
      }
    }

    if (compiledRules.length === 1) {
      parts.push(compiledRules[0]);
    } else if (compiledRules.length > 1) {
      parts.push({
        [options.filters.combinator === 'or' ? '$or' : '$and']: compiledRules,
      });
    }
  }

  if (options.rawFilter && options.rawFilter.trim()) {
    const parsedRaw = parseMongoJson(options.rawFilter, 'rawFilter');
    if (Object.keys(parsedRaw).length > 0) {
      parts.push(parsedRaw);
    }
  }

  const trimmedSearch = options.search?.trim();
  if (trimmedSearch) {
    const searchClauses: Record<string, unknown>[] = [];
    if (OBJECT_ID_HEX_RE.test(trimmedSearch)) {
      searchClauses.push({ _id: new ObjectId(trimmedSearch) });
    }
    const regex = { $regex: escapeRegex(trimmedSearch), $options: 'i' };
    for (const field of options.searchFields ?? []) {
      if (field !== '_id') {
        searchClauses.push({ [field]: regex });
      }
    }
    if (searchClauses.length > 0) {
      parts.push({ $or: searchClauses });
    }
  }

  if (parts.length === 0) return {};
  if (parts.length === 1) return parts[0];
  return { $and: parts };
}

function detectBsonType(value: unknown): string {
  if (value === null || value === undefined) return 'Null';
  if (Array.isArray(value)) return 'Array';
  if (value instanceof Date) return 'Date';
  if (value instanceof ObjectId) return 'ObjectId';
  if (value instanceof RegExp) return 'RegExp';

  if (typeof value === 'object') {
    const bsonType = (value as { _bsontype?: string })._bsontype;
    if (bsonType) {
      if (bsonType === 'ObjectID' || bsonType === 'ObjectId') return 'ObjectId';
      if (bsonType === 'Decimal128') return 'Decimal128';
      if (bsonType === 'Long') return 'Int64';
      if (bsonType === 'Int32') return 'Int32';
      if (bsonType === 'Double') return 'Double';
      if (bsonType === 'Binary') return 'Binary';
      if (bsonType === 'BSONRegExp') return 'RegExp';
      if (bsonType === 'Timestamp') return 'Timestamp';
      return bsonType;
    }
    return 'Object';
  }

  if (typeof value === 'string') return 'String';
  if (typeof value === 'boolean') return 'Boolean';
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
      ? 'Int32'
      : 'Double';
  }
  return typeof value;
}

function inferDocumentFields(docs: Record<string, unknown>[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  for (const doc of docs) {
    if ('_id' in doc && !seen.has('_id')) {
      seen.add('_id');
      ordered.push('_id');
    }
  }

  for (const doc of docs) {
    for (const key of Object.keys(doc)) {
      if (!seen.has(key)) {
        seen.add(key);
        ordered.push(key);
      }
    }
  }

  return ordered;
}

export async function testMongoConnection(
  config: ConnectionConfig,
): Promise<ConnectionTestResult> {
  const startedAt = Date.now();
  const client = new MongoClient(
    buildMongoUri(config),
    buildMongoClientOptions(config),
  );

  try {
    await client.connect();
    await client.db(config.database || 'admin').command({ ping: 1 });
    let serverVersion: string | undefined;
    try {
      const info = await client.db('admin').command({ buildInfo: 1 });
      if (typeof info.version === 'string') {
        serverVersion = `MongoDB ${info.version}`;
      }
    } catch {
      serverVersion = 'MongoDB';
    }
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      serverVersion,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: toErrorMessage(err),
    };
  } finally {
    await client.close().catch(() => {});
  }
}

export async function listMongoDatabases(
  config: ConnectionConfig,
  poolManager: PoolManager = defaultPoolManager,
): Promise<DatabaseInfo[]> {
  const client = await poolManager.getMongoClient(config);

  try {
    const res = await client.db('admin').admin().listDatabases();
    const dbs: DatabaseInfo[] = res.databases.map((db) => ({
      name: db.name,
      sizeBytes: typeof db.sizeOnDisk === 'number' ? db.sizeOnDisk : undefined,
    }));

    dbs.sort((a, b) => {
      const aSys = SYSTEM_DATABASES.has(a.name) ? 1 : 0;
      const bSys = SYSTEM_DATABASES.has(b.name) ? 1 : 0;
      if (aSys !== bSys) return aSys - bSys;
      return a.name.localeCompare(b.name);
    });

    return dbs;
  } catch (err) {
    if (config.database) {
      return [{ name: config.database }];
    }
    throw err;
  }
}

export async function listMongoCollections(
  config: ConnectionConfig,
  database: string,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MongoCollectionInfo[]> {
  const client = await poolManager.getMongoClient(config);
  const db = client.db(database);

  const rawCollections = await db
    .listCollections({}, { nameOnly: false })
    .toArray();

  const userCollections = rawCollections
    .filter((c) => !c.name.startsWith('system.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  const results = await Promise.all(
    userCollections.map(async (colMeta): Promise<MongoCollectionInfo> => {
      const name = colMeta.name;
      const coll = db.collection(name);
      let documentCount: number | undefined;
      let sizeBytes: number | undefined;
      let avgObjSize: number | undefined;
      let capped: boolean | undefined;

      try {
        documentCount = await coll.estimatedDocumentCount();
      } catch {
        // View or restricted collection may not support estimatedDocumentCount
      }

      try {
        const stats = await db.command({ collStats: name });
        if (typeof stats.size === 'number') sizeBytes = stats.size;
        if (typeof stats.avgObjSize === 'number') avgObjSize = stats.avgObjSize;
        if (typeof stats.capped === 'boolean') capped = stats.capped;
        if (documentCount === undefined && typeof stats.count === 'number') {
          documentCount = stats.count;
        }
      } catch {
        // Optional stats may fail on views or serverless/restricted clusters
      }

      return {
        name,
        documentCount,
        sizeBytes,
        avgObjSize,
        capped,
      };
    }),
  );

  return results;
}

export async function getMongoIndexes(
  config: ConnectionConfig,
  database: string,
  collection: string,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MongoIndexInfo[]> {
  const client = await poolManager.getMongoClient(config);
  const indexes = await client.db(database).collection(collection).indexes();

  return indexes.map((idx) => ({
    name: idx.name ?? Object.keys(idx.key).join('_'),
    keys: idx.key as Record<string, number | string>,
    unique: Boolean(idx.unique),
    sparse: Boolean(idx.sparse),
  }));
}

export async function analyzeMongoSchema(
  config: ConnectionConfig,
  database: string,
  collection: string,
  sampleSize = 100,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MongoSchemaAnalysis> {
  const client = await poolManager.getMongoClient(config);
  const coll = client.db(database).collection(collection);
  const clampedSampleSize = Math.max(1, Math.min(sampleSize, 1000));

  const totalCount = await coll.estimatedDocumentCount().catch(() => 0);

  let sampledDocs: Document[];
  try {
    sampledDocs = await coll
      .aggregate([{ $sample: { size: clampedSampleSize } }])
      .toArray();
  } catch {
    sampledDocs = await coll.find({}).limit(clampedSampleSize).toArray();
  }

  interface FieldAcc {
    presenceCount: number;
    typeCounts: Map<string, number>;
    sampleValues: unknown[];
    sampleKeySet: Set<string>;
  }

  const fieldMap = new Map<string, FieldAcc>();

  const recordField = (
    path: string,
    value: unknown,
    seenInDoc: Set<string>,
  ) => {
    let acc = fieldMap.get(path);
    if (!acc) {
      acc = {
        presenceCount: 0,
        typeCounts: new Map<string, number>(),
        sampleValues: [],
        sampleKeySet: new Set<string>(),
      };
      fieldMap.set(path, acc);
    }

    if (!seenInDoc.has(path)) {
      seenInDoc.add(path);
      acc.presenceCount += 1;
    }

    const bsonType = detectBsonType(value);
    acc.typeCounts.set(bsonType, (acc.typeCounts.get(bsonType) ?? 0) + 1);

    if (acc.sampleValues.length < 5 && value !== null && value !== undefined) {
      const serialized = serializeMongoValue(value);
      const sampleKey =
        typeof serialized === 'object'
          ? JSON.stringify(serialized)
          : String(serialized);
      if (!acc.sampleKeySet.has(sampleKey)) {
        acc.sampleKeySet.add(sampleKey);
        acc.sampleValues.push(serialized);
      }
    }
  };

  const walk = (
    obj: Record<string, unknown>,
    prefix: string,
    depth: number,
    seenInDoc: Set<string>,
  ) => {
    for (const [key, value] of Object.entries(obj)) {
      const fieldPath = prefix ? `${prefix}.${key}` : key;
      recordField(fieldPath, value, seenInDoc);

      if (depth < 4 && value !== null && typeof value === 'object') {
        const bsonType = detectBsonType(value);
        if (bsonType === 'Object') {
          walk(
            value as Record<string, unknown>,
            fieldPath,
            depth + 1,
            seenInDoc,
          );
        }
      }
    }
  };

  for (const doc of sampledDocs) {
    const seenInDoc = new Set<string>();
    walk(doc, '', 1, seenInDoc);
  }

  const sampledCount = sampledDocs.length;
  const fields: MongoFieldSchema[] = Array.from(fieldMap.entries()).map(
    ([path, acc]) => {
      const totalObservations = Array.from(acc.typeCounts.values()).reduce(
        (sum, n) => sum + n,
        0,
      );
      const types = Array.from(acc.typeCounts.entries())
        .map(([type, count]) => ({
          type,
          count,
          percentage:
            totalObservations > 0
              ? Math.round((count / totalObservations) * 1000) / 10
              : 0,
        }))
        .sort((a, b) => b.count - a.count);

      return {
        path,
        types,
        presenceCount: acc.presenceCount,
        presencePercentage:
          sampledCount > 0
            ? Math.round((acc.presenceCount / sampledCount) * 1000) / 10
            : 0,
        sampleValues: acc.sampleValues,
      };
    },
  );

  fields.sort((a, b) => {
    if (a.path === '_id') return -1;
    if (b.path === '_id') return 1;
    if (b.presencePercentage !== a.presencePercentage) {
      return b.presencePercentage - a.presencePercentage;
    }
    return a.path.localeCompare(b.path);
  });

  return {
    sampledCount,
    totalCount,
    fields,
  };
}

export async function browseMongoCollection(
  config: ConnectionConfig,
  req: BrowseMongoRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<BrowseMongoResponse> {
  const startedAt = Date.now();
  const page = req.page ?? 1;
  const pageSize = req.pageSize ?? 50;
  const client = await poolManager.getMongoClient(config);
  const coll = client.db(req.database).collection(req.collection);

  let searchFields: string[] | undefined;
  if (req.search && req.search.trim()) {
    const sampleDocs = await coll.find({}).limit(25).toArray();
    const stringFields = new Set<string>();
    for (const doc of sampleDocs) {
      for (const [key, val] of Object.entries(doc)) {
        if (typeof val === 'string') {
          stringFields.add(key);
        }
      }
    }
    searchFields = Array.from(stringFields);
  }

  const finalFilter = compileMongoFilter({
    filters: req.filters,
    rawFilter: req.rawFilter,
    search: req.search,
    searchFields,
  });

  const projection =
    req.projection && req.projection.trim()
      ? parseMongoJson(req.projection, 'projection')
      : undefined;

  const sortObj: Record<string, 1 | -1> = {};
  if (req.sort && req.sort.length > 0) {
    for (const s of req.sort) {
      sortObj[s.field] = s.direction === 'desc' ? -1 : 1;
    }
  }

  const skip = (page - 1) * pageSize;

  const [totalCount, rawDocs] = await Promise.all([
    coll.countDocuments(finalFilter),
    coll
      .find(finalFilter, projection ? { projection } : undefined)
      .sort(sortObj)
      .skip(skip)
      .limit(pageSize)
      .toArray(),
  ]);

  const documents = rawDocs.map(serializeMongoDocument);
  const inferredFields = inferDocumentFields(documents);

  return {
    documents,
    inferredFields,
    totalCount,
    page,
    pageSize,
    executionMs: Date.now() - startedAt,
    appliedFilter: serializeMongoDocument(finalFilter),
  };
}

export async function insertMongoDocument(
  config: ConnectionConfig,
  req: MongoInsertRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MutationResult> {
  if (config.readOnly) {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Cannot insert documents on a read-only connection',
    );
  }

  const startedAt = Date.now();
  const client = await poolManager.getMongoClient(config);
  const coll = client.db(req.database).collection(req.collection);

  const doc = reviveMongoObject(req.document) as Document;
  if ('_id' in doc && doc._id !== undefined) {
    doc._id = reviveMongoId(doc._id);
  }

  const insertRes = await coll.insertOne(doc);
  const inserted = await coll.findOne({ _id: insertRes.insertedId });

  return {
    ok: true,
    affectedCount: insertRes.acknowledged ? 1 : 0,
    record: inserted ? serializeMongoDocument(inserted) : undefined,
    executionMs: Date.now() - startedAt,
  };
}

export async function updateMongoDocument(
  config: ConnectionConfig,
  req: MongoUpdateRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MutationResult> {
  if (config.readOnly) {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Cannot update documents on a read-only connection',
    );
  }

  const startedAt = Date.now();
  const client = await poolManager.getMongoClient(config);
  const coll = client.db(req.database).collection(req.collection);

  const targetId = reviveMongoId(req.id);
  const replacement = {
    ...(reviveMongoObject(req.replacement) as Document),
  };
  delete replacement._id;

  const replaceRes = await coll.replaceOne(
    { _id: targetId as Document['_id'] },
    replacement,
  );
  const updated = await coll.findOne({ _id: targetId as Document['_id'] });

  return {
    ok: true,
    affectedCount: replaceRes.matchedCount,
    record: updated ? serializeMongoDocument(updated) : undefined,
    executionMs: Date.now() - startedAt,
  };
}

export async function deleteMongoDocuments(
  config: ConnectionConfig,
  req: MongoDeleteRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MutationResult> {
  if (config.readOnly) {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Cannot delete documents on a read-only connection',
    );
  }

  const startedAt = Date.now();
  const client = await poolManager.getMongoClient(config);
  const coll = client.db(req.database).collection(req.collection);

  const revivedIds = req.ids.map(reviveMongoId);
  const deleteRes = await coll.deleteMany({
    _id: { $in: revivedIds as Document['_id'][] },
  });

  return {
    ok: true,
    affectedCount: deleteRes.deletedCount,
    executionMs: Date.now() - startedAt,
  };
}

export async function executeMongoQuery(
  config: ConnectionConfig,
  req: MongoQueryRequest,
  poolManager: PoolManager = defaultPoolManager,
): Promise<MongoQueryResponse> {
  const safety = analyzeMongoSafety(req.operation, req.filter, req.pipeline);

  if (config.readOnly && safety.level !== 'safe') {
    throw new ApiError(
      403,
      'READ_ONLY_CONNECTION',
      'Write or destructive MongoDB operations are disabled on read-only connections',
    );
  }

  if (safety.level === 'destructive' && !req.confirmDestructive) {
    return {
      documents: [],
      executionMs: 0,
      truncated: false,
      requiresConfirmation: true,
      warning: safety.reason,
    };
  }

  const client = await poolManager.getMongoClient(config);
  const coll = client.db(req.database).collection(req.collection);
  const startedAt = Date.now();
  const limit = req.limit ?? 100;
  const skip = req.skip ?? 0;

  const filter = req.filter
    ? (reviveMongoObject(req.filter) as Document)
    : {};
  if ('_id' in filter && typeof filter._id === 'string') {
    filter._id = reviveMongoId(filter._id);
  }

  switch (req.operation) {
    case 'find': {
      const projection = req.projection
        ? (reviveMongoObject(req.projection) as Document)
        : undefined;
      const sort = req.sort as Sort | undefined;

      const cursor = coll
        .find(filter, projection ? { projection } : undefined)
        .skip(skip)
        .limit(limit + 1);
      if (sort && Object.keys(sort).length > 0) {
        cursor.sort(sort);
      }

      const [rawDocs, totalCount] = await Promise.all([
        cursor.toArray(),
        coll.countDocuments(filter),
      ]);

      const truncated = rawDocs.length > limit;
      const docs = (truncated ? rawDocs.slice(0, limit) : rawDocs).map(
        serializeMongoDocument,
      );

      return {
        documents: docs,
        totalCount,
        executionMs: Date.now() - startedAt,
        truncated,
      };
    }

    case 'aggregate': {
      const pipeline = (req.pipeline ?? []).map(
        (stage) => reviveMongoObject(stage) as Document,
      );
      const hasLimitOrOut = pipeline.some(
        (s) => '$limit' in s || '$out' in s || '$merge' in s,
      );
      const effectivePipeline = hasLimitOrOut
        ? pipeline
        : [...pipeline, { $limit: limit + 1 }];

      const rawDocs = await coll.aggregate(effectivePipeline).toArray();
      const truncated = rawDocs.length > limit;
      const docs = (truncated ? rawDocs.slice(0, limit) : rawDocs).map(
        serializeMongoDocument,
      );

      return {
        documents: docs,
        totalCount: docs.length,
        executionMs: Date.now() - startedAt,
        truncated,
      };
    }

    case 'count': {
      const count = await coll.countDocuments(filter);
      return {
        documents: [{ count }],
        totalCount: count,
        executionMs: Date.now() - startedAt,
        truncated: false,
      };
    }

    case 'distinct': {
      if (!req.field || !req.field.trim()) {
        throw new ApiError(
          400,
          'MISSING_FIELD',
          'Field name is required for distinct operation',
        );
      }
      const values = await coll.distinct(req.field.trim(), filter);
      const truncated = values.length > limit;
      const sliced = truncated ? values.slice(0, limit) : values;
      return {
        documents: sliced.map((value) => ({
          value: serializeMongoValue(value),
        })),
        totalCount: values.length,
        executionMs: Date.now() - startedAt,
        truncated,
      };
    }

    case 'insertOne': {
      if (!req.document) {
        throw new ApiError(
          400,
          'MISSING_DOCUMENT',
          'Document payload is required for insertOne',
        );
      }
      const doc = reviveMongoObject(req.document) as Document;
      if ('_id' in doc && doc._id !== undefined) {
        doc._id = reviveMongoId(doc._id);
      }
      const res = await coll.insertOne(doc);
      const inserted = await coll.findOne({ _id: res.insertedId });
      return {
        documents: inserted ? [serializeMongoDocument(inserted)] : [],
        affectedCount: res.acknowledged ? 1 : 0,
        executionMs: Date.now() - startedAt,
        truncated: false,
      };
    }

    case 'updateMany': {
      if (!req.update) {
        throw new ApiError(
          400,
          'MISSING_UPDATE',
          'Update document is required for updateMany',
        );
      }
      const updateDoc = reviveMongoObject(req.update) as Document;
      const res = await coll.updateMany(filter, updateDoc);
      return {
        documents: [
          {
            matchedCount: res.matchedCount,
            modifiedCount: res.modifiedCount,
            upsertedCount: res.upsertedCount,
          },
        ],
        affectedCount: res.modifiedCount,
        executionMs: Date.now() - startedAt,
        truncated: false,
      };
    }

    case 'deleteMany': {
      const res = await coll.deleteMany(filter);
      return {
        documents: [{ deletedCount: res.deletedCount }],
        affectedCount: res.deletedCount,
        executionMs: Date.now() - startedAt,
        truncated: false,
      };
    }
  }
}
