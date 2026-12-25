import { Plus, Table2, TerminalSquare, X } from 'lucide-react';
import type { WorkspaceTab } from '../types/workspace';
import { EngineIcon } from './BrandLogo';

interface TabBarProps {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewQueryTab: () => void;
  canCreateQuery: boolean;
}

export function TabBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewQueryTab,
  canCreateQuery,
}: TabBarProps) {
  if (tabs.length === 0) return null;

  return (
    <div className="h-[34px] shrink-0 flex items-stretch border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto select-none">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const isConsole =
          tab.type === 'sql-console' || tab.type === 'mongo-console';

        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            tabIndex={0}
            onClick={() => onSelectTab(tab.id)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onCloseTab(tab.id);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectTab(tab.id);
              }
            }}
            className={`group relative flex items-center gap-2 px-3 border-r border-[var(--border-subtle)] max-w-[220px] shrink-0 transition-colors cursor-pointer ${
              isActive
                ? 'bg-[var(--bg-canvas)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/50'
            }`}
          >
            {isActive && (
              <span className="absolute bottom-0 left-0 right-0 h-[1.5px] bg-[var(--accent)]" />
            )}

            {isConsole ? (
              <TerminalSquare
                className={`w-3 h-3 shrink-0 ${
                  isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
                strokeWidth={1.75}
              />
            ) : tab.engine === 'postgres' ? (
              <Table2
                className="w-3 h-3 text-[var(--text-muted)] shrink-0"
                strokeWidth={1.65}
              />
            ) : (
              <EngineIcon engine="mongodb" className="w-3 h-3" />
            )}

            <span className="truncate font-mono-tabular text-[11.5px]">
              {tab.title}
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab(tab.id);
              }}
              aria-label={`Close ${tab.title}`}
              className="ml-0.5 p-0.5 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-[var(--bg-active)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-opacity"
            >
              <X className="w-3 h-3" strokeWidth={1.75} />
            </button>
          </div>
        );
      })}

      {canCreateQuery && (
        <button
          type="button"
          onClick={onNewQueryTab}
          title="New Query Console (⌘T)"
          aria-label="New Query Console"
          className="px-2.5 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={1.65} />
        </button>
      )}
    </div>
  );
}
