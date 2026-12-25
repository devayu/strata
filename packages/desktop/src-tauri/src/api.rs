use crate::discovery::discover_local_databases;
use crate::error::{ApiError, ApiResult};
use crate::models::{
    BrowseMongoRequest, BrowsePostgresRequest, ConnectionConfig, CreateConnectionInput,
    CreateSavedQueryInput, DatabaseEngine, EnvironmentTag, MongoDeleteRequest, MongoInsertRequest,
    MongoQueryRequest, MongoUpdateRequest, PostgresDeleteRequest, PostgresInsertRequest,
    PostgresUpdateRequest, QueryHistoryEntry, SqlQueryRequest, TestConnectionBody,
    UpdateConnectionInput,
};
use crate::mongo::{
    analyze_mongo_schema, browse_mongo_collection, delete_mongo_documents, execute_mongo_query,
    get_mongo_indexes, insert_mongo_document, list_mongo_collections, list_mongo_databases,
    test_mongo_connection, update_mongo_document,
};
use crate::pools::PoolManager;
use crate::postgres::{
    browse_postgres_table, delete_postgres_rows, execute_postgres_query, get_postgres_table_detail,
    insert_postgres_row, list_postgres_databases, list_postgres_schemas, test_postgres_connection,
    update_postgres_row,
};
use crate::store::{default_port_for_engine, to_safe_connection, LocalStore};
use crate::uri::parse_connection_uri;
use axum::{
    extract::{Path, Query, Request, State},
    http::{HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::Response,
    routing::{delete, get, patch, post},
    Json, Router,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Instant;
use tower_http::cors::{Any, CorsLayer};
use uuid::Uuid;

pub const SERVER_VERSION: &str = "0.2.0";

pub struct AppState {
    pub store: LocalStore,
    pub pools: PoolManager,
    pub auth_token: String,
}

impl AppState {
    fn require_connection(
        &self,
        id: &str,
        expected: Option<DatabaseEngine>,
    ) -> ApiResult<ConnectionConfig> {
        let conn = self.store.get_connection(id).ok_or_else(|| {
            ApiError::not_found(
                "CONNECTION_NOT_FOUND",
                format!("Connection \"{}\" not found", id),
            )
        })?;
        if let Some(eng) = expected {
            if conn.engine != eng {
                return Err(ApiError::bad_request(
                    "ENGINE_MISMATCH",
                    format!(
                        "Connection \"{}\" is {}, expected {}",
                        conn.name, conn.engine, eng
                    ),
                ));
            }
        }
        Ok(conn)
    }
}

fn timing_safe_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

async fn auth_middleware(
    State(state): State<Arc<AppState>>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    if req.method() == Method::OPTIONS {
        return Ok(next.run(req).await);
    }
    if req.method() == Method::GET && req.uri().path() == "/api/health" {
        return Ok(next.run(req).await);
    }
    if !state.auth_token.is_empty() {
        let provided = req
            .headers()
            .get("x-strata-token")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if provided.is_empty() || !timing_safe_eq(&state.auth_token, provided) {
            return Err(ApiError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Missing or invalid X-Strata-Token header",
            ));
        }
    }
    Ok(next.run(req).await)
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            axum::http::header::CONTENT_TYPE,
            axum::http::header::AUTHORIZATION,
            axum::http::header::ACCEPT,
            axum::http::HeaderName::from_static("x-strata-token"),
        ])
        .max_age(std::time::Duration::from_secs(600));

    Router::new()
        .route("/api/health", get(health))
        .route("/api/discover", get(discover))
        .route("/api/connections", get(list_connections).post(create_connection))
        .route("/api/connections/test", post(test_connection_inline))
        .route(
            "/api/connections/{id}",
            patch(update_connection).delete(delete_connection),
        )
        .route("/api/connections/{id}/test", post(test_connection_by_id))
        .route("/api/db/{connection_id}/databases", get(list_databases))
        .route(
            "/api/db/{connection_id}/postgres/schemas",
            get(pg_list_schemas),
        )
        .route(
            "/api/db/{connection_id}/postgres/table-detail",
            get(pg_table_detail),
        )
        .route("/api/db/{connection_id}/postgres/browse", post(pg_browse))
        .route("/api/db/{connection_id}/postgres/insert", post(pg_insert))
        .route("/api/db/{connection_id}/postgres/update", post(pg_update))
        .route("/api/db/{connection_id}/postgres/delete", post(pg_delete))
        .route("/api/db/{connection_id}/postgres/query", post(pg_query))
        .route(
            "/api/db/{connection_id}/mongo/collections",
            get(mongo_collections),
        )
        .route("/api/db/{connection_id}/mongo/indexes", get(mongo_indexes))
        .route("/api/db/{connection_id}/mongo/schema", get(mongo_schema))
        .route("/api/db/{connection_id}/mongo/browse", post(mongo_browse))
        .route("/api/db/{connection_id}/mongo/insert", post(mongo_insert))
        .route("/api/db/{connection_id}/mongo/update", post(mongo_update))
        .route("/api/db/{connection_id}/mongo/delete", post(mongo_delete))
        .route("/api/db/{connection_id}/mongo/query", post(mongo_query))
        .route("/api/history", get(list_history).delete(clear_history))
        .route(
            "/api/saved-queries",
            get(list_saved_queries).post(create_saved_query),
        )
        .route("/api/saved-queries/{id}", delete(delete_saved_query))
        .fallback(not_found_handler)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth_middleware,
        ))
        .layer(cors)
        .with_state(state)
}

