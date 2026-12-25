import type {
  ApiErrorResponse,
  BrowseMongoRequest,
  BrowseMongoResponse,
  BrowsePostgresRequest,
  BrowsePostgresResponse,
  ConnectionTestResult,
  CreateConnectionInput,
  CreateSavedQueryInput,
  DatabaseEngine,
  DatabaseInfo,
  DiscoveredDatabase,
  MongoCollectionInfo,
  MongoDeleteRequest,
  MongoIndexInfo,
  MongoInsertRequest,
  MongoQueryRequest,
  MongoQueryResponse,
  MongoSchemaAnalysis,
  MongoUpdateRequest,
  MutationResult,
  PostgresDeleteRequest,
  PostgresInsertRequest,
  PostgresSchemaInfo,
  PostgresUpdateRequest,
  QueryHistoryEntry,
  SafeConnection,
  SavedQuery,
  SqlQueryRequest,
  SqlQueryResponse,
  TableSchemaDetail,
  UpdateConnectionInput,
} from '@strata/shared';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, code: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function getBaseUrl(): string {
  const desktopBase = window.strataDesktop?.apiBaseUrl;
  if (desktopBase) {
    return desktopBase.replace(/\/+$/, '');
  }
  return '';
}

function getAuthHeaders(): Record<string, string> {
  const token = window.strataDesktop?.authToken;
  return token ? { 'X-Strata-Token': token } : {};
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const url = `${getBaseUrl()}${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    throw new ApiError(
      `Cannot reach strata server (${detail}). Make sure the backend is running.`,
      'NETWORK_ERROR',
      0,
    );
  }

  let payload: unknown = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
  } else {
    const text = await res.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }
  }

  if (!res.ok) {
    const errPayload = payload as ApiErrorResponse | null;
    if (errPayload && typeof errPayload === 'object' && 'error' in errPayload && errPayload.error) {
      throw new ApiError(
        errPayload.error.message || `Request failed (${res.status})`,
        errPayload.error.code || 'API_ERROR',
        res.status,
        errPayload.error.details,
      );
    }
    const fallbackMsg =
      typeof payload === 'string' && payload.trim()
        ? payload.trim()
        : (res.status === 500 || res.status === 502 || res.status === 503) && !payload
          ? 'Strata backend server is unreachable on port 3456. Start both with `bun run dev`.'
          : `Request failed with status ${res.status}`;
    throw new ApiError(fallbackMsg, 'HTTP_ERROR', res.status);
  }

  return payload as T;
}

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      sp.set(key, String(value));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export interface HealthResponse {
  ok: boolean;
  version: string;
  mode: 'web' | 'desktop';
  timestamp: string;
}

export const api = {
  // Health & Auto-Discovery
  health(): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health');
  },

  discoverLocal(): Promise<{ instances: DiscoveredDatabase[] }> {
    return request<{ instances: DiscoveredDatabase[] }>('/api/discover');
  },

  // Connections
  listConnections(): Promise<{ connections: SafeConnection[] }> {
    return request<{ connections: SafeConnection[] }>('/api/connections');
  },

  createConnection(input: CreateConnectionInput): Promise<{ connection: SafeConnection }> {
    return request<{ connection: SafeConnection }>('/api/connections', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateConnection(
    id: string,
    input: UpdateConnectionInput,
  ): Promise<{ connection: SafeConnection }> {
    return request<{ connection: SafeConnection }>(
      `/api/connections/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
  },

  deleteConnection(id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/api/connections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  testConnectionInline(
    input: Partial<CreateConnectionInput> & { connectionId?: string },
  ): Promise<ConnectionTestResult> {
    return request<ConnectionTestResult>('/api/connections/test', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  testConnectionById(id: string): Promise<ConnectionTestResult> {
    return request<ConnectionTestResult>(
      `/api/connections/${encodeURIComponent(id)}/test`,
      {
        method: 'POST',
      },
    );
  },

  // Unified introspection
  listDatabases(connectionId: string): Promise<{ databases: DatabaseInfo[] }> {
    return request<{ databases: DatabaseInfo[] }>(
      `/api/db/${encodeURIComponent(connectionId)}/databases`,
    );
  },

  // PostgreSQL
  listPostgresSchemas(
    connectionId: string,
    database?: string,
  ): Promise<{ schemas: PostgresSchemaInfo[] }> {
    const qs = buildQuery({ database });
    return request<{ schemas: PostgresSchemaInfo[] }>(
      `/api/db/${encodeURIComponent(connectionId)}/postgres/schemas${qs}`,
    );
  },

  getPostgresTableDetail(
    connectionId: string,
    params: { database?: string; schema: string; table: string },
  ): Promise<TableSchemaDetail> {
    const qs = buildQuery(params);
    return request<TableSchemaDetail>(
      `/api/db/${encodeURIComponent(connectionId)}/postgres/table-detail${qs}`,
    );
  },

  browsePostgres(
    connectionId: string,
    body: BrowsePostgresRequest,
  ): Promise<BrowsePostgresResponse> {
    return request<BrowsePostgresResponse>(
      `/api/db/${encodeURIComponent(connectionId)}/postgres/browse`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  insertPostgresRow(
    connectionId: string,
    body: PostgresInsertRequest,
  ): Promise<MutationResult> {
    return request<MutationResult>(
      `/api/db/${encodeURIComponent(connectionId)}/postgres/insert`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  updatePostgresRow(
    connectionId: string,
    body: PostgresUpdateRequest,
  ): Promise<MutationResult> {
    return request<MutationResult>(
      `/api/db/${encodeURIComponent(connectionId)}/postgres/update`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  deletePostgresRows(
    connectionId: string,
    body: PostgresDeleteRequest,
  ): Promise<MutationResult> {
    return request<MutationResult>(
      `/api/db/${encodeURIComponent(connectionId)}/postgres/delete`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  runSqlQuery(
    connectionId: string,
    body: SqlQueryRequest,
  ): Promise<SqlQueryResponse> {
    return request<SqlQueryResponse>(
      `/api/db/${encodeURIComponent(connectionId)}/postgres/query`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  // MongoDB
  listMongoCollections(
    connectionId: string,
    database: string,
  ): Promise<{ collections: MongoCollectionInfo[] }> {
    const qs = buildQuery({ database });
    return request<{ collections: MongoCollectionInfo[] }>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/collections${qs}`,
    );
  },

  listMongoIndexes(
    connectionId: string,
    database: string,
    collection: string,
  ): Promise<{ indexes: MongoIndexInfo[] }> {
    const qs = buildQuery({ database, collection });
    return request<{ indexes: MongoIndexInfo[] }>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/indexes${qs}`,
    );
  },

  analyzeMongoSchema(
    connectionId: string,
    database: string,
    collection: string,
    sampleSize = 100,
  ): Promise<MongoSchemaAnalysis> {
    const qs = buildQuery({ database, collection, sampleSize });
    return request<MongoSchemaAnalysis>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/schema${qs}`,
    );
  },

  browseMongo(
    connectionId: string,
    body: BrowseMongoRequest,
  ): Promise<BrowseMongoResponse> {
    return request<BrowseMongoResponse>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/browse`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  insertMongoDoc(
    connectionId: string,
    body: MongoInsertRequest,
  ): Promise<MutationResult> {
    return request<MutationResult>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/insert`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  updateMongoDoc(
    connectionId: string,
    body: MongoUpdateRequest,
  ): Promise<MutationResult> {
    return request<MutationResult>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/update`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  deleteMongoDocs(
    connectionId: string,
    body: MongoDeleteRequest,
  ): Promise<MutationResult> {
    return request<MutationResult>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/delete`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  runMongoQuery(
    connectionId: string,
    body: MongoQueryRequest,
  ): Promise<MongoQueryResponse> {
    return request<MongoQueryResponse>(
      `/api/db/${encodeURIComponent(connectionId)}/mongo/query`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  // History & Saved Queries
  listHistory(params?: {
    connectionId?: string;
    limit?: number;
  }): Promise<{ history: QueryHistoryEntry[] }> {
    const qs = buildQuery({
      connectionId: params?.connectionId,
      limit: params?.limit ?? 50,
    });
    return request<{ history: QueryHistoryEntry[] }>(`/api/history${qs}`);
  },

  clearHistory(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/history', { method: 'DELETE' });
  },

  listSavedQueries(engine?: DatabaseEngine): Promise<{ queries: SavedQuery[] }> {
    const qs = buildQuery({ engine });
    return request<{ queries: SavedQuery[] }>(`/api/saved-queries${qs}`);
  },

  createSavedQuery(input: CreateSavedQueryInput): Promise<{ query: SavedQuery }> {
    return request<{ query: SavedQuery }>('/api/saved-queries', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  deleteSavedQuery(id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/api/saved-queries/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};

export function extractErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'An unexpected error occurred';
}
