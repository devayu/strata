import type { DatabaseEngine } from './types.js';

export interface ParsedConnectionUri {
  engine: DatabaseEngine;
  host: string;
  port: number;
  database?: string;
  username?: string;
  password?: string;
  authSource?: string;
  ssl: boolean;
  isSrv: boolean;
  options: Record<string, string>;
}

export function extractUriFromInput(rawInput: string): string {
  let text = rawInput.trim();
  if (!text) return '';
  // Support pasting full .env lines like: DATABASE_URL="postgres://..." or export MONGO_URI='mongodb://...'
  text = text.replace(/^export\s+/i, '');
  const envAssign = text.match(/^[A-Z0-9_]+\s*=\s*(.+)$/i);
  if (envAssign && /:\/\/\S+/.test(envAssign[1])) {
    text = envAssign[1].trim();
  }
  // Strip wrapping single/double quotes or trailing semicolon
  text = text.replace(/^["'`]+|["'`;]+$/g, '').trim();
  return text;
}

export function parseConnectionUri(rawUri: string): ParsedConnectionUri {
  const trimmed = extractUriFromInput(rawUri);
  if (!trimmed) {
    throw new Error('Connection URI cannot be empty');
  }

  let engine: DatabaseEngine;
  let isSrv = false;
  let normalized = trimmed;

  if (/^postgres(ql)?:\/\//i.test(trimmed)) {
    engine = 'postgres';
    normalized = trimmed.replace(/^postgres(ql)?:\/\//i, 'http://');
  } else if (/^mongodb\+srv:\/\//i.test(trimmed)) {
    engine = 'mongodb';
    isSrv = true;
    normalized = trimmed.replace(/^mongodb\+srv:\/\//i, 'http://');
  } else if (/^mongodb:\/\//i.test(trimmed)) {
    engine = 'mongodb';
    normalized = trimmed.replace(/^mongodb:\/\//i, 'http://');
  } else {
    throw new Error(
      'Unsupported URI protocol. Use postgres://, postgresql://, mongodb://, or mongodb+srv://',
    );
  }

  // Handle multi-host MongoDB replica URIs by extracting the first host for URL parsing
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error('Invalid connection URI format');
  }

  const defaultPort = engine === 'postgres' ? 5432 : 27017;
  const host = url.hostname || 'localhost';
  const port = url.port ? Number.parseInt(url.port, 10) : defaultPort;
  const database = url.pathname.replace(/^\/+/, '') || undefined;
  const username = url.username ? decodeURIComponent(url.username) : undefined;
  const password = url.password ? decodeURIComponent(url.password) : undefined;

  const options: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    options[key] = value;
  });

  const sslParam = (
    options.ssl ??
    options.tls ??
    options.sslmode ??
    ''
  ).toLowerCase();
  const ssl =
    isSrv ||
    sslParam === 'true' ||
    sslParam === '1' ||
    sslParam === 'require' ||
    sslParam === 'verify-ca' ||
    sslParam === 'verify-full';

  return {
    engine,
    host,
    port: Number.isFinite(port) && port > 0 ? port : defaultPort,
    database,
    username,
    password,
    authSource: options.authSource,
    ssl,
    isSrv,
    options,
  };
}

export function redactConnectionUri(rawUri: string): string {
  const trimmed = rawUri.trim();
  const match = trimmed.match(/^([a-z0-9+.-]+:\/\/)([^@/]+)@(.+)$/i);
  if (!match) return trimmed;
  const [, scheme, userInfo, rest] = match;
  const colonIdx = userInfo.indexOf(':');
  if (colonIdx === -1) {
    return `${scheme}${userInfo}@${rest}`;
  }
  const user = userInfo.slice(0, colonIdx);
  return `${scheme}${user}:••••••@${rest}`;
}

export function formatConnectionTarget(params: {
  host: string;
  port: number;
  database?: string;
}): string {
  const base = `${params.host}:${params.port}`;
  return params.database ? `${base}/${params.database}` : base;
}
