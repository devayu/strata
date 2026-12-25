use crate::error::{ApiError, ApiResult};
use crate::models::{
    BrowseMongoRequest, BrowseMongoResponse, ConnectionConfig, ConnectionTestResult, DatabaseInfo,
    FilterGroup, FilterRule, MongoCollectionInfo, MongoDeleteRequest, MongoFieldSchema,
    MongoFieldTypeBreakdown, MongoIndexInfo, MongoInsertRequest, MongoQueryRequest,
    MongoQueryResponse, MongoSchemaAnalysis, MongoUpdateRequest, MutationResult,
};
use crate::pools::{build_mongo_uri, PoolManager};
use crate::safety::{analyze_mongo_safety, SafetyLevel};
use bson::{doc, oid::ObjectId, Bson, DateTime as BsonDateTime, Document, Regex as BsonRegex};
use chrono::DateTime;
use futures_util::future::join_all;
use futures_util::TryStreamExt;
use mongodb::options::{ClientOptions, FindOptions};
use mongodb::Client as MongoClient;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

static OID_HEX_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-fA-F0-9]{24}$").unwrap());
static SHELL_OID_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"ObjectId\(\s*["']([a-fA-F0-9]{24})["']\s*\)"#).unwrap());
static SHELL_DATE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"ISODate\(\s*["']([^"']+)["']\s*\)"#).unwrap());
static NUM_STR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^-?(0|[1-9]\d*)(\.\d+)?$").unwrap());

fn is_system_db(name: &str) -> bool {
    matches!(name, "admin" | "config" | "local")
}

fn escape_regex(s: &str) -> String {
    regex::escape(s)
}

fn serialize_bson_doc(doc: &Document) -> Value {
    Bson::Document(doc.clone()).into_relaxed_extjson()
}

fn serialize_bson_val(val: &Bson) -> Value {
    val.clone().into_relaxed_extjson()
}

fn normalize_shell_literals(raw: &str) -> String {
    let s = SHELL_OID_RE.replace_all(raw, r#"{"$$oid":"$1"}"#);
    SHELL_DATE_RE.replace_all(&s, r#"{"$$date":"$1"}"#).into_owned()
}

fn json_to_bson(val: &Value) -> Bson {
    match val {
        Value::Null => Bson::Null,
        Value::Bool(b) => Bson::Boolean(*b),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                if i >= i32::MIN as i64 && i <= i32::MAX as i64 {
                    Bson::Int32(i as i32)
                } else {
                    Bson::Int64(i)
                }
            } else if let Some(f) = n.as_f64() {
                Bson::Double(f)
            } else {
                Bson::Null
            }
        }
        Value::String(s) => Bson::String(s.clone()),
        Value::Array(arr) => Bson::Array(arr.iter().map(json_to_bson).collect()),
        Value::Object(map) => {
            // Handle Extended JSON special wrappers ($oid, $date, $numberLong, $numberDecimal, $regularExpression)
            if map.len() == 1 {
                if let Some(Value::String(oid_str)) = map.get("$oid") {
                    if let Ok(oid) = ObjectId::parse_str(oid_str) {
                        return Bson::ObjectId(oid);
                    }
                }
                if let Some(date_val) = map.get("$date") {
                    match date_val {
                        Value::String(iso) => {
                            if let Ok(dt) = DateTime::parse_from_rfc3339(iso) {
                                return Bson::DateTime(BsonDateTime::from_chrono(dt));
                            }
                        }
                        Value::Number(n) => {
                            if let Some(ms) = n.as_i64() {
                                return Bson::DateTime(BsonDateTime::from_millis(ms));
                            }
                        }
                        Value::Object(inner) => {
                            if let Some(Value::String(ms_str)) = inner.get("$numberLong") {
                                if let Ok(ms) = ms_str.parse::<i64>() {
                                    return Bson::DateTime(BsonDateTime::from_millis(ms));
                                }
                            }
                        }
                        _ => {}
                    }
                }
                if let Some(Value::String(num_str)) = map.get("$numberLong") {
                    if let Ok(i) = num_str.parse::<i64>() {
                        return Bson::Int64(i);
                    }
                }
                if let Some(Value::String(num_str)) = map.get("$numberInt") {
                    if let Ok(i) = num_str.parse::<i32>() {
                        return Bson::Int32(i);
                    }
                }
                if let Some(Value::Object(re_obj)) = map.get("$regularExpression") {
                    if let Some(Value::String(pattern)) = re_obj.get("pattern") {
                        let options = re_obj
                            .get("options")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        return Bson::RegularExpression(BsonRegex {
                            pattern: pattern.clone(),
                            options,
                        });
                    }
                }
            }

            let mut doc = Document::new();
            for (k, v) in map {
                doc.insert(k.clone(), json_to_bson(v));
            }
            Bson::Document(doc)
        }
    }
}

fn json_map_to_doc(map: &Map<String, Value>) -> Document {
    let mut doc = Document::new();
    for (k, v) in map {
        doc.insert(k.clone(), json_to_bson(v));
    }
    doc
}

fn revive_mongo_id(val: &Value) -> Bson {
    match val {
        Value::String(s) if OID_HEX_RE.is_match(s) => ObjectId::parse_str(s)
            .map(Bson::ObjectId)
            .unwrap_or_else(|_| Bson::String(s.clone())),
        Value::Object(map) => {
            if let Some(Value::String(oid_str)) = map.get("$oid") {
                if let Ok(oid) = ObjectId::parse_str(oid_str) {
                    return Bson::ObjectId(oid);
                }
            }
            json_to_bson(val)
        }
        other => json_to_bson(other),
    }
}

fn parse_mongo_json(raw: &str, label: &str) -> ApiResult<Document> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Document::new());
    }
    let normalized = normalize_shell_literals(trimmed);
    let parsed: Value = serde_json::from_str(&normalized)
        .map_err(|e| ApiError::bad_request("INVALID_MONGO_JSON", format!("Invalid {}: {}", label, e)))?;
    match parsed {
        Value::Object(map) => Ok(json_map_to_doc(&map)),
        _ => Err(ApiError::bad_request(
            "INVALID_MONGO_JSON",
            format!("{} must be a JSON object", label),
        )),
    }
}

