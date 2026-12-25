use crate::error::{ApiError, ApiResult};
use crate::models::{
    BrowsePostgresRequest, BrowsePostgresResponse, ColumnInfo, ConnectionConfig,
    ConnectionTestResult, DatabaseInfo, FilterGroup, FilterRule, ForeignTarget, IndexInfo,
    MutationResult, PostgresDeleteRequest, PostgresInsertRequest, PostgresSchemaInfo,
    PostgresUpdateRequest, SortSpec, SqlQueryRequest, SqlQueryResponse, SqlResultColumn,
    TableInfo, TableSchemaDetail,
};
use crate::pools::{build_pg_config, make_rustls_connector, should_use_pg_tls, PoolManager};
use crate::safety::{analyze_sql_safety, SafetyLevel};
use chrono::{DateTime, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use rust_decimal::Decimal;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::error::Error as StdError;
use std::str::FromStr;
use std::time::Instant;
use tokio_postgres::types::{IsNull, ToSql, Type};
use tokio_postgres::{NoTls, Row, SimpleQueryMessage};
use uuid::Uuid;

pub fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

fn format_sql_preview_literal(val: &Value) -> String {
    match val {
        Value::Null => "NULL".to_string(),
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => format!("'{}'", s.replace('\'', "''")),
        Value::Array(_) | Value::Object(_) => {
            format!("'{}'", val.to_string().replace('\'', "''"))
        }
    }
}

/// Dynamic parameter that adapts any JSON value to the exact PostgreSQL wire type expected by the server.
#[derive(Debug, Clone)]
pub struct DynParam(pub Value);

impl ToSql for DynParam {
    fn to_sql(
        &self,
        ty: &Type,
        out: &mut tokio_postgres::types::private::BytesMut,
    ) -> Result<IsNull, Box<dyn StdError + Sync + Send>> {
        if self.0.is_null() {
            return Ok(IsNull::Yes);
        }

        match *ty {
            Type::BOOL => {
                let b = match &self.0 {
                    Value::Bool(b) => *b,
                    Value::Number(n) => n.as_i64().unwrap_or(0) != 0,
                    Value::String(s) => matches!(
                        s.trim().to_lowercase().as_str(),
                        "true" | "1" | "t" | "yes"
                    ),
                    _ => return Err("Expected boolean value".into()),
                };
                b.to_sql(ty, out)
            }
            Type::INT2 => {
                let v: i16 = match &self.0 {
                    Value::Number(n) => n.as_i64().ok_or("Expected int2")? as i16,
                    Value::String(s) => s.trim().parse::<i16>()?,
                    _ => return Err("Expected int2 value".into()),
                };
                v.to_sql(ty, out)
            }
            Type::INT4 => {
                let v: i32 = match &self.0 {
                    Value::Number(n) => n.as_i64().ok_or("Expected int4")? as i32,
                    Value::String(s) => s.trim().parse::<i32>()?,
                    _ => return Err("Expected int4 value".into()),
                };
                v.to_sql(ty, out)
            }
            Type::INT8 => {
                let v: i64 = match &self.0 {
                    Value::Number(n) => n.as_i64().ok_or("Expected int8")?,
                    Value::String(s) => s.trim().parse::<i64>()?,
                    _ => return Err("Expected int8 value".into()),
                };
                v.to_sql(ty, out)
            }
            Type::FLOAT4 => {
                let v: f32 = match &self.0 {
                    Value::Number(n) => n.as_f64().ok_or("Expected float4")? as f32,
                    Value::String(s) => s.trim().parse::<f32>()?,
                    _ => return Err("Expected float4 value".into()),
                };
                v.to_sql(ty, out)
            }
            Type::FLOAT8 => {
                let v: f64 = match &self.0 {
                    Value::Number(n) => n.as_f64().ok_or("Expected float8")?,
                    Value::String(s) => s.trim().parse::<f64>()?,
                    _ => return Err("Expected float8 value".into()),
                };
                v.to_sql(ty, out)
            }
            Type::NUMERIC => {
                let d = match &self.0 {
                    Value::Number(n) => Decimal::from_str(&n.to_string())?,
                    Value::String(s) => Decimal::from_str(s.trim())?,
                    _ => return Err("Expected numeric value".into()),
                };
                d.to_sql(ty, out)
            }
            Type::UUID => {
                let s = match &self.0 {
                    Value::String(s) => s.trim().to_string(),
                    other => other.to_string(),
                };
                let u = Uuid::parse_str(&s)?;
                u.to_sql(ty, out)
            }
            Type::JSON | Type::JSONB => {
                let v = match &self.0 {
                    Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| self.0.clone()),
                    other => other.clone(),
                };
                v.to_sql(ty, out)
            }
            Type::DATE => {
                let s = self.0.as_str().ok_or("Expected ISO date string")?;
                let d = NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d")
                    .or_else(|_| DateTime::parse_from_rfc3339(s.trim()).map(|dt| dt.date_naive()))?;
                d.to_sql(ty, out)
            }
            Type::TIME => {
                let s = self.0.as_str().ok_or("Expected time string")?;
                let t = NaiveTime::parse_from_str(s.trim(), "%H:%M:%S%.f")
                    .or_else(|_| NaiveTime::parse_from_str(s.trim(), "%H:%M"))?;
                t.to_sql(ty, out)
            }
            Type::TIMESTAMP => {
                let s = self.0.as_str().ok_or("Expected timestamp string")?;
                let dt = DateTime::parse_from_rfc3339(s.trim())
                    .map(|d| d.naive_utc())
                    .or_else(|_| NaiveDateTime::parse_from_str(s.trim(), "%Y-%m-%d %H:%M:%S%.f"))
                    .or_else(|_| NaiveDateTime::parse_from_str(s.trim(), "%Y-%m-%dT%H:%M:%S%.f"))?;
                dt.to_sql(ty, out)
            }
            Type::TIMESTAMPTZ => {
                let s = self.0.as_str().ok_or("Expected timestamptz string")?;
                let dt: DateTime<Utc> = DateTime::parse_from_rfc3339(s.trim())
                    .map(|d| d.with_timezone(&Utc))
                    .or_else(|_| {
                        NaiveDateTime::parse_from_str(s.trim(), "%Y-%m-%d %H:%M:%S%.f")
                            .map(|n| n.and_utc())
                    })?;
                dt.to_sql(ty, out)
            }
            Type::BYTEA => {
                let s = self.0.as_str().ok_or("Expected hex string for bytea")?;
                let cleaned = s.trim().strip_prefix("\\x").unwrap_or(s.trim());
                let bytes = hex::decode(cleaned)?;
                bytes.to_sql(ty, out)
            }
            _ => {
                let s = match &self.0 {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                // Custom enums / domains / text / varchar all accept UTF-8 text bytes
                out.extend_from_slice(s.as_bytes());
                Ok(IsNull::No)
            }
        }
    }

    fn accepts(_ty: &Type) -> bool {
        true
    }

    tokio_postgres::types::to_sql_checked!();
}

/// Raw UTF-8 fallback wrapper for unknown/enum PG column types.
struct RawPgText(Option<String>);

impl<'a> tokio_postgres::types::FromSql<'a> for RawPgText {
    fn from_sql(
        _ty: &Type,
        raw: &'a [u8],
    ) -> Result<Self, Box<dyn StdError + Sync + Send>> {
        match std::str::from_utf8(raw) {
            Ok(s) => Ok(RawPgText(Some(s.to_string()))),
            Err(_) => Ok(RawPgText(Some(format!("\\x{}", hex::encode(raw))))),
        }
    }

    fn from_sql_null(_ty: &Type) -> Result<Self, Box<dyn StdError + Sync + Send>> {
        Ok(RawPgText(None))
    }

    fn accepts(_ty: &Type) -> bool {
        true
    }
}

fn pg_cell_to_json(row: &Row, idx: usize) -> Value {
    let col_type = row.columns()[idx].type_();

    match *col_type {
        Type::BOOL => match row.try_get::<_, Option<bool>>(idx) {
            Ok(Some(v)) => Value::Bool(v),
            _ => Value::Null,
        },
        Type::INT2 => match row.try_get::<_, Option<i16>>(idx) {
            Ok(Some(v)) => Value::from(v),
            _ => Value::Null,
        },
        Type::INT4 => match row.try_get::<_, Option<i32>>(idx) {
            Ok(Some(v)) => Value::from(v),
            _ => Value::Null,
        },
        Type::INT8 => match row.try_get::<_, Option<i64>>(idx) {
            Ok(Some(v)) => Value::from(v),
            _ => Value::Null,
        },
        Type::OID => match row.try_get::<_, Option<u32>>(idx) {
            Ok(Some(v)) => Value::from(v),
            _ => Value::Null,
        },
        Type::FLOAT4 => match row.try_get::<_, Option<f32>>(idx) {
            Ok(Some(v)) => Value::from(v as f64),
            _ => Value::Null,
        },
        Type::FLOAT8 => match row.try_get::<_, Option<f64>>(idx) {
            Ok(Some(v)) => Value::from(v),
            _ => Value::Null,
        },
        Type::NUMERIC => match row.try_get::<_, Option<Decimal>>(idx) {
            Ok(Some(d)) => {
                // Keep exact string or number matching node-pg behavior
                let s = d.normalize().to_string();
                if let Ok(f) = s.parse::<f64>() {
                    if let Some(num) = serde_json::Number::from_f64(f) {
                        return Value::Number(num);
                    }
                }
                Value::String(s)
            }
            _ => Value::Null,
        },
        Type::TEXT | Type::VARCHAR | Type::BPCHAR | Type::NAME | Type::UNKNOWN => {
            match row.try_get::<_, Option<String>>(idx) {
                Ok(Some(s)) => Value::String(s),
                _ => Value::Null,
            }
        }
        Type::UUID => match row.try_get::<_, Option<Uuid>>(idx) {
            Ok(Some(u)) => Value::String(u.to_string()),
            _ => Value::Null,
        },
        Type::JSON | Type::JSONB => match row.try_get::<_, Option<Value>>(idx) {
            Ok(Some(v)) => v,
            _ => Value::Null,
        },
        Type::DATE => match row.try_get::<_, Option<NaiveDate>>(idx) {
            Ok(Some(d)) => Value::String(d.format("%Y-%m-%d").to_string()),
            _ => Value::Null,
        },
        Type::TIME => match row.try_get::<_, Option<NaiveTime>>(idx) {
            Ok(Some(t)) => Value::String(t.format("%H:%M:%S%.f").to_string()),
            _ => Value::Null,
        },
        Type::TIMESTAMP => match row.try_get::<_, Option<NaiveDateTime>>(idx) {
            Ok(Some(dt)) => Value::String(dt.and_utc().to_rfc3339()),
            _ => Value::Null,
        },
        Type::TIMESTAMPTZ => match row.try_get::<_, Option<DateTime<Utc>>>(idx) {
            Ok(Some(dt)) => Value::String(dt.to_rfc3339()),
            _ => Value::Null,
        },
        Type::BYTEA => match row.try_get::<_, Option<Vec<u8>>>(idx) {
            Ok(Some(bytes)) => Value::String(format!("\\x{}", hex::encode(bytes))),
            _ => Value::Null,
        },
        Type::TEXT_ARRAY | Type::VARCHAR_ARRAY => {
            match row.try_get::<_, Option<Vec<Option<String>>>>(idx) {
                Ok(Some(arr)) => Value::Array(
                    arr.into_iter()
                        .map(|item| item.map(Value::String).unwrap_or(Value::Null))
                        .collect(),
                ),
                _ => Value::Null,
            }
        }
        Type::INT4_ARRAY => match row.try_get::<_, Option<Vec<Option<i32>>>>(idx) {
            Ok(Some(arr)) => Value::Array(
                arr.into_iter()
                    .map(|item| item.map(Value::from).unwrap_or(Value::Null))
                    .collect(),
            ),
            _ => Value::Null,
        },
        Type::INT8_ARRAY => match row.try_get::<_, Option<Vec<Option<i64>>>>(idx) {
            Ok(Some(arr)) => Value::Array(
                arr.into_iter()
                    .map(|item| item.map(Value::from).unwrap_or(Value::Null))
                    .collect(),
            ),
            _ => Value::Null,
        },
        Type::FLOAT8_ARRAY => match row.try_get::<_, Option<Vec<Option<f64>>>>(idx) {
            Ok(Some(arr)) => Value::Array(
                arr.into_iter()
                    .map(|item| item.map(Value::from).unwrap_or(Value::Null))
                    .collect(),
            ),
            _ => Value::Null,
        },
        Type::BOOL_ARRAY => match row.try_get::<_, Option<Vec<Option<bool>>>>(idx) {
            Ok(Some(arr)) => Value::Array(
                arr.into_iter()
                    .map(|item| item.map(Value::Bool).unwrap_or(Value::Null))
                    .collect(),
            ),
            _ => Value::Null,
        },
        Type::UUID_ARRAY => match row.try_get::<_, Option<Vec<Option<Uuid>>>>(idx) {
            Ok(Some(arr)) => Value::Array(
                arr.into_iter()
                    .map(|item| item.map(|u| Value::String(u.to_string())).unwrap_or(Value::Null))
                    .collect(),
            ),
            _ => Value::Null,
        },
        _ => match row.try_get::<_, RawPgText>(idx) {
            Ok(RawPgText(Some(s))) => Value::String(s),
            _ => Value::Null,
        },
    }
}

fn pg_row_to_map(row: &Row) -> Map<String, Value> {
    let mut map = Map::new();
    for (idx, col) in row.columns().iter().enumerate() {
        map.insert(col.name().to_string(), pg_cell_to_json(row, idx));
    }
    map
}

fn pg_type_name(ty: &Type) -> String {
    ty.name().to_string()
}

fn format_pg_error(err: &tokio_postgres::Error) -> String {
    if let Some(db_err) = err.as_db_error() {
        let mut msg = db_err.message().to_string();
        if let Some(detail) = db_err.detail() {
            if !detail.is_empty() {
                msg.push_str(&format!(" — {}", detail));
            }
        }
        return msg;
    }
    err.to_string()
}

pub async fn test_postgres_connection(config: &ConnectionConfig) -> ConnectionTestResult {
    let started = Instant::now();
    let pg_cfg = build_pg_config(config, None);

    let result: Result<String, String> = if should_use_pg_tls(config) {
        let tls = make_rustls_connector();
        match pg_cfg.connect(tls).await {
            Ok((client, connection)) => {
                tokio::spawn(async move {
                    let _ = connection.await;
                });
                match client.query_one("SELECT version() AS version", &[]).await {
                    Ok(row) => Ok(row.get::<_, String>(0)),
                    Err(e) => Err(format_pg_error(&e)),
                }
            }
            Err(e) => Err(format_pg_error(&e)),
        }
    } else {
        match pg_cfg.connect(NoTls).await {
            Ok((client, connection)) => {
                tokio::spawn(async move {
                    let _ = connection.await;
                });
                match client.query_one("SELECT version() AS version", &[]).await {
                    Ok(row) => Ok(row.get::<_, String>(0)),
                    Err(e) => Err(format_pg_error(&e)),
                }
            }
            Err(e) => Err(format_pg_error(&e)),
        }
    };

    let latency_ms = started.elapsed().as_millis() as u64;
    match result {
        Ok(version) => ConnectionTestResult {
            ok: true,
            latency_ms,
            server_version: Some(version),
            error: None,
        },
        Err(err) => ConnectionTestResult {
            ok: false,
            latency_ms,
            server_version: None,
            error: Some(err),
        },
    }
}

pub async fn list_postgres_databases(
    config: &ConnectionConfig,
    pools: &PoolManager,
) -> ApiResult<Vec<DatabaseInfo>> {
    let pool = pools.get_pg_pool(config, None).await?;
    let client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let rows = client
        .query(
            "SELECT
              datname AS name,
              CASE
                WHEN has_database_privilege(datname, 'CONNECT') THEN pg_database_size(datname)::bigint
                ELSE NULL
              END AS size_bytes
            FROM pg_database
            WHERE datistemplate = false
            ORDER BY datname ASC",
            &[],
        )
        .await
        .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    Ok(rows
        .into_iter()
        .map(|row| {
            let name: String = row.get("name");
            let size: Option<i64> = row.get("size_bytes");
            DatabaseInfo {
                name,
                size_bytes: size.and_then(|s| u64::try_from(s).ok()),
                table_count: None,
                collection_count: None,
            }
        })
        .collect())
}

pub async fn list_postgres_schemas(
    config: &ConnectionConfig,
    database: Option<&str>,
    pools: &PoolManager,
) -> ApiResult<Vec<PostgresSchemaInfo>> {
    let pool = pools.get_pg_pool(config, database).await?;
    let client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let (schemas_res, tables_res) = tokio::try_join!(
        client.query(
            "SELECT schema_name
             FROM information_schema.schemata
             WHERE schema_name NOT IN ('pg_catalog', 'information_schema')
               AND schema_name NOT LIKE 'pg_toast%'
               AND schema_name NOT LIKE 'pg_temp_%'
             ORDER BY (schema_name = 'public') DESC, schema_name ASC",
            &[],
        ),
        client.query(
            "SELECT
               n.nspname AS schema,
               c.relname AS name,
               c.relkind::text AS relkind,
               GREATEST(c.reltuples::bigint, 0) AS estimated_rows,
               CASE
                 WHEN c.relkind IN ('r', 'p', 'm') THEN pg_total_relation_size(c.oid)::bigint
                 ELSE NULL
               END AS size_bytes
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
               AND n.nspname NOT IN ('pg_catalog', 'information_schema')
               AND n.nspname NOT LIKE 'pg_toast%'
               AND n.nspname NOT LIKE 'pg_temp_%'
             ORDER BY n.nspname ASC, c.relname ASC",
            &[],
        )
    )
    .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    let mut schema_order: Vec<String> = Vec::new();
    let mut schema_map: HashMap<String, Vec<TableInfo>> = HashMap::new();

    for row in schemas_res {
        let name: String = row.get("schema_name");
        if !schema_map.contains_key(&name) {
            schema_order.push(name.clone());
            schema_map.insert(name, Vec::new());
        }
    }

    for row in tables_res {
        let schema: String = row.get("schema");
        let name: String = row.get("name");
        let relkind: String = row.get("relkind");
        let estimated_rows: Option<i64> = row.get("estimated_rows");
        let size_bytes: Option<i64> = row.get("size_bytes");

        let table_type = match relkind.as_str() {
            "v" => "view",
            "m" => "materialized_view",
            _ => "table",
        }
        .to_string();

        if !schema_map.contains_key(&schema) {
            schema_order.push(schema.clone());
            schema_map.insert(schema.clone(), Vec::new());
        }
        schema_map.get_mut(&schema).unwrap().push(TableInfo {
            schema,
            name,
            table_type,
            estimated_rows,
            size_bytes,
        });
    }

    Ok(schema_order
        .into_iter()
        .map(|name| {
            let tables = schema_map.remove(&name).unwrap_or_default();
            PostgresSchemaInfo { name, tables }
        })
        .collect())
}

fn build_create_table_ddl(
    schema: &str,
    table: &str,
    columns: &[ColumnInfo],
    primary_key: &[String],
    indexes: &[IndexInfo],
) -> String {
    let mut lines = Vec::new();
    for col in columns {
        let mut parts = vec![format!("  {} {}", quote_ident(&col.name), col.data_type)];
        if !col.nullable {
            parts.push("NOT NULL".to_string());
        }
        if let Some(ref def) = col.default_value {
            parts.push(format!("DEFAULT {}", def));
        }
        lines.push(parts.join(" "));
    }

    if !primary_key.is_empty() {
        let pk_cols: Vec<String> = primary_key.iter().map(|pk| quote_ident(pk)).collect();
        lines.push(format!("  PRIMARY KEY ({})", pk_cols.join(", ")));
    }

    for col in columns {
        if col.is_foreign_key {
            if let Some(ref ft) = col.foreign_target {
                lines.push(format!(
                    "  FOREIGN KEY ({}) REFERENCES {}.{} ({})",
                    quote_ident(&col.name),
                    quote_ident(&ft.schema),
                    quote_ident(&ft.table),
                    quote_ident(&ft.column)
                ));
            }
        }
    }

    let create = format!(
        "CREATE TABLE {}.{} (\n{}\n);",
        quote_ident(schema),
        quote_ident(table),
        lines.join(",\n")
    );
    let extra_idx: Vec<String> = indexes
        .iter()
        .filter(|i| !i.primary && !i.definition.is_empty())
        .map(|i| format!("{};", i.definition))
        .collect();

    if extra_idx.is_empty() {
        create
    } else {
        format!("{}\n\n{}", create, extra_idx.join("\n"))
    }
}

pub async fn get_postgres_table_detail(
    config: &ConnectionConfig,
    database: Option<&str>,
    schema: &str,
    table: &str,
    pools: &PoolManager,
) -> ApiResult<TableSchemaDetail> {
    let pool = pools.get_pg_pool(config, database).await?;
    let client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let params: &[&(dyn ToSql + Sync)] = &[&schema, &table];
    let (cols_res, pk_res, fk_res, idx_res, stats_res) = tokio::try_join!(
        client.query(
            "SELECT
               column_name,
               data_type,
               udt_name,
               is_nullable,
               column_default,
               ordinal_position::int4,
               character_maximum_length::int4,
               numeric_precision::int4,
               numeric_scale::int4
             FROM information_schema.columns
             WHERE table_schema = $1 AND table_name = $2
             ORDER BY ordinal_position ASC",
            params,
        ),
        client.query(
            "SELECT a.attname AS column_name
             FROM pg_index i
             JOIN pg_class c ON c.oid = i.indrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
             WHERE i.indisprimary
               AND n.nspname = $1
               AND c.relname = $2
             ORDER BY k.ord ASC",
            params,
        ),
        client.query(
            "SELECT
               a.attname AS column_name,
               fn.nspname AS target_schema,
               fc.relname AS target_table,
               fa.attname AS target_column
             FROM pg_constraint con
             JOIN pg_class c ON c.oid = con.conrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             JOIN pg_class fc ON fc.oid = con.confrelid
             JOIN pg_namespace fn ON fn.oid = fc.relnamespace
             JOIN LATERAL unnest(con.conkey, con.confkey) AS cols(src_attnum, dst_attnum) ON true
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = cols.src_attnum
             JOIN pg_attribute fa ON fa.attrelid = fc.oid AND fa.attnum = cols.dst_attnum
             WHERE con.contype = 'f'
               AND n.nspname = $1
               AND c.relname = $2",
            params,
        ),
        client.query(
            "SELECT
               i.relname AS name,
               ix.indisunique AS is_unique,
               ix.indisprimary AS is_primary,
               pg_get_indexdef(ix.indexrelid) AS definition,
               pg_relation_size(i.oid)::bigint AS size_bytes,
               ARRAY(
                 SELECT a.attname::text
                 FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
                 WHERE k.attnum > 0
                 ORDER BY k.ord
               ) AS columns
             FROM pg_index ix
             JOIN pg_class t ON t.oid = ix.indrelid
             JOIN pg_class i ON i.oid = ix.indexrelid
             JOIN pg_namespace n ON n.oid = t.relnamespace
             WHERE n.nspname = $1 AND t.relname = $2
             ORDER BY ix.indisprimary DESC, i.relname ASC",
            params,
        ),
        client.query(
            "SELECT
               GREATEST(c.reltuples::bigint, 0) AS estimated_rows,
               CASE
                 WHEN c.relkind IN ('r', 'p', 'm') THEN pg_total_relation_size(c.oid)::bigint
                 ELSE NULL
               END AS size_bytes
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $1 AND c.relname = $2
             LIMIT 1",
            params,
        )
    )
    .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    if cols_res.is_empty() && stats_res.is_empty() {
        return Err(ApiError::not_found(
            "TABLE_NOT_FOUND",
            format!("Table \"{}\".\"{}\" was not found", schema, table),
        ));
    }

    let pk_list: Vec<String> = pk_res.into_iter().map(|r| r.get("column_name")).collect();
    let pk_set: HashSet<&str> = pk_list.iter().map(|s| s.as_str()).collect();

    let mut fk_map: HashMap<String, ForeignTarget> = HashMap::new();
    for r in fk_res {
        let col_name: String = r.get("column_name");
        fk_map.insert(
            col_name,
            ForeignTarget {
                schema: r.get("target_schema"),
                table: r.get("target_table"),
                column: r.get("target_column"),
            },
        );
    }

    let columns: Vec<ColumnInfo> = cols_res
        .into_iter()
        .map(|row| {
            let name: String = row.get("column_name");
            let data_type: String = row.get("data_type");
            let udt_name: String = row.get("udt_name");
            let is_nullable: String = row.get("is_nullable");
            let default_value: Option<String> = row.get("column_default");
            let ordinal_position: i32 = row.get("ordinal_position");
            let char_max: Option<i32> = row.get("character_maximum_length");
            let num_prec: Option<i32> = row.get("numeric_precision");
            let num_scale: Option<i32> = row.get("numeric_scale");

            let display_type = if data_type == "character varying" {
                if let Some(len) = char_max {
                    format!("varchar({})", len)
                } else {
                    data_type
                }
            } else if data_type == "numeric" {
                match (num_prec, num_scale) {
                    (Some(p), Some(s)) if s > 0 => format!("numeric({},{})", p, s),
                    (Some(p), _) => format!("numeric({})", p),
                    _ => data_type,
                }
            } else if data_type == "USER-DEFINED" {
                udt_name.clone()
            } else if data_type == "ARRAY" {
                format!("{}[]", udt_name.trim_start_matches('_'))
            } else {
                data_type
            };

            let foreign_target = fk_map.get(&name).cloned();
            ColumnInfo {
                is_primary_key: pk_set.contains(name.as_str()),
                is_foreign_key: foreign_target.is_some(),
                foreign_target,
                name,
                data_type: display_type,
                udt_name,
                nullable: is_nullable == "YES",
                default_value,
                ordinal_position,
            }
        })
        .collect();

    let indexes: Vec<IndexInfo> = idx_res
        .into_iter()
        .map(|row| IndexInfo {
            name: row.get("name"),
            columns: row.get::<_, Option<Vec<String>>>("columns").unwrap_or_default(),
            unique: row.get("is_unique"),
            primary: row.get("is_primary"),
            definition: row.get("definition"),
            size_bytes: row.get("size_bytes"),
        })
        .collect();

    let (estimated_rows, size_bytes) = if let Some(s) = stats_res.first() {
        (s.get("estimated_rows"), s.get("size_bytes"))
    } else {
        (None, None)
    };

    let ddl = build_create_table_ddl(schema, table, &columns, &pk_list, &indexes);

    Ok(TableSchemaDetail {
        schema: schema.to_string(),
        table: table.to_string(),
        columns,
        indexes,
        primary_key: pk_list,
        estimated_rows,
        size_bytes,
        ddl: Some(ddl),
    })
}

fn coerce_filter_value(rule: &FilterRule, raw: &Value) -> ApiResult<Value> {
    if raw.is_null() {
        return Ok(Value::Null);
    }
    let vt = rule.value_type.as_deref().unwrap_or("auto");
    match vt {
        "string" => Ok(Value::String(match raw {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })),
        "number" => {
            let n = match raw {
                Value::Number(n) => n.as_f64(),
                Value::String(s) => s.trim().parse::<f64>().ok(),
                _ => None,
            }
            .ok_or_else(|| {
                ApiError::bad_request(
                    "INVALID_FILTER_VALUE",
                    format!("Expected a number for \"{}\"", rule.field),
                )
            })?;
            serde_json::Number::from_f64(n)
                .map(Value::Number)
                .ok_or_else(|| {
                    ApiError::bad_request(
                        "INVALID_FILTER_VALUE",
                        format!("Invalid number for \"{}\"", rule.field),
                    )
                })
        }
        "boolean" => {
            let b = match raw {
                Value::Bool(b) => Some(*b),
                Value::String(s) => match s.trim().to_lowercase().as_str() {
                    "true" | "1" | "t" | "yes" => Some(true),
                    "false" | "0" | "f" | "no" => Some(false),
                    _ => None,
                },
                _ => None,
            }
            .ok_or_else(|| {
                ApiError::bad_request(
                    "INVALID_FILTER_VALUE",
                    format!("Expected a boolean for \"{}\"", rule.field),
                )
            })?;
            Ok(Value::Bool(b))
        }
        "json" => match raw {
            Value::String(s) => serde_json::from_str(s).map_err(|_| {
                ApiError::bad_request(
                    "INVALID_FILTER_VALUE",
                    format!("Expected valid JSON for \"{}\"", rule.field),
                )
            }),
            other => Ok(other.clone()),
        },
        "date" => Ok(Value::String(match raw {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })),
        _ => Ok(raw.clone()),
    }
}

fn parse_list_value(rule: &FilterRule) -> ApiResult<Vec<Value>> {
    let Some(ref raw) = rule.value else {
        return Ok(Vec::new());
    };
    match raw {
        Value::Null => Ok(Vec::new()),
        Value::Array(items) => items.iter().map(|i| coerce_filter_value(rule, i)).collect(),
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(Vec::new());
            }
            if trimmed.starts_with('[') {
                if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(trimmed) {
                    return arr.iter().map(|i| coerce_filter_value(rule, i)).collect();
                }
            }
            trimmed
                .split(',')
                .map(|p| p.trim())
                .filter(|p| !p.is_empty())
                .map(|p| coerce_filter_value(rule, &Value::String(p.to_string())))
                .collect()
        }
        other => Ok(vec![coerce_filter_value(rule, other)?]),
    }
}

