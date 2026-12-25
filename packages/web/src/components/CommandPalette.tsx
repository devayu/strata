import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  MongoCollectionInfo,
  PostgresSchemaInfo,
  SafeConnection,
  SavedQuery,
} from '@strata/shared';
import {
  Bookmark,
  CornerDownLeft,
  Database,
  Leaf,
  Moon,
  Plus,
  Search,
  Sun,
  Table2,
  TerminalSquare,
} from 'lucide-react';
import type { ThemeMode } from '../types/workspace';

interface PaletteItem {
  id: string;
  group: 'Actions' | 'Tables & Collections' | 'Connections' | 'Saved Queries';
  title: string;
  subtitle?: string;
  shortcut?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  connections: SafeConnection[];
  activeConnection: SafeConnection | null;
  pgSchemas: PostgresSchemaInfo[];
  mongoCollections: MongoCollectionInfo[];
  savedQueries: SavedQuery[];
  theme: ThemeMode;
  onSelectConnection: (conn: SafeConnection) => void;
  onOpenPgTable: (schema: string, table: string) => void;
  onOpenMongoCollection: (collection: string) => void;
  onOpenSavedQuery: (q: SavedQuery) => void;
  onNewConnection: () => void;
  onNewSqlConsole: () => void;
  onNewMongoConsole: () => void;
  onToggleTheme: () => void;
}

function fuzzyMatch(haystack: string, needle: string): boolean {
  if (!needle) return true;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  if (h.includes(n)) return true;
  let hi = 0;
  for (let ni = 0; ni < n.length; ni += 1) {
    hi = h.indexOf(n[ni], hi);
    if (hi === -1) return false;
    hi += 1;
  }
  return true;
}