fn coerce_mongo_rule_value(rule: &FilterRule, raw: &Value) -> ApiResult<Bson> {
    if raw.is_null() {
        return Ok(Bson::Null);
    }

    let vt = rule.value_type.as_deref().unwrap_or("auto");
    match vt {
        "objectId" => {
            let revived = revive_mongo_id(raw);
            if matches!(revived, Bson::ObjectId(_)) {
                Ok(revived)
            } else {
                Err(ApiError::bad_request(
                    "INVALID_OBJECT_ID",
                    format!("Invalid ObjectId value for \"{}\"", rule.field),
                ))
            }
        }
        "string" => Ok(Bson::String(match raw {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })),
        "number" => {
            let f = match raw {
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
            if f.fract() == 0.0 && f >= i32::MIN as f64 && f <= i32::MAX as f64 {
                Ok(Bson::Int32(f as i32))
            } else {
                Ok(Bson::Double(f))
            }
        }
        "boolean" => {
            let b = match raw {
                Value::Bool(b) => Some(*b),
                Value::String(s) => match s.trim().to_lowercase().as_str() {
                    "true" | "1" => Some(true),
                    "false" | "0" => Some(false),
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
            Ok(Bson::Boolean(b))
        }
        "date" => {
            let s = raw.as_str().ok_or_else(|| {
                ApiError::bad_request(
                    "INVALID_FILTER_VALUE",
                    format!("Expected a valid date for \"{}\"", rule.field),
                )
            })?;
            let dt = DateTime::parse_from_rfc3339(s.trim()).map_err(|_| {
                ApiError::bad_request(
                    "INVALID_FILTER_VALUE",
                    format!("Expected a valid ISO date for \"{}\"", rule.field),
                )
            })?;
            Ok(Bson::DateTime(BsonDateTime::from_chrono(dt)))
        }
        "json" => match raw {
            Value::String(s) => {
                let norm = normalize_shell_literals(s);
                let parsed: Value = serde_json::from_str(&norm).map_err(|e| {
                    ApiError::bad_request(
                        "INVALID_FILTER_VALUE",
                        format!("Invalid JSON for \"{}\": {}", rule.field, e),
                    )
                })?;
                Ok(json_to_bson(&parsed))
            }
            other => Ok(json_to_bson(other)),
        },
        _ => {
            // auto coercion
            if rule.field == "_id" {
                return Ok(revive_mongo_id(raw));
            }
            match raw {
                Value::Object(_) | Value::Array(_) => Ok(json_to_bson(raw)),
                Value::String(s) => {
                    let trimmed = s.trim();
                    if trimmed == "true" {
                        return Ok(Bson::Boolean(true));
                    }
                    if trimmed == "false" {
                        return Ok(Bson::Boolean(false));
                    }
                    if trimmed == "null" {
                        return Ok(Bson::Null);
                    }
                    if OID_HEX_RE.is_match(trimmed) && rule.field.ends_with("Id") {
                        // Keep string unless explicitly _id or objectId
                    }
                    if NUM_STR_RE.is_match(trimmed) {
                        if let Ok(i) = trimmed.parse::<i64>() {
                            if i >= i32::MIN as i64 && i <= i32::MAX as i64 {
                                return Ok(Bson::Int32(i as i32));
                            }
                            return Ok(Bson::Int64(i));
                        }
                        if let Ok(f) = trimmed.parse::<f64>() {
                            if f.is_finite() {
                                return Ok(Bson::Double(f));
                            }
                        }
                    }
                    Ok(Bson::String(s.clone()))
                }
                other => Ok(json_to_bson(other)),
            }
        }
    }
}

fn parse_mongo_list_value(rule: &FilterRule) -> ApiResult<Vec<Bson>> {
    let Some(ref raw) = rule.value else {
        return Ok(Vec::new());
    };
    match raw {
        Value::Null => Ok(Vec::new()),
        Value::Array(arr) => arr.iter().map(|i| coerce_mongo_rule_value(rule, i)).collect(),
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(Vec::new());
            }
            if trimmed.starts_with('[') {
                let norm = normalize_shell_literals(trimmed);
                if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&norm) {
                    return arr.iter().map(|i| coerce_mongo_rule_value(rule, i)).collect();
                }
            }
            trimmed
                .split(',')
                .map(|p| p.trim())
                .filter(|p| !p.is_empty())
                .map(|p| coerce_mongo_rule_value(rule, &Value::String(p.to_string())))
                .collect()
        }
        other => Ok(vec![coerce_mongo_rule_value(rule, other)?]),
    }
}

