import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';
import { ObjectId } from 'mongodb';
import type { ColumnInfo, DiscoveredDatabase } from '@strata/shared';
import { createApp } from '../app.js';
import { detectEngineFromImage, parsePublishedPort } from '../discovery.js';
import { ApiError } from '../errors.js';
import { LocalStore, toSafeConnection } from '../store.js';
import { compilePostgresBrowseQuery } from '../adapters/postgres.js';
import { compileMongoFilter, parseMongoJson } from '../adapters/mongodb.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'strata-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('LocalStore encrypted persistence', () => {
  test('encrypts password and uri on disk, decrypts on read, and redacts in SafeConnection', () => {
    const dir = makeTempDir();
    const store = new LocalStore({ dataDir: dir });

    const created = store.createConnection({
      name: 'Local Postgres',
      engine: 'postgres',
      environment: 'local',
      uri: 'postgresql://alice:super-secret-pass@db.example.com:5433/appdb?sslmode=require',
      readOnly: false,
    });

    expect(created.host).toBe('db.example.com');
    expect(created.port).toBe(5433);
    expect(created.database).toBe('appdb');
    expect(created.username).toBe('alice');
    expect(created.password).toBe('super-secret-pass');
    expect(created.ssl).toBe(true);

    // Raw store.json must NOT contain plaintext secrets
    const rawJson = fs.readFileSync(store.storePath, 'utf8');
    expect(rawJson).not.toContain('super-secret-pass');
    expect(rawJson).not.toContain('postgresql://alice:super-secret-pass');
    expect(rawJson).toContain('enc:v1:');

    // Key file exists with restricted permissions on POSIX
    expect(fs.existsSync(store.keyPath)).toBe(true);
    const keyMode = fs.statSync(store.keyPath).mode & 0o777;
    expect(keyMode).toBe(0o600);

    // New store instance reading the same directory decrypts secrets cleanly
    const reloaded = new LocalStore({ dataDir: dir });
    const fetched = reloaded.getConnection(created.id);
    expect(fetched).toBeDefined();
    expect(fetched?.password).toBe('super-secret-pass');
    expect(fetched?.uri).toBe(
      'postgresql://alice:super-secret-pass@db.example.com:5433/appdb?sslmode=require',
    );

    // SafeConnection omits secrets and computes metadata
    const safe = toSafeConnection(fetched!);
    expect('password' in safe).toBe(false);
    expect('uri' in safe).toBe(false);
    expect(safe.hasPassword).toBe(true);
    expect(safe.hasUri).toBe(true);
    expect(safe.displayTarget).toBe('db.example.com:5433/appdb');

    // Update & touch
    const updated = reloaded.updateConnection(created.id, {
      name: 'Prod Postgres',
      readOnly: true,
    });
    expect(updated?.name).toBe('Prod Postgres');
    expect(updated?.readOnly).toBe(true);
    expect(updated?.password).toBe('super-secret-pass');

    reloaded.touchConnectionLastUsed(created.id);
    expect(reloaded.getConnection(created.id)?.lastConnectedAt).toBeDefined();

    // Delete
    expect(reloaded.deleteConnection(created.id)).toBe(true);
    expect(reloaded.getConnection(created.id)).toBeUndefined();
    expect(reloaded.listConnections()).toHaveLength(0);
  });

  test('manages query history with 500-entry cap and saved queries CRUD', () => {
    const dir = makeTempDir();
    const store = new LocalStore({ dataDir: dir });

    for (let i = 0; i < 505; i++) {
      store.addHistoryEntry({
        connectionId: 'conn-1',
        connectionName: 'Main DB',
        engine: 'postgres',
        database: 'app',
        query: `SELECT ${i}`,
        executionMs: 2,
        rowCount: 1,
        status: 'success',
      });
    }

    const allHistory = store.listHistory({ limit: 500 });
    expect(allHistory).toHaveLength(500);
    expect(allHistory[0].query).toBe('SELECT 504');
    expect(allHistory[499].query).toBe('SELECT 5');

    store.clearHistory();
    expect(store.listHistory()).toHaveLength(0);

    const saved = store.createSavedQuery({
      name: 'Active users',
      engine: 'postgres',
      query: 'SELECT * FROM users WHERE active = true',
      tags: ['users'],
    });
    expect(store.listSavedQueries('postgres')).toHaveLength(1);
    expect(store.listSavedQueries('mongodb')).toHaveLength(0);
    expect(store.deleteSavedQuery(saved.id)).toBe(true);
    expect(store.listSavedQueries()).toHaveLength(0);
  });
});

