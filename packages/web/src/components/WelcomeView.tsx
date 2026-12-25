import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  extractUriFromInput,
  parseConnectionUri,
  type CreateConnectionInput,
  type DiscoveredDatabase,
  type SafeConnection,
} from '@strata/shared';
import {
  ArrowRight,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  TerminalSquare,
} from 'lucide-react';
import { api } from '../lib/api';
import { BrandLogo, EngineIcon } from './BrandLogo';

interface WelcomeViewProps {
  connections: SafeConnection[];
  activeConnection: SafeConnection | null;
  onSelectConnection: (conn: SafeConnection) => void;
  onQuickConnectUri: (input: CreateConnectionInput) => Promise<void>;
  onNewConnection: (preset?: CreateConnectionInput) => void;
  onNewQuery: () => void;
  onOpenCommandPalette: () => void;
}

export function WelcomeView({
  connections,
  activeConnection,
  onSelectConnection,
  onQuickConnectUri,
  onNewConnection,
  onNewQuery,
  onOpenCommandPalette,
}: WelcomeViewProps) {
  const [uri, setUri] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [uriError, setUriError] = useState<string | null>(null);

  const [discovered, setDiscovered] = useState<DiscoveredDatabase[]>([]);
  const [scanning, setScanning] = useState(true);

  const scanLocal = useCallback(async () => {
    setScanning(true);
    try {
      const res = await api.discoverLocal();
      setDiscovered(res.instances);
    } catch {
      setDiscovered([]);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    scanLocal();
  }, [scanLocal]);

  const detectedEngine = (() => {
    const t = extractUriFromInput(uri).toLowerCase();
    if (t.startsWith('postgres://') || t.startsWith('postgresql://'))
      return 'postgres' as const;
    if (t.startsWith('mongodb://') || t.startsWith('mongodb+srv://'))
      return 'mongodb' as const;
    return null;
  })();

  const handleQuickSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = extractUriFromInput(uri);
    if (!trimmed) {
      onNewConnection();
      return;
    }
    setUriError(null);
    let parsed;
    try {
      parsed = parseConnectionUri(trimmed);
    } catch (err) {
      setUriError(
        err instanceof Error ? err.message : 'Invalid connection URI',
      );
      return;
    }

    setConnecting(true);
    try {
      await onQuickConnectUri({
        name: parsed.database || parsed.host || `${parsed.engine} connection`,
        engine: parsed.engine,
        environment:
          parsed.host === 'localhost' || parsed.host === '127.0.0.1'
            ? 'local'
            : 'development',
        uri: trimmed,
        host: parsed.host,
        port: parsed.port,
        database: parsed.database,
        username: parsed.username,
        password: parsed.password,
        authSource: parsed.authSource,
        ssl: parsed.ssl,
      });
      setUri('');
    } catch (err) {
      setUriError(
        err instanceof Error ? err.message : 'Failed to save connection',
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleConnectDiscovered = async (inst: DiscoveredDatabase) => {
    // If already saved on this host+port+engine, just select it!
    const existing = connections.find(
      (c) =>
        c.engine === inst.engine &&
        c.port === inst.port &&
        (c.host === inst.host ||
          (c.host === 'localhost' && inst.host === '127.0.0.1') ||
          (c.host === '127.0.0.1' && inst.host === 'localhost')),
    );
    if (existing) {
      onSelectConnection(existing);
      return;
    }

    const input: CreateConnectionInput = {
      name: inst.database || inst.name,
      engine: inst.engine,
      environment: 'local',
      host: inst.host,
      port: inst.port,
      database: inst.database,
      username: inst.username,
      password: inst.password,
      authSource: inst.authSource,
      uri: inst.uri,
      ssl: false,
    };

    setConnectingId(inst.id);
    setUriError(null);
    try {
      // Quick ping first; if it needs credentials, open modal pre-filled cleanly
      const ping = await api.testConnectionInline(input);
      if (ping.ok) {
        await onQuickConnectUri(input);
      } else {
        onNewConnection(input);
      }
    } catch {
      onNewConnection(input);
    } finally {
      setConnectingId(null);
    }
  };

  return (
    <div className="relative flex-1 h-full overflow-y-auto bg-[var(--bg-canvas)] flex flex-col justify-between">
      {/* Subtle ambient Strata diagonal light — felt, never competing with the input */}
      <div
        className="strata-ambient pointer-events-none fixed inset-0"
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-[580px] mx-auto my-auto px-6 py-12 space-y-9">
        {/* Quiet, dignified identity */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={22} />
            <span className="text-[15px] font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Strata
            </span>
            <span className="text-[var(--border-strong)] select-none">/</span>
            <span className="text-[12.5px] text-[var(--text-muted)]">
              PostgreSQL &amp; MongoDB
            </span>
          </div>

          {activeConnection && (
            <button
              type="button"
              onClick={onNewQuery}
              className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <TerminalSquare className="w-3.5 h-3.5" strokeWidth={1.65} />
              <span>New query</span>
            </button>
          )}
        </div>

        {/* THE ONE FOCAL POINT: Elevated URI Connect Bar */}
        <form onSubmit={handleQuickSubmit} className="space-y-2.5">
          <label
            htmlFor="strata-quick-uri"
            className="block text-[12px] font-medium text-[var(--text-secondary)]"
          >
            Connect with a database URI or <code className="font-mono-tabular text-[11px]">.env</code> line
          </label>

          <div className="strata-uri-box flex items-center gap-2 p-1.5 pl-3.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] focus-within:border-[var(--accent)] transition-all">
            {detectedEngine && (
              <span
                className="font-mono-tabular text-[10.5px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                {detectedEngine === 'postgres' ? 'pg' : 'mongo'}
              </span>
            )}

            <input
              id="strata-quick-uri"
              type="text"
              autoFocus
              value={uri}
              onChange={(e) => {
                setUri(e.target.value);
                if (uriError) setUriError(null);
              }}
              placeholder="postgres://user:pass@host:5432/db  or  mongodb://…"
              spellCheck={false}
              className="flex-1 h-9 bg-transparent font-mono-tabular text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />

            <button
              type="submit"
              disabled={connecting}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12.5px] font-medium transition-colors shrink-0 disabled:opacity-50"
            >
              {connecting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <>
                  <span>Connect</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.85} />
                </>
              )}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 text-[11.5px]">
            {uriError ? (
              <span className="text-[var(--danger)]">{uriError}</span>
            ) : (
              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                postgres:// · postgresql:// · mongodb:// · mongodb+srv://
              </span>
            )}

            <button
              type="button"
              onClick={() => onNewConnection()}
              className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
            >
              <SlidersHorizontal className="w-3 h-3" strokeWidth={1.7} />
              <span>Manual setup</span>
            </button>
          </div>
        </form>

        {/* Quiet, subordinate flat lists */}
        <div className="space-y-6 pt-2">
          {connections.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--text-muted)] pb-1">
                <span>Saved</span>
                <span>{connections.length}</span>
              </div>
              <div className="border-t border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                {connections.slice(0, 6).map((conn) => (
                  <button
                    key={conn.id}
                    type="button"
                    onClick={() => onSelectConnection(conn)}
                    className="w-full flex items-center justify-between gap-3 h-9 px-1.5 hover:bg-[var(--bg-surface)] text-left transition-colors group"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: conn.color || '#d63f18' }}
                      />
                      <EngineIcon
                        engine={conn.engine}
                        className="w-3.5 h-3.5 opacity-80"
                      />
                      <span className="text-[12.5px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] font-medium truncate transition-colors">
                        {conn.name}
                      </span>
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] group-hover:text-[var(--text-secondary)] truncate">
                      {conn.displayTarget}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Zero-config Auto-Detected Local & Docker Databases */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--text-muted)] pb-1">
              <span>Detected on this machine</span>
              <button
                type="button"
                onClick={scanLocal}
                disabled={scanning}
                className="inline-flex items-center gap-1 normal-case text-[11px] hover:text-[var(--text-primary)] transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-2.5 h-2.5 ${scanning ? 'animate-spin' : ''}`}
                  strokeWidth={1.75}
                />
                <span>{scanning ? 'scanning…' : 'rescan'}</span>
              </button>
            </div>

            <div className="border-t border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
              {scanning && discovered.length === 0 ? (
                <div className="py-3 px-1.5 text-[12px] text-[var(--text-muted)]">
                  Scanning local ports and Docker containers…
                </div>
              ) : discovered.length === 0 ? (
                <div className="py-3 px-1.5 text-[12px] text-[var(--text-muted)]">
                  No local Postgres or MongoDB instances detected. Start demo DBs with{' '}
                  <code className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                    bun run db:up
                  </code>
                  .
                </div>
              ) : (
                discovered.map((inst) => {
                  const isBusy = connectingId === inst.id;
                  return (
                    <button
                      key={inst.id}
                      type="button"
                      disabled={Boolean(connectingId)}
                      onClick={() => handleConnectDiscovered(inst)}
                      className="w-full flex items-center justify-between gap-3 h-9 px-1.5 hover:bg-[var(--bg-surface)] text-left transition-colors group disabled:opacity-55"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: 'var(--success)' }}
                          title="Listening locally"
                        />
                        <EngineIcon
                          engine={inst.engine}
                          className="w-3.5 h-3.5 opacity-80"
                        />
                        <span className="text-[12.5px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] font-medium truncate transition-colors">
                          {inst.database || inst.name}
                        </span>
                        <span className="font-mono-tabular text-[10.5px] text-[var(--text-muted)] shrink-0">
                          {inst.source === 'docker'
                            ? inst.containerName || 'docker'
                            : 'local'}
                        </span>
                      </span>

                      <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0 transition-colors">
                        {isBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <>
                            <span>:{inst.port}</span>
                            <span>→</span>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Quiet bottom shortcut strip */}
      <div className="relative z-10 w-full max-w-[580px] mx-auto px-6 pb-5 pt-4 flex items-center justify-between gap-4 text-[11px] font-mono-tabular text-[var(--text-muted)]">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hover:text-[var(--text-primary)] transition-colors"
        >
          ⌘K palette
        </button>
        <div className="flex items-center gap-4">
          <span>⌘T query</span>
          <span>⌘B rail</span>
          <span>Space peek</span>
          <span>⌘S commit</span>
        </div>
      </div>
    </div>
  );
}
