![Strata — Quiet PostgreSQL & MongoDB Workbench](assets/banner.png)

# Strata

A quiet, open-source **PostgreSQL** and **MongoDB** workbench for macOS, Windows, and the web — built to replace pgAdmin's lag, Compass's raw JSON boxes, and Studio 3T's paywall.

```bash
bun install && bun run dev
```

Or run the self-hosted web app with Docker:

```bash
docker compose --profile app up --build
```

- **Zero-config connections**: paste a URI or raw `.env` line (`DATABASE_URL="..."`), or click any auto-detected local / Docker database. Credentials stay encrypted locally (`AES-256-GCM`) in `~/.strata`.
- **Smart implicit MongoDB references**: auto-links `userId`, `tripId`, and `org_id` ObjectIds to their target collections — click `↗` to peek the linked document inline, or right-click to jump straight to it.
- **Visual MongoDB aggregation**: build `$match`, `$group`, `$sort`, `$project`, and `$lookup` collection joins with structured controls and real field/collection dropdowns (toggle `Visual | JSON` anytime).
- **One human filter syntax for both engines**: type `status:Pending amount:>=500 has:phone` with live field and sample-value autocomplete — compiles to parameterized SQL on Postgres and BSON `$match` on MongoDB.
- **Inline redline edits & safe prod guards**: double-click any cell to stage edits (`old` → `new`), commit with `⌘S`, lock production connections read-only, and confirm destructive queries before execution.
- **Native Rust desktop + web**: ships as a blazingly fast macOS (`.dmg`) and Windows (`.exe`) desktop app powered by **Rust + Tauri v2** (native `tokio-postgres` & `mongodb` drivers, zero Electron bloat), or runs as a single-port Node/Docker web server.

## Download

- **Website & interactive preview**: [strata.offspace.studio](https://strata.offspace.studio)
- **macOS & Windows installers**: [GitHub Releases](https://github.com/devayu/strata/releases/latest)

> **macOS first-launch note:** Early desktop releases are unsigned while Apple notarization is in progress. After dragging `Strata.app` to Applications, clear the quarantine attribute once:
> ```bash
> xattr -dr com.apple.quarantine /Applications/Strata.app
> ```

## Local Development

```bash
# Start seeded local Postgres 16 (:5439) and MongoDB 7 (:27019)
bun run db:up

# Run Hono API (:3456) + React workbench (:5173)
bun run dev

# Run the native Rust + Tauri desktop app (requires Rust toolchain)
bun run build:web
bun --filter @strata/desktop dev

# Package native desktop installers locally
bun --filter @strata/desktop package:mac
bun --filter @strata/desktop package:win
```

## Verification

```bash
bun run build       # Build shared, server, web, and landing
bun run typecheck   # Strict TypeScript check across all 5 packages
bun test            # Run unit test suites
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the monorepo structure and REST API contract.

---

Part of [Offspace Studio](https://www.offspace.studio) (`hush` · `beacon` · `logbase` · `strata`). MIT License.
