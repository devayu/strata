export type DatabaseEngine = 'postgres' | 'mongodb';

export type EnvironmentTag = 'local' | 'development' | 'staging' | 'production';

export interface ConnectionConfig {
  id: string;
  name: string;
  engine: DatabaseEngine;
  environment: EnvironmentTag;
  color: string;
  readOnly: boolean;
  uri?: string;
  host: string;
  port: number;
  database?: string;
  username?: string;
  password?: string;
  authSource?: string;
  ssl: boolean;
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string;
}

export interface SafeConnection {
  id: string;
  name: string;
  engine: DatabaseEngine;
  environment: EnvironmentTag;
  color: string;
  readOnly: boolean;
  host: string;
  port: number;
  database?: string;
  username?: string;
  authSource?: string;
  ssl: boolean;
  hasPassword: boolean;
  hasUri: boolean;
  displayTarget: string;
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string;
}

export interface CreateConnectionInput {
  name: string;
  engine: DatabaseEngine;
  environment?: EnvironmentTag;
  color?: string;
  readOnly?: boolean;
  uri?: string;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  authSource?: string;
  ssl?: boolean;
}

export type UpdateConnectionInput = Partial<CreateConnectionInput>;

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  serverVersion?: string;
  error?: string;
}

export interface DatabaseInfo {
  name: string;
  sizeBytes?: number;
  tableCount?: number;
  collectionCount?: number;
}

export interface PostgresSchemaInfo {
  name: string;
  tables: TableInfo[];
}

export interface TableInfo {
  schema: string;
  name: string;
  type: 'table' | 'view' | 'materialized_view';
  estimatedRows?: number;
  sizeBytes?: number;
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  foreignTarget?: {
    schema: string;
    table: string;
    column: string;
  };
  ordinalPosition: number;
}

export interface IndexInfo {
  name: string;
  columns: string[];
  unique: boolean;
  primary: boolean;
  definition: string;
  sizeBytes?: number;
}

export interface TableSchemaDetail {
  schema: string;
  table: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  primaryKey: string[];
  estimatedRows?: number;
  sizeBytes?: number;
  ddl?: string;
}

export interface MongoCollectionInfo {
  name: string;
  documentCount?: number;
  sizeBytes?: number;
  avgObjSize?: number;
  capped?: boolean;
}

export interface MongoIndexInfo {
  name: string;
  keys: Record<string, number | string>;
  unique: boolean;
  sparse: boolean;
  sizeBytes?: number;
}

export interface MongoFieldTypeBreakdown {
  type: string;
  count: number;
  percentage: number;
}

export interface MongoFieldSchema {
  path: string;
  types: MongoFieldTypeBreakdown[];
  presenceCount: number;
  presencePercentage: number;
  sampleValues: unknown[];
}

export interface MongoSchemaAnalysis {
  sampledCount: number;
  totalCount: number;
  fields: MongoFieldSchema[];
}

export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'startsWith'
  | 'endsWith'
  | 'in'
  | 'notIn'
  | 'isNull'
  | 'isNotNull'
  | 'exists'
  | 'regex';

export type FilterValueType =
  | 'auto'
  | 'string'
  | 'number'
  | 'boolean'
  | 'date'
  | 'objectId'
  | 'json';

export interface FilterRule {
  id: string;
  field: string;
  operator: FilterOperator;
  value?: unknown;
  valueType?: FilterValueType;
}

export interface FilterGroup {
  combinator: 'and' | 'or';
  rules: FilterRule[];
}

export interface SortSpec {
  field: string;
  direction: 'asc' | 'desc';
}

export interface BrowsePostgresRequest {
  database?: string;
  schema: string;
  table: string;
  page?: number;
  pageSize?: number;
  filters?: FilterGroup;
  sort?: SortSpec[];
  search?: string;
}

export interface BrowsePostgresResponse {
  columns: ColumnInfo[];
  primaryKey: string[];
  rows: Record<string, unknown>[];
  totalCount: number;
  page: number;
  pageSize: number;
  executionMs: number;
  generatedSql: string;
}

