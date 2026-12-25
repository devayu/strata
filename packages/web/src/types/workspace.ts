import type { DatabaseEngine, FilterGroup, MongoOperation } from '@strata/shared';

export type ThemeMode = 'dark' | 'light';

export type WorkspaceTabType =
  | 'pg-table'
  | 'mongo-collection'
  | 'sql-console'
  | 'mongo-console';

export interface WorkspaceTab {
  id: string;
  type: WorkspaceTabType;
  title: string;
  connectionId: string;
  engine: DatabaseEngine;
  database?: string;
  schema?: string;
  table?: string;
  collection?: string;
  initialFilter?: FilterGroup;
  filterNonce?: number;
  initialSql?: string;
  initialMongoQuery?: {
    operation?: MongoOperation;
    filterText?: string;
    pipelineText?: string;
  };
}

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'error';
  message: string;
}