export function CommandPalette({
  open,
  onClose,
  connections,
  activeConnection,
  pgSchemas,
  mongoCollections,
  savedQueries,
  theme,
  onSelectConnection,
  onOpenPgTable,
  onOpenMongoCollection,
  onOpenSavedQuery,
  onNewConnection,
  onNewSqlConsole,
  onNewMongoConsole,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    // Actions
    items.push({
      id: 'act-new-conn',
      group: 'Actions',
      title: 'New Connection',
      subtitle: 'PostgreSQL or MongoDB',
      icon: <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />,
      run: onNewConnection,
    });

    if (activeConnection?.engine === 'postgres') {
      items.push({
        id: 'act-sql-console',
        group: 'Actions',
        title: 'New SQL Console',
        subtitle: activeConnection.name,
        shortcut: '⌘T',
        icon: <TerminalSquare className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: onNewSqlConsole,
      });
    }

    if (activeConnection?.engine === 'mongodb') {
      items.push({
        id: 'act-mongo-console',
        group: 'Actions',
        title: 'New Mongo Query',
        subtitle: activeConnection.name,
        shortcut: '⌘T',
        icon: <TerminalSquare className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: onNewMongoConsole,
      });
    }

    items.push({
      id: 'act-theme',
      group: 'Actions',
      title: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`,
      subtitle: theme === 'dark' ? 'Archival Stone' : 'Obsidian',
      icon:
        theme === 'dark' ? (
          <Sun className="w-3.5 h-3.5" strokeWidth={1.75} />
        ) : (
          <Moon className="w-3.5 h-3.5" strokeWidth={1.75} />
        ),
      run: onToggleTheme,
    });

    // Tables / Collections
    if (activeConnection?.engine === 'postgres') {
      for (const schema of pgSchemas) {
        for (const t of schema.tables) {
          items.push({
            id: `tbl-${schema.name}.${t.name}`,
            group: 'Tables & Collections',
            title: `${schema.name}.${t.name}`,
            subtitle: t.type,
            icon: <Table2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
            run: () => onOpenPgTable(schema.name, t.name),
          });
        }
      }
    } else if (activeConnection?.engine === 'mongodb') {
      for (const c of mongoCollections) {
        items.push({
          id: `col-${c.name}`,
          group: 'Tables & Collections',
          title: c.name,
          subtitle: 'collection',
          icon: <Leaf className="w-3.5 h-3.5" strokeWidth={1.75} />,
          run: () => onOpenMongoCollection(c.name),
        });
      }
    }

    // Connections
    for (const conn of connections) {
      items.push({
        id: `conn-${conn.id}`,
        group: 'Connections',
        title: conn.name,
        subtitle: `${conn.engine === 'postgres' ? 'pg' : 'mongo'} · ${conn.displayTarget}`,
        icon:
          conn.engine === 'postgres' ? (
            <Database className="w-3.5 h-3.5" strokeWidth={1.75} />
          ) : (
            <Leaf className="w-3.5 h-3.5" strokeWidth={1.75} />
          ),
        run: () => onSelectConnection(conn),
      });
    }

    // Saved Queries
    for (const sq of savedQueries) {
      items.push({
        id: `sq-${sq.id}`,
        group: 'Saved Queries',
        title: sq.name,
        subtitle: sq.query.replace(/\s+/g, ' ').slice(0, 64),
        icon: <Bookmark className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => onOpenSavedQuery(sq),
      });
    }

    return items;
  }, [
    activeConnection,
    connections,
    mongoCollections,
    onNewConnection,
    onNewMongoConsole,
    onNewSqlConsole,
    onOpenMongoCollection,
    onOpenPgTable,
    onOpenSavedQuery,
    onSelectConnection,
    onToggleTheme,
    pgSchemas,
    savedQueries,
    theme,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return allItems.slice(0, 40);
    return allItems
      .filter(
        (item) =>
          fuzzyMatch(item.title, q) ||
          (item.subtitle ? fuzzyMatch(item.subtitle, q) : false),
      )
      .slice(0, 40);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(
      `[data-palette-idx="${activeIndex}"]`,
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      const target = filtered[activeIndex];
      onClose();
      target.run();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[13vh] px-4 bg-black/50 backdrop-blur-[2px]">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onKeyDown={handleKeyDown}
        className="relative z-10 w-full max-w-[540px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Search Input */}
        <div className="h-11 flex items-center gap-2.5 px-3.5 border-b border-[var(--border-subtle)]">
          <Search
            className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
            strokeWidth={1.75}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to table, collection, connection, saved query, or command..."
            className="flex-1 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono-tabular text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[340px] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center font-mono-tabular text-[12px] text-[var(--text-muted)]">
              No matching commands or objects
            </div>
          ) : (
            filtered.map((item, idx) => {
              const showGroupHeader =
                idx === 0 || filtered[idx - 1].group !== item.group;
              const isSelected = idx === activeIndex;
              return (
                <div key={item.id}>
                  {showGroupHeader && (
                    <div
                      className={`px-2.5 pb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--text-muted)] ${
                        idx === 0
                          ? 'pt-1'
                          : 'pt-2.5 mt-1 border-t border-[var(--border-subtle)]'
                      }`}
                    >
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-palette-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onClose();
                      item.run();
                    }}
                    className={`w-full h-8 flex items-center justify-between gap-3 px-2.5 rounded text-left transition-colors ${
                      isSelected
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span
                        className={`shrink-0 ${
                          isSelected
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {item.icon}
                      </span>
                      <span
                        className={`text-[12.5px] truncate ${
                          isSelected
                            ? 'font-medium text-[var(--text-primary)]'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {item.title}
                      </span>
                      {item.subtitle && (
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] truncate">
                          {item.subtitle}
                        </span>
                      )}
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5">
                      {item.shortcut && (
                        <kbd className="font-mono-tabular text-[10px] text-[var(--text-muted)] px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                          {item.shortcut}
                        </kbd>
                      )}
                      {isSelected && (
                        <CornerDownLeft
                          className="w-3 h-3 text-[var(--text-muted)]"
                          strokeWidth={1.75}
                        />
                      )}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="h-7 px-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between text-[10.5px] font-mono-tabular text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span>↑↓ navigate</span>
            <span>↵ open</span>
            <span>esc close</span>
          </div>
          <span>
            {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
          </span>
        </div>
      </div>
    </div>
  );
}