async fn not_found_handler(req: Request) -> ApiError {
    ApiError::not_found(
        "NOT_FOUND",
        format!("API route not found: {} {}", req.method(), req.uri().path()),
    )
}

async fn health() -> Json<Value> {
    Json(json!({
        "ok": true,
        "version": SERVER_VERSION,
        "mode": "desktop",
        "runtime": "rust",
        "timestamp": Utc::now().to_rfc3339(),
    }))
}

async fn discover() -> Json<Value> {
    let instances = discover_local_databases().await;
    Json(json!({ "instances": instances }))
}

async fn list_connections(State(state): State<Arc<AppState>>) -> Json<Value> {
    let conns: Vec<_> = state
        .store
        .list_connections()
        .iter()
        .map(to_safe_connection)
        .collect();
    Json(json!({ "connections": conns }))
}

async fn create_connection(
    State(state): State<Arc<AppState>>,
    Json(input): Json<CreateConnectionInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let created = state.store.create_connection(input)?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "connection": to_safe_connection(&created) })),
    ))
}

async fn update_connection(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(input): Json<UpdateConnectionInput>,
) -> ApiResult<Json<Value>> {
    let Some(updated) = state.store.update_connection(&id, input)? else {
        return Err(ApiError::not_found(
            "CONNECTION_NOT_FOUND",
            format!("Connection \"{}\" not found", id),
        ));
    };
    state.pools.invalidate_connection(&id).await;
    Ok(Json(json!({ "connection": to_safe_connection(&updated) })))
}

async fn delete_connection(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    if !state.store.delete_connection(&id)? {
        return Err(ApiError::not_found(
            "CONNECTION_NOT_FOUND",
            format!("Connection \"{}\" not found", id),
        ));
    }
    state.pools.invalidate_connection(&id).await;
    Ok(Json(json!({ "ok": true })))
}

