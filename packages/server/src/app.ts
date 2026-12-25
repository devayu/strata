import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import {
  BrowseMongoSchema,
  BrowsePostgresSchema,
  CreateConnectionSchema,
  CreateSavedQuerySchema,
  DatabaseEngineSchema,
  MongoDeleteSchema,
  MongoInsertSchema,
  MongoQuerySchema,
  MongoUpdateSchema,
  PostgresDeleteSchema,
  PostgresInsertSchema,
  PostgresUpdateSchema,
  SqlQuerySchema,
  TestConnectionSchema,
  UpdateConnectionSchema,
  parseConnectionUri,
  type ConnectionConfig,
  type DatabaseEngine,
} from '@strata/shared';
import {
  analyzeMongoSchema,
  browseMongoCollection,
  deleteMongoDocuments,
  executeMongoQuery,
  getMongoIndexes,
  insertMongoDocument,
  listMongoCollections,
  listMongoDatabases,
  testMongoConnection,
  updateMongoDocument,
} from './adapters/mongodb.js';
import {
  browsePostgresTable,
  deletePostgresRows,
  executePostgresQuery,
  getPostgresTableDetail,
  insertPostgresRow,
  listPostgresDatabases,
  listPostgresSchemas,
  testPostgresConnection,
  updatePostgresRow,
} from './adapters/postgres.js';
import { discoverLocalDatabases } from './discovery.js';
import { ApiError, normalizeError, toErrorMessage } from './errors.js';
import { PoolManager, defaultPoolManager } from './pool-manager.js';
import { LocalStore, toSafeConnection } from './store.js';

export const SERVER_VERSION = '0.1.0';

