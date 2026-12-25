import { z } from 'zod';

export const DatabaseEngineSchema = z.enum(['postgres', 'mongodb']);
export const EnvironmentTagSchema = z.enum([
  'local',
  'development',
  'staging',
  'production',
]);

export const CreateConnectionSchema = z.object({
  name: z.string().trim().min(1, 'Connection name is required').max(120),
  engine: DatabaseEngineSchema,
  environment: EnvironmentTagSchema.default('local'),
  color: z.string().trim().max(32).optional(),
  readOnly: z.boolean().default(false),
  uri: z.string().trim().optional(),
  host: z.string().trim().optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  database: z.string().trim().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  authSource: z.string().trim().optional(),
  ssl: z.boolean().default(false),
});

export const UpdateConnectionSchema = CreateConnectionSchema.partial();

export const TestConnectionSchema = CreateConnectionSchema.extend({
  name: z.string().trim().max(120).optional(),
  connectionId: z.string().optional(),
});

export const FilterOperatorSchema = z.enum([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'startsWith',
  'endsWith',
  'in',
  'notIn',
  'isNull',
  'isNotNull',
  'exists',
  'regex',
]);

export const FilterValueTypeSchema = z.enum([
  'auto',
  'string',
  'number',
  'boolean',
  'date',
  'objectId',
  'json',
]);

export const FilterRuleSchema = z.object({
  id: z.string(),
  field: z.string().min(1),
  operator: FilterOperatorSchema,
  value: z.unknown().optional(),
  valueType: FilterValueTypeSchema.optional(),
});

export const FilterGroupSchema = z.object({
  combinator: z.enum(['and', 'or']).default('and'),
  rules: z.array(FilterRuleSchema).default([]),
});

export const SortSpecSchema = z.object({
  field: z.string().min(1),
  direction: z.enum(['asc', 'desc']),
});

export const BrowsePostgresSchema = z.object({
  database: z.string().optional(),
  schema: z.string().min(1),
  table: z.string().min(1),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
  filters: FilterGroupSchema.optional(),
  sort: z.array(SortSpecSchema).optional(),
  search: z.string().optional(),
});

export const BrowseMongoSchema = z.object({
  database: z.string().min(1),
  collection: z.string().min(1),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  filters: FilterGroupSchema.optional(),
  rawFilter: z.string().optional(),
  projection: z.string().optional(),
  sort: z.array(SortSpecSchema).optional(),
  search: z.string().optional(),
});

export const PostgresInsertSchema = z.object({
  database: z.string().optional(),
  schema: z.string().min(1),
  table: z.string().min(1),
  record: z.record(z.unknown()),
});

export const PostgresUpdateSchema = z.object({
  database: z.string().optional(),
  schema: z.string().min(1),
  table: z.string().min(1),
  primaryKeyValues: z.record(z.unknown()),
  changes: z.record(z.unknown()),
});

export const PostgresDeleteSchema = z.object({
  database: z.string().optional(),
  schema: z.string().min(1),
  table: z.string().min(1),
  primaryKeyRows: z.array(z.record(z.unknown())).min(1),
});

export const MongoInsertSchema = z.object({
  database: z.string().min(1),
  collection: z.string().min(1),
  document: z.record(z.unknown()),
});

export const MongoUpdateSchema = z.object({
  database: z.string().min(1),
  collection: z.string().min(1),
  id: z.unknown(),
  replacement: z.record(z.unknown()),
});

export const MongoDeleteSchema = z.object({
  database: z.string().min(1),
  collection: z.string().min(1),
  ids: z.array(z.unknown()).min(1),
});

export const SqlQuerySchema = z.object({
  database: z.string().optional(),
  sql: z.string().trim().min(1, 'SQL query cannot be empty'),
  limit: z.coerce.number().int().min(1).max(5000).default(500),
  confirmDestructive: z.boolean().default(false),
  explain: z.boolean().default(false),
});

export const MongoQuerySchema = z.object({
  database: z.string().min(1),
  collection: z.string().min(1),
  operation: z
    .enum([
      'find',
      'aggregate',
      'count',
      'distinct',
      'insertOne',
      'updateMany',
      'deleteMany',
    ])
    .default('find'),
  filter: z.record(z.unknown()).optional(),
  projection: z.record(z.unknown()).optional(),
  sort: z.record(z.number()).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(100),
  skip: z.coerce.number().int().min(0).default(0),
  pipeline: z.array(z.record(z.unknown())).optional(),
  document: z.record(z.unknown()).optional(),
  update: z.record(z.unknown()).optional(),
  field: z.string().optional(),
  confirmDestructive: z.boolean().default(false),
});

export const CreateSavedQuerySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  engine: DatabaseEngineSchema,
  connectionId: z.string().optional(),
  database: z.string().optional(),
  collection: z.string().optional(),
  query: z.string().min(1),
  tags: z.array(z.string().trim().max(32)).default([]),
});
