<img src="assets/icon.svg" width="56" height="56" alt="strata logo">

# strata

A fast, open-source, genuinely intuitive **Web + macOS + Windows** GUI for **PostgreSQL** and **MongoDB** — built as a clean, modern alternative to Studio 3T, MongoDB Compass, and Beekeeper Studio.

## Features

- **Zero-Friction Connections**
  - Paste any `postgres://`, `postgresql://`, `mongodb://`, or `mongodb+srv://` URI to auto-detect the engine and fill host, port, database, credentials, `authSource`, and SSL.
  - Color-coded environment badges (`Local`, `Development`, `Staging`, `Production`) with a top production safety indicator.
  - Per-connection **Read-Only lock** enforced on both client and server (`403 READ_ONLY_CONNECTION`).
  - Live **Test Connection** with latency (`ms`) and server version, plus AES-256-GCM encrypted local credential storage.
- **PostgreSQL Explorer & SQL Studio**
  - Schema / Table / View / Materialized View tree with estimated row counts.
  - **Visual Filter Builder** (AND/OR rules, 15 operators, quick search) with a live **SQL Preview** toggle.
  - High-density sortable data grid, pagination, CSV/JSON export, **Row Inspector & Editor Side Drawer** (dirty-field diff highlighting, JSONB formatting, insert/update/delete), and **Structure & Indexes** tab with FK target links and copyable `CREATE TABLE` DDL.
  - CodeMirror 6 **SQL Console** (`⌘/Ctrl+Enter`) with schema-aware autocomplete, `EXPLAIN (FORMAT JSON)`, and destructive-query confirmation guardrails (`DROP`, `TRUNCATE`, `DELETE`/`UPDATE` without `WHERE`).
- **MongoDB Explorer, Schema Analyzer & Aggregation Studio**
  - Multi-database & collection explorer with document counts.
  - Instant switching between **Table View** (flattened dot-paths), interactive **BSON Tree View** (`ObjectId`, `Date`, `Decimal128`), and **Formatted JSON View**.
  - Dual **Visual Filter** (field autocomplete) and **Raw JSON/EJSON Filter** + Sort & Projection, plus CodeMirror **Document Inspector & Editor Drawer**.
  - **Schema Analyzer**: samples documents to visualize field presence %, BSON type distribution bars, and sample values.
  - **Visual Aggregation Pipeline Builder**: add, toggle, reorder, and run `$match`, `$group`, `$sort`, `$project`, `$limit`, `$unwind`, `$lookup`, `$addFields`, and `$count` stages with live Table/JSON results.
- **Workspace Ergonomics**
  - Multi-tab workspace, **`⌘K` / `Ctrl+K` Command Palette**, **Query History & Saved Queries**, and refined **Dark & Light** themes.
  - Runs identically as a **Web app** (local or Docker) and as a **macOS / Windows Desktop app** (Electron with an embedded loopback server and per-session `X-Strata-Token` auth).

## Quick Start

### Prerequisites
- [Bun](https://bun.sh) 1.4+ (or Node.js 24+)
- Optional: Docker (for the bundled seeded PostgreSQL 16 & MongoDB 7 demo databases)

### 1. Install dependencies & start demo databases (optional)
```bash
bun install
bun run db:up
```
Demo databases:
- **PostgreSQL 16**: `postgres://studio:studio_dev@localhost:5439/commerce_demo`
- **MongoDB 7**: `mongodb://studio:studio_dev@localhost:27019/analytics_demo?authSource=admin`

*(The connection modal includes 1-click **Fill Demo Postgres** and **Fill Demo MongoDB** buttons.)*

### 2. Run as a Web App (dev or production)
```bash
# Development (Hono server on :3456 + Vite web UI on :5173)
bun run dev

# Production single-port web server (http://127.0.0.1:3456)
bun run start:web
```

### 3. Run as a Desktop App (macOS & Windows)
```bash
# Build shared/server/web/desktop and launch Electron
bun run build:desktop
bun run dev:desktop

# Package native installers
bun --filter @strata/desktop package:mac   # macOS .dmg & .zip (arm64 + x64)
bun --filter @strata/desktop package:win   # Windows NSIS & portable .exe (x64)
```

### 4. Self-Host with Docker
```bash
docker compose --profile app up --build
# Open http://localhost:3456
```

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the monorepo layout (`@strata/shared`, `@strata/server`, `@strata/web`, `@strata/desktop`) and full REST API contract.

## Verification Scripts
```bash
bun run build       # Build shared, server, and web
bun run build:desktop
bun run typecheck   # Strict TypeScript check across all 4 packages
bun test            # Run unit test suites
```
