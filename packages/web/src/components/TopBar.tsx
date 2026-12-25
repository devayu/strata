import { useState, useRef, useEffect } from 'react';
import type { SafeConnection } from '@strata/shared';
import {
  ChevronDown,
  History,
  Lock,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  Sun,
  TerminalSquare,
} from 'lucide-react';
import type { ThemeMode } from '../types/workspace';
import { getEnvStyle } from '../lib/format';
import { BrandLogo, EngineIcon } from './BrandLogo';

interface TopBarProps {
  connections: SafeConnection[];
  activeConnection: SafeConnection | null;
  onSelectConnection: (conn: SafeConnection) => void;
  onOpenNewConnection: () => void;
  onEditActiveConnection: () => void;
  onOpenCommandPalette: () => void;
  onNewQuery: () => void;
  onOpenHistory: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}

export function TopBar({
  connections,
  activeConnection,
  onSelectConnection,
  onOpenNewConnection,
  onEditActiveConnection,
  onOpenCommandPalette,
  onNewQuery,
  onOpenHistory,
  theme,
  onToggleTheme,
  sidebarOpen,
  onToggleSidebar,
}: TopBarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const isMacDesktop = window.strataDesktop?.platform === 'darwin';
  const isProd = activeConnection?.environment === 'production';

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    if (dropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [dropdownOpen]);

  return (
    <header className="shrink-0 select-none">
      {isProd && (
        <div
          className="h-[2px] w-full bg-[var(--env-prod)]"
          role="status"
          aria-label="Production environment active"
        />
      )}

      <div
        data-tauri-drag-region
        className={`flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] app-drag-region ${
          isMacDesktop ? 'h-[40px] pl-[94px] pr-2.5' : 'h-[38px] px-2.5'
        }`}
      >
        {/* Left: rail toggle, wordmark, quiet connection context */}
        <div className="flex items-center gap-1.5 min-w-0 app-no-drag">
          <button
            type="button"
            onClick={onToggleSidebar}
            title={sidebarOpen ? 'Hide Explorer (⌘B)' : 'Show Explorer (⌘B)'}
            aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
            className={`w-7 h-7 flex items-center justify-center rounded transition-colors ${
              sidebarOpen
                ? 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" strokeWidth={1.65} />
          </button>

          <div className="hidden sm:flex items-center gap-2 pr-1">
            <BrandLogo size={18} />
            <span className="font-semibold text-[13.5px] tracking-[-0.025em] text-[var(--text-primary)]">
              Strata
            </span>
          </div>

          <span className="hidden sm:inline text-[var(--border-strong)] font-light select-none">
            /
          </span>

          {/* Connection switcher */}
          <div className="relative" ref={dropdownRef}>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setDropdownOpen((o) => !o)}
                className="flex items-center gap-2 h-7 px-2 rounded hover:bg-[var(--bg-hover)] text-[12.5px] transition-colors max-w-[300px]"
              >
                {activeConnection ? (
                  <>
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: activeConnection.color || '#d97706',
                      }}
                    />
                    <span className="font-medium text-[var(--text-primary)] truncate">
                      {activeConnection.name}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] hidden md:inline truncate">
                      {activeConnection.displayTarget}
                    </span>
                    {isProd && (
                      <span
                        className="font-mono-tabular text-[10px] font-medium uppercase tracking-wider shrink-0"
                        style={{ color: 'var(--env-prod)' }}
                      >
                        prod
                      </span>
                    )}
                    {activeConnection.readOnly && (
                      <span
                        className="inline-flex items-center gap-0.5 text-[10.5px] font-mono-tabular text-[var(--text-muted)] shrink-0"
                        title="Read-only connection"
                      >
                        <Lock className="w-2.5 h-2.5" strokeWidth={1.75} />
                        ro
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-[var(--text-muted)]">
                    Select connection
                  </span>
                )}
                <ChevronDown
                  className="w-3 h-3 text-[var(--text-muted)] shrink-0"
                  strokeWidth={1.75}
                />
              </button>

              {activeConnection && (
                <button
                  type="button"
                  onClick={onEditActiveConnection}
                  title="Edit connection"
                  aria-label="Edit connection"
                  className="w-6 h-6 flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Settings2 className="w-3.5 h-3.5" strokeWidth={1.65} />
                </button>
              )}
            </div>

            {dropdownOpen && (
              <div
                className="absolute left-0 mt-1 w-72 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1 z-40"
                style={{ boxShadow: 'var(--shadow-popover)' }}
              >
                <div className="px-2.5 py-1 text-[10.5px] font-mono-tabular uppercase tracking-wider text-[var(--text-muted)]">
                  Connections · {connections.length}
                </div>
                {connections.length === 0 ? (
                  <div className="px-2.5 py-3 text-[12px] text-[var(--text-muted)]">
                    No saved connections yet.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto">
                    {connections.map((conn) => {
                      const env = getEnvStyle(conn.environment);
                      const isActive = activeConnection?.id === conn.id;
                      return (
                        <button
                          key={conn.id}
                          type="button"
                          onClick={() => {
                            onSelectConnection(conn);
                            setDropdownOpen(false);
                          }}
                          className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                            isActive
                              ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                              : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: conn.color || '#d97706' }}
                          />
                          <EngineIcon engine={conn.engine} className="w-3 h-3" />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-[var(--text-primary)] truncate">
                              {conn.name}
                            </div>
                            <div className="text-[10.5px] font-mono-tabular text-[var(--text-muted)] truncate">
                              {conn.displayTarget}
                            </div>
                          </div>
                          <span
                            className="font-mono-tabular text-[10px] shrink-0"
                            style={{ color: env.colorVar }}
                          >
                            {conn.environment}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="border-t border-[var(--border-subtle)] mt-1 pt-1 px-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDropdownOpen(false);
                      onOpenNewConnection();
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    New connection
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: quiet monochrome workbench controls */}
        <div className="flex items-center gap-1 app-no-drag">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="Command Palette (⌘K)"
            className="inline-flex items-center gap-1.5 h-7 px-2 rounded text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Search className="w-3.5 h-3.5" strokeWidth={1.65} />
            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] hidden sm:inline">
              ⌘K
            </span>
          </button>

          <button
            type="button"
            onClick={onNewQuery}
            disabled={!activeConnection}
            title="New Query Console (⌘T)"
            className="inline-flex items-center gap-1.5 h-7 px-2 rounded text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 transition-colors"
          >
            <TerminalSquare className="w-3.5 h-3.5" strokeWidth={1.65} />
            <span className="hidden md:inline">Query</span>
          </button>

          <button
            type="button"
            onClick={onOpenHistory}
            title="History & Saved Queries"
            className="w-7 h-7 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <History className="w-3.5 h-3.5" strokeWidth={1.65} />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            aria-label="Toggle theme"
            className="w-7 h-7 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5" strokeWidth={1.65} />
            ) : (
              <Moon className="w-3.5 h-3.5" strokeWidth={1.65} />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
