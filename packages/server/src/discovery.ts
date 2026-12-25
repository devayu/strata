import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import type { DatabaseEngine, DiscoveredDatabase } from '@strata/shared';

const execFileAsync = promisify(execFile);

const DOCKER_PS_TIMEOUT_MS = 1500;
const DOCKER_INSPECT_TIMEOUT_MS = 1000;
const PORT_PROBE_TIMEOUT_MS = 250;
const MAX_EXEC_BUFFER = 2 * 1024 * 1024;

interface DockerPsRow {
  ID?: string;
  Image?: string;
  Names?: string;
  Ports?: string;
  State?: string;
}

interface DockerInspectEntry {
  Id?: string;
  Name?: string;
  Config?: {
    Env?: string[] | null;
  };
}

interface LocalPortProbeSpec {
  engine: DatabaseEngine;
  port: number;
  defaultPort: number;
  baseName: string;
}

const LOCAL_PORT_PROBES: readonly LocalPortProbeSpec[] = [
  { engine: 'postgres', port: 5432, defaultPort: 5432, baseName: 'Local PostgreSQL' },
  { engine: 'postgres', port: 5433, defaultPort: 5432, baseName: 'Local PostgreSQL' },
  { engine: 'postgres', port: 5439, defaultPort: 5432, baseName: 'Local PostgreSQL' },
  { engine: 'mongodb', port: 27017, defaultPort: 27017, baseName: 'Local MongoDB' },
  { engine: 'mongodb', port: 27018, defaultPort: 27017, baseName: 'Local MongoDB' },
  { engine: 'mongodb', port: 27019, defaultPort: 27017, baseName: 'Local MongoDB' },
];

const EXCLUDED_IMAGE_TERMS = [
  'exporter',
  'express',
  'admin',
  'bouncer',
  'proxy',
  'backup',
  'migrate',
  'client',
  'cli',
  'compass',
  'studio',
];

export function detectEngineFromImage(image: string): DatabaseEngine | null {
  const withoutDigest = image.split('@')[0] ?? '';
  const withoutTag = withoutDigest.split(':')[0] ?? '';
  const repo = withoutTag.trim().toLowerCase();
  if (!repo) return null;

  const base = repo.split('/').pop() ?? repo;
  if (EXCLUDED_IMAGE_TERMS.some((term) => base.includes(term))) {
    return null;
  }

  // Postgres & popular Postgres-based images
  if (
    repo === 'supabase/postgres' ||
    repo.endsWith('/supabase/postgres') ||
    /^(postgres|postgresql|postgis|timescaledb(-ha)?|pgvector)$/.test(base) ||
    repo.includes('postgis/') ||
    repo.includes('timescale/') ||
    repo.includes('pgvector/')
  ) {
    return 'postgres';
  }

  // MongoDB official & community/enterprise images
  if (
    /^(mongo|mongodb|mongodb-community-server|mongodb-enterprise-server)$/.test(base)
  ) {
    return 'mongodb';
  }

  return null;
}

export interface PublishedPortMapping {
  host: string;
  port: number;
  containerPort: number;
  isLocal: boolean;
}

export function parsePublishedPort(
  portsRaw: string,
  preferredContainerPort: number,
): PublishedPortMapping | null {
  if (!portsRaw) return null;

  const mappings: PublishedPortMapping[] = [];
  const parts = portsRaw.split(',');

  for (const rawPart of parts) {
    const part = rawPart.trim();
    const arrowIdx = part.indexOf('->');
    if (arrowIdx === -1) continue;

    const hostPart = part.slice(0, arrowIdx).trim();
    const containerPart = part.slice(arrowIdx + 2).trim();

    const containerMatch = containerPart.match(/^(\d+)(?:-\d+)?\/(tcp|udp)$/i);
    if (!containerMatch || containerMatch[2].toLowerCase() !== 'tcp') continue;
    const containerPort = Number.parseInt(containerMatch[1], 10);
    if (!Number.isFinite(containerPort) || containerPort <= 0) continue;

    const lastColon = hostPart.lastIndexOf(':');
    const rawHost = lastColon === -1 ? '' : hostPart.slice(0, lastColon).trim();
    const portStr = lastColon === -1 ? hostPart : hostPart.slice(lastColon + 1).trim();
    const portMatch = portStr.match(/^(\d+)/);
    if (!portMatch) continue;
    const port = Number.parseInt(portMatch[1], 10);
    if (!Number.isFinite(port) || port <= 0 || port > 65535) continue;

    const isLocalBind =
      rawHost === '' ||
      rawHost === '0.0.0.0' ||
      rawHost === '127.0.0.1' ||
      rawHost === 'localhost' ||
      rawHost === '::' ||
      rawHost === '[::]' ||
      rawHost === '::1' ||
      rawHost === '[::1]';

    const host = isLocalBind
      ? '127.0.0.1'
      : rawHost.replace(/^\[|\]$/g, '');

    mappings.push({
      host,
      port,
      containerPort,
      isLocal: isLocalBind,
    });
  }

  if (mappings.length === 0) return null;

  // Prefer local binding on the engine's default container port
  return (
    mappings.find((m) => m.containerPort === preferredContainerPort && m.isLocal) ??
    mappings.find((m) => m.containerPort === preferredContainerPort) ??
    mappings.find((m) => m.isLocal) ??
    mappings[0]
  );
}