fn compile_mongo_filter(
    filters: Option<&FilterGroup>,
    raw_filter: Option<&str>,
    search: Option<&str>,
    search_fields: &[String],
) -> ApiResult<Document> {
    let mut parts: Vec<Document> = Vec::new();

    if let Some(fg) = filters {
        if !fg.rules.is_empty() {
            let mut compiled_rules: Vec<Document> = Vec::new();
            for rule in &fg.rules {
                let field = &rule.field;
                let raw_val = rule.value.clone().unwrap_or(Value::Null);

                let d = match rule.operator.as_str() {
                    "eq" => {
                        let v = coerce_mongo_rule_value(rule, &raw_val)?;
                        let mut doc = Document::new();
                        doc.insert(field, v);
                        doc
                    }
                    "neq" => {
                        let v = coerce_mongo_rule_value(rule, &raw_val)?;
                        doc! { field: { "$ne": v } }
                    }
                    "gt" => {
                        let v = coerce_mongo_rule_value(rule, &raw_val)?;
                        doc! { field: { "$gt": v } }
                    }
                    "gte" => {
                        let v = coerce_mongo_rule_value(rule, &raw_val)?;
                        doc! { field: { "$gte": v } }
                    }
                    "lt" => {
                        let v = coerce_mongo_rule_value(rule, &raw_val)?;
                        doc! { field: { "$lt": v } }
                    }
                    "lte" => {
                        let v = coerce_mongo_rule_value(rule, &raw_val)?;
                        doc! { field: { "$lte": v } }
                    }
                    "contains" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        doc! { field: { "$regex": escape_regex(&s), "$options": "i" } }
                    }
                    "startsWith" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        doc! { field: { "$regex": format!("^{}", escape_regex(&s)), "$options": "i" } }
                    }
                    "endsWith" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        doc! { field: { "$regex": format!("{}$", escape_regex(&s)), "$options": "i" } }
                    }
                    "in" => {
                        let list = parse_mongo_list_value(rule)?;
                        doc! { field: { "$in": list } }
                    }
                    "notIn" => {
                        let list = parse_mongo_list_value(rule)?;
                        doc! { field: { "$nin": list } }
                    }
                    "isNull" => doc! { field: Bson::Null },
                    "isNotNull" => doc! { field: { "$ne": Bson::Null } },
                    "exists" => {
                        let flag = match &rule.value {
                            None => true,
                            Some(Value::Bool(b)) => *b,
                            Some(Value::String(s)) => s.trim().eq_ignore_ascii_case("true"),
                            _ => true,
                        };
                        doc! { field: { "$exists": flag } }
                    }
                    "regex" => {
                        let s = match &raw_val {
                            Value::String(s) => s.clone(),
                            Value::Null => String::new(),
                            other => other.to_string(),
                        };
                        doc! { field: { "$regex": s, "$options": "i" } }
                    }
                    _ => continue,
                };
                compiled_rules.push(d);
            }

            if compiled_rules.len() == 1 {
                parts.push(compiled_rules.pop().unwrap());
            } else if compiled_rules.len() > 1 {
                let key = if fg.combinator == "or" { "$or" } else { "$and" };
                let arr: Vec<Bson> = compiled_rules.into_iter().map(Bson::Document).collect();
                let mut d = Document::new();
                d.insert(key, arr);
                parts.push(d);
            }
        }
    }

    if let Some(rf) = raw_filter.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let parsed = parse_mongo_json(rf, "rawFilter")?;
        if !parsed.is_empty() {
            parts.push(parsed);
        }
    }

    if let Some(s) = search.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let mut clauses: Vec<Bson> = Vec::new();
        if OID_HEX_RE.is_match(s) {
            if let Ok(oid) = ObjectId::parse_str(s) {
                clauses.push(Bson::Document(doc! { "_id": oid }));
            }
        }
        let pattern = escape_regex(s);
        for field in search_fields {
            if field != "_id" {
                clauses.push(Bson::Document(
                    doc! { field: { "$regex": &pattern, "$options": "i" } },
                ));
            }
        }
        if !clauses.is_empty() {
            parts.push(doc! { "$or": clauses });
        }
    }

    match parts.len() {
        0 => Ok(Document::new()),
        1 => Ok(parts.pop().unwrap()),
        _ => Ok(doc! { "$and": parts.into_iter().map(Bson::Document).collect::<Vec<_>>() }),
    }
}