export interface CreateAppOptions {
  dataDir?: string;
  authToken?: string;
  mode?: 'web' | 'desktop';
  webDistDir?: string;
  store?: LocalStore;
  poolManager?: PoolManager;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const TestConnectionBodySchema = z.union([
  TestConnectionSchema,
  z.object({ connectionId: z.string().min(1) }),
]);

function timingSafeTokenMatch(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

async function parseJsonBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
  return schema.parse(raw);
}

function buildTestConfig(
  input: z.infer<typeof TestConnectionSchema>,
  existing?: ConnectionConfig,
): ConnectionConfig {
  const engine: DatabaseEngine = input.engine ?? existing?.engine ?? 'postgres';
  const uri = input.uri !== undefined ? input.uri.trim() || undefined : existing?.uri;
  let parsedUri: ReturnType<typeof parseConnectionUri> | undefined;

  if (uri) {
    try {
      parsedUri = parseConnectionUri(uri);
    } catch (err) {
      throw new ApiError(
        400,
        'INVALID_URI',
        err instanceof Error ? err.message : 'Invalid connection URI',
      );
    }
    if (parsedUri.engine !== engine) {
      throw new ApiError(
        400,
        'ENGINE_MISMATCH',
        `URI protocol is for ${parsedUri.engine}, but connection engine is ${engine}`,
      );
    }
  }

  const now = new Date().toISOString();
  return {
    id: existing?.id ?? 'ephemeral-test',
    name: input.name || existing?.name || 'Test Connection',
    engine,
    environment: input.environment ?? existing?.environment ?? 'local',
    color: input.color ?? existing?.color ?? '#3b82f6',
    readOnly: input.readOnly ?? existing?.readOnly ?? false,
    uri,
    host: input.host?.trim() || parsedUri?.host || existing?.host || 'localhost',
    port:
      input.port ??
      parsedUri?.port ??
      existing?.port ??
      (engine === 'postgres' ? 5432 : 27017),
    database:
      input.database !== undefined
        ? input.database.trim() || undefined
        : parsedUri?.database ?? existing?.database,
    username:
      input.username !== undefined
        ? input.username || undefined
        : parsedUri?.username ?? existing?.username,
    password:
      input.password !== undefined
        ? input.password === ''
          ? undefined
          : input.password
        : parsedUri?.password ?? existing?.password,
    authSource:
      input.authSource !== undefined
        ? input.authSource.trim() || undefined
        : parsedUri?.authSource ?? existing?.authSource,
    ssl: input.ssl ?? parsedUri?.ssl ?? existing?.ssl ?? false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: existing?.updatedAt ?? now,
  };
}

export function createApp(options: CreateAppOptions = {}): {
  app: Hono;
  store: LocalStore;
  poolManager: PoolManager;
} {
  const store =
    options.store ??
    new LocalStore({
      dataDir: options.dataDir ?? process.env.STRATA_DATA_DIR,
    });
  const poolManager = options.poolManager ?? defaultPoolManager;
  const authToken = options.authToken ?? process.env.STRATA_AUTH_TOKEN;
  const mode: 'web' | 'desktop' =
    options.mode ??
    (process.env.STRATA_MODE === 'desktop' ? 'desktop' : 'web');

  const app = new Hono();

  // CORS for local web dev & Electron renderer
  app.use(
    '/api/*',
    cors({
      origin: (origin) => origin || '*',
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Strata-Token'],
      maxAge: 600,
    }),
  );

  // Optional auth token middleware for desktop mode or hardened deployments
  if (authToken) {
    app.use('/api/*', async (c, next) => {
      if (c.req.method === 'OPTIONS') {
        await next();
        return;
      }
      if (c.req.method === 'GET' && c.req.path === '/api/health') {
        await next();
        return;
      }
      const provided = c.req.header('X-Strata-Token') ?? '';
      if (!provided || !timingSafeTokenMatch(authToken, provided)) {
        return c.json(
          {
            error: {
              code: 'UNAUTHORIZED',
              message: 'Missing or invalid X-Strata-Token header',
            },
          },
          401,
        );
      }
      await next();
    });
  }

  // Global error handler
  app.onError((err, c) => {
    const { status, body } = normalizeError(err);
    return c.json(body, status as ContentfulStatusCode);
  });

  const requireConnection = (
    connectionId: string,
    expectedEngine?: DatabaseEngine,
  ): ConnectionConfig => {
    const conn = store.getConnection(connectionId);
    if (!conn) {
      throw new ApiError(
        404,
        'CONNECTION_NOT_FOUND',
        `Connection "${connectionId}" not found`,
      );
    }
    if (expectedEngine && conn.engine !== expectedEngine) {
      throw new ApiError(
        400,
        'ENGINE_MISMATCH',
        `Connection "${conn.name}" is ${conn.engine}, expected ${expectedEngine}`,
      );
    }
    return conn;
  };

  // ── Health ───────────────────────────────────────────────────────────────────

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      version: SERVER_VERSION,
      mode,
      timestamp: new Date().toISOString(),
    });
  });

  // ── Discovery ────────────────────────────────────────────────────────────────

  app.get('/api/discover', async (c) => {
    const instances = await discoverLocalDatabases();
    return c.json({ instances });
  });

  // ── Connections ──────────────────────────────────────────────────────────────

  app.get('/api/connections', (c) => {
    const connections = store.listConnections().map(toSafeConnection);
    return c.json({ connections });
  });

  app.post('/api/connections', async (c) => {
    const input = await parseJsonBody(c, CreateConnectionSchema);
    const created = store.createConnection(input);
    return c.json({ connection: toSafeConnection(created) }, 201);
  });

  app.patch('/api/connections/:id', async (c) => {
    const id = c.req.param('id');
    const input = await parseJsonBody(c, UpdateConnectionSchema);
    const updated = store.updateConnection(id, input);
    if (!updated) {
      throw new ApiError(
        404,
        'CONNECTION_NOT_FOUND',
        `Connection "${id}" not found`,
      );
    }
    await poolManager.invalidateConnection(id);
    return c.json({ connection: toSafeConnection(updated) });
  });

  app.delete('/api/connections/:id', async (c) => {
    const id = c.req.param('id');
    const deleted = store.deleteConnection(id);
    if (!deleted) {
      throw new ApiError(
        404,
        'CONNECTION_NOT_FOUND',
        `Connection "${id}" not found`,
      );
    }
    await poolManager.invalidateConnection(id);
    return c.json({ ok: true });
  });

  app.post('/api/connections/test', async (c) => {
    const body = await parseJsonBody(c, TestConnectionBodySchema);
    let config: ConnectionConfig;

    if ('engine' in body) {
      const existing = body.connectionId
        ? store.getConnection(body.connectionId)
        : undefined;
      if (body.connectionId && !existing) {
        throw new ApiError(
          404,
          'CONNECTION_NOT_FOUND',
          `Connection "${body.connectionId}" not found`,
        );
      }
      config = buildTestConfig(body, existing);
    } else {
      config = requireConnection(body.connectionId);
    }

    const result =
      config.engine === 'postgres'
        ? await testPostgresConnection(config)
        : await testMongoConnection(config);

    if (result.ok && body.connectionId) {
      store.touchConnectionLastUsed(body.connectionId);
    }

    return c.json(result);
  });

  app.post('/api/connections/:id/test', async (c) => {
    const id = c.req.param('id');
    const conn = requireConnection(id);

    const result =
      conn.engine === 'postgres'
        ? await testPostgresConnection(conn)
        : await testMongoConnection(conn);

    if (result.ok) {
      store.touchConnectionLastUsed(id);
    }

    return c.json(result);
  });

  // ── Unified Database Introspection ───────────────────────────────────────────

  app.get('/api/db/:connectionId/databases', async (c) => {
    const connectionId = c.req.param('connectionId');
    const conn = requireConnection(connectionId);

    const databases =
      conn.engine === 'postgres'
        ? await listPostgresDatabases(conn, poolManager)
        : await listMongoDatabases(conn, poolManager);

    store.touchConnectionLastUsed(connectionId);
    return c.json({ databases });
  });

  // ── PostgreSQL Routes ────────────────────────────────────────────────────────

  app.get('/api/db/:connectionId/postgres/schemas', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'postgres');
    const database = c.req.query('database') || undefined;
    const schemas = await listPostgresSchemas(conn, database, poolManager);
    return c.json({ schemas });
  });

  app.get('/api/db/:connectionId/postgres/table-detail', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'postgres');
    const database = c.req.query('database') || undefined;
    const schema = c.req.query('schema');
    const table = c.req.query('table');

    if (!schema || !table) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Query parameters "schema" and "table" are required',
      );
    }

    const detail = await getPostgresTableDetail(
      conn,
      database,
      schema,
      table,
      poolManager,
    );
    return c.json(detail);
  });

  app.post('/api/db/:connectionId/postgres/browse', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'postgres');
    const req = await parseJsonBody(c, BrowsePostgresSchema);
    const result = await browsePostgresTable(conn, req, poolManager);
    return c.json(result);
  });

  app.post('/api/db/:connectionId/postgres/insert', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'postgres');
    const req = await parseJsonBody(c, PostgresInsertSchema);
    const result = await insertPostgresRow(conn, req, poolManager);
    return c.json(result);
  });

  app.post('/api/db/:connectionId/postgres/update', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'postgres');
    const req = await parseJsonBody(c, PostgresUpdateSchema);
    const result = await updatePostgresRow(conn, req, poolManager);
    return c.json(result);
  });

  app.post('/api/db/:connectionId/postgres/delete', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'postgres');
    const req = await parseJsonBody(c, PostgresDeleteSchema);
    const result = await deletePostgresRows(conn, req, poolManager);
    return c.json(result);
  });

  app.post('/api/db/:connectionId/postgres/query', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'postgres');
    const req = await parseJsonBody(c, SqlQuerySchema);
    const startedAt = Date.now();

    try {
      const result = await executePostgresQuery(conn, req, poolManager);
      if (!result.requiresConfirmation) {
        store.addHistoryEntry({
          connectionId: conn.id,
          connectionName: conn.name,
          engine: 'postgres',
          database: req.database || conn.database,
          query: req.sql,
          executionMs: result.executionMs,
          rowCount: result.rowCount,
          status: 'success',
        });
      }
      return c.json(result);
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'READ_ONLY_CONNECTION')) {
        store.addHistoryEntry({
          connectionId: conn.id,
          connectionName: conn.name,
          engine: 'postgres',
          database: req.database || conn.database,
          query: req.sql,
          executionMs: Date.now() - startedAt,
          status: 'error',
          error: toErrorMessage(err),
        });
      }
      throw err;
    }
  });

  // ── MongoDB Routes ───────────────────────────────────────────────────────────

  app.get('/api/db/:connectionId/mongo/collections', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const database = c.req.query('database');
    if (!database) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "database" is required',
      );
    }
    const collections = await listMongoCollections(conn, database, poolManager);
    return c.json({ collections });
  });

  app.get('/api/db/:connectionId/mongo/indexes', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const database = c.req.query('database');
    const collection = c.req.query('collection');
    if (!database || !collection) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Query parameters "database" and "collection" are required',
      );
    }
    const indexes = await getMongoIndexes(
      conn,
      database,
      collection,
      poolManager,
    );
    return c.json({ indexes });
  });

  app.get('/api/db/:connectionId/mongo/schema', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const database = c.req.query('database');
    const collection = c.req.query('collection');
    const sampleSizeRaw = c.req.query('sampleSize');
    const sampleSize = sampleSizeRaw ? Number.parseInt(sampleSizeRaw, 10) : 100;

    if (!database || !collection) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Query parameters "database" and "collection" are required',
      );
    }

    const analysis = await analyzeMongoSchema(
      conn,
      database,
      collection,
      Number.isFinite(sampleSize) ? sampleSize : 100,
      poolManager,
    );
    return c.json(analysis);
  });

  app.post('/api/db/:connectionId/mongo/browse', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const req = await parseJsonBody(c, BrowseMongoSchema);
    const result = await browseMongoCollection(conn, req, poolManager);
    return c.json(result);
  });

  app.post('/api/db/:connectionId/mongo/insert', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const req = await parseJsonBody(c, MongoInsertSchema);
    const result = await insertMongoDocument(conn, req, poolManager);
    return c.json(result);
  });

  app.post('/api/db/:connectionId/mongo/update', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const req = await parseJsonBody(c, MongoUpdateSchema);
    if (req.id === undefined) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Field "id" is required');
    }
    const result = await updateMongoDocument(
      conn,
      {
        database: req.database,
        collection: req.collection,
        id: req.id,
        replacement: req.replacement,
      },
      poolManager,
    );
    return c.json(result);
  });

  app.post('/api/db/:connectionId/mongo/delete', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const req = await parseJsonBody(c, MongoDeleteSchema);
    const result = await deleteMongoDocuments(conn, req, poolManager);
    return c.json(result);
  });

  app.post('/api/db/:connectionId/mongo/query', async (c) => {
    const conn = requireConnection(c.req.param('connectionId'), 'mongodb');
    const req = await parseJsonBody(c, MongoQuerySchema);
    const startedAt = Date.now();
    const queryPreview = JSON.stringify({
      operation: req.operation,
      ...(req.filter !== undefined ? { filter: req.filter } : {}),
      ...(req.pipeline !== undefined ? { pipeline: req.pipeline } : {}),
      ...(req.update !== undefined ? { update: req.update } : {}),
      ...(req.document !== undefined ? { document: req.document } : {}),
      ...(req.field !== undefined ? { field: req.field } : {}),
    });

    try {
      const result = await executeMongoQuery(conn, req, poolManager);
      if (!result.requiresConfirmation) {
        store.addHistoryEntry({
          connectionId: conn.id,
          connectionName: conn.name,
          engine: 'mongodb',
          database: req.database,
          collection: req.collection,
          query: queryPreview,
          executionMs: result.executionMs,
          rowCount: result.documents.length,
          status: 'success',
        });
      }
      return c.json(result);
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'READ_ONLY_CONNECTION')) {
        store.addHistoryEntry({
          connectionId: conn.id,
          connectionName: conn.name,
          engine: 'mongodb',
          database: req.database,
          collection: req.collection,
          query: queryPreview,
          executionMs: Date.now() - startedAt,
          status: 'error',
          error: toErrorMessage(err),
        });
      }
      throw err;
    }
  });

  // ── Query History ────────────────────────────────────────────────────────────

  app.get('/api/history', (c) => {
    const connectionId = c.req.query('connectionId') || undefined;
    const limitRaw = c.req.query('limit');
    const parsedLimit = limitRaw ? Number.parseInt(limitRaw, 10) : 50;
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : 50;
    const history = store.listHistory({ connectionId, limit });
    return c.json({ history });
  });

  app.delete('/api/history', (c) => {
    const connectionId = c.req.query('connectionId') || undefined;
    store.clearHistory(connectionId);
    return c.json({ ok: true });
  });

  // ── Saved Queries ────────────────────────────────────────────────────────────

  app.get('/api/saved-queries', (c) => {
    const rawEngine = c.req.query('engine');
    let engine: DatabaseEngine | undefined;
    if (rawEngine) {
      engine = DatabaseEngineSchema.parse(rawEngine);
    }
    const queries = store.listSavedQueries(engine);
    return c.json({ queries });
  });

  app.post('/api/saved-queries', async (c) => {
    const input = await parseJsonBody(c, CreateSavedQuerySchema);
    const query = store.createSavedQuery(input);
    return c.json({ query }, 201);
  });

  app.delete('/api/saved-queries/:id', (c) => {
    const id = c.req.param('id');
    const deleted = store.deleteSavedQuery(id);
    if (!deleted) {
      throw new ApiError(
        404,
        'SAVED_QUERY_NOT_FOUND',
        `Saved query "${id}" not found`,
      );
    }
    return c.json({ ok: true });
  });

  // Unmatched API routes -> 404 JSON
  app.all('/api/*', (c) => {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `API route not found: ${c.req.method} ${c.req.path}`,
        },
      },
      404,
    );
  });

  // ── Static Web App Serving & SPA Fallback ────────────────────────────────────

  const webDistDir = options.webDistDir
    ? path.resolve(options.webDistDir)
    : undefined;

  if (webDistDir && fs.existsSync(webDistDir)) {
    const indexHtmlPath = path.join(webDistDir, 'index.html');

    app.get('*', (c) => {
      const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(reqPath);
      } catch {
        return c.text('Bad Request', 400);
      }

      const normalizedRel = path.posix
        .normalize(decodedPath)
        .replace(/^\/+/, '');
      const candidate = path.resolve(webDistDir, normalizedRel);

      const isInsideRoot =
        candidate === webDistDir ||
        candidate.startsWith(`${webDistDir}${path.sep}`);

      let fileToServe: string | null = null;
      if (isInsideRoot && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        fileToServe = candidate;
      } else if (fs.existsSync(indexHtmlPath)) {
        fileToServe = indexHtmlPath;
      }

      if (!fileToServe) {
        return c.text('Not Found', 404);
      }

      const ext = path.extname(fileToServe).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const content = fs.readFileSync(fileToServe);

      const headers: Record<string, string> = {
        'Content-Type': contentType,
      };
      if (fileToServe.includes(`${path.sep}assets${path.sep}`)) {
        headers['Cache-Control'] = 'public, max-age=31536000, immutable';
      } else if (ext === '.html') {
        headers['Cache-Control'] = 'no-cache';
      }

      return new Response(content, { status: 200, headers });
    });
  }

  return { app, store, poolManager };
}
