import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  formatConnectionTarget,
  parseConnectionUri,
  type ConnectionConfig,
  type CreateConnectionInput,
  type CreateSavedQueryInput,
  type DatabaseEngine,
  type QueryHistoryEntry,
  type SafeConnection,
  type SavedQuery,
  type UpdateConnectionInput,
} from '@strata/shared';
import { ApiError } from './errors.js';

const ENC_PREFIX = 'enc:v1:';
const MAX_HISTORY_ENTRIES = 500;

interface StoreData {
  version: number;
  connections: ConnectionConfig[];
  history: QueryHistoryEntry[];
  savedQueries: SavedQuery[];
}

function defaultColorForEngine(engine: DatabaseEngine): string {
  return engine === 'postgres' ? '#3b82f6' : '#10b981';
}

function defaultPortForEngine(engine: DatabaseEngine): number {
  return engine === 'postgres' ? 5432 : 27017;
}

export function toSafeConnection(conn: ConnectionConfig): SafeConnection {
  return {
    id: conn.id,
    name: conn.name,
    engine: conn.engine,
    environment: conn.environment,
    color: conn.color,
    readOnly: conn.readOnly,
    host: conn.host,
    port: conn.port,
    database: conn.database,
    username: conn.username,
    authSource: conn.authSource,
    ssl: conn.ssl,
    hasPassword: Boolean(conn.password),
    hasUri: Boolean(conn.uri),
    displayTarget: formatConnectionTarget({
      host: conn.host,
      port: conn.port,
      database: conn.database,
    }),
    createdAt: conn.createdAt,
    updatedAt: conn.updatedAt,
    lastConnectedAt: conn.lastConnectedAt,
  };
}

export class LocalStore {
  public readonly dataDir: string;
  public readonly storePath: string;
  public readonly keyPath: string;
  private cachedKey: Buffer | null = null;
  private readonly secretOverride?: string;