fn detect_bson_type(val: &Bson) -> &'static str {
    match val {
        Bson::Null | Bson::Undefined => "Null",
        Bson::Array(_) => "Array",
        Bson::DateTime(_) => "Date",
        Bson::ObjectId(_) => "ObjectId",
        Bson::RegularExpression(_) => "RegExp",
        Bson::Document(_) => "Object",
        Bson::String(_) => "String",
        Bson::Boolean(_) => "Boolean",
        Bson::Int32(_) => "Int32",
        Bson::Int64(_) => "Int64",
        Bson::Double(_) => "Double",
        Bson::Decimal128(_) => "Decimal128",
        Bson::Binary(_) => "Binary",
        Bson::Timestamp(_) => "Timestamp",
        _ => "Unknown",
    }
}

fn infer_document_fields(docs: &[Value]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut ordered = Vec::new();

    for doc in docs {
        if let Some(obj) = doc.as_object() {
            if obj.contains_key("_id") && seen.insert("_id".to_string()) {
                ordered.push("_id".to_string());
            }
        }
    }
    for doc in docs {
        if let Some(obj) = doc.as_object() {
            for k in obj.keys() {
                if seen.insert(k.clone()) {
                    ordered.push(k.clone());
                }
            }
        }
    }
    ordered
}

