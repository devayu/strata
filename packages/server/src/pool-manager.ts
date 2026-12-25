import pg from 'pg';
import { MongoClient, type MongoClientOptions } from 'mongodb';
import type { ConnectionConfig } from '@strata/shared';

const { Pool } = pg;

export function buildPostgresPoolConfig(
  config: ConnectionConfig,
  database?: string,
): pg.PoolConfig {
  const targetDb = database || config.database || 'postgres';
  const ssl = config.ssl ? { rejectUnauthorized: false } : undefined;

  if (config.uri) {
    let connectionString = config.uri;
    if (database) {
      try {
        const parsed = new URL(config.uri);
        parsed.pathname = `/${encodeURIComponent(database)}`;
        connectionString = parsed.toString();
      } catch {
        // Fall back to original URI if URL rewriting fails
      }
    }

    return {
      connectionString,
      ...(ssl ? { ssl } : {}),
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    };
  }

  return {
    host: config.host || 'localhost',
    port: config.port || 5432,
    database: targetDb,
    user: config.username || undefined,
    password: config.password || undefined,
    ...(ssl ? { ssl } : {}),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}

export function buildMongoUri(config: ConnectionConfig): string {
  if (config.uri) {
    return config.uri;
  }

  const host = config.host || 'localhost';
  const port = config.port || 27017;
  let auth = '';

  if (config.username) {
    const encodedUser = encodeURIComponent(config.username);
    if (config.password !== undefined && config.password !== '') {
      auth = `${encodedUser}:${encodeURIComponent(config.password)}@`;
    } else {
      auth = `${encodedUser}@`;
    }
  }

  const dbSegment = config.database ? `/${encodeURIComponent(config.database)}` : '/';
  const params = new URLSearchParams();
  if (config.authSource) {
    params.set('authSource', config.authSource);
  }
  if (config.ssl) {
    params.set('tls', 'true');
  }
  const query = params.toString();
  return `mongodb://${auth}${host}:${port}${dbSegment}${query ? `?${query}` : ''}`;
}

export function buildMongoClientOptions(config: ConnectionConfig): MongoClientOptions {
  const options: MongoClientOptions = {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 8_000,
    connectTimeoutMS: 8_000,
  };

  if (config.ssl && !config.uri) {
    options.tls = true;
    options.tlsAllowInvalidCertificates = true;
  }

  return options;
}

export class PoolManager {
  private readonly pgPools = new Map<string, pg.Pool>();
  private readonly mongoClients = new Map<string, Promise<MongoClient>>();

  public getPostgresPool(config: ConnectionConfig, database?: string): pg.Pool {
    const targetDb = database || config.database || 'postgres';
    const key = `${config.id}:${targetDb}`;
    const existing = this.pgPools.get(key);
    if (existing) {
      return existing;
    }

    const pool = new Pool(buildPostgresPoolConfig(config, database));
    pool.on('error', () => {
      // Prevent unhandled error events from crashing the server on idle client disconnects
    });
    this.pgPools.set(key, pool);
    return pool;
  }

  public async getMongoClient(config: ConnectionConfig): Promise<MongoClient> {
    const key = config.id;
    const existing = this.mongoClients.get(key);
    if (existing) {
      return existing;
    }

    const uri = buildMongoUri(config);
    const client = new MongoClient(uri, buildMongoClientOptions(config));
    const connectPromise = client.connect().catch((err) => {
      this.mongoClients.delete(key);
      void client.close().catch(() => {});
      throw err;
    });

    this.mongoClients.set(key, connectPromise);
    return connectPromise;
  }

  public async invalidateConnection(connectionId: string): Promise<void> {
    const closePromises: Promise<unknown>[] = [];

    const prefix = `${connectionId}:`;
    for (const [key, pool] of this.pgPools.entries()) {
      if (key.startsWith(prefix)) {
        this.pgPools.delete(key);
        closePromises.push(pool.end().catch(() => {}));
      }
    }

    const mongoPromise = this.mongoClients.get(connectionId);
    if (mongoPromise) {
      this.mongoClients.delete(connectionId);
      closePromises.push(
        mongoPromise
          .then((client) => client.close())
          .catch(() => {}),
      );
    }

    await Promise.all(closePromises);
  }

  public async closeAllPools(): Promise<void> {
    const closePromises: Promise<unknown>[] = [];

    for (const [key, pool] of this.pgPools.entries()) {
      this.pgPools.delete(key);
      closePromises.push(pool.end().catch(() => {}));
    }

    for (const [key, mongoPromise] of this.mongoClients.entries()) {
      this.mongoClients.delete(key);
      closePromises.push(
        mongoPromise
          .then((client) => client.close())
          .catch(() => {}),
      );
    }

    await Promise.all(closePromises);
  }
}

export const defaultPoolManager = new PoolManager();