function parseEnvList(envList: string[] | null | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!Array.isArray(envList)) return result;
  for (const entry of envList) {
    const idx = entry.indexOf('=');
    if (idx > 0) {
      result[entry.slice(0, idx)] = entry.slice(idx + 1);
    }
  }
  return result;
}

function buildDiscoveredUri(params: {
  engine: DatabaseEngine;
  host: string;
  port: number;
  database?: string;
  username?: string;
  password?: string;
  authSource?: string;
}): string {
  const scheme = params.engine === 'postgres' ? 'postgres' : 'mongodb';
  let auth = '';
  if (params.username) {
    const encodedUser = encodeURIComponent(params.username);
    auth =
      params.password !== undefined
        ? `${encodedUser}:${encodeURIComponent(params.password)}@`
        : `${encodedUser}@`;
  }

  const dbPath = params.database ? `/${encodeURIComponent(params.database)}` : '';
  const query =
    params.engine === 'mongodb' && params.authSource
      ? `${dbPath ? '' : '/'}?authSource=${encodeURIComponent(params.authSource)}`
      : '';

  return `${scheme}://${auth}${params.host}:${params.port}${dbPath}${query}`;
}

async function inspectDockerContainers(
  containerIds: string[],
): Promise<Map<string, Record<string, string>>> {
  const envById = new Map<string, Record<string, string>>();
  if (containerIds.length === 0) return envById;

  try {
    const { stdout } = await execFileAsync('docker', ['inspect', ...containerIds], {
      timeout: DOCKER_INSPECT_TIMEOUT_MS,
      maxBuffer: MAX_EXEC_BUFFER,
    });
    const parsed = JSON.parse(stdout) as DockerInspectEntry[];
    if (!Array.isArray(parsed)) return envById;

    for (const entry of parsed) {
      const env = parseEnvList(entry.Config?.Env);
      if (entry.Id) {
        envById.set(entry.Id, env);
        // Also index by 12-char short ID returned by `docker ps`
        envById.set(entry.Id.slice(0, 12), env);
      }
      if (entry.Name) {
        envById.set(entry.Name.replace(/^\/+/, ''), env);
      }
    }
  } catch {
    // Best-effort metadata enrichment; silently continue without env details
  }

  return envById;
}