describe('PostgreSQL filter compiler & SQL injection defense', () => {
  const columns: ColumnInfo[] = [
    {
      name: 'id',
      dataType: 'integer',
      udtName: 'int4',
      nullable: false,
      defaultValue: null,
      isPrimaryKey: true,
      isForeignKey: false,
      ordinalPosition: 1,
    },
    {
      name: 'email',
      dataType: 'text',
      udtName: 'text',
      nullable: false,
      defaultValue: null,
      isPrimaryKey: false,
      isForeignKey: false,
      ordinalPosition: 2,
    },
    {
      name: 'status',
      dataType: 'text',
      udtName: 'text',
      nullable: true,
      defaultValue: null,
      isPrimaryKey: false,
      isForeignKey: false,
      ordinalPosition: 3,
    },
    {
      name: 'age',
      dataType: 'integer',
      udtName: 'int4',
      nullable: true,
      defaultValue: null,
      isPrimaryKey: false,
      isForeignKey: false,
      ordinalPosition: 4,
    },
  ];

  test('compiles all filter operators, search, sort, and bound parameters', () => {
    const compiled = compilePostgresBrowseQuery({
      schema: 'public',
      table: 'users',
      columns,
      filters: {
        combinator: 'and',
        rules: [
          { id: '1', field: 'email', operator: 'contains', value: 'acme.com' },
          { id: '2', field: 'age', operator: 'gte', value: '21', valueType: 'number' },
          { id: '3', field: 'status', operator: 'in', value: 'active, pending' },
          { id: '4', field: 'status', operator: 'isNotNull' },
          { id: '5', field: 'email', operator: 'regex', value: '^admin' },
        ],
      },
      search: "o'reilly",
      sort: [{ field: 'id', direction: 'desc' }],
      page: 2,
      pageSize: 25,
    });

    expect(compiled.selectSql).toContain('FROM "public"."users"');
    expect(compiled.selectSql).toContain('"email"::text ILIKE $1');
    expect(compiled.selectSql).toContain('"age" >= $2');
    expect(compiled.selectSql).toContain('"status" IN ($3, $4)');
    expect(compiled.selectSql).toContain('"status" IS NOT NULL');
    expect(compiled.selectSql).toContain('"email"::text ~* $5');
    expect(compiled.selectSql).toContain('ORDER BY "id" DESC');
    expect(compiled.selectSql).toContain('LIMIT $7 OFFSET $8');

    // Bound params keep malicious quotes out of selectSql
    expect(compiled.selectSql).not.toContain("o'reilly");
    expect(compiled.selectParams).toEqual([
      '%acme.com%',
      21,
      'active',
      'pending',
      '^admin',
      "%o'reilly%",
      25,
      25,
    ]);

    // Preview SQL is readable with properly escaped literals
    expect(compiled.generatedSql).toContain("'%o''reilly%'");
  });

  test('rejects unknown or injected column names in filters and sort', () => {
    expect(() =>
      compilePostgresBrowseQuery({
        schema: 'public',
        table: 'users',
        columns,
        filters: {
          combinator: 'and',
          rules: [
            {
              id: 'inj',
              field: 'id; DROP TABLE users; --',
              operator: 'eq',
              value: '1',
            },
          ],
        },
        page: 1,
        pageSize: 50,
      }),
    ).toThrow(ApiError);

    expect(() =>
      compilePostgresBrowseQuery({
        schema: 'public',
        table: 'users',
        columns,
        sort: [{ field: 'nonexistent_col', direction: 'asc' }],
        page: 1,
        pageSize: 50,
      }),
    ).toThrow(ApiError);
  });
});