fn build_test_config(
    body: TestConnectionBody,
    existing: Option<ConnectionConfig>,
) -> ApiResult<ConnectionConfig> {
    let engine = body
        .engine
        .or_else(|| existing.as_ref().map(|e| e.engine))
        .unwrap_or(DatabaseEngine::Postgres);

    let uri = match body.uri {
        Some(u) => {
            let t = u.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        }
        None => existing.as_ref().and_then(|e| e.uri.clone()),
    };

    let parsed = if let Some(ref u) = uri {
        let p = parse_connection_uri(u).map_err(|e| ApiError::bad_request("INVALID_URI", e))?;
        if p.engine != engine {
            return Err(ApiError::bad_request(
                "ENGINE_MISMATCH",
                format!(
                    "URI protocol is for {}, but connection engine is {}",
                    p.engine, engine
                ),
            ));
        }
        Some(p)
    } else {
        None
    };

    let now = Utc::now().to_rfc3339();
    Ok(ConnectionConfig {
        id: existing
            .as_ref()
            .map(|e| e.id.clone())
            .unwrap_or_else(|| "ephemeral-test".to_string()),
        name: body
            .name
            .filter(|s| !s.is_empty())
            .or_else(|| existing.as_ref().map(|e| e.name.clone()))
            .unwrap_or_else(|| "Test Connection".to_string()),
        engine,
        environment: body
            .environment
            .or_else(|| existing.as_ref().map(|e| e.environment))
            .unwrap_or(EnvironmentTag::Local),
        color: body
            .color
            .or_else(|| existing.as_ref().map(|e| e.color.clone()))
            .unwrap_or_else(|| "#3b82f6".to_string()),
        read_only: body
            .read_only
            .or_else(|| existing.as_ref().map(|e| e.read_only))
            .unwrap_or(false),
        uri,
        host: body
            .host
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| parsed.as_ref().map(|p| p.host.clone()))
            .or_else(|| existing.as_ref().map(|e| e.host.clone()))
            .unwrap_or_else(|| "localhost".to_string()),
        port: body
            .port
            .or_else(|| parsed.as_ref().map(|p| p.port))
            .or_else(|| existing.as_ref().map(|e| e.port))
            .unwrap_or_else(|| default_port_for_engine(engine)),
        database: match body.database {
            Some(d) => {
                let t = d.trim().to_string();
                if t.is_empty() { None } else { Some(t) }
            }
            None => parsed
                .as_ref()
                .and_then(|p| p.database.clone())
                .or_else(|| existing.as_ref().and_then(|e| e.database.clone())),
        },
        username: match body.username {
            Some(u) => if u.is_empty() { None } else { Some(u) },
            None => parsed
                .as_ref()
                .and_then(|p| p.username.clone())
                .or_else(|| existing.as_ref().and_then(|e| e.username.clone())),
        },
        password: match body.password {
            Some(p) => if p.is_empty() { None } else { Some(p) },
            None => parsed
                .as_ref()
                .and_then(|p| p.password.clone())
                .or_else(|| existing.as_ref().and_then(|e| e.password.clone())),
        },
        auth_source: match body.auth_source {
            Some(a) => {
                let t = a.trim().to_string();
                if t.is_empty() { None } else { Some(t) }
            }
            None => parsed
                .as_ref()
                .and_then(|p| p.auth_source.clone())
                .or_else(|| existing.as_ref().and_then(|e| e.auth_source.clone())),
        },
        ssl: body
            .ssl
            .or_else(|| parsed.as_ref().map(|p| p.ssl))
            .or_else(|| existing.as_ref().map(|e| e.ssl))
            .unwrap_or(false),
        created_at: existing
            .as_ref()
            .map(|e| e.created_at.clone())
            .unwrap_or_else(|| now.clone()),
        updated_at: existing
            .as_ref()
            .map(|e| e.updated_at.clone())
            .unwrap_or(now),
        last_connected_at: existing.and_then(|e| e.last_connected_at),
    })
}

async fn test_connection_inline(
    State(state): State<Arc<AppState>>,
    Json(body): Json<TestConnectionBody>,
) -> ApiResult<Json<Value>> {
    let conn_id_for_touch = body.connection_id.clone();
    let config = if body.engine.is_some() {
        let existing = match body.connection_id.as_deref() {
            Some(id) => Some(state.require_connection(id, None)?),
            None => None,
        };
        build_test_config(body, existing)?
    } else if let Some(ref id) = body.connection_id {
        state.require_connection(id, None)?
    } else {
        return Err(ApiError::bad_request(
            "VALIDATION_ERROR",
            "Either connectionId or engine is required",
        ));
    };

    let result = match config.engine {
        DatabaseEngine::Postgres => test_postgres_connection(&config).await,
        DatabaseEngine::Mongodb => test_mongo_connection(&config).await,
    };

    if result.ok {
        if let Some(ref cid) = conn_id_for_touch {
            state.store.touch_connection_last_used(cid);
        }
    }

    Ok(Json(serde_json::to_value(result).unwrap()))
}

async fn test_connection_by_id(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&id, None)?;
    let result = match conn.engine {
        DatabaseEngine::Postgres => test_postgres_connection(&conn).await,
        DatabaseEngine::Mongodb => test_mongo_connection(&conn).await,
    };
    if result.ok {
        state.store.touch_connection_last_used(&id);
    }
    Ok(Json(serde_json::to_value(result).unwrap()))
}

