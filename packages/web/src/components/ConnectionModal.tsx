import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  extractUriFromInput,
  parseConnectionUri,
  type ConnectionTestResult,
  type CreateConnectionInput,
  type DatabaseEngine,
  type EnvironmentTag,
  type SafeConnection,
} from '@strata/shared';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Leaf,
  Loader2,
  Lock,
  Shield,
  X,
} from 'lucide-react';
import { api, extractErrorMessage } from '../lib/api';
import { DEMO_MONGODB_PRESET, DEMO_POSTGRES_PRESET } from '../lib/demoPresets';

interface ConnectionModalProps {
  open: boolean;
  editingConnection: SafeConnection | null;
  initialPreset?: CreateConnectionInput | null;
  onClose: () => void;
  onSaved: (conn: SafeConnection) => void;
}

const ENV_COLORS: Record<EnvironmentTag, string> = {
  local: '#1c7c4d',
  development: '#2563eb',
  staging: '#c2510c',
  production: '#e5481f',
};

const ENV_OPTIONS: Array<{
  value: EnvironmentTag;
  label: string;
  colorVar: string;
  softVar: string;
}> = [
  { value: 'local', label: 'Local', colorVar: 'var(--env-local)', softVar: 'var(--env-local-soft)' },
  { value: 'development', label: 'Dev', colorVar: 'var(--env-dev)', softVar: 'var(--env-dev-soft)' },
  { value: 'staging', label: 'Staging', colorVar: 'var(--env-staging)', softVar: 'var(--env-staging-soft)' },
  { value: 'production', label: 'Prod', colorVar: 'var(--env-prod)', softVar: 'var(--env-prod-soft)' },
];

function inferEnvironment(host: string): EnvironmentTag {
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) {
    return 'local';
  }
  if (h.includes('staging') || h.includes('stage') || h.includes('stg')) {
    return 'staging';
  }
  if (h.includes('dev') || h.includes('preview')) {
    return 'development';
  }
  return 'production';
}

