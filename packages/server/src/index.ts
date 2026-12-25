import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp, type CreateAppOptions } from './app.js';

export { createApp, SERVER_VERSION, type CreateAppOptions } from './app.js';
export { discoverLocalDatabases } from './discovery.js';
export { ApiError, normalizeError, toErrorMessage } from './errors.js';
export {
  PoolManager,
  defaultPoolManager,
  buildMongoClientOptions,
  buildMongoUri,
  buildPostgresPoolConfig,
} from './pool-manager.js';
export {
  LocalStore,
  defaultStore,
  toSafeConnection,
  listConnections,
  getConnection,
  createConnection,
  updateConnection,
  deleteConnection,
  touchConnectionLastUsed,
  listHistory,
  addHistoryEntry,
  clearHistory,
  listSavedQueries,
  createSavedQuery,
  deleteSavedQuery,
} from './store.js';
export {
  compilePostgresBrowseQuery,
  quoteIdent,
  testPostgresConnection,
  listPostgresDatabases,
  listPostgresSchemas,
  getPostgresTableDetail,
  browsePostgresTable,
  insertPostgresRow,
  updatePostgresRow,
  deletePostgresRows,
  executePostgresQuery,
} from './adapters/postgres.js';
export {
  compileMongoFilter,
  parseMongoJson,
  reviveMongoId,
  reviveMongoObject,
  serializeMongoDocument,
  testMongoConnection,
  listMongoDatabases,
  listMongoCollections,
  getMongoIndexes,
  analyzeMongoSchema,
  browseMongoCollection,
  insertMongoDocument,
  updateMongoDocument,
  deleteMongoDocuments,
  executeMongoQuery,
} from './adapters/mongodb.js';

export interface StartServerOptions extends CreateAppOptions {
  port?: number;
  host?: string;
}

export interface StartedServer {
  url: string;
  host: string;
  port: number;
  close: () => Promise<void>;
}

function resolveDefaultWebDistDir(): string | undefined {
  if (process.env.STRATA_WEB_DIST) {
    return path.resolve(process.env.STRATA_WEB_DIST);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../../web/dist'),
    path.resolve(currentDir, '../../../web/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return undefined;
}

export async function startServer(
  options: StartServerOptions = {},
): Promise<StartedServer> {
  const host = options.host ?? process.env.HOST ?? '127.0.0.1';
  const envPort = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 3456;
  const requestedPort =
    options.port !== undefined
      ? options.port
      : Number.isFinite(envPort)
        ? envPort
        : 3456;

  const webDistDir =
    options.webDistDir ??
    (process.env.NODE_ENV === 'production' || process.env.STRATA_WEB_DIST
      ? resolveDefaultWebDistDir()
      : undefined);

  const { app, poolManager } = createApp({
    ...options,
    webDistDir,
  });

  return new Promise<StartedServer>((resolve, reject) => {
    const server = serve(
      {
        fetch: app.fetch,
        hostname: host,
        port: requestedPort,
      },
      (info: AddressInfo) => {
        const boundHost = info.address === '::' ? 'localhost' : info.address;
        const url = `http://${boundHost}:${info.port}`;

        resolve({
          url,
          host: boundHost,
          port: info.port,
          close: async () => {
            await new Promise<void>((res) => {
              server.close(() => res());
            });
            await poolManager.closeAllPools();
          },
        });
      },
    );

    server.on('error', (err) => {
      reject(err);
    });
  });
}

function isMainEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const entryReal = fs.realpathSync(entry);
    const selfReal = fs.realpathSync(fileURLToPath(import.meta.url));
    return pathToFileURL(entryReal).href === pathToFileURL(selfReal).href;
  } catch {
    return false;
  }
}

if (isMainEntrypoint()) {
  const host = process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  startServer({ host })
    .then((started) => {
      console.log(`strata server listening at ${started.url}`);

      const shutdown = async () => {
        await started.close();
        process.exit(0);
      };
      process.once('SIGINT', () => void shutdown());
      process.once('SIGTERM', () => void shutdown());
    })
    .catch((err) => {
      console.error('Failed to start strata server:', err);
      process.exit(1);
    });
}