async fn list_databases(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, None)?;
    let databases = match conn.engine {
        DatabaseEngine::Postgres => list_postgres_databases(&conn, &state.pools).await?,
        DatabaseEngine::Mongodb => list_mongo_databases(&conn, &state.pools).await?,
    };
    state.store.touch_connection_last_used(&connection_id);
    Ok(Json(json!({ "databases": databases })))
}

#[derive(Deserialize)]
struct DbQueryParam {
    database: Option<String>,
}

async fn pg_list_schemas(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Query(q): Query<DbQueryParam>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Postgres))?;
    let schemas = list_postgres_schemas(&conn, q.database.as_deref(), &state.pools).await?;
    Ok(Json(json!({ "schemas": schemas })))
}

#[derive(Deserialize)]
struct PgTableDetailQuery {
    database: Option<String>,
    schema: Option<String>,
    table: Option<String>,
}

async fn pg_table_detail(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Query(q): Query<PgTableDetailQuery>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Postgres))?;
    let (Some(schema), Some(table)) = (q.schema, q.table) else {
        return Err(ApiError::bad_request(
            "VALIDATION_ERROR",
            "Query parameters \"schema\" and \"table\" are required",
        ));
    };
    let detail = get_postgres_table_detail(
        &conn,
        q.database.as_deref(),
        &schema,
        &table,
        &state.pools,
    )
    .await?;
    Ok(Json(serde_json::to_value(detail).unwrap()))
}

async fn pg_browse(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<BrowsePostgresRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Postgres))?;
    let res = browse_postgres_table(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn pg_insert(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<PostgresInsertRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Postgres))?;
    let res = insert_postgres_row(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn pg_update(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<PostgresUpdateRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Postgres))?;
    let res = update_postgres_row(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn pg_delete(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<PostgresDeleteRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Postgres))?;
    let res = delete_postgres_rows(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn pg_query(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<SqlQueryRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Postgres))?;
    let started = Instant::now();
    let db = req.database.clone().or_else(|| conn.database.clone());
    let sql = req.sql.clone();

    match execute_postgres_query(&conn, req, &state.pools).await {
        Ok(res) => {
            if !res.requires_confirmation.unwrap_or(false) {
                state.store.add_history_entry(QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: conn.id,
                    connection_name: conn.name,
                    engine: DatabaseEngine::Postgres,
                    database: db,
                    collection: None,
                    query: sql,
                    execution_ms: res.execution_ms,
                    row_count: Some(res.row_count),
                    status: "success".to_string(),
                    error: None,
                    created_at: Utc::now().to_rfc3339(),
                });
            }
            Ok(Json(serde_json::to_value(res).unwrap()))
        }
        Err(err) => {
            if err.code != "READ_ONLY_CONNECTION" {
                state.store.add_history_entry(QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: conn.id,
                    connection_name: conn.name,
                    engine: DatabaseEngine::Postgres,
                    database: db,
                    collection: None,
                    query: sql,
                    execution_ms: started.elapsed().as_millis() as u64,
                    row_count: None,
                    status: "error".to_string(),
                    error: Some(err.message.clone()),
                    created_at: Utc::now().to_rfc3339(),
                });
            }
            Err(err)
        }
    }
}

#[derive(Deserialize)]
struct MongoCollQuery {
    database: Option<String>,
    collection: Option<String>,
    #[serde(rename = "sampleSize")]
    sample_size: Option<usize>,
}

async fn mongo_collections(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Query(q): Query<MongoCollQuery>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let Some(database) = q.database.filter(|s| !s.is_empty()) else {
        return Err(ApiError::bad_request(
            "VALIDATION_ERROR",
            "Query parameter \"database\" is required",
        ));
    };
    let collections = list_mongo_collections(&conn, &database, &state.pools).await?;
    Ok(Json(json!({ "collections": collections })))
}

async fn mongo_indexes(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Query(q): Query<MongoCollQuery>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let (Some(database), Some(collection)) = (q.database, q.collection) else {
        return Err(ApiError::bad_request(
            "VALIDATION_ERROR",
            "Query parameters \"database\" and \"collection\" are required",
        ));
    };
    let indexes = get_mongo_indexes(&conn, &database, &collection, &state.pools).await?;
    Ok(Json(json!({ "indexes": indexes })))
}