describe('MongoDB filter compiler', () => {
  test('compiles filter rules with smart ObjectId/number/boolean coercion and rawFilter', () => {
    const oidHex = '507f1f77bcf86cd799439011';
    const compiled = compileMongoFilter({
      filters: {
        combinator: 'and',
        rules: [
          { id: '1', field: '_id', operator: 'eq', value: oidHex },
          { id: '2', field: 'age', operator: 'gt', value: '30', valueType: 'auto' },
          { id: '3', field: 'active', operator: 'eq', value: 'true', valueType: 'auto' },
          { id: '4', field: 'name', operator: 'startsWith', value: 'A+B' },
          { id: '5', field: 'tags', operator: 'in', value: 'vip, beta' },
          { id: '6', field: 'deletedAt', operator: 'exists', value: false },
        ],
      },
      rawFilter: '{"score": {"$gte": 10}}',
      search: 'alice',
      searchFields: ['_id', 'name', 'email'],
    });

    expect(compiled.$and).toBeDefined();
    const andParts = compiled.$and as Record<string, unknown>[];
    expect(andParts).toHaveLength(3);

    const ruleGroup = (andParts[0].$and as Record<string, unknown>[]) ?? [];
    expect(ruleGroup[0]._id).toBeInstanceOf(ObjectId);
    expect((ruleGroup[0]._id as ObjectId).toHexString()).toBe(oidHex);
    expect(ruleGroup[1]).toEqual({ age: { $gt: 30 } });
    expect(ruleGroup[2]).toEqual({ active: true });
    expect(ruleGroup[3]).toEqual({
      name: { $regex: '^A\\+B', $options: 'i' },
    });
    expect(ruleGroup[4]).toEqual({ tags: { $in: ['vip', 'beta'] } });
    expect(ruleGroup[5]).toEqual({ deletedAt: { $exists: false } });

    expect(andParts[1]).toEqual({ score: { $gte: 10 } });
    expect(andParts[2]).toEqual({
      $or: [
        { name: { $regex: 'alice', $options: 'i' } },
        { email: { $regex: 'alice', $options: 'i' } },
      ],
    });
  });

  test('parses shell-style ObjectId and ISODate literals in rawFilter', () => {
    const oidHex = '507f1f77bcf86cd799439011';
    const parsed = parseMongoJson(
      `{"_id": ObjectId("${oidHex}"), "createdAt": {"$gte": ISODate("2025-01-01T00:00:00.000Z")}}`,
    );
    expect(parsed._id).toBeInstanceOf(ObjectId);
    expect((parsed._id as ObjectId).toHexString()).toBe(oidHex);
    expect((parsed.createdAt as { $gte: Date }).$gte).toBeInstanceOf(Date);
  });
});

