import { useState, useMemo } from 'react';
import type {
  DatabaseInfo,
  MongoCollectionInfo,
  PostgresSchemaInfo,
  SafeConnection,
  TableInfo,
} from '@strata/shared';
import {
  ChevronDown,
  ChevronRight,
  Database,
  Eye,
  FolderOpen,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Table2,
  TerminalSquare,
  Trash2,
  X,
} from 'lucide-react';
import { formatCompactNumber } from '../lib/format';
import { EngineIcon } from './BrandLogo';

interface SidebarProps {
  connections: SafeConnection[];
  activeConnection: SafeConnection | null;
  databases: DatabaseInfo[];
  activeDatabase: string;
  pgSchemas: PostgresSchemaInfo[];
  mongoCollections: MongoCollectionInfo[];
  loadingObjects: boolean;
  objectsError: string | null;
  activeTabKey: string | null;
  onSelectConnection: (conn: SafeConnection) => void;
  onAddConnection: () => void;
  onEditConnection: (conn: SafeConnection) => void;
  onDeleteConnection: (conn: SafeConnection) => void;
  onSelectDatabase: (dbName: string) => void;
  onRefreshObjects: () => void;
  onOpenPgTable: (schema: string, table: string) => void;
  onOpenPgQueryForTable: (schema: string, table: string) => void;
  onOpenMongoCollection: (collection: string) => void;
  onOpenMongoQueryForCollection: (collection: string) => void;
}