export interface BrowseMongoRequest {
  database: string;
  collection: string;
  page?: number;
  pageSize?: number;
  filters?: FilterGroup;
  rawFilter?: string;
  projection?: string;
  sort?: SortSpec[];
  search?: string;
}

export interface BrowseMongoResponse {
  documents: Record<string, unknown>[];
  inferredFields: string[];
  totalCount: number;
  page: number;
  pageSize: number;
  executionMs: number;
  appliedFilter: Record<string, unknown>;
}

export interface PostgresInsertRequest {
  database?: string;
  schema: string;
  table: string;
  record: Record<string, unknown>;
}

export interface PostgresUpdateRequest {
  database?: string;
  schema: string;
  table: string;
  primaryKeyValues: Record<string, unknown>;
  changes: Record<string, unknown>;
}

export interface PostgresDeleteRequest {
  database?: string;
  schema: string;
  table: string;
  primaryKeyRows: Record<string, unknown>[];
}

export interface MongoInsertRequest {
  database: string;
  collection: string;
  document: Record<string, unknown>;
}

export interface MongoUpdateRequest {
  database: string;
  collection: string;
  id: unknown;
  replacement: Record<string, unknown>;
}

export interface MongoDeleteRequest {
  database: string;
  collection: string;
  ids: unknown[];
}

export interface MutationResult {
  ok: boolean;
  affectedCount: number;
  record?: Record<string, unknown>;
  executionMs: number;
}

export interface SqlQueryRequest {
  database?: string;
  sql: string;
  limit?: number;
  confirmDestructive?: boolean;
  explain?: boolean;
}

export interface SqlResultColumn {
  name: string;
  dataType?: string;
}

export interface SqlQueryResponse {
  columns: SqlResultColumn[];
  rows: Record<string, unknown>[];
  rowCount: number;
  affectedRows?: number;
  executionMs: number;
  command?: string;
  truncated: boolean;
  explainPlan?: unknown;
  requiresConfirmation?: boolean;
  warning?: string;
}

export type MongoOperation =
  | 'find'
  | 'aggregate'
  | 'count'
  | 'distinct'
  | 'insertOne'
  | 'updateMany'
  | 'deleteMany';

export interface MongoQueryRequest {
  database: string;
  collection: string;
  operation: MongoOperation;
  filter?: Record<string, unknown>;
  projection?: Record<string, unknown>;
  sort?: Record<string, number>;
  limit?: number;
  skip?: number;
  pipeline?: Record<string, unknown>[];
  document?: Record<string, unknown>;
  update?: Record<string, unknown>;
  field?: string;
  confirmDestructive?: boolean;
}

export interface MongoQueryResponse {
  documents: Record<string, unknown>[];
  totalCount?: number;
  affectedCount?: number;
  executionMs: number;
  truncated: boolean;
  requiresConfirmation?: boolean;
  warning?: string;
}

export type AggregationOperator =
  | '$match'
  | '$group'
  | '$sort'
  | '$project'
  | '$limit'
  | '$skip'
  | '$unwind'
  | '$lookup'
  | '$addFields'
  | '$count';

export interface AggregationStage {
  id: string;
  operator: AggregationOperator;
  body: string;
  enabled: boolean;
}

export interface QueryHistoryEntry {
  id: string;
  connectionId: string;
  connectionName: string;
  engine: DatabaseEngine;
  database?: string;
  collection?: string;
  query: string;
  executionMs: number;
  rowCount?: number;
  status: 'success' | 'error';
  error?: string;
  createdAt: string;
}

export interface SavedQuery {
  id: string;
  name: string;
  description?: string;
  engine: DatabaseEngine;
  connectionId?: string;
  database?: string;
  collection?: string;
  query: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateSavedQueryInput {
  name: string;
  description?: string;
  engine: DatabaseEngine;
  connectionId?: string;
  database?: string;
  collection?: string;
  query: string;
  tags?: string[];
}

export interface SafetyAnalysis {
  level: 'safe' | 'write' | 'destructive';
  reason?: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
