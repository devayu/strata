import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CreateConnectionInput,
  DatabaseInfo,
  FilterGroup,
  MongoCollectionInfo,
  MongoOperation,
  PostgresSchemaInfo,
  QueryHistoryEntry,
  SafeConnection,
  SavedQuery,
} from '@strata/shared';
import { api, extractErrorMessage } from './lib/api';
import { makeId } from './lib/format';
import type { ThemeMode, ToastItem, WorkspaceTab } from './types/workspace';
import { CommandPalette } from './components/CommandPalette';
import { ConnectionModal } from './components/ConnectionModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { MongoCollectionView } from './components/MongoCollectionView';
import { MongoConsoleView } from './components/MongoConsoleView';
import { PostgresTableView } from './components/PostgresTableView';
import { Sidebar } from './components/Sidebar';
import { SqlConsoleView } from './components/SqlConsoleView';
import { TabBar } from './components/TabBar';
import { ToastContainer } from './components/ToastContainer';
import { TopBar } from './components/TopBar';
import { WelcomeView } from './components/WelcomeView';

const THEME_STORAGE_KEY = 'strata:theme';

function loadInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage failures
  }
  return 'light';
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [connections, setConnections] = useState<SafeConnection[]>([]);
  const [activeConnectionId, setActiveConnectionId] = useState<string | null>(null);
  const [databases, setDatabases] = useState<DatabaseInfo[]>([]);
  const [activeDatabase, setActiveDatabase] = useState('');
  const [pgSchemas, setPgSchemas] = useState<PostgresSchemaInfo[]>([]);
  const [mongoCollections, setMongoCollections] = useState<MongoCollectionInfo[]>([]);
  const [loadingObjects, setLoadingObjects] = useState(false);
  const [objectsError, setObjectsError] = useState<string | null>(null);

  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const queryCounterRef = useRef(1);
  const autoOpenNextRef = useRef(false);

  const [connectionModalOpen, setConnectionModalOpen] = useState(false);
  const [editingConnection, setEditingConnection] = useState<SafeConnection | null>(null);
  const [presetConnection, setPresetConnection] = useState<CreateConnectionInput | null>(null);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>([]);
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const addToast = useCallback((kind: ToastItem['kind'], message: string) => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Apply theme class
  useEffect(() => {
    const html = document.documentElement;
    html.classList.remove('dark', 'light');
    html.classList.add(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const activeConnection = useMemo(
    () => connections.find((c) => c.id === activeConnectionId) ?? null,
    [connections, activeConnectionId],
  );

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  // Load saved connections & saved queries on startup
  const loadConnections = useCallback(async () => {
    try {
      const res = await api.listConnections();
      setConnections(res.connections);
      setActiveConnectionId((prev) => {
        if (prev && res.connections.some((c) => c.id === prev)) return prev;
        return res.connections[0]?.id ?? null;
      });
    } catch (err) {
      addToast('error', extractErrorMessage(err));
    }
  }, [addToast]);

  const loadSavedQueries = useCallback(async () => {
    try {
      const res = await api.listSavedQueries();
      setSavedQueries(res.queries);
    } catch {
      // silent on startup if server not ready
    }
  }, []);

  useEffect(() => {
    loadConnections();
    loadSavedQueries();
  }, [loadConnections, loadSavedQueries]);

  // Load databases when activeConnection changes
  useEffect(() => {
    if (!activeConnection) {
      setDatabases([]);
      setActiveDatabase('');
      setPgSchemas([]);
      setMongoCollections([]);
      setObjectsError(null);
      return;
    }

    let cancelled = false;
    setLoadingObjects(true);
    setObjectsError(null);
    setPgSchemas([]);
    setMongoCollections([]);

    api
      .listDatabases(activeConnection.id)
      .then((res) => {
        if (cancelled) return;
        setDatabases(res.databases);
        const preferred =
          activeConnection.database &&
          res.databases.some((d) => d.name === activeConnection.database)
            ? activeConnection.database
            : activeConnection.database || res.databases[0]?.name || '';
        setActiveDatabase(preferred);
      })
      .catch((err) => {
        if (cancelled) return;
        setDatabases([]);
        setActiveDatabase(activeConnection.database || '');
        setObjectsError(extractErrorMessage(err));
        setLoadingObjects(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConnection]);

  // Load schemas (PG) or collections (Mongo) when activeConnection + activeDatabase ready
  const loadObjects = useCallback(async () => {
    if (!activeConnection) return;
    if (activeConnection.engine === 'mongodb' && !activeDatabase) {
      setLoadingObjects(false);
      return;
    }

    setLoadingObjects(true);
    setObjectsError(null);
    try {
      if (activeConnection.engine === 'postgres') {
        const res = await api.listPostgresSchemas(
          activeConnection.id,
          activeDatabase || undefined,
        );
        setPgSchemas(res.schemas);
        setMongoCollections([]);
        if (autoOpenNextRef.current) {
          autoOpenNextRef.current = false;
          const firstSchema =
            res.schemas.find((s) => s.name === 'public' && s.tables.length > 0) ??
            res.schemas.find((s) => s.tables.length > 0);
          const firstTable = firstSchema?.tables[0];
          if (firstSchema && firstTable) {
            const targetDb = activeDatabase || activeConnection.database || '';
            const id = `pg-table:${activeConnection.id}:${targetDb}:${firstSchema.name}.${firstTable.name}`;
            setTabs((prev) =>
              prev.some((t) => t.id === id)
                ? prev
                : [
                    ...prev,
                    {
                      id,
                      type: 'pg-table',
                      title: `${firstSchema.name}.${firstTable.name}`,
                      connectionId: activeConnection.id,
                      engine: 'postgres',
                      database: targetDb || undefined,
                      schema: firstSchema.name,
                      table: firstTable.name,
                    },
                  ],
            );
            setActiveTabId(id);
          }
        }
      } else {
        const res = await api.listMongoCollections(
          activeConnection.id,
          activeDatabase,
        );
        setMongoCollections(res.collections);
        setPgSchemas([]);
        if (autoOpenNextRef.current && res.collections[0]) {
          autoOpenNextRef.current = false;
          const firstCol = res.collections[0].name;
          const id = `mongo-collection:${activeConnection.id}:${activeDatabase}:${firstCol}`;
          setTabs((prev) =>
            prev.some((t) => t.id === id)
              ? prev
              : [
                  ...prev,
                  {
                    id,
                    type: 'mongo-collection',
                    title: `${activeDatabase}.${firstCol}`,
                    connectionId: activeConnection.id,
                    engine: 'mongodb',
                    database: activeDatabase,
                    collection: firstCol,
                  },
                ],
          );
          setActiveTabId(id);
        }
      }
    } catch (err) {
      setObjectsError(extractErrorMessage(err));
    } finally {
      setLoadingObjects(false);
    }
  }, [activeConnection, activeDatabase]);

  useEffect(() => {
    if (activeConnection && (activeDatabase || activeConnection.engine === 'postgres')) {
      loadObjects();
    }
  }, [activeConnection, activeDatabase, loadObjects]);

  // Tab helpers
  const openTab = useCallback((tab: WorkspaceTab) => {
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === tab.id);
      if (existing) return prev;
      return [...prev, tab];
    });
    setActiveTabId(tab.id);
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === id);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.id !== id);
        if (activeTabId === id) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveTabId(fallback?.id ?? null);
        }
        return next;
      });
    },
    [activeTabId],
  );

  const openPgTable = useCallback(
    (
      schema: string,
      table: string,
      conn?: SafeConnection,
      db?: string,
      initialFilter?: FilterGroup,
    ) => {
      const targetConn = conn ?? activeConnection;
      if (!targetConn) return;
      const targetDb = db ?? activeDatabase;
      const id = `pg-table:${targetConn.id}:${targetDb}:${schema}.${table}`;
      setTabs((prev) => {
        const existing = prev.find((t) => t.id === id);
        if (existing) {
          if (!initialFilter) return prev;
          return prev.map((t) =>
            t.id === id
              ? { ...t, initialFilter, filterNonce: (t.filterNonce ?? 0) + 1 }
              : t,
          );
        }
        return [
          ...prev,
          {
            id,
            type: 'pg-table',
            title: `${schema}.${table}`,
            connectionId: targetConn.id,
            engine: 'postgres',
            database: targetDb || undefined,
            schema,
            table,
            initialFilter,
            filterNonce: initialFilter ? 1 : 0,
          },
        ];
      });
      setActiveTabId(id);
    },
    [activeConnection, activeDatabase],
  );

  const openMongoCollection = useCallback(
    (
      collection: string,
      conn?: SafeConnection,
      db?: string,
      initialFilter?: FilterGroup,
    ) => {
      const targetConn = conn ?? activeConnection;
      if (!targetConn) return;
      const targetDb = db ?? activeDatabase;
      const id = `mongo-collection:${targetConn.id}:${targetDb}:${collection}`;
      setTabs((prev) => {
        const existing = prev.find((t) => t.id === id);
        if (existing) {
          if (!initialFilter) return prev;
          return prev.map((t) =>
            t.id === id
              ? { ...t, initialFilter, filterNonce: (t.filterNonce ?? 0) + 1 }
              : t,
          );
        }
        return [
          ...prev,
          {
            id,
            type: 'mongo-collection',
            title: `${targetDb}.${collection}`,
            connectionId: targetConn.id,
            engine: 'mongodb',
            database: targetDb,
            collection,
            initialFilter,
            filterNonce: initialFilter ? 1 : 0,
          },
        ];
      });
      setActiveTabId(id);
    },
    [activeConnection, activeDatabase],
  );

  const openNewQuery = useCallback(
    (opts?: {
      connection?: SafeConnection;
      database?: string;
      collection?: string;
      initialSql?: string;
      initialMongoFilter?: string;
      initialMongoOperation?: MongoOperation;
      title?: string;
    }) => {
      const targetConn = opts?.connection ?? activeConnection;
      if (!targetConn) return;
      const num = queryCounterRef.current++;
      const targetDb = opts?.database ?? activeDatabase;

      if (targetConn.engine === 'postgres') {
        openTab({
          id: makeId('sql'),
          type: 'sql-console',
          title: opts?.title ?? `SQL Query ${num}`,
          connectionId: targetConn.id,
          engine: 'postgres',
          database: targetDb || undefined,
          initialSql: opts?.initialSql,
        });
      } else {
        openTab({
          id: makeId('mongo'),
          type: 'mongo-console',
          title: opts?.title ?? `Mongo Query ${num}`,
          connectionId: targetConn.id,
          engine: 'mongodb',
          database: targetDb || targetConn.database || 'admin',
          collection: opts?.collection ?? mongoCollections[0]?.name,
          initialMongoQuery: opts?.initialMongoFilter
            ? {
                operation: opts.initialMongoOperation ?? 'find',
                filterText: opts.initialMongoFilter,
              }
            : undefined,
        });
      }
    },
    [activeConnection, activeDatabase, mongoCollections, openTab],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((o) => !o);
      } else if (key === 'b') {
        e.preventDefault();
        setSidebarOpen((o) => !o);
      } else if (key === 't' && !e.shiftKey) {
        if (activeConnection) {
          e.preventDefault();
          openNewQuery();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeConnection, openNewQuery]);

  // Native Electron desktop menu actions (File -> New Connection / New Query)
  useEffect(() => {
    const subscribe = window.strataDesktop?.onMenuAction;
    if (!subscribe) return;
    return subscribe((action) => {
      if (action === 'new-connection') {
        setEditingConnection(null);
        setPresetConnection(null);
        setConnectionModalOpen(true);
      } else if (action === 'new-query') {
        if (activeConnection) {
          openNewQuery();
        } else {
          setEditingConnection(null);
          setPresetConnection(null);
          setConnectionModalOpen(true);
        }
      }
    });
  }, [activeConnection, openNewQuery]);

  // Connection CRUD callbacks
  const handleConnectionSaved = (saved: SafeConnection) => {
    setConnections((prev) => {
      const exists = prev.some((c) => c.id === saved.id);
      return exists
        ? prev.map((c) => (c.id === saved.id ? saved : c))
        : [...prev, saved];
    });
    autoOpenNextRef.current = true;
    setSidebarOpen(true);
    setActiveConnectionId(saved.id);
    addToast('success', `Connected to "${saved.name}"`);
  };

  const handleDeleteConnection = async (conn: SafeConnection) => {
    try {
      await api.deleteConnection(conn.id);
      setConnections((prev) => {
        const next = prev.filter((c) => c.id !== conn.id);
        if (activeConnectionId === conn.id) {
          setActiveConnectionId(next[0]?.id ?? null);
        }
        return next;
      });
      setTabs((prev) => prev.filter((t) => t.connectionId !== conn.id));
      addToast('info', `Deleted connection "${conn.name}"`);
    } catch (err) {
      addToast('error', extractErrorMessage(err));
    }
  };

  const handleOpenHistoryEntry = (entry: QueryHistoryEntry) => {
    const conn =
      connections.find((c) => c.id === entry.connectionId) ?? activeConnection;
    if (!conn) return;
    setActiveConnectionId(conn.id);
    if (entry.engine === 'postgres') {
      openNewQuery({
        connection: conn,
        database: entry.database,
        initialSql: entry.query,
      });
    } else {
      openNewQuery({
        connection: conn,
        database: entry.database,
        collection: entry.collection,
        initialMongoFilter: entry.query,
      });
    }
  };

  const handleOpenSavedQuery = (sq: SavedQuery) => {
    const conn =
      (sq.connectionId ? connections.find((c) => c.id === sq.connectionId) : null) ??
      connections.find((c) => c.engine === sq.engine) ??
      activeConnection;
    if (!conn) {
      addToast('error', `No ${sq.engine} connection available to open this query.`);
      return;
    }
    setActiveConnectionId(conn.id);
    if (sq.engine === 'postgres') {
      openNewQuery({
        connection: conn,
        database: sq.database,
        initialSql: sq.query,
        title: sq.name,
      });
    } else {
      openNewQuery({
        connection: conn,
        database: sq.database,
        collection: sq.collection,
        initialMongoFilter: sq.query,
        title: sq.name,
      });
    }
  };

  const activeTabConn = activeTab
    ? connections.find((c) => c.id === activeTab.connectionId) ?? activeConnection
    : null;

  return (
    <div className="h-full w-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      <TopBar
        connections={connections}
        activeConnection={activeConnection}
        onSelectConnection={(conn) => setActiveConnectionId(conn.id)}
        onOpenNewConnection={() => {
          setEditingConnection(null);
          setPresetConnection(null);
          setConnectionModalOpen(true);
        }}
        onEditActiveConnection={() => {
          if (!activeConnection) return;
          setEditingConnection(activeConnection);
          setPresetConnection(null);
          setConnectionModalOpen(true);
        }}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onNewQuery={() => openNewQuery()}
        onOpenHistory={() => setHistoryDrawerOpen(true)}
        theme={theme}
        onToggleTheme={toggleTheme}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((o) => !o)}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {sidebarOpen && connections.length > 0 && (
          <Sidebar
            connections={connections}
            activeConnection={activeConnection}
            databases={databases}
            activeDatabase={activeDatabase}
            pgSchemas={pgSchemas}
            mongoCollections={mongoCollections}
            loadingObjects={loadingObjects}
            objectsError={objectsError}
            activeTabKey={activeTabId}
            onSelectConnection={(conn) => setActiveConnectionId(conn.id)}
            onAddConnection={() => {
              setEditingConnection(null);
              setPresetConnection(null);
              setConnectionModalOpen(true);
            }}
            onEditConnection={(conn) => {
              setEditingConnection(conn);
              setPresetConnection(null);
              setConnectionModalOpen(true);
            }}
            onDeleteConnection={handleDeleteConnection}
            onSelectDatabase={(db) => setActiveDatabase(db)}
            onRefreshObjects={loadObjects}
            onOpenPgTable={(schema, table) => openPgTable(schema, table)}
            onOpenPgQueryForTable={(schema, table) =>
              openNewQuery({
                initialSql: `SELECT *\nFROM "${schema}"."${table}"\nLIMIT 50;`,
                title: `Query ${table}`,
              })
            }
            onOpenMongoCollection={(col) => openMongoCollection(col)}
            onOpenMongoQueryForCollection={(col) =>
              openNewQuery({
                collection: col,
                title: `Query ${col}`,
              })
            }
          />
        )}

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onSelectTab={(id) => setActiveTabId(id)}
            onCloseTab={closeTab}
            onNewQueryTab={() => openNewQuery()}
            canCreateQuery={Boolean(activeConnection)}
          />

          {activeTab && activeTabConn ? (
            <div key={activeTab.id} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {activeTab.type === 'pg-table' && activeTab.schema && activeTab.table && (
                <PostgresTableView
                  connection={activeTabConn}
                  database={activeTab.database}
                  schema={activeTab.schema}
                  table={activeTab.table}
                  initialFilter={activeTab.initialFilter}
                  filterNonce={activeTab.filterNonce}
                  onOpenForeignTable={(s, t, filter) =>
                    openPgTable(s, t, activeTabConn, activeTab.database, filter)
                  }
                  onOpenInSqlConsole={(sql, title) =>
                    openNewQuery({
                      connection: activeTabConn,
                      database: activeTab.database,
                      initialSql: sql,
                      title,
                    })
                  }
                  onToast={addToast}
                />
              )}

              {activeTab.type === 'mongo-collection' &&
                activeTab.database &&
                activeTab.collection && (
                  <MongoCollectionView
                    connection={activeTabConn}
                    database={activeTab.database}
                    collection={activeTab.collection}
                    collections={mongoCollections}
                    initialFilter={activeTab.initialFilter}
                    filterNonce={activeTab.filterNonce}
                    theme={theme}
                    onOpenReferencedCollection={(targetCol, oid) =>
                      openMongoCollection(
                        targetCol,
                        activeTabConn,
                        activeTab.database,
                        {
                          combinator: 'and',
                          rules: [
                            {
                              id: makeId('ref'),
                              field: '_id',
                              operator: 'eq',
                              value: oid,
                              valueType: 'objectId',
                            },
                          ],
                        },
                      )
                    }
                    onOpenInMongoConsole={(col, filterText) =>
                      openNewQuery({
                        connection: activeTabConn,
                        database: activeTab.database,
                        collection: col,
                        initialMongoFilter: filterText,
                        initialMongoOperation: 'find',
                        title: `${col} Console`,
                      })
                    }
                    onToast={addToast}
                  />
                )}

              {activeTab.type === 'sql-console' && (
                <SqlConsoleView
                  connection={activeTabConn}
                  databases={databases}
                  defaultDatabase={activeTab.database}
                  pgSchemas={pgSchemas}
                  initialSql={activeTab.initialSql}
                  theme={theme}
                  onToast={addToast}
                  onQuerySaved={() => {
                    loadSavedQueries();
                    setHistoryRefreshSignal((n) => n + 1);
                  }}
                />
              )}

              {activeTab.type === 'mongo-console' && (
                <MongoConsoleView
                  connection={activeTabConn}
                  database={activeTab.database || activeDatabase || 'admin'}
                  collections={mongoCollections}
                  initialCollection={activeTab.collection}
                  initialOperation={activeTab.initialMongoQuery?.operation}
                  initialBody={activeTab.initialMongoQuery?.filterText}
                  theme={theme}
                  onToast={addToast}
                  onQuerySaved={() => {
                    loadSavedQueries();
                    setHistoryRefreshSignal((n) => n + 1);
                  }}
                />
              )}
            </div>
          ) : (
            <WelcomeView
              connections={connections}
              activeConnection={activeConnection}
              onSelectConnection={(conn) => setActiveConnectionId(conn.id)}
              onQuickConnectUri={async (input) => {
                const res = await api.createConnection(input);
                handleConnectionSaved(res.connection);
              }}
              onNewConnection={(preset) => {
                setEditingConnection(null);
                setPresetConnection(preset ?? null);
                setConnectionModalOpen(true);
              }}
              onNewQuery={() => openNewQuery()}
              onOpenCommandPalette={() => setCommandPaletteOpen(true)}
            />
          )}
        </main>
      </div>

      <ConnectionModal
        open={connectionModalOpen}
        editingConnection={editingConnection}
        initialPreset={presetConnection}
        onClose={() => {
          setConnectionModalOpen(false);
          setEditingConnection(null);
          setPresetConnection(null);
        }}
        onSaved={handleConnectionSaved}
      />

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        connections={connections}
        activeConnection={activeConnection}
        pgSchemas={pgSchemas}
        mongoCollections={mongoCollections}
        savedQueries={savedQueries}
        theme={theme}
        onSelectConnection={(conn) => setActiveConnectionId(conn.id)}
        onOpenPgTable={(s, t) => openPgTable(s, t)}
        onOpenMongoCollection={(c) => openMongoCollection(c)}
        onOpenSavedQuery={handleOpenSavedQuery}
        onNewConnection={() => {
          setEditingConnection(null);
          setPresetConnection(null);
          setConnectionModalOpen(true);
        }}
        onNewSqlConsole={() => openNewQuery()}
        onNewMongoConsole={() => openNewQuery()}
        onToggleTheme={toggleTheme}
      />

      <HistoryDrawer
        open={historyDrawerOpen}
        onClose={() => setHistoryDrawerOpen(false)}
        onOpenHistoryEntry={handleOpenHistoryEntry}
        onOpenSavedQuery={handleOpenSavedQuery}
        onToast={addToast}
        refreshSignal={historyRefreshSignal}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