describe('Hono HTTP API routes & auth middleware', () => {
  test('serves /api/health without auth and enforces X-Strata-Token on other /api/* routes', async () => {
    const dir = makeTempDir();
    const token = 'test-secret-session-token';
    const { app } = createApp({
      dataDir: dir,
      authToken: token,
      mode: 'desktop',
    });

    // Health works without token
    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      version: string;
      mode: string;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.version).toBe('0.1.0');
    expect(healthJson.mode).toBe('desktop');

    // Missing token -> 401
    const unauthRes = await app.request('/api/connections');
    expect(unauthRes.status).toBe(401);
    const unauthJson = (await unauthRes.json()) as {
      error: { code: string };
    };
    expect(unauthJson.error.code).toBe('UNAUTHORIZED');

    // Wrong token -> 401
    const wrongRes = await app.request('/api/connections', {
      headers: { 'X-Strata-Token': 'wrong-token' },
    });
    expect(wrongRes.status).toBe(401);

    // Valid token -> 200
    const okRes = await app.request('/api/connections', {
      headers: { 'X-Strata-Token': token },
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ connections: [] });
  });

  test('supports connections CRUD, validation errors, destructive gates, and readOnly guards', async () => {
    const dir = makeTempDir();
    const { app } = createApp({ dataDir: dir });

    // Validation error on empty name
    const badRes = await app.request('/api/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '', engine: 'postgres' }),
    });
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { error: { code: string } };
    expect(badJson.error.code).toBe('VALIDATION_ERROR');

    // Create read-write postgres connection
    const createRes = await app.request('/api/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dev PG',
        engine: 'postgres',
        host: 'localhost',
        port: 5432,
        database: 'dev',
        username: 'postgres',
        password: 'secret',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      connection: { id: string; hasPassword: boolean; password?: string };
    };
    expect(created.connection.hasPassword).toBe(true);
    expect(created.connection.password).toBeUndefined();

    const connId = created.connection.id;

    // Destructive SQL query returns confirmation gate before hitting DB
    const dropRes = await app.request(`/api/db/${connId}/postgres/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: 'DROP TABLE users;' }),
    });
    expect(dropRes.status).toBe(200);
    const dropJson = (await dropRes.json()) as {
      requiresConfirmation?: boolean;
      warning?: string;
    };
    expect(dropJson.requiresConfirmation).toBe(true);
    expect(dropJson.warning).toBeTruthy();

    // Engine mismatch rejected
    const mismatchRes = await app.request(
      `/api/db/${connId}/mongo/collections?database=test`,
    );
    expect(mismatchRes.status).toBe(400);
    const mismatchJson = (await mismatchRes.json()) as {
      error: { code: string };
    };
    expect(mismatchJson.error.code).toBe('ENGINE_MISMATCH');

    // Flip connection to readOnly and verify write query returns 403
    const patchRes = await app.request(`/api/connections/${connId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ readOnly: true }),
    });
    expect(patchRes.status).toBe(200);

    const writeBlockedRes = await app.request(
      `/api/db/${connId}/postgres/query`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql: "INSERT INTO users (name) VALUES ('a')" }),
      },
    );
    expect(writeBlockedRes.status).toBe(403);
    const blockedJson = (await writeBlockedRes.json()) as {
      error: { code: string };
    };
    expect(blockedJson.error.code).toBe('READ_ONLY_CONNECTION');

    // Saved queries CRUD
    const sqCreate = await app.request('/api/saved-queries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Top Users',
        engine: 'postgres',
        query: 'SELECT * FROM users LIMIT 10',
        tags: ['reporting'],
      }),
    });
    expect(sqCreate.status).toBe(201);
    const sqCreated = (await sqCreate.json()) as { query: { id: string } };

    const sqList = await app.request('/api/saved-queries?engine=postgres');
    expect(sqList.status).toBe(200);
    expect(((await sqList.json()) as { queries: unknown[] }).queries).toHaveLength(1);

    const sqDelete = await app.request(`/api/saved-queries/${sqCreated.query.id}`, {
      method: 'DELETE',
    });
    expect(sqDelete.status).toBe(200);

    // Delete connection
    const delRes = await app.request(`/api/connections/${connId}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);
  });

  test('serves static files and SPA fallback when webDistDir is configured', async () => {
    const dir = makeTempDir();
    const webDir = makeTempDir('strata-web-');
    fs.writeFileSync(path.join(webDir, 'index.html'), '<html><body>SPA</body></html>');
    fs.mkdirSync(path.join(webDir, 'assets'));
    fs.writeFileSync(path.join(webDir, 'assets', 'app.js'), 'console.log("ok");');

    const { app } = createApp({ dataDir: dir, webDistDir: webDir });

    const assetRes = await app.request('/assets/app.js');
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toContain('javascript');
    expect(await assetRes.text()).toContain('console.log');

    const spaRes = await app.request('/connections/123/tables');
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get('content-type')).toContain('text/html');
    expect(await spaRes.text()).toContain('SPA');

    const api404 = await app.request('/api/does-not-exist');
    expect(api404.status).toBe(404);
  });

  test('exposes GET /api/discover with valid DiscoveredDatabase response shape', async () => {
    const dir = makeTempDir();
    const { app } = createApp({ dataDir: dir });

    const res = await app.request('/api/discover');
    expect(res.status).toBe(200);

    const body = (await res.json()) as { instances: DiscoveredDatabase[] };
    expect(Array.isArray(body.instances)).toBe(true);

    const seenKeys = new Set<string>();
    for (const inst of body.instances) {
      expect(typeof inst.id).toBe('string');
      expect(inst.id.length).toBeGreaterThan(0);
      expect(typeof inst.name).toBe('string');
      expect(['postgres', 'mongodb']).toContain(inst.engine);
      expect(typeof inst.host).toBe('string');
      expect(typeof inst.port).toBe('number');
      expect(inst.port).toBeGreaterThan(0);
      expect(['docker', 'local-port']).toContain(inst.source);
      if (inst.uri !== undefined) {
        expect(typeof inst.uri).toBe('string');
      }

      const key = `${inst.engine}:${inst.host}:${inst.port}`;
      expect(seenKeys.has(key)).toBe(false);
      seenKeys.add(key);
    }
  });
});

describe('Local & Docker database discovery helpers', () => {
  test('detects Postgres and MongoDB Docker images without false positives', () => {
    expect(detectEngineFromImage('postgres:16-alpine')).toBe('postgres');
    expect(detectEngineFromImage('postgis/postgis:16-3.4')).toBe('postgres');
    expect(detectEngineFromImage('timescale/timescaledb:latest-pg16')).toBe('postgres');
    expect(detectEngineFromImage('pgvector/pgvector:pg16')).toBe('postgres');
    expect(detectEngineFromImage('supabase/postgres:15.1.0')).toBe('postgres');
    expect(detectEngineFromImage('mongo:7')).toBe('mongodb');
    expect(detectEngineFromImage('mongodb/mongodb-community-server:7.0-ubi8')).toBe('mongodb');

    expect(detectEngineFromImage('redis:7-alpine')).toBeNull();
    expect(detectEngineFromImage('mongo-express:latest')).toBeNull();
    expect(detectEngineFromImage('dpage/pgadmin4:latest')).toBeNull();
  });

  test('parses published Docker host ports cleanly', () => {
    expect(
      parsePublishedPort('0.0.0.0:5439->5432/tcp, [::]:5439->5432/tcp', 5432),
    ).toEqual({
      host: '127.0.0.1',
      port: 5439,
      containerPort: 5432,
      isLocal: true,
    });

    expect(
      parsePublishedPort('127.0.0.1:27019->27017/tcp', 27017),
    ).toEqual({
      host: '127.0.0.1',
      port: 27019,
      containerPort: 27017,
      isLocal: true,
    });

    expect(parsePublishedPort('5432/tcp', 5432)).toBeNull();
  });
});