async function discoverDockerDatabases(): Promise<DiscoveredDatabase[]> {
  let stdout = '';
  try {
    const res = await execFileAsync(
      'docker',
      ['ps', '--format', '{{json .}}'],
      {
        timeout: DOCKER_PS_TIMEOUT_MS,
        maxBuffer: MAX_EXEC_BUFFER,
      },
    );
    stdout = res.stdout;
  } catch {
    // Docker CLI missing, daemon stopped, or timed out
    return [];
  }

  const matched: Array<{
    id: string;
    containerName: string;
    image: string;
    engine: DatabaseEngine;
    mapping: PublishedPortMapping;
  }> = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    let row: DockerPsRow;
    try {
      row = JSON.parse(line) as DockerPsRow;
    } catch {
      continue;
    }

    const image = row.Image?.trim() ?? '';
    const engine = detectEngineFromImage(image);
    if (!engine) continue;

    const preferredPort = engine === 'postgres' ? 5432 : 27017;
    const mapping = parsePublishedPort(row.Ports ?? '', preferredPort);
    if (!mapping) continue;

    const containerId = row.ID?.trim() ?? '';
    const containerName = (row.Names?.trim() ?? '').replace(/^\/+/, '');
    matched.push({
      id: containerId,
      containerName,
      image,
      engine,
      mapping,
    });
  }

  if (matched.length === 0) return [];

  // Only inspect matched local DB containers for 1-click local dev metadata
  const localIdsToInspect = matched
    .filter((m) => m.mapping.isLocal && m.id)
    .map((m) => m.id);
  const envMap = await inspectDockerContainers(localIdsToInspect);

  const results: DiscoveredDatabase[] = [];
  for (const item of matched) {
    const env = item.mapping.isLocal
      ? envMap.get(item.id) ?? envMap.get(item.containerName) ?? {}
      : {};

    let database: string | undefined;
    let username: string | undefined;
    let password: string | undefined;
    let authSource: string | undefined;

    if (item.mapping.isLocal) {
      if (item.engine === 'postgres') {
        const pgUser = env.POSTGRES_USER?.trim() || undefined;
        const pgPass = env.POSTGRES_PASSWORD || undefined;
        const pgDb = env.POSTGRES_DB?.trim() || undefined;
        username = pgUser ?? (pgPass || pgDb ? 'postgres' : undefined);
        password = pgPass;
        database = pgDb ?? pgUser;
      } else {
        const mongoDb = env.MONGO_INITDB_DATABASE?.trim() || undefined;
        const mongoUser = env.MONGO_INITDB_ROOT_USERNAME?.trim() || undefined;
        const mongoPass = env.MONGO_INITDB_ROOT_PASSWORD || undefined;
        database = mongoDb;
        username = mongoUser;
        password = mongoPass;
        if (mongoUser || mongoPass) {
          authSource = 'admin';
        }
      }
    }

    const displayName =
      item.containerName ||
      `${item.engine === 'postgres' ? 'Docker PostgreSQL' : 'Docker MongoDB'} (:${item.mapping.port})`;

    const uri = buildDiscoveredUri({
      engine: item.engine,
      host: item.mapping.host,
      port: item.mapping.port,
      database,
      username,
      password,
      authSource,
    });

    results.push({
      id: `docker:${item.engine}:${item.mapping.host}:${item.mapping.port}`,
      name: displayName,
      engine: item.engine,
      host: item.mapping.host,
      port: item.mapping.port,
      source: 'docker',
      containerName: item.containerName || undefined,
      image: item.image,
      database,
      username,
      password,
      authSource,
      uri,
    });
  }

  return results;
}

function probeLocalPort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));

    try {
      socket.connect(port, host);
    } catch {
      finish(false);
    }
  });
}

async function discoverLocalPorts(): Promise<DiscoveredDatabase[]> {
  const host = '127.0.0.1';
  const checks = await Promise.all(
    LOCAL_PORT_PROBES.map(async (spec) => {
      const open = await probeLocalPort(host, spec.port, PORT_PROBE_TIMEOUT_MS);
      return open ? spec : null;
    }),
  );

  const results: DiscoveredDatabase[] = [];
  for (const spec of checks) {
    if (!spec) continue;
    const name =
      spec.port === spec.defaultPort
        ? spec.baseName
        : `${spec.baseName} (:${spec.port})`;
    results.push({
      id: `local-port:${spec.engine}:${host}:${spec.port}`,
      name,
      engine: spec.engine,
      host,
      port: spec.port,
      source: 'local-port',
      uri: buildDiscoveredUri({
        engine: spec.engine,
        host,
        port: spec.port,
      }),
    });
  }

  return results;
}

export async function discoverLocalDatabases(): Promise<DiscoveredDatabase[]> {
  const [dockerInstances, localPortInstances] = await Promise.all([
    discoverDockerDatabases(),
    discoverLocalPorts(),
  ]);

  // Deduplicate by engine:host:port, preferring Docker containers for richer metadata
  const byKey = new Map<string, DiscoveredDatabase>();
  for (const instance of dockerInstances) {
    const key = `${instance.engine}:${instance.host}:${instance.port}`;
    if (!byKey.has(key)) {
      byKey.set(key, instance);
    }
  }
  for (const instance of localPortInstances) {
    const key = `${instance.engine}:${instance.host}:${instance.port}`;
    if (!byKey.has(key)) {
      byKey.set(key, instance);
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    // Standard default ports (5432 / 27017) first, then engine, then port, then name
    const aDefault = (a.engine === 'postgres' && a.port === 5432) || (a.engine === 'mongodb' && a.port === 27017) ? 0 : 1;
    const bDefault = (b.engine === 'postgres' && b.port === 5432) || (b.engine === 'mongodb' && b.port === 27017) ? 0 : 1;
    if (aDefault !== bDefault) return aDefault - bDefault;

    if (a.engine !== b.engine) {
      return a.engine === 'postgres' ? -1 : 1;
    }
    if (a.port !== b.port) {
      return a.port - b.port;
    }
    return a.name.localeCompare(b.name);
  });
}
