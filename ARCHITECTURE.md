# strata Architecture & API Contract

## Overview

**strata** is a cross-platform (Web + macOS/Windows Desktop) GUI for PostgreSQL and MongoDB built as a TypeScript monorepo:

- `packages/shared` (`@strata/shared`) — Domain types, Zod schemas, URI parser, destructive-query classifier, CSV/JSON/flattening utilities.
- `packages/server` (`@strata/server`) — Hono HTTP API running on Node 24 / Bun, managing PostgreSQL (`pg`) & MongoDB (`mongodb`) connection pools, encrypted local connection storage (`~/.strata/store.json`), query history, saved queries, and production static web serving.
- `packages/web` (`@strata/web`) — React 19 + Vite + Tailwind CSS v4 + CodeMirror 6 workspace UI.
- `packages/desktop` (`@strata/desktop`) — Native **Rust + Tauri v2** desktop app (macOS `.dmg` + Windows NSIS `.exe`, ~4.5 MB download) embedding an in-process Axum HTTP API (`tokio-postgres` + `mongodb` + AES-256-GCM `~/.strata/store.json`) on `127.0.0.1:0` with a per-session random `X-Strata-Token` header.

## Runtime Modes

1. **Web Dev**: Server on `http://localhost:3456`, Vite dev server on `http://localhost:5173` proxying `/api/*` to `http://localhost:3456`.
2. **Web Production / Docker**: `@strata/server` listens on `PORT` (default `3456`) and serves `packages/web/dist` for non-API routes with SPA fallback.
3. **Desktop (Rust + Tauri v2)**: Native Rust binary boots an embedded Axum API on `127.0.0.1:0` with a per-session random `X-Strata-Token`, injects `{ apiBaseUrl, authToken, platform, onMenuAction }` via Tauri `initialization_script` (`window.strataDesktop`), and renders `packages/web/dist` in the OS native WebView (`WKWebView` on macOS, `WebView2` on Windows).

## REST API Contract

All errors return HTTP 4xx/5xx with:
```json
{ "error": { "code": "ERROR_CODE", "message": "Human readable message", "details": {} } }
```

When `STRATA_AUTH_TOKEN` is set, every `/api/*` request (except `GET /api/health`) must include header `X-Strata-Token`.

### Health & Metadata
- `GET /api/health` -> `{ ok: true, version: "0.1.0", mode: "web" | "desktop", timestamp }`

### Connections
- `GET /api/connections` -> `{ connections: SafeConnection[] }`
- `POST /api/connections` -> `{ connection: SafeConnection }` (body: `CreateConnectionInput`)
- `PATCH /api/connections/:id` -> `{ connection: SafeConnection }` (body: `UpdateConnectionInput`)
- `DELETE /api/connections/:id` -> `{ ok: true }`
- `POST /api/connections/test` -> `ConnectionTestResult` (body: `TestConnectionSchema` — either `connectionId` or inline connection params)
- `POST /api/connections/:id/test` -> `ConnectionTestResult`

### Database Introspection (Unified)
- `GET /api/db/:connectionId/databases` -> `{ databases: DatabaseInfo[] }`

### PostgreSQL Routes (`/api/db/:connectionId/postgres/*`)
- `GET /api/db/:connectionId/postgres/schemas?database=<db>` -> `{ schemas: PostgresSchemaInfo[] }`
- `GET /api/db/:connectionId/postgres/table-detail?database=<db>&schema=<s>&table=<t>` -> `TableSchemaDetail`
- `POST /api/db/:connectionId/postgres/browse` -> `BrowsePostgresResponse` (body: `BrowsePostgresRequest`)
- `POST /api/db/:connectionId/postgres/insert` -> `MutationResult` (body: `PostgresInsertRequest`)
- `POST /api/db/:connectionId/postgres/update` -> `MutationResult` (body: `PostgresUpdateRequest`)
- `POST /api/db/:connectionId/postgres/delete` -> `MutationResult` (body: `PostgresDeleteRequest`)
- `POST /api/db/:connectionId/postgres/query` -> `SqlQueryResponse` (body: `SqlQueryRequest`)

### MongoDB Routes (`/api/db/:connectionId/mongo/*`)
- `GET /api/db/:connectionId/mongo/collections?database=<db>` -> `{ collections: MongoCollectionInfo[] }`
- `GET /api/db/:connectionId/mongo/indexes?database=<db>&collection=<c>` -> `{ indexes: MongoIndexInfo[] }`
- `GET /api/db/:connectionId/mongo/schema?database=<db>&collection=<c>&sampleSize=100` -> `MongoSchemaAnalysis`
- `POST /api/db/:connectionId/mongo/browse` -> `BrowseMongoResponse` (body: `BrowseMongoRequest`)
- `POST /api/db/:connectionId/mongo/insert` -> `MutationResult` (body: `MongoInsertRequest`)
- `POST /api/db/:connectionId/mongo/update` -> `MutationResult` (body: `MongoUpdateRequest`)
- `POST /api/db/:connectionId/mongo/delete` -> `MutationResult` (body: `MongoDeleteRequest`)
- `POST /api/db/:connectionId/mongo/query` -> `MongoQueryResponse` (body: `MongoQueryRequest`)

### Query History & Saved Queries
- `GET /api/history?connectionId=&limit=50` -> `{ history: QueryHistoryEntry[] }`
- `DELETE /api/history` -> `{ ok: true }`
- `GET /api/saved-queries?engine=` -> `{ queries: SavedQuery[] }`
- `POST /api/saved-queries` -> `{ query: SavedQuery }`
- `DELETE /api/saved-queries/:id` -> `{ ok: true }`