export function Sidebar({
  connections,
  activeConnection,
  databases,
  activeDatabase,
  pgSchemas,
  mongoCollections,
  loadingObjects,
  objectsError,
  activeTabKey,
  onSelectConnection,
  onAddConnection,
  onEditConnection,
  onDeleteConnection,
  onSelectDatabase,
  onRefreshObjects,
  onOpenPgTable,
  onOpenPgQueryForTable,
  onOpenMongoCollection,
  onOpenMongoQueryForCollection,
}: SidebarProps) {
  const [filterText, setFilterText] = useState('');
  const [connectionsOpen, setConnectionsOpen] = useState(true);
  const [collapsedSchemas, setCollapsedSchemas] = useState<Record<string, boolean>>({});

  const query = filterText.trim().toLowerCase();

  const filteredPgSchemas = useMemo(() => {
    if (!query) return pgSchemas;
    return pgSchemas
      .map((s) => ({
        ...s,
        tables: s.tables.filter(
          (t) =>
            t.name.toLowerCase().includes(query) ||
            s.name.toLowerCase().includes(query),
        ),
      }))
      .filter((s) => s.tables.length > 0);
  }, [pgSchemas, query]);

  const filteredCollections = useMemo(() => {
    if (!query) return mongoCollections;
    return mongoCollections.filter((c) => c.name.toLowerCase().includes(query));
  }, [mongoCollections, query]);

  const toggleSchema = (name: string) => {
    setCollapsedSchemas((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const renderTableIcon = (type: TableInfo['type']) => {
    if (type === 'view') {
      return <Eye className="w-3 h-3 text-[var(--text-muted)] shrink-0" strokeWidth={1.65} />;
    }
    if (type === 'materialized_view') {
      return <Layers className="w-3 h-3 text-[var(--accent)] shrink-0" strokeWidth={1.65} />;
    }
    return <Table2 className="w-3 h-3 text-[var(--text-muted)] shrink-0" strokeWidth={1.65} />;
  };

  return (
    <aside className="w-[232px] shrink-0 h-full flex flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] select-none">
      {/* Compact connections list */}
      <div className="border-b border-[var(--border-subtle)]">
        <div className="flex items-center justify-between px-2.5 h-8">
          <button
            type="button"
            onClick={() => setConnectionsOpen((c) => !c)}
            className="flex items-center gap-1 text-[10.5px] font-mono-tabular uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {connectionsOpen ? (
              <ChevronDown className="w-3 h-3" strokeWidth={1.75} />
            ) : (
              <ChevronRight className="w-3 h-3" strokeWidth={1.75} />
            )}
            <span>Connections</span>
            <span className="opacity-65">{connections.length}</span>
          </button>

          <button
            type="button"
            onClick={onAddConnection}
            title="New Connection"
            aria-label="New Connection"
            className="w-5 h-5 flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>

        {connectionsOpen && (
          <div className="max-h-[144px] overflow-y-auto px-1.5 pb-1.5 space-y-px">
            {connections.length === 0 ? (
              <button
                type="button"
                onClick={onAddConnection}
                className="w-full px-2 py-2 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] text-left rounded hover:bg-[var(--bg-hover)] transition-colors"
              >
                + Add your first connection
              </button>
            ) : (
              connections.map((conn) => {
                const isActive = activeConnection?.id === conn.id;
                return (
                  <div
                    key={conn.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectConnection(conn)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectConnection(conn);
                      }
                    }}
                    className={`group flex items-center gap-2 px-2 h-7 rounded text-[12px] transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: conn.color || '#d97706' }}
                    />
                    <span className="truncate flex-1">{conn.name}</span>
                    <span className="font-mono-tabular text-[10px] text-[var(--text-muted)] group-hover:hidden shrink-0">
                      {conn.engine === 'postgres' ? 'pg' : 'mg'}
                    </span>
                    <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditConnection(conn);
                        }}
                        title="Edit connection"
                        className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="w-3 h-3" strokeWidth={1.65} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`Delete connection "${conn.name}"?`)) {
                            onDeleteConnection(conn);
                          }
                        }}
                        title="Delete connection"
                        className="p-0.5 rounded hover:bg-[var(--danger-soft)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.65} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Database selector & inline filter */}
      {activeConnection && (
        <div className="border-b border-[var(--border-subtle)] px-2.5 py-2 space-y-1.5">
          <div className="flex items-center gap-1">
            <div className="relative flex-1 min-w-0">
              <Database
                className="w-3 h-3 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.65}
              />
              <select
                value={activeDatabase}
                onChange={(e) => onSelectDatabase(e.target.value)}
                aria-label="Select database"
                className="w-full h-7 pl-6 pr-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11.5px] font-mono-tabular text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none truncate appearance-none"
              >
                {databases.length === 0 && (
                  <option value={activeDatabase}>
                    {activeDatabase || 'Default database'}
                  </option>
                )}
                {databases.map((db) => (
                  <option key={db.name} value={db.name}>
                    {db.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="w-3 h-3 text-[var(--text-muted)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.65}
              />
            </div>

            <button
              type="button"
              onClick={onRefreshObjects}
              disabled={loadingObjects}
              title="Refresh explorer"
              aria-label="Refresh explorer"
              className="w-7 h-7 flex items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors shrink-0"
            >
              <RefreshCw
                className={`w-3 h-3 ${loadingObjects ? 'animate-spin' : ''}`}
                strokeWidth={1.65}
              />
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-3 h-3 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.65}
            />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={
                activeConnection.engine === 'postgres'
                  ? 'Filter tables…'
                  : 'Filter collections…'
              }
              className="w-full h-7 pl-6 pr-6 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {filterText && (
              <button
                type="button"
                onClick={() => setFilterText('')}
                aria-label="Clear filter"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3 h-3" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Explorer tree */}
      <div className="flex-1 overflow-y-auto px-1.5 py-2">
        {!activeConnection ? (
          <div className="px-2 py-8 text-center text-[11.5px] text-[var(--text-muted)]">
            No active connection.
          </div>
        ) : loadingObjects ? (
          <div className="space-y-1.5 px-2 py-1">
            {[72, 88, 64, 80, 68, 76].map((w, i) => (
              <div
                key={i}
                className="h-5 skeleton"
                style={{ width: `${w}%` }}
              />
            ))}
          </div>
        ) : objectsError ? (
          <div className="mx-1.5 p-2.5 rounded border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[11.5px] space-y-2">
            <div className="font-medium text-[var(--danger)]">
              Could not load schema
            </div>
            <div className="text-[var(--text-secondary)] break-words font-mono-tabular text-[11px]">
              {objectsError}
            </div>
            <button
              type="button"
              onClick={onRefreshObjects}
              className="text-[11px] font-medium text-[var(--text-primary)] underline underline-offset-2"
            >
              Retry
            </button>
          </div>
        ) : activeConnection.engine === 'postgres' ? (
          filteredPgSchemas.length === 0 ? (
            <div className="px-2 py-6 text-center text-[11.5px] text-[var(--text-muted)]">
              {query ? 'No matching tables.' : 'No tables in this database.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredPgSchemas.map((schema) => {
                const isCollapsed = Boolean(collapsedSchemas[schema.name]);
                return (
                  <div key={schema.name}>
                    <button
                      type="button"
                      onClick={() => toggleSchema(schema.name)}
                      className="w-full flex items-center gap-1.5 px-1.5 h-6 rounded hover:bg-[var(--bg-hover)] text-[11px] font-mono-tabular text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                      )}
                      <FolderOpen className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.65} />
                      <span className="truncate flex-1 text-left">
                        {schema.name}
                      </span>
                      <span className="text-[10px] opacity-60">
                        {schema.tables.length}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div className="ml-3 pl-2 mt-0.5 border-l border-[var(--border-subtle)] space-y-px">
                        {schema.tables.map((tbl) => {
                          const tabKey = `pg-table:${activeConnection.id}:${activeDatabase}:${schema.name}.${tbl.name}`;
                          const isSelected = activeTabKey === tabKey;
                          return (
                            <div
                              key={`${schema.name}.${tbl.name}`}
                              role="button"
                              tabIndex={0}
                              onClick={() => onOpenPgTable(schema.name, tbl.name)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  onOpenPgTable(schema.name, tbl.name);
                                }
                              }}
                              className={`group flex items-center gap-1.5 px-1.5 h-[26px] rounded text-[12px] transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {renderTableIcon(tbl.type)}
                              <span className="truncate flex-1 font-mono-tabular text-[11.5px]">
                                {tbl.name}
                              </span>
                              {tbl.estimatedRows !== undefined && (
                                <span className="text-[10px] font-mono-tabular text-[var(--text-muted)] group-hover:hidden shrink-0">
                                  {formatCompactNumber(tbl.estimatedRows)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenPgQueryForTable(schema.name, tbl.name);
                                }}
                                title={`Query ${schema.name}.${tbl.name}`}
                                className="hidden group-hover:flex p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--accent)] shrink-0"
                              >
                                <TerminalSquare className="w-3 h-3" strokeWidth={1.65} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : filteredCollections.length === 0 ? (
          <div className="px-2 py-6 text-center text-[11.5px] text-[var(--text-muted)]">
            {query ? 'No matching collections.' : 'No collections found.'}
          </div>
        ) : (
          <div className="space-y-px">
            <div className="px-2 pb-1 text-[10.5px] font-mono-tabular uppercase tracking-wider text-[var(--text-muted)]">
              Collections · {filteredCollections.length}
            </div>
            {filteredCollections.map((col) => {
              const tabKey = `mongo-collection:${activeConnection.id}:${activeDatabase}:${col.name}`;
              const isSelected = activeTabKey === tabKey;
              return (
                <div
                  key={col.name}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenMongoCollection(col.name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenMongoCollection(col.name);
                    }
                  }}
                  className={`group flex items-center gap-1.5 px-2 h-[26px] rounded text-[12px] transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <EngineIcon engine="mongodb" className="w-3 h-3 opacity-80" />
                  <span className="truncate flex-1 font-mono-tabular text-[11.5px]">
                    {col.name}
                  </span>
                  {col.documentCount !== undefined && (
                    <span className="text-[10px] font-mono-tabular text-[var(--text-muted)] group-hover:hidden shrink-0">
                      {formatCompactNumber(col.documentCount)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenMongoQueryForCollection(col.name);
                    }}
                    title={`Query ${col.name}`}
                    className="hidden group-hover:flex p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--accent)] shrink-0"
                  >
                    <TerminalSquare className="w-3 h-3" strokeWidth={1.65} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