pub async fn test_mongo_connection(config: &ConnectionConfig) -> ConnectionTestResult {
    let started = Instant::now();
    let uri = build_mongo_uri(config);

    let res: Result<Option<String>, String> = async {
        let mut opts = ClientOptions::parse(&uri).await.map_err(|e| e.to_string())?;
        opts.connect_timeout = Some(Duration::from_secs(8));
        opts.server_selection_timeout = Some(Duration::from_secs(8));
        let client = MongoClient::with_options(opts).map_err(|e| e.to_string())?;
        let db_name = config.database.as_deref().unwrap_or("admin");
        client
            .database(db_name)
            .run_command(doc! { "ping": 1 })
            .await
            .map_err(|e| e.to_string())?;

        let version = match client
            .database("admin")
            .run_command(doc! { "buildInfo": 1 })
            .await
        {
            Ok(info) => info
                .get_str("version")
                .ok()
                .map(|v| format!("MongoDB {}", v))
                .or_else(|| Some("MongoDB".to_string())),
            Err(_) => Some("MongoDB".to_string()),
        };
        Ok(version)
    }
    .await;

    let latency_ms = started.elapsed().as_millis() as u64;
    match res {
        Ok(version) => ConnectionTestResult {
            ok: true,
            latency_ms,
            server_version: version,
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

pub async fn list_mongo_databases(
    config: &ConnectionConfig,
    pools: &PoolManager,
) -> ApiResult<Vec<DatabaseInfo>> {
    let client = pools.get_mongo_client(config).await?;
    match client.list_databases().await {
        Ok(specs) => {
            let mut dbs: Vec<DatabaseInfo> = specs
                .into_iter()
                .map(|spec| DatabaseInfo {
                    name: spec.name,
                    size_bytes: Some(spec.size_on_disk),
                    table_count: None,
                    collection_count: None,
                })
                .collect();
            dbs.sort_by(|a, b| {
                let a_sys = if is_system_db(&a.name) { 1 } else { 0 };
                let b_sys = if is_system_db(&b.name) { 1 } else { 0 };
                a_sys.cmp(&b_sys).then_with(|| a.name.cmp(&b.name))
            });
            Ok(dbs)
        }
        Err(err) => {
            if let Some(ref db) = config.database {
                Ok(vec![DatabaseInfo {
                    name: db.clone(),
                    size_bytes: None,
                    table_count: None,
                    collection_count: None,
                }])
            } else {
                Err(ApiError::database(format!("MongoDB error: {}", err)))
            }
        }
    }
}

pub async fn list_mongo_collections(
    config: &ConnectionConfig,
    database: &str,
    pools: &PoolManager,
) -> ApiResult<Vec<MongoCollectionInfo>> {
    let client = pools.get_mongo_client(config).await?;
    let db = client.database(database);

    let mut names = db
        .list_collection_names()
        .await
        .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
    names.retain(|n| !n.starts_with("system."));
    names.sort();

    let futures = names.into_iter().map(|name| {
        let db = db.clone();
        async move {
            let coll = db.collection::<Document>(&name);
            let mut document_count = coll.estimated_document_count().await.ok();
            let mut size_bytes = None;
            let mut avg_obj_size = None;
            let mut capped = None;

            if let Ok(stats) = db.run_command(doc! { "collStats": &name }).await {
                if let Some(sz) = stats
                    .get("size")
                    .and_then(|v| v.as_i64().or_else(|| v.as_i32().map(|i| i as i64)))
                {
                    size_bytes = u64::try_from(sz).ok();
                }
                if let Some(avg) = stats
                    .get("avgObjSize")
                    .and_then(|v| v.as_i64().or_else(|| v.as_i32().map(|i| i as i64)))
                {
                    avg_obj_size = u64::try_from(avg).ok();
                }
                if let Ok(c) = stats.get_bool("capped") {
                    capped = Some(c);
                }
                if document_count.is_none() {
                    if let Some(cnt) = stats
                        .get("count")
                        .and_then(|v| v.as_i64().or_else(|| v.as_i32().map(|i| i as i64)))
                    {
                        document_count = u64::try_from(cnt).ok();
                    }
                }
            }

            MongoCollectionInfo {
                name,
                document_count,
                size_bytes,
                avg_obj_size,
                capped,
            }
        }
    });

    Ok(join_all(futures).await)
}

pub async fn get_mongo_indexes(
    config: &ConnectionConfig,
    database: &str,
    collection: &str,
    pools: &PoolManager,
) -> ApiResult<Vec<MongoIndexInfo>> {
    let client = pools.get_mongo_client(config).await?;
    let coll = client.database(database).collection::<Document>(collection);
    let cursor = coll
        .list_indexes()
        .await
        .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
    let indexes: Vec<_> = cursor
        .try_collect()
        .await
        .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;

    Ok(indexes
        .into_iter()
        .map(|idx| {
            let keys_val = serialize_bson_doc(&idx.keys);
            let keys_map = keys_val.as_object().cloned().unwrap_or_default();
            let opts = idx.options.unwrap_or_default();
            let name = opts.name.unwrap_or_else(|| {
                keys_map
                    .keys()
                    .cloned()
                    .collect::<Vec<_>>()
                    .join("_")
            });
            MongoIndexInfo {
                name,
                keys: keys_map,
                unique: opts.unique.unwrap_or(false),
                sparse: opts.sparse.unwrap_or(false),
                size_bytes: None,
            }
        })
        .collect())
}

pub async fn analyze_mongo_schema(
    config: &ConnectionConfig,
    database: &str,
    collection: &str,
    sample_size: usize,
    pools: &PoolManager,
) -> ApiResult<MongoSchemaAnalysis> {
    let client = pools.get_mongo_client(config).await?;
    let coll = client.database(database).collection::<Document>(collection);
    let clamped = sample_size.clamp(1, 1000) as i64;

    let total_count = coll.estimated_document_count().await.unwrap_or(0);

    let sampled_docs: Vec<Document> = match coll
        .aggregate(vec![doc! { "$sample": { "size": clamped } }])
        .await
    {
        Ok(cursor) => cursor.try_collect().await.unwrap_or_default(),
        Err(_) => {
            let opts = FindOptions::builder().limit(clamped).build();
            match coll.find(doc! {}).with_options(opts).await {
                Ok(cursor) => cursor.try_collect().await.unwrap_or_default(),
                Err(e) => return Err(ApiError::database(format!("MongoDB error: {}", e))),
            }
        }
    };

    struct FieldAcc {
        presence_count: usize,
        type_counts: HashMap<String, usize>,
        sample_values: Vec<Value>,
        sample_keys: HashSet<String>,
    }

    let mut field_map: HashMap<String, FieldAcc> = HashMap::new();

    fn walk_doc(
        doc: &Document,
        prefix: &str,
        depth: usize,
        seen_in_doc: &mut HashSet<String>,
        field_map: &mut HashMap<String, FieldAcc>,
    ) {
        for (k, v) in doc {
            let path = if prefix.is_empty() {
                k.clone()
            } else {
                format!("{}.{}", prefix, k)
            };

            let acc = field_map.entry(path.clone()).or_insert_with(|| FieldAcc {
                presence_count: 0,
                type_counts: HashMap::new(),
                sample_values: Vec::new(),
                sample_keys: HashSet::new(),
            });

            if seen_in_doc.insert(path.clone()) {
                acc.presence_count += 1;
            }

            let t = detect_bson_type(v).to_string();
            *acc.type_counts.entry(t).or_insert(0) += 1;

            if acc.sample_values.len() < 5 && !matches!(v, Bson::Null | Bson::Undefined) {
                let sv = serialize_bson_val(v);
                let sk = sv.to_string();
                if acc.sample_keys.insert(sk) {
                    acc.sample_values.push(sv);
                }
            }

            if depth < 4 {
                if let Bson::Document(nested) = v {
                    walk_doc(nested, &path, depth + 1, seen_in_doc, field_map);
                }
            }
        }
    }

    for doc in &sampled_docs {
        let mut seen_in_doc = HashSet::new();
        walk_doc(doc, "", 1, &mut seen_in_doc, &mut field_map);
    }

    let sampled_count = sampled_docs.len();
    let mut fields: Vec<MongoFieldSchema> = field_map
        .into_iter()
        .map(|(path, acc)| {
            let total_obs: usize = acc.type_counts.values().sum();
            let mut types: Vec<MongoFieldTypeBreakdown> = acc
                .type_counts
                .into_iter()
                .map(|(field_type, count)| MongoFieldTypeBreakdown {
                    field_type,
                    count,
                    percentage: if total_obs > 0 {
                        ((count as f64 / total_obs as f64) * 1000.0).round() / 10.0
                    } else {
                        0.0
                    },
                })
                .collect();
            types.sort_by(|a, b| b.count.cmp(&a.count));

            MongoFieldSchema {
                path,
                types,
                presence_count: acc.presence_count,
                presence_percentage: if sampled_count > 0 {
                    ((acc.presence_count as f64 / sampled_count as f64) * 1000.0).round() / 10.0
                } else {
                    0.0
                },
                sample_values: acc.sample_values,
            }
        })
        .collect();

    fields.sort_by(|a, b| {
        if a.path == "_id" {
            return std::cmp::Ordering::Less;
        }
        if b.path == "_id" {
            return std::cmp::Ordering::Greater;
        }
        b.presence_percentage
            .partial_cmp(&a.presence_percentage)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.path.cmp(&b.path))
    });

    Ok(MongoSchemaAnalysis {
        sampled_count,
        total_count,
        fields,
    })
}

pub async fn browse_mongo_collection(
    config: &ConnectionConfig,
    req: BrowseMongoRequest,
    pools: &PoolManager,
) -> ApiResult<BrowseMongoResponse> {
    let started = Instant::now();
    let page = req.page.unwrap_or(1).max(1);
    let page_size = req.page_size.unwrap_or(50).clamp(1, 500);

    let client = pools.get_mongo_client(config).await?;
    let coll = client
        .database(&req.database)
        .collection::<Document>(&req.collection);

    let mut search_fields = Vec::new();
    if req.search.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false) {
        let opts = FindOptions::builder().limit(25).build();
        if let Ok(cursor) = coll.find(doc! {}).with_options(opts).await {
            if let Ok(sample_docs) = cursor.try_collect::<Vec<Document>>().await {
                let mut str_set = HashSet::new();
                for d in sample_docs {
                    for (k, v) in d {
                        if matches!(v, Bson::String(_)) {
                            str_set.insert(k);
                        }
                    }
                }
                search_fields = str_set.into_iter().collect();
            }
        }
    }

    let final_filter = compile_mongo_filter(
        req.filters.as_ref(),
        req.raw_filter.as_deref(),
        req.search.as_deref(),
        &search_fields,
    )?;

    let projection = match req.projection.as_deref().map(|s| s.trim()) {
        Some(p) if !p.is_empty() => Some(parse_mongo_json(p, "projection")?),
        _ => None,
    };

    let mut sort_doc = Document::new();
    if let Some(specs) = req.sort {
        for s in specs {
            let dir = if s.direction.eq_ignore_ascii_case("desc") {
                -1
            } else {
                1
            };
            sort_doc.insert(s.field, dir);
        }
    }

    let skip = (page - 1) * page_size;
    let mut find_opts = FindOptions::builder()
        .skip(skip)
        .limit(page_size as i64)
        .build();
    if let Some(proj) = projection {
        find_opts.projection = Some(proj);
    }
    if !sort_doc.is_empty() {
        find_opts.sort = Some(sort_doc);
    }

    let count_fut = coll.count_documents(final_filter.clone());
    let find_fut = async {
        let cursor = coll
            .find(final_filter.clone())
            .with_options(find_opts)
            .await?;
        cursor.try_collect::<Vec<Document>>().await
    };

    let (total_count, raw_docs) = tokio::try_join!(count_fut, find_fut)
        .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;

    let documents: Vec<Value> = raw_docs.iter().map(serialize_bson_doc).collect();
    let inferred_fields = infer_document_fields(&documents);

    Ok(BrowseMongoResponse {
        documents,
        inferred_fields,
        total_count,
        page,
        page_size,
        execution_ms: started.elapsed().as_millis() as u64,
        applied_filter: serialize_bson_doc(&final_filter),
    })
}

pub async fn insert_mongo_document(
    config: &ConnectionConfig,
    req: MongoInsertRequest,
    pools: &PoolManager,
) -> ApiResult<MutationResult> {
    if config.read_only {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Cannot insert documents on a read-only connection",
        ));
    }

    let started = Instant::now();
    let client = pools.get_mongo_client(config).await?;
    let coll = client
        .database(&req.database)
        .collection::<Document>(&req.collection);

    let mut doc = json_map_to_doc(&req.document);
    if let Some(id_val) = req.document.get("_id") {
        doc.insert("_id", revive_mongo_id(id_val));
    }

    let res = coll
        .insert_one(doc)
        .await
        .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
    let inserted = coll
        .find_one(doc! { "_id": res.inserted_id })
        .await
        .ok()
        .flatten();

    Ok(MutationResult {
        ok: true,
        affected_count: 1,
        record: inserted.as_ref().map(serialize_bson_doc),
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn update_mongo_document(
    config: &ConnectionConfig,
    req: MongoUpdateRequest,
    pools: &PoolManager,
) -> ApiResult<MutationResult> {
    if config.read_only {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Cannot update documents on a read-only connection",
        ));
    }

    let Some(id_val) = req.id else {
        return Err(ApiError::bad_request(
            "VALIDATION_ERROR",
            "Field \"id\" is required",
        ));
    };

    let started = Instant::now();
    let client = pools.get_mongo_client(config).await?;
    let coll = client
        .database(&req.database)
        .collection::<Document>(&req.collection);

    let target_id = revive_mongo_id(&id_val);
    let mut replacement = json_map_to_doc(&req.replacement);
    replacement.remove("_id");

    let res = coll
        .replace_one(doc! { "_id": target_id.clone() }, replacement)
        .await
        .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
    let updated = coll
        .find_one(doc! { "_id": target_id })
        .await
        .ok()
        .flatten();

    Ok(MutationResult {
        ok: true,
        affected_count: res.matched_count,
        record: updated.as_ref().map(serialize_bson_doc),
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn delete_mongo_documents(
    config: &ConnectionConfig,
    req: MongoDeleteRequest,
    pools: &PoolManager,
) -> ApiResult<MutationResult> {
    if config.read_only {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Cannot delete documents on a read-only connection",
        ));
    }

    let started = Instant::now();
    let client = pools.get_mongo_client(config).await?;
    let coll = client
        .database(&req.database)
        .collection::<Document>(&req.collection);

    let ids: Vec<Bson> = req.ids.iter().map(revive_mongo_id).collect();
    let res = coll
        .delete_many(doc! { "_id": { "$in": ids } })
        .await
        .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;

    Ok(MutationResult {
        ok: true,
        affected_count: res.deleted_count,
        record: None,
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn execute_mongo_query(
    config: &ConnectionConfig,
    req: MongoQueryRequest,
    pools: &PoolManager,
) -> ApiResult<MongoQueryResponse> {
    let safety = analyze_mongo_safety(
        &req.operation,
        req.filter.as_ref(),
        req.pipeline.as_deref(),
    );

    if config.read_only && safety.level != SafetyLevel::Safe {
        return Err(ApiError::forbidden(
            "READ_ONLY_CONNECTION",
            "Write or destructive MongoDB operations are disabled on read-only connections",
        ));
    }

    if safety.level == SafetyLevel::Destructive && !req.confirm_destructive.unwrap_or(false) {
        return Ok(MongoQueryResponse {
            documents: Vec::new(),
            total_count: None,
            affected_count: None,
            execution_ms: 0,
            truncated: false,
            requires_confirmation: Some(true),
            warning: safety.reason,
        });
    }

    let client = pools.get_mongo_client(config).await?;
    let coll = client
        .database(&req.database)
        .collection::<Document>(&req.collection);

    let started = Instant::now();
    let limit = req.limit.unwrap_or(100).clamp(1, 5000);
    let skip = req.skip.unwrap_or(0);

    let mut filter = req
        .filter
        .as_ref()
        .map(json_map_to_doc)
        .unwrap_or_default();
    if let Some(id_val) = req.filter.as_ref().and_then(|f| f.get("_id")) {
        if id_val.is_string() {
            filter.insert("_id", revive_mongo_id(id_val));
        }
    }

    match req.operation.as_str() {
        "find" => {
            let mut opts = FindOptions::builder()
                .skip(skip)
                .limit((limit + 1) as i64)
                .build();
            if let Some(ref proj) = req.projection {
                opts.projection = Some(json_map_to_doc(proj));
            }
            if let Some(ref sort_map) = req.sort {
                if !sort_map.is_empty() {
                    let mut sd = Document::new();
                    for (k, v) in sort_map {
                        sd.insert(k.clone(), *v);
                    }
                    opts.sort = Some(sd);
                }
            }

            let find_fut = async {
                let cursor = coll.find(filter.clone()).with_options(opts).await?;
                cursor.try_collect::<Vec<Document>>().await
            };
            let count_fut = coll.count_documents(filter.clone());

            let (raw_docs, total_count) = tokio::try_join!(find_fut, count_fut)
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;

            let truncated = raw_docs.len() > limit;
            let docs: Vec<Value> = raw_docs
                .iter()
                .take(limit)
                .map(serialize_bson_doc)
                .collect();

            Ok(MongoQueryResponse {
                documents: docs,
                total_count: Some(total_count),
                affected_count: None,
                execution_ms: started.elapsed().as_millis() as u64,
                truncated,
                requires_confirmation: None,
                warning: None,
            })
        }
        "aggregate" => {
            let mut pipeline: Vec<Document> = req
                .pipeline
                .unwrap_or_default()
                .iter()
                .map(json_map_to_doc)
                .collect();
            let has_limit_or_out = pipeline.iter().any(|s| {
                s.contains_key("$limit") || s.contains_key("$out") || s.contains_key("$merge")
            });
            if !has_limit_or_out {
                pipeline.push(doc! { "$limit": (limit + 1) as i64 });
            }

            let cursor = coll
                .aggregate(pipeline)
                .await
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
            let raw_docs: Vec<Document> = cursor
                .try_collect()
                .await
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;

            let truncated = raw_docs.len() > limit;
            let docs: Vec<Value> = raw_docs
                .iter()
                .take(limit)
                .map(serialize_bson_doc)
                .collect();

            Ok(MongoQueryResponse {
                total_count: Some(docs.len() as u64),
                documents: docs,
                affected_count: None,
                execution_ms: started.elapsed().as_millis() as u64,
                truncated,
                requires_confirmation: None,
                warning: None,
            })
        }
        "count" => {
            let count = coll
                .count_documents(filter)
                .await
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
            Ok(MongoQueryResponse {
                documents: vec![serde_json::json!({ "count": count })],
                total_count: Some(count),
                affected_count: None,
                execution_ms: started.elapsed().as_millis() as u64,
                truncated: false,
                requires_confirmation: None,
                warning: None,
            })
        }
        "distinct" => {
            let field = req
                .field
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    ApiError::bad_request(
                        "MISSING_FIELD",
                        "Field name is required for distinct operation",
                    )
                })?;

            let values = coll
                .distinct(field, filter)
                .await
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
            let total = values.len() as u64;
            let truncated = values.len() > limit;
            let docs: Vec<Value> = values
                .iter()
                .take(limit)
                .map(|v| serde_json::json!({ "value": serialize_bson_val(v) }))
                .collect();

            Ok(MongoQueryResponse {
                documents: docs,
                total_count: Some(total),
                affected_count: None,
                execution_ms: started.elapsed().as_millis() as u64,
                truncated,
                requires_confirmation: None,
                warning: None,
            })
        }
        "insertOne" => {
            let doc_map = req.document.ok_or_else(|| {
                ApiError::bad_request(
                    "MISSING_DOCUMENT",
                    "Document payload is required for insertOne",
                )
            })?;
            let mut doc = json_map_to_doc(&doc_map);
            if let Some(id_val) = doc_map.get("_id") {
                doc.insert("_id", revive_mongo_id(id_val));
            }
            let res = coll
                .insert_one(doc)
                .await
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
            let inserted = coll
                .find_one(doc! { "_id": res.inserted_id })
                .await
                .ok()
                .flatten();
            Ok(MongoQueryResponse {
                documents: inserted.as_ref().map(serialize_bson_doc).into_iter().collect(),
                total_count: None,
                affected_count: Some(1),
                execution_ms: started.elapsed().as_millis() as u64,
                truncated: false,
                requires_confirmation: None,
                warning: None,
            })
        }
        "updateMany" => {
            let update_map = req.update.ok_or_else(|| {
                ApiError::bad_request(
                    "MISSING_UPDATE",
                    "Update document is required for updateMany",
                )
            })?;
            let update_doc = json_map_to_doc(&update_map);
            let res = coll
                .update_many(filter, update_doc)
                .await
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
            Ok(MongoQueryResponse {
                documents: vec![serde_json::json!({
                    "matchedCount": res.matched_count,
                    "modifiedCount": res.modified_count,
                    "upsertedCount": if res.upserted_id.is_some() { 1 } else { 0 }
                })],
                total_count: None,
                affected_count: Some(res.modified_count),
                execution_ms: started.elapsed().as_millis() as u64,
                truncated: false,
                requires_confirmation: None,
                warning: None,
            })
        }
        "deleteMany" => {
            let res = coll
                .delete_many(filter)
                .await
                .map_err(|e| ApiError::database(format!("MongoDB error: {}", e)))?;
            Ok(MongoQueryResponse {
                documents: vec![serde_json::json!({ "deletedCount": res.deleted_count })],
                total_count: None,
                affected_count: Some(res.deleted_count),
                execution_ms: started.elapsed().as_millis() as u64,
                truncated: false,
                requires_confirmation: None,
                warning: None,
            })
        }
        other => Err(ApiError::bad_request(
            "INVALID_OPERATION",
            format!("Unsupported MongoDB operation \"{}\"", other),
        )),
    }
}