async fn mongo_schema(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Query(q): Query<MongoCollQuery>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let (Some(database), Some(collection)) = (q.database, q.collection) else {
        return Err(ApiError::bad_request(
            "VALIDATION_ERROR",
            "Query parameters \"database\" and \"collection\" are required",
        ));
    };
    let analysis = analyze_mongo_schema(
        &conn,
        &database,
        &collection,
        q.sample_size.unwrap_or(100),
        &state.pools,
    )
    .await?;
    Ok(Json(serde_json::to_value(analysis).unwrap()))
}

async fn mongo_browse(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<BrowseMongoRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let res = browse_mongo_collection(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn mongo_insert(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<MongoInsertRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let res = insert_mongo_document(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn mongo_update(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<MongoUpdateRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let res = update_mongo_document(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn mongo_delete(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<MongoDeleteRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let res = delete_mongo_documents(&conn, req, &state.pools).await?;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn mongo_query(
    State(state): State<Arc<AppState>>,
    Path(connection_id): Path<String>,
    Json(req): Json<MongoQueryRequest>,
) -> ApiResult<Json<Value>> {
    let conn = state.require_connection(&connection_id, Some(DatabaseEngine::Mongodb))?;
    let started = Instant::now();
    let db = req.database.clone();
    let coll = req.collection.clone();
    let preview = json!({
        "operation": req.operation,
        "filter": req.filter,
        "pipeline": req.pipeline,
    })
    .to_string();

    match execute_mongo_query(&conn, req, &state.pools).await {
        Ok(res) => {
            if !res.requires_confirmation.unwrap_or(false) {
                state.store.add_history_entry(QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: conn.id,
                    connection_name: conn.name,
                    engine: DatabaseEngine::Mongodb,
                    database: Some(db),
                    collection: Some(coll),
                    query: preview,
                    execution_ms: res.execution_ms,
                    row_count: Some(res.documents.len()),
                    status: "success".to_string(),
                    error: None,
                    created_at: Utc::now().to_rfc3339(),
                });
            }
            Ok(Json(serde_json::to_value(res).unwrap()))
        }
        Err(err) => {
            if err.code != "READ_ONLY_CONNECTION" {
                state.store.add_history_entry(QueryHistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    connection_id: conn.id,
                    connection_name: conn.name,
                    engine: DatabaseEngine::Mongodb,
                    database: Some(db),
                    collection: Some(coll),
                    query: preview,
                    execution_ms: started.elapsed().as_millis() as u64,
                    row_count: None,
                    status: "error".to_string(),
                    error: Some(err.message.clone()),
                    created_at: Utc::now().to_rfc3339(),
                });
            }
            Err(err)
        }
    }
}

#[derive(Deserialize)]
struct HistoryQuery {
    #[serde(rename = "connectionId")]
    connection_id: Option<String>,
    limit: Option<usize>,
}

async fn list_history(
    State(state): State<Arc<AppState>>,
    Query(q): Query<HistoryQuery>,
) -> Json<Value> {
    let history = state
        .store
        .list_history(q.connection_id.as_deref(), q.limit.unwrap_or(50));
    Json(json!({ "history": history }))
}

async fn clear_history(
    State(state): State<Arc<AppState>>,
    Query(q): Query<HistoryQuery>,
) -> ApiResult<Json<Value>> {
    state.store.clear_history(q.connection_id.as_deref())?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct SavedQueryFilter {
    engine: Option<DatabaseEngine>,
}

async fn list_saved_queries(
    State(state): State<Arc<AppState>>,
    Query(q): Query<SavedQueryFilter>,
) -> Json<Value> {
    let queries = state.store.list_saved_queries(q.engine);
    Json(json!({ "queries": queries }))
}

async fn create_saved_query(
    State(state): State<Arc<AppState>>,
    Json(input): Json<CreateSavedQueryInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let query = state.store.create_saved_query(input)?;
    Ok((StatusCode::CREATED, Json(json!({ "query": query }))))
}

async fn delete_saved_query(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    if !state.store.delete_saved_query(&id)? {
        return Err(ApiError::not_found(
            "SAVED_QUERY_NOT_FOUND",
            format!("Saved query \"{}\" not found", id),
        ));
    }
    Ok(Json(json!({ "ok": true })))
}

#[allow(dead_code)]
fn _keep_header_value(_: HeaderValue) {}