struct CompiledBrowse {
    count_sql: String,
    select_sql: String,
    count_params: Vec<DynParam>,
    select_params: Vec<DynParam>,
    generated_sql: String,
}

fn compile_browse_query(
    schema: &str,
    table: &str,
    columns: &[ColumnInfo],
    filters: Option<&FilterGroup>,
    search: Option<&str>,
    sort: Option<&[SortSpec]>,
    page: u64,
    page_size: u64,
) -> ApiResult<CompiledBrowse> {
    let valid_cols: HashSet<&str> = columns.iter().map(|c| c.name.as_str()).collect();
    let assert_col = |field: &str| -> ApiResult<String> {
        if !valid_cols.contains(field) {
            return Err(ApiError::bad_request(
                "INVALID_COLUMN",
                format!(
                    "Unknown column \"{}\" on table \"{}\".\"{}\"",
                    field, schema, table
                ),
            ));
        }
        Ok(quote_ident(field))
    };

    let mut bound: Vec<DynParam> = Vec::new();
    let mut add_param = |val: Value| -> (String, String) {
        let preview = format_sql_preview_literal(&val);
        bound.push(DynParam(val));
        (format!("${}", bound.len()), preview)
    };

    let mut where_segments: Vec<(String, String)> = Vec::new();

    if let Some(fg) = filters {
        if !fg.rules.is_empty() {
            let mut rule_segments: Vec<(String, String)> = Vec::new();
            for rule in &fg.rules {
                let col = assert_col(&rule.field)?;
                let raw_val = rule.value.clone().unwrap_or(Value::Null);

                match rule.operator.as_str() {
                    "eq" => {
                        let v = coerce_filter_value(rule, &raw_val)?;
                        if v.is_null() {
                            rule_segments.push((format!("{} IS NULL", col), format!("{} IS NULL", col)));
                        } else {
                            let (ph, pv) = add_param(v);
                            rule_segments.push((format!("{} = {}", col, ph), format!("{} = {}", col, pv)));
                        }
                    }
                    "neq" => {
                        let v = coerce_filter_value(rule, &raw_val)?;
                        if v.is_null() {
                            rule_segments.push((
                                format!("{} IS NOT NULL", col),
                                format!("{} IS NOT NULL", col),
                            ));
                        } else {
                            let (ph, pv) = add_param(v);
                            rule_segments.push((format!("{} <> {}", col, ph), format!("{} <> {}", col, pv)));
                        }
                    }
                    "gt" => {
                        let (ph, pv) = add_param(coerce_filter_value(rule, &raw_val)?);
                        rule_segments.push((format!("{} > {}", col, ph), format!("{} > {}", col, pv)));
                    }
                    "gte" => {
                        let (ph, pv) = add_param(coerce_filter_value(rule, &raw_val)?);
                        rule_segments.push((format!("{} >= {}", col, ph), format!("{} >= {}", col, pv)));
                    }
                    "lt" => {
                        let (ph, pv) = add_param(coerce_filter_value(rule, &raw_val)?);
                        rule_segments.push((format!("{} < {}", col, ph), format!("{} < {}", col, pv)));
                    }
                    "lte" => {
                        let (ph, pv) = add_param(coerce_filter_value(rule, &raw_val)?);
                        rule_segments.push((format!("{} <= {}", col, ph), format!("{} <= {}", col, pv)));
                    }
                    "contains" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        let (ph, pv) = add_param(Value::String(format!("%{}%", s)));
                        rule_segments.push((
                            format!("{}::text ILIKE {}", col, ph),
                            format!("{}::text ILIKE {}", col, pv),
                        ));
                    }
                    "startsWith" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        let (ph, pv) = add_param(Value::String(format!("{}%", s)));
                        rule_segments.push((
                            format!("{}::text ILIKE {}", col, ph),
                            format!("{}::text ILIKE {}", col, pv),
                        ));
                    }
                    "endsWith" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        let (ph, pv) = add_param(Value::String(format!("%{}", s)));
                        rule_segments.push((
                            format!("{}::text ILIKE {}", col, ph),
                            format!("{}::text ILIKE {}", col, pv),
                        ));
                    }
                    "in" => {
                        let list = parse_list_value(rule)?;
                        if list.is_empty() {
                            rule_segments.push(("FALSE".to_string(), "FALSE".to_string()));
                        } else {
                            let pairs: Vec<(String, String)> =
                                list.into_iter().map(&mut add_param).collect();
                            let phs: Vec<&str> = pairs.iter().map(|(a, _)| a.as_str()).collect();
                            let pvs: Vec<&str> = pairs.iter().map(|(_, b)| b.as_str()).collect();
                            rule_segments.push((
                                format!("{} IN ({})", col, phs.join(", ")),
                                format!("{} IN ({})", col, pvs.join(", ")),
                            ));
                        }
                    }
                    "notIn" => {
                        let list = parse_list_value(rule)?;
                        if list.is_empty() {
                            rule_segments.push(("TRUE".to_string(), "TRUE".to_string()));
                        } else {
                            let pairs: Vec<(String, String)> =
                                list.into_iter().map(&mut add_param).collect();
                            let phs: Vec<&str> = pairs.iter().map(|(a, _)| a.as_str()).collect();
                            let pvs: Vec<&str> = pairs.iter().map(|(_, b)| b.as_str()).collect();
                            rule_segments.push((
                                format!("{} NOT IN ({})", col, phs.join(", ")),
                                format!("{} NOT IN ({})", col, pvs.join(", ")),
                            ));
                        }
                    }
                    "isNull" => {
                        rule_segments.push((format!("{} IS NULL", col), format!("{} IS NULL", col)));
                    }
                    "isNotNull" | "exists" => {
                        rule_segments.push((
                            format!("{} IS NOT NULL", col),
                            format!("{} IS NOT NULL", col),
                        ));
                    }
                    "regex" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        let (ph, pv) = add_param(Value::String(s));
                        rule_segments.push((
                            format!("{}::text ~* {}", col, ph),
                            format!("{}::text ~* {}", col, pv),
                        ));
                    }
                    _ => {}
                }
            }

            if !rule_segments.is_empty() {
                let joiner = if fg.combinator == "or" { " OR " } else { " AND " };
                let p_expr: String = rule_segments
                    .iter()
                    .map(|(a, _)| a.as_str())
                    .collect::<Vec<_>>()
                    .join(joiner);
                let v_expr: String = rule_segments
                    .iter()
                    .map(|(_, b)| b.as_str())
                    .collect::<Vec<_>>()
                    .join(joiner);
                if rule_segments.len() > 1 {
                    where_segments.push((format!("({})", p_expr), format!("({})", v_expr)));
                } else {
                    where_segments.push((p_expr, v_expr));
                }
            }
        }
    }

    if let Some(s) = search.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        if !columns.is_empty() {
            let searchable: Vec<&ColumnInfo> =
                columns.iter().filter(|c| c.udt_name != "bytea").collect();
            let cols_to_use: Vec<&ColumnInfo> = if searchable.is_empty() {
                columns.iter().collect()
            } else {
                searchable
            };
            let (ph, pv) = add_param(Value::String(format!("%{}%", s)));
            let p_search = cols_to_use
                .iter()
                .map(|c| format!("{}::text ILIKE {}", quote_ident(&c.name), ph))
                .collect::<Vec<_>>()
                .join(" OR ");
            let v_search = cols_to_use
                .iter()
                .map(|c| format!("{}::text ILIKE {}", quote_ident(&c.name), pv))
                .collect::<Vec<_>>()
                .join(" OR ");
            where_segments.push((format!("({})", p_search), format!("({})", v_search)));
        }
    }

    let where_clause = if where_segments.is_empty() {
        String::new()
    } else {
        format!(
            "WHERE {}",
            where_segments
                .iter()
                .map(|(a, _)| a.as_str())
                .collect::<Vec<_>>()
                .join(" AND ")
        )
    };
    let preview_where = if where_segments.is_empty() {
        String::new()
    } else {
        format!(
            "WHERE {}",
            where_segments
                .iter()
                .map(|(_, b)| b.as_str())
                .collect::<Vec<_>>()
                .join(" AND ")
        )
    };

    let mut sort_parts = Vec::new();
    if let Some(specs) = sort {
        for s in specs {
            let col = assert_col(&s.field)?;
            let dir = if s.direction.eq_ignore_ascii_case("desc") {
                "DESC"
            } else {
                "ASC"
            };
            sort_parts.push(format!("{} {}", col, dir));
        }
    }
    let order_by = if sort_parts.is_empty() {
        String::new()
    } else {
        format!("ORDER BY {}", sort_parts.join(", "))
    };

    let qualified = format!("{}.{}", quote_ident(schema), quote_ident(table));
    let count_params = bound.clone();
    let offset = (page.saturating_sub(1)) * page_size;
    let limit_ph = format!("${}", bound.len() + 1);
    let offset_ph = format!("${}", bound.len() + 2);
    let mut select_params = bound;
    select_params.push(DynParam(Value::from(page_size as i64)));
    select_params.push(DynParam(Value::from(offset as i64)));

    let count_sql = [
        format!("SELECT COUNT(*)::bigint AS total FROM {}", qualified),
        where_clause.clone(),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(" ");

    let select_sql = [
        format!("SELECT * FROM {}", qualified),
        where_clause,
        order_by.clone(),
        format!("LIMIT {} OFFSET {}", limit_ph, offset_ph),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(" ");

    let generated_sql = [
        format!("SELECT * FROM {}", qualified),
        preview_where,
        order_by,
        format!("LIMIT {} OFFSET {}", page_size, offset),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join("\n");

    Ok(CompiledBrowse {
        count_sql,
        select_sql,
        count_params,
        select_params,
        generated_sql,
    })
}

pub async fn browse_postgres_table(
    config: &ConnectionConfig,
    req: BrowsePostgresRequest,
    pools: &PoolManager,
) -> ApiResult<BrowsePostgresResponse> {
    let started = Instant::now();
    let page = req.page.unwrap_or(1).max(1);
    let page_size = req.page_size.unwrap_or(50).clamp(1, 500);

    let detail = get_postgres_table_detail(
        config,
        req.database.as_deref(),
        &req.schema,
        &req.table,
        pools,
    )
    .await?;

    let compiled = compile_browse_query(
        &req.schema,
        &req.table,
        &detail.columns,
        req.filters.as_ref(),
        req.search.as_deref(),
        req.sort.as_deref(),
        page,
        page_size,
    )?;

    let pool = pools.get_pg_pool(config, req.database.as_deref()).await?;
    let client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let count_refs: Vec<&(dyn ToSql + Sync)> = compiled
        .count_params
        .iter()
        .map(|p| p as &(dyn ToSql + Sync))
        .collect();
    let select_refs: Vec<&(dyn ToSql + Sync)> = compiled
        .select_params
        .iter()
        .map(|p| p as &(dyn ToSql + Sync))
        .collect();

    let (count_row, rows_res) = tokio::try_join!(
        client.query_one(&compiled.count_sql, &count_refs),
        client.query(&compiled.select_sql, &select_refs)
    )
    .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    let total_count: i64 = count_row.get("total");
    let rows: Vec<Map<String, Value>> = rows_res.iter().map(pg_row_to_map).collect();

    Ok(BrowsePostgresResponse {
        columns: detail.columns,
        primary_key: detail.primary_key,
        rows,
        total_count,
        page,
        page_size,
        execution_ms: started.elapsed().as_millis() as u64,
        generated_sql: compiled.generated_sql,
    })
}

pub async fn insert_postgres_row(
    config: &ConnectionConfig,
    req: PostgresInsertRequest,
    pools: &PoolManager,
) -> ApiResult<MutationResult> {
    if config.read_only {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Cannot insert rows on a read-only connection",
        ));
    }

    let started = Instant::now();
    let detail = get_postgres_table_detail(
        config,
        req.database.as_deref(),
        &req.schema,
        &req.table,
        pools,
    )
    .await?;
    let valid_cols: HashSet<&str> = detail.columns.iter().map(|c| c.name.as_str()).collect();

    for col in req.record.keys() {
        if !valid_cols.contains(col.as_str()) {
            return Err(ApiError::bad_request(
                "INVALID_COLUMN",
                format!("Unknown column \"{}\"", col),
            ));
        }
    }

    let qualified = format!("{}.{}", quote_ident(&req.schema), quote_ident(&req.table));
    let pool = pools.get_pg_pool(config, req.database.as_deref()).await?;
    let client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let (sql, params): (String, Vec<DynParam>) = if req.record.is_empty() {
        (
            format!("INSERT INTO {} DEFAULT VALUES RETURNING *", qualified),
            Vec::new(),
        )
    } else {
        let mut cols = Vec::new();
        let mut phs = Vec::new();
        let mut vals = Vec::new();
        for (i, (k, v)) in req.record.into_iter().enumerate() {
            cols.push(quote_ident(&k));
            phs.push(format!("${}", i + 1));
            vals.push(DynParam(v));
        }
        (
            format!(
                "INSERT INTO {} ({}) VALUES ({}) RETURNING *",
                qualified,
                cols.join(", "),
                phs.join(", ")
            ),
            vals,
        )
    };

    let param_refs: Vec<&(dyn ToSql + Sync)> =
        params.iter().map(|p| p as &(dyn ToSql + Sync)).collect();
    let rows = client
        .query(&sql, &param_refs)
        .await
        .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    let record = rows.first().map(|r| Value::Object(pg_row_to_map(r)));
    Ok(MutationResult {
        ok: true,
        affected_count: rows.len() as u64,
        record,
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn update_postgres_row(
    config: &ConnectionConfig,
    req: PostgresUpdateRequest,
    pools: &PoolManager,
) -> ApiResult<MutationResult> {
    if config.read_only {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Cannot update rows on a read-only connection",
        ));
    }

    if req.changes.is_empty() {
        return Err(ApiError::bad_request(
            "EMPTY_UPDATE",
            "No column changes provided",
        ));
    }
    if req.primary_key_values.is_empty() {
        return Err(ApiError::bad_request(
            "MISSING_PRIMARY_KEY",
            "Primary key values are required to update a row",
        ));
    }

    let started = Instant::now();
    let detail = get_postgres_table_detail(
        config,
        req.database.as_deref(),
        &req.schema,
        &req.table,
        pools,
    )
    .await?;
    let valid_cols: HashSet<&str> = detail.columns.iter().map(|c| c.name.as_str()).collect();

    for col in req.changes.keys().chain(req.primary_key_values.keys()) {
        if !valid_cols.contains(col.as_str()) {
            return Err(ApiError::bad_request(
                "INVALID_COLUMN",
                format!("Unknown column \"{}\"", col),
            ));
        }
    }

    let mut params: Vec<DynParam> = Vec::new();
    let mut set_clauses = Vec::new();
    for (col, val) in req.changes {
        params.push(DynParam(val));
        set_clauses.push(format!("{} = ${}", quote_ident(&col), params.len()));
    }

    let mut where_clauses = Vec::new();
    for (col, val) in req.primary_key_values {
        if val.is_null() {
            where_clauses.push(format!("{} IS NULL", quote_ident(&col)));
        } else {
            params.push(DynParam(val));
            where_clauses.push(format!("{} = ${}", quote_ident(&col), params.len()));
        }
    }

    let qualified = format!("{}.{}", quote_ident(&req.schema), quote_ident(&req.table));
    let sql = format!(
        "UPDATE {} SET {} WHERE {} RETURNING *",
        qualified,
        set_clauses.join(", "),
        where_clauses.join(" AND ")
    );

    let pool = pools.get_pg_pool(config, req.database.as_deref()).await?;
    let client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let param_refs: Vec<&(dyn ToSql + Sync)> =
        params.iter().map(|p| p as &(dyn ToSql + Sync)).collect();
    let rows = client
        .query(&sql, &param_refs)
        .await
        .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    let record = rows.first().map(|r| Value::Object(pg_row_to_map(r)));
    Ok(MutationResult {
        ok: true,
        affected_count: rows.len() as u64,
        record,
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn delete_postgres_rows(
    config: &ConnectionConfig,
    req: PostgresDeleteRequest,
    pools: &PoolManager,
) -> ApiResult<MutationResult> {
    if config.read_only {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Cannot delete rows on a read-only connection",
        ));
    }

    let started = Instant::now();
    let detail = get_postgres_table_detail(
        config,
        req.database.as_deref(),
        &req.schema,
        &req.table,
        pools,
    )
    .await?;
    let valid_cols: HashSet<&str> = detail.columns.iter().map(|c| c.name.as_str()).collect();

    for pk_row in &req.primary_key_rows {
        if pk_row.is_empty() {
            return Err(ApiError::bad_request(
                "MISSING_PRIMARY_KEY",
                "Each row to delete must specify primary key values",
            ));
        }
        for col in pk_row.keys() {
            if !valid_cols.contains(col.as_str()) {
                return Err(ApiError::bad_request(
                    "INVALID_COLUMN",
                    format!("Unknown column \"{}\"", col),
                ));
            }
        }
    }

    let qualified = format!("{}.{}", quote_ident(&req.schema), quote_ident(&req.table));
    let pool = pools.get_pg_pool(config, req.database.as_deref()).await?;
    let mut client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let tx = client
        .transaction()
        .await
        .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    let mut total_deleted: u64 = 0;
    for pk_row in req.primary_key_rows {
        let mut params: Vec<DynParam> = Vec::new();
        let mut where_parts = Vec::new();
        for (col, val) in pk_row {
            if val.is_null() {
                where_parts.push(format!("{} IS NULL", quote_ident(&col)));
            } else {
                params.push(DynParam(val));
                where_parts.push(format!("{} = ${}", quote_ident(&col), params.len()));
            }
        }
        let sql = format!("DELETE FROM {} WHERE {}", qualified, where_parts.join(" AND "));
        let param_refs: Vec<&(dyn ToSql + Sync)> =
            params.iter().map(|p| p as &(dyn ToSql + Sync)).collect();
        let count = tx
            .execute(&sql, &param_refs)
            .await
            .map_err(|e| ApiError::database(format_pg_error(&e)))?;
        total_deleted += count;
    }

    tx.commit()
        .await
        .map_err(|e| ApiError::database(format_pg_error(&e)))?;

    Ok(MutationResult {
        ok: true,
        affected_count: total_deleted,
        record: None,
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn execute_postgres_query(
    config: &ConnectionConfig,
    req: SqlQueryRequest,
    pools: &PoolManager,
) -> ApiResult<SqlQueryResponse> {
    let safety = analyze_sql_safety(&req.sql);

    if config.read_only && safety.level != SafetyLevel::Safe {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Write or destructive SQL queries are disabled on read-only connections",
        ));
    }

    if safety.level == SafetyLevel::Destructive && !req.confirm_destructive.unwrap_or(false) {
        return Ok(SqlQueryResponse {
            columns: Vec::new(),
            rows: Vec::new(),
            row_count: 0,
            affected_rows: None,
            execution_ms: 0,
            command: None,
            truncated: false,
            explain_plan: None,
            requires_confirmation: Some(true),
            warning: safety.reason,
        });
    }

    let pool = pools.get_pg_pool(config, req.database.as_deref()).await?;
    let client = pool
        .get()
        .await
        .map_err(|e| ApiError::database(format!("Postgres connection error: {}", e)))?;

    let started = Instant::now();
    let limit = req.limit.unwrap_or(500).clamp(1, 5000);

    if req.explain.unwrap_or(false) {
        let clean = req.sql.trim().trim_end_matches(';').trim();
        let explain_sql = format!("EXPLAIN (FORMAT JSON) {}", clean);
        let rows_res = client
            .query(&explain_sql, &[])
            .await
            .map_err(|e| ApiError::database(format_pg_error(&e)))?;
        let execution_ms = started.elapsed().as_millis() as u64;
        let rows: Vec<Map<String, Value>> = rows_res.iter().map(pg_row_to_map).collect();
        let plan = rows
            .first()
            .and_then(|r| r.get("QUERY PLAN").cloned())
            .unwrap_or_else(|| Value::Array(rows.iter().cloned().map(Value::Object).collect()));

        return Ok(SqlQueryResponse {
            columns: vec![SqlResultColumn {
                name: "QUERY PLAN".to_string(),
                data_type: Some("json".to_string()),
            }],
            row_count: rows.len(),
            rows,
            affected_rows: None,
            execution_ms,
            command: Some("EXPLAIN".to_string()),
            truncated: false,
            explain_plan: Some(plan),
            requires_confirmation: None,
            warning: None,
        });
    }

    // Try prepared typed query first for rich JSON types; fall back to simple_query for multi-statement SQL
    match client.prepare(&req.sql).await {
        Ok(stmt) => {
            let columns: Vec<SqlResultColumn> = stmt
                .columns()
                .iter()
                .map(|c| SqlResultColumn {
                    name: c.name().to_string(),
                    data_type: Some(pg_type_name(c.type_())),
                })
                .collect();

            if columns.is_empty() {
                let affected = client
                    .execute(&stmt, &[])
                    .await
                    .map_err(|e| ApiError::database(format_pg_error(&e)))?;
                let execution_ms = started.elapsed().as_millis() as u64;
                let cmd = req
                    .sql
                    .split_whitespace()
                    .next()
                    .map(|s| s.to_uppercase());
                return Ok(SqlQueryResponse {
                    columns,
                    rows: Vec::new(),
                    row_count: 0,
                    affected_rows: Some(affected),
                    execution_ms,
                    command: cmd,
                    truncated: false,
                    explain_plan: None,
                    requires_confirmation: None,
                    warning: None,
                });
            }

            let all_rows = client
                .query(&stmt, &[])
                .await
                .map_err(|e| ApiError::database(format_pg_error(&e)))?;
            let execution_ms = started.elapsed().as_millis() as u64;
            let truncated = all_rows.len() > limit;
            let rows: Vec<Map<String, Value>> = all_rows
                .iter()
                .take(limit)
                .map(pg_row_to_map)
                .collect();

            Ok(SqlQueryResponse {
                columns,
                row_count: rows.len(),
                rows,
                affected_rows: Some(all_rows.len() as u64),
                execution_ms,
                command: Some("SELECT".to_string()),
                truncated,
                explain_plan: None,
                requires_confirmation: None,
                warning: None,
            })
        }
        Err(prep_err) => {
            let err_str = format_pg_error(&prep_err);
            // Multi-statement queries fail prepare() with "cannot insert multiple commands"
            if !err_str.contains("multiple commands") {
                return Err(ApiError::database(err_str));
            }

            let messages = client
                .simple_query(&req.sql)
                .await
                .map_err(|e| ApiError::database(format_pg_error(&e)))?;
            let execution_ms = started.elapsed().as_millis() as u64;

            let mut columns: Vec<SqlResultColumn> = Vec::new();
            let mut all_rows: Vec<Map<String, Value>> = Vec::new();
            let mut last_affected: Option<u64> = None;

            for msg in messages {
                match msg {
                    SimpleQueryMessage::Row(row) => {
                        if columns.is_empty() {
                            columns = row
                                .columns()
                                .iter()
                                .map(|c| SqlResultColumn {
                                    name: c.name().to_string(),
                                    data_type: Some("text".to_string()),
                                })
                                .collect();
                        }
                        let mut map = Map::new();
                        for (i, col) in row.columns().iter().enumerate() {
                            let val = row
                                .get(i)
                                .map(|s| Value::String(s.to_string()))
                                .unwrap_or(Value::Null);
                            map.insert(col.name().to_string(), val);
                        }
                        all_rows.push(map);
                    }
                    SimpleQueryMessage::CommandComplete(n) => {
                        last_affected = Some(n);
                    }
                    _ => {}
                }
            }

            let truncated = all_rows.len() > limit;
            all_rows.truncate(limit);

            Ok(SqlQueryResponse {
                columns,
                row_count: all_rows.len(),
                rows: all_rows,
                affected_rows: last_affected,
                execution_ms,
                command: Some("QUERY".to_string()),
                truncated,
                explain_plan: None,
                requires_confirmation: None,
                warning: None,
            })
        }
    }
}