  constructor(options?: { dataDir?: string; secret?: string }) {
    this.dataDir =
      options?.dataDir ??
      process.env.STRATA_DATA_DIR ??
      path.join(os.homedir(), '.strata');
    this.storePath = path.join(this.dataDir, 'store.json');
    this.keyPath = path.join(this.dataDir, '.master.key');
    this.secretOverride = options?.secret;
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    }
  }

  private getMasterKey(): Buffer {
    if (this.cachedKey) return this.cachedKey;

    const envSecret = this.secretOverride ?? process.env.STRATA_SECRET;
    if (envSecret && envSecret.length > 0) {
      this.cachedKey = crypto.createHash('sha256').update(envSecret).digest();
      return this.cachedKey;
    }

    this.ensureDir();

    if (fs.existsSync(this.keyPath)) {
      const raw = fs.readFileSync(this.keyPath, 'utf8').trim();
      const buf = Buffer.from(raw, 'hex');
      if (buf.length === 32) {
        this.cachedKey = buf;
        return buf;
      }
    }

    const key = crypto.randomBytes(32);
    const tmpKeyPath = `${this.keyPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpKeyPath, key.toString('hex'), { mode: 0o600 });
    fs.renameSync(tmpKeyPath, this.keyPath);
    try {
      fs.chmodSync(this.keyPath, 0o600);
    } catch {
      // chmod may not apply on Windows filesystems
    }

    this.cachedKey = key;
    return key;
  }

  private encryptSecret(value?: string): string | undefined {
    if (value === undefined || value === '') return value;
    if (value.startsWith(ENC_PREFIX)) return value;

    const key = this.getMasterKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return `${ENC_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
  }

  private decryptSecret(value?: string): string | undefined {
    if (value === undefined || value === '') return value;
    if (!value.startsWith(ENC_PREFIX)) return value;

    const payload = value.slice(ENC_PREFIX.length);
    const parts = payload.split(':');
    if (parts.length !== 3) return undefined;

    const [ivHex, tagHex, dataHex] = parts;
    const key = this.getMasterKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return plaintext.toString('utf8');
  }

  private emptyStore(): StoreData {
    return {
      version: 1,
      connections: [],
      history: [],
      savedQueries: [],
    };
  }

  private readRaw(): StoreData {
    if (!fs.existsSync(this.storePath)) {
      return this.emptyStore();
    }

    try {
      const content = fs.readFileSync(this.storePath, 'utf8').trim();
      if (!content) return this.emptyStore();
      const parsed = JSON.parse(content) as Partial<StoreData>;
      return {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        connections: Array.isArray(parsed.connections) ? parsed.connections : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        savedQueries: Array.isArray(parsed.savedQueries) ? parsed.savedQueries : [],
      };
    } catch {
      return this.emptyStore();
    }
  }

  private writeRaw(data: StoreData): void {
    this.ensureDir();
    const tmpPath = `${this.storePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const serialized = JSON.stringify(data, null, 2);
    fs.writeFileSync(tmpPath, serialized, { mode: 0o600 });
    fs.renameSync(tmpPath, this.storePath);
  }

  private decryptConnection(conn: ConnectionConfig): ConnectionConfig {
    return {
      ...conn,
      password: this.decryptSecret(conn.password),
      uri: this.decryptSecret(conn.uri),
    };
  }

  private encryptConnection(conn: ConnectionConfig): ConnectionConfig {
    return {
      ...conn,
      password: this.encryptSecret(conn.password),
      uri: this.encryptSecret(conn.uri),
    };
  }

  // ── Connections ──────────────────────────────────────────────────────────────

  public listConnections(): ConnectionConfig[] {
    const data = this.readRaw();
    return data.connections.map((c) => this.decryptConnection(c));
  }

  public getConnection(id: string): ConnectionConfig | undefined {
    const data = this.readRaw();
    const found = data.connections.find((c) => c.id === id);
    return found ? this.decryptConnection(found) : undefined;
  }

  public createConnection(input: CreateConnectionInput): ConnectionConfig {
    const now = new Date().toISOString();
    const uri = input.uri?.trim() || undefined;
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
      if (parsedUri.engine !== input.engine) {
        throw new ApiError(
          400,
          'ENGINE_MISMATCH',
          `URI protocol is for ${parsedUri.engine}, but connection engine is ${input.engine}`,
        );
      }
    }

    const conn: ConnectionConfig = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      engine: input.engine,
      environment: input.environment ?? 'local',
      color: input.color?.trim() || defaultColorForEngine(input.engine),
      readOnly: input.readOnly ?? false,
      uri,
      host: input.host?.trim() || parsedUri?.host || 'localhost',
      port: input.port ?? parsedUri?.port ?? defaultPortForEngine(input.engine),
      database: input.database?.trim() || parsedUri?.database || undefined,
      username: input.username ?? parsedUri?.username ?? undefined,
      password: input.password ?? parsedUri?.password ?? undefined,
      authSource: input.authSource?.trim() || parsedUri?.authSource || undefined,
      ssl: input.ssl ?? parsedUri?.ssl ?? false,
      createdAt: now,
      updatedAt: now,
    };

    const data = this.readRaw();
    data.connections.push(this.encryptConnection(conn));
    this.writeRaw(data);
    return conn;
  }

  public updateConnection(
    id: string,
    input: UpdateConnectionInput,
  ): ConnectionConfig | undefined {
    const data = this.readRaw();
    const idx = data.connections.findIndex((c) => c.id === id);
    if (idx === -1) return undefined;

    const existing = this.decryptConnection(data.connections[idx]);
    const nextEngine = input.engine ?? existing.engine;

    let nextUri = existing.uri;
    let parsedUri: ReturnType<typeof parseConnectionUri> | undefined;

    if (input.uri !== undefined) {
      const trimmed = input.uri.trim();
      if (trimmed === '') {
        nextUri = undefined;
      } else {
        try {
          parsedUri = parseConnectionUri(trimmed);
        } catch (err) {
          throw new ApiError(
            400,
            'INVALID_URI',
            err instanceof Error ? err.message : 'Invalid connection URI',
          );
        }
        if (parsedUri.engine !== nextEngine) {
          throw new ApiError(
            400,
            'ENGINE_MISMATCH',
            `URI protocol is for ${parsedUri.engine}, but connection engine is ${nextEngine}`,
          );
        }
        nextUri = trimmed;
      }
    }

    const updated: ConnectionConfig = {
      ...existing,
      name: input.name !== undefined ? input.name.trim() : existing.name,
      engine: nextEngine,
      environment: input.environment ?? existing.environment,
      color: input.color !== undefined ? input.color.trim() || existing.color : existing.color,
      readOnly: input.readOnly ?? existing.readOnly,
      uri: nextUri,
      host:
        input.host !== undefined
          ? input.host.trim() || parsedUri?.host || existing.host
          : parsedUri?.host ?? existing.host,
      port: input.port ?? parsedUri?.port ?? existing.port,
      database:
        input.database !== undefined
          ? input.database.trim() || undefined
          : parsedUri?.database ?? existing.database,
      username:
        input.username !== undefined
          ? input.username || undefined
          : parsedUri?.username ?? existing.username,
      password:
        input.password !== undefined
          ? input.password === ''
            ? undefined
            : input.password
          : parsedUri?.password ?? existing.password,
      authSource:
        input.authSource !== undefined
          ? input.authSource.trim() || undefined
          : parsedUri?.authSource ?? existing.authSource,
      ssl: input.ssl ?? parsedUri?.ssl ?? existing.ssl,
      updatedAt: new Date().toISOString(),
    };

    data.connections[idx] = this.encryptConnection(updated);
    this.writeRaw(data);
    return updated;
  }

  public deleteConnection(id: string): boolean {
    const data = this.readRaw();
    const before = data.connections.length;
    data.connections = data.connections.filter((c) => c.id !== id);
    if (data.connections.length === before) return false;
    this.writeRaw(data);
    return true;
  }

  public touchConnectionLastUsed(id: string): void {
    const data = this.readRaw();
    const idx = data.connections.findIndex((c) => c.id === id);
    if (idx === -1) return;
    data.connections[idx] = {
      ...data.connections[idx],
      lastConnectedAt: new Date().toISOString(),
    };
    this.writeRaw(data);
  }

  // ── Query History ────────────────────────────────────────────────────────────

  public listHistory(options?: {
    connectionId?: string;
    limit?: number;
  }): QueryHistoryEntry[] {
    const data = this.readRaw();
    let entries = data.history;
    if (options?.connectionId) {
      entries = entries.filter((e) => e.connectionId === options.connectionId);
    }
    const limit = Math.max(1, Math.min(options?.limit ?? 50, MAX_HISTORY_ENTRIES));
    return entries.slice(0, limit);
  }

  public addHistoryEntry(
    entry: Omit<QueryHistoryEntry, 'id' | 'createdAt'> & {
      id?: string;
      createdAt?: string;
    },
  ): QueryHistoryEntry {
    const fullEntry: QueryHistoryEntry = {
      ...entry,
      id: entry.id ?? crypto.randomUUID(),
      createdAt: entry.createdAt ?? new Date().toISOString(),
    };
    const data = this.readRaw();
    data.history = [fullEntry, ...data.history].slice(0, MAX_HISTORY_ENTRIES);
    this.writeRaw(data);
    return fullEntry;
  }

  public clearHistory(connectionId?: string): void {
    const data = this.readRaw();
    if (connectionId) {
      data.history = data.history.filter((e) => e.connectionId !== connectionId);
    } else {
      data.history = [];
    }
    this.writeRaw(data);
  }

  // ── Saved Queries ────────────────────────────────────────────────────────────

  public listSavedQueries(engine?: DatabaseEngine): SavedQuery[] {
    const data = this.readRaw();
    if (engine) {
      return data.savedQueries.filter((q) => q.engine === engine);
    }
    return data.savedQueries;
  }

  public createSavedQuery(input: CreateSavedQueryInput): SavedQuery {
    const now = new Date().toISOString();
    const query: SavedQuery = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      description: input.description?.trim() || undefined,
      engine: input.engine,
      connectionId: input.connectionId || undefined,
      database: input.database || undefined,
      collection: input.collection || undefined,
      query: input.query,
      tags: input.tags ?? [],
      createdAt: now,
      updatedAt: now,
    };

    const data = this.readRaw();
    data.savedQueries = [query, ...data.savedQueries];
    this.writeRaw(data);
    return query;
  }

  public deleteSavedQuery(id: string): boolean {
    const data = this.readRaw();
    const before = data.savedQueries.length;
    data.savedQueries = data.savedQueries.filter((q) => q.id !== id);
    if (data.savedQueries.length === before) return false;
    this.writeRaw(data);
    return true;
  }
}

export const defaultStore = new LocalStore();

export const listConnections = () => defaultStore.listConnections();
export const getConnection = (id: string) => defaultStore.getConnection(id);
export const createConnection = (input: CreateConnectionInput) =>
  defaultStore.createConnection(input);
export const updateConnection = (id: string, input: UpdateConnectionInput) =>
  defaultStore.updateConnection(id, input);
export const deleteConnection = (id: string) => defaultStore.deleteConnection(id);
export const touchConnectionLastUsed = (id: string) =>
  defaultStore.touchConnectionLastUsed(id);
export const listHistory = (options?: { connectionId?: string; limit?: number }) =>
  defaultStore.listHistory(options);
export const addHistoryEntry = (
  entry: Omit<QueryHistoryEntry, 'id' | 'createdAt'>,
) => defaultStore.addHistoryEntry(entry);
export const clearHistory = (connectionId?: string) =>
  defaultStore.clearHistory(connectionId);
export const listSavedQueries = (engine?: DatabaseEngine) =>
  defaultStore.listSavedQueries(engine);
export const createSavedQuery = (input: CreateSavedQueryInput) =>
  defaultStore.createSavedQuery(input);
export const deleteSavedQuery = (id: string) => defaultStore.deleteSavedQuery(id);