export function ConnectionModal({
  open,
  editingConnection,
  initialPreset,
  onClose,
  onSaved,
}: ConnectionModalProps) {
  const [inputMode, setInputMode] = useState<'uri' | 'manual'>('uri');
  const [optionsOpen, setOptionsOpen] = useState(false);

  const [uri, setUri] = useState('');
  const [name, setName] = useState('');
  const [engine, setEngine] = useState<DatabaseEngine>('postgres');
  const [environment, setEnvironment] = useState<EnvironmentTag>('local');
  const [readOnly, setReadOnly] = useState(false);
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState('5432');
  const [database, setDatabase] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authSource, setAuthSource] = useState('');
  const [ssl, setSsl] = useState(false);

  const [uriError, setUriError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    setSubmitError(null);
    setUriError(null);

    if (editingConnection) {
      setInputMode('manual');
      setOptionsOpen(true);
      setUri('');
      setName(editingConnection.name);
      setEngine(editingConnection.engine);
      setEnvironment(editingConnection.environment);
      setReadOnly(editingConnection.readOnly);
      setHost(editingConnection.host);
      setPort(String(editingConnection.port));
      setDatabase(editingConnection.database ?? '');
      setUsername(editingConnection.username ?? '');
      setPassword('');
      setAuthSource(editingConnection.authSource ?? '');
      setSsl(editingConnection.ssl);
      return;
    }

    if (initialPreset) {
      setInputMode(initialPreset.uri ? 'uri' : 'manual');
      setOptionsOpen(false);
      setUri(initialPreset.uri ?? '');
      setName(initialPreset.name);
      setEngine(initialPreset.engine);
      setEnvironment(initialPreset.environment ?? 'local');
      setReadOnly(Boolean(initialPreset.readOnly));
      setHost(initialPreset.host ?? 'localhost');
      setPort(
        String(initialPreset.port ?? (initialPreset.engine === 'mongodb' ? 27017 : 5432)),
      );
      setDatabase(initialPreset.database ?? '');
      setUsername(initialPreset.username ?? '');
      setPassword(initialPreset.password ?? '');
      setAuthSource(initialPreset.authSource ?? '');
      setSsl(Boolean(initialPreset.ssl));
      return;
    }

    setInputMode('uri');
    setOptionsOpen(false);
    setUri('');
    setName('');
    setEngine('postgres');
    setEnvironment('local');
    setReadOnly(false);
    setHost('localhost');
    setPort('5432');
    setDatabase('');
    setUsername('');
    setPassword('');
    setAuthSource('');
    setSsl(false);
  }, [open, editingConnection, initialPreset]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const parsedPreview = useMemo(() => {
    if (!uri.trim()) return null;
    try {
      return parseConnectionUri(uri);
    } catch {
      return null;
    }
  }, [uri]);

  if (!open) return null;

  const handleEngineSwitch = (next: DatabaseEngine) => {
    setEngine(next);
    setTestResult(null);
    if (next === 'mongodb' && (port === '5432' || !port)) setPort('27017');
    if (next === 'postgres' && (port === '27017' || !port)) setPort('5432');
  };

  const handleUriChange = (raw: string) => {
    setUri(raw);
    setTestResult(null);
    setSubmitError(null);
    const cleaned = extractUriFromInput(raw);
    if (!cleaned) {
      setUriError(null);
      return;
    }
    try {
      const parsed = parseConnectionUri(cleaned);
      setUriError(null);
      setEngine(parsed.engine);
      setHost(parsed.host);
      setPort(String(parsed.port));
      setDatabase(parsed.database ?? '');
      setUsername(parsed.username ?? '');
      setPassword(parsed.password ?? '');
      setAuthSource(parsed.authSource ?? '');
      setSsl(parsed.ssl);
      const env = inferEnvironment(parsed.host);
      setEnvironment(env);
      if (!name.trim()) {
        setName(parsed.database || parsed.host);
      }
    } catch (err) {
      if (cleaned.includes('://')) {
        setUriError(err instanceof Error ? err.message : 'Invalid URI');
      } else {
        setUriError(null);
      }
    }
  };

  const applyPreset = (preset: CreateConnectionInput) => {
    setInputMode('uri');
    setUri(preset.uri ?? '');
    setName(preset.name);
    setEngine(preset.engine);
    setEnvironment(preset.environment ?? 'local');
    setReadOnly(Boolean(preset.readOnly));
    setHost(preset.host ?? 'localhost');
    setPort(String(preset.port ?? 5432));
    setDatabase(preset.database ?? '');
    setUsername(preset.username ?? '');
    setPassword(preset.password ?? '');
    setAuthSource(preset.authSource ?? '');
    setSsl(Boolean(preset.ssl));
    setUriError(null);
    setSubmitError(null);
    setTestResult(null);
  };

  const buildPayload = (): CreateConnectionInput => {
    const cleanedUri = extractUriFromInput(uri);
    const parsedPort = Number.parseInt(port, 10);
    const fallbackName =
      name.trim() ||
      parsedPreview?.database ||
      database.trim() ||
      parsedPreview?.host ||
      host.trim() ||
      `${engine} database`;

    return {
      name: fallbackName,
      engine,
      environment,
      color: ENV_COLORS[environment],
      readOnly,
      uri: cleanedUri || undefined,
      host: host.trim() || 'localhost',
      port: Number.isFinite(parsedPort) ? parsedPort : engine === 'mongodb' ? 27017 : 5432,
      database: database.trim() || undefined,
      username: username.trim() || undefined,
      password: password !== '' ? password : undefined,
      authSource: engine === 'mongodb' ? authSource.trim() || undefined : undefined,
      ssl,
    };
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setSubmitError(null);
    try {
      const payload = buildPayload();
      const result = await api.testConnectionInline({
        ...payload,
        connectionId: editingConnection?.id,
      });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error: extractErrorMessage(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (inputMode === 'uri' && !editingConnection && !parsedPreview) {
      setSubmitError('Paste a valid postgres:// or mongodb:// URI, or switch to Manual fields.');
      return;
    }

    setSaving(true);
    try {
      const payload = buildPayload();
      if (editingConnection) {
        const res = await api.updateConnection(editingConnection.id, payload);
        onSaved(res.connection);
      } else {
        const res = await api.createConnection(payload);
        onSaved(res.connection);
      }
      onClose();
    } catch (err) {
      setSubmitError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingConnection ? 'Edit Connection' : 'Connect Database'}
        className="w-full max-w-[490px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Minimal header with clean mode switch */}
        <div className="px-5 pt-4 pb-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              {editingConnection ? 'Connection settings' : 'Connect database'}
            </h2>

            {!editingConnection && (
              <div className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setInputMode('uri')}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    inputMode === 'uri'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium shadow-2xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Paste URI
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('manual')}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    inputMode === 'manual'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium shadow-2xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Manual
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-6 h-6 flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.7} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {inputMode === 'uri' && !editingConnection ? (
            <>
              {/* Step 1: Single generous URI / .env input */}
              <div className="space-y-2">
                <label
                  htmlFor="modal-uri-input"
                  className="block text-[12px] text-[var(--text-secondary)]"
                >
                  Paste a connection string or <code className="font-mono-tabular text-[11px]">.env</code> line
                </label>
                <textarea
                  id="modal-uri-input"
                  rows={2}
                  autoFocus
                  value={uri}
                  onChange={(e) => handleUriChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (parsedPreview && !saving) {
                        e.currentTarget.form?.requestSubmit();
                      }
                    }
                  }}
                  placeholder={'postgres://user:pass@host:5432/dbname\nor  DATABASE_URL="mongodb+srv://..."'}
                  spellCheck={false}
                  className="w-full px-3 py-2.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-tabular text-[12.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none resize-none"
                />

                {uriError && (
                  <p className="text-[11.5px] text-[var(--danger)]">{uriError}</p>
                )}

                {/* Live parsed confirmation strip */}
                {parsedPreview && (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11.5px] font-mono-tabular">
                    <span className="font-medium" style={{ color: 'var(--accent)' }}>
                      {parsedPreview.engine === 'postgres' ? 'PostgreSQL' : 'MongoDB'}
                    </span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="text-[var(--text-primary)]">
                      {parsedPreview.host}:{parsedPreview.port}
                    </span>
                    {parsedPreview.database && (
                      <>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="text-[var(--text-secondary)]">
                          /{parsedPreview.database}
                        </span>
                      </>
                    )}
                    {parsedPreview.ssl && (
                      <>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span style={{ color: 'var(--success)' }}>SSL</span>
                      </>
                    )}
                  </div>
                )}

                {/* Quick local presets */}
                <div className="flex items-center gap-2 pt-0.5 text-[11px]">
                  <span className="text-[var(--text-muted)]">Local demo:</span>
                  <button
                    type="button"
                    onClick={() => applyPreset(DEMO_POSTGRES_PRESET)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-mono-tabular transition-colors"
                  >
                    <Database className="w-3 h-3 opacity-75" strokeWidth={1.65} />
                    commerce_demo :5439
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset(DEMO_MONGODB_PRESET)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-mono-tabular transition-colors"
                  >
                    <Leaf className="w-3 h-3 opacity-75" strokeWidth={1.65} />
                    analytics_demo :27019
                  </button>
                </div>
              </div>

              {/* Quiet collapsible options: Name, Env, Read-Only */}
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <button
                  type="button"
                  onClick={() => setOptionsOpen((o) => !o)}
                  className="flex items-center justify-between w-full text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {optionsOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.7} />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.7} />
                    )}
                    <span>Name, environment &amp; safety</span>
                  </span>
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    {name || parsedPreview?.database || 'auto'} · {environment}
                    {readOnly ? ' · ro' : ''}
                  </span>
                </button>

                {optionsOpen && (
                  <div className="mt-3 space-y-3">
                    <div>
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                        Label
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={parsedPreview?.database || 'My Database'}
                        className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-1">
                        {ENV_OPTIONS.map((opt) => {
                          const active = environment === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => {
                                setEnvironment(opt.value);
                                if (opt.value === 'production') setReadOnly(true);
                              }}
                              className="h-7 px-2.5 rounded-md text-[11.5px] font-medium transition-colors"
                              style={
                                active
                                  ? {
                                      backgroundColor: opt.softVar,
                                      color: opt.colorVar,
                                    }
                                  : {
                                      color: 'var(--text-muted)',
                                    }
                              }
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      <label className="inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={readOnly}
                          onChange={(e) => setReadOnly(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <Lock className="w-3 h-3 text-[var(--text-muted)]" strokeWidth={1.7} />
                        <span>Read-only</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Manual / Edit mode: clean, airy, structured fields */
            <div className="space-y-3.5">
              {/* Engine selector */}
              <div className="grid grid-cols-2 gap-2">
                {(['postgres', 'mongodb'] as const).map((eng) => {
                  const active = engine === eng;
                  return (
                    <button
                      key={eng}
                      type="button"
                      onClick={() => handleEngineSwitch(eng)}
                      className={`h-8 rounded-md border text-[12px] font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {eng === 'postgres' ? (
                        <Database className="w-3.5 h-3.5" strokeWidth={1.65} />
                      ) : (
                        <Leaf className="w-3.5 h-3.5" strokeWidth={1.65} />
                      )}
                      {eng === 'postgres' ? 'PostgreSQL' : 'MongoDB'}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8">
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Production Analytics"
                    className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div className="col-span-4">
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Environment
                  </label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value as EnvironmentTag)}
                    className="w-full h-8 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {ENV_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8">
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Host
                  </label>
                  <input
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="localhost"
                    className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div className="col-span-4">
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Port
                  </label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Database
                  </label>
                  <input
                    type="text"
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder={engine === 'postgres' ? 'postgres' : 'admin'}
                    className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                {engine === 'mongodb' ? (
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Auth source
                    </label>
                    <input
                      type="text"
                      value={authSource}
                      onChange={(e) => setAuthSource(e.target.value)}
                      placeholder="admin"
                      className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Username
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="postgres"
                      className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {engine === 'mongodb' && (
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Username
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="optional"
                      className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                )}
                <div className={engine === 'postgres' ? 'col-span-2' : ''}>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      editingConnection?.hasPassword ? '•••••••• (unchanged)' : 'optional'
                    }
                    className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center gap-5 pt-1 text-[12px] text-[var(--text-secondary)]">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={ssl}
                    onChange={(e) => setSsl(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <Shield className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
                  <span>SSL / TLS</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={readOnly}
                    onChange={(e) => setReadOnly(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <Lock className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
                  <span>Read-only</span>
                </label>
              </div>
            </div>
          )}

          {/* Live test result */}
          {testResult && (
            <div
              className="flex items-start gap-2 px-3 py-2 rounded-md border text-[12px]"
              style={
                testResult.ok
                  ? {
                      borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
                      backgroundColor: 'var(--success-soft)',
                      color: 'var(--success)',
                    }
                  : {
                      borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
                      backgroundColor: 'var(--danger-soft)',
                      color: 'var(--danger)',
                    }
              }
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              )}
              <div className="min-w-0 font-mono-tabular text-[11.5px] leading-snug">
                {testResult.ok ? (
                  <>
                    Connected in {testResult.latencyMs} ms
                    {testResult.serverVersion ? ` · ${testResult.serverVersion.split(',')[0]}` : ''}
                  </>
                ) : (
                  testResult.error || 'Connection failed'
                )}
              </div>
            </div>
          )}

          {submitError && (
            <div
              className="flex items-start gap-2 px-3 py-2 rounded-md border text-[12px]"
              style={{
                borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>{submitError}</span>
            </div>
          )}

          {/* Clean footer */}
          <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[var(--border-strong)] bg-transparent hover:bg-[var(--bg-hover)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 transition-colors"
            >
              {testing && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{testing ? 'Testing…' : 'Test ping'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-3 rounded-md text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12px] font-medium transition-colors disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <>
                    <span>{editingConnection ? 'Save changes' : 'Connect'}</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.85} />
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
