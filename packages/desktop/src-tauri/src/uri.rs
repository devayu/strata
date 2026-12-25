use crate::models::DatabaseEngine;
use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::HashMap;
use url::Url;

static EXPORT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^export\s+").unwrap());
static ENV_ASSIGN_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^[A-Z0-9_]+\s*=\s*(.+)$").unwrap());
static PROTO_TEST_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"://\S+").unwrap());
static PG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^postgres(?:ql)?://").unwrap());
static MONGO_SRV_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^mongodb\+srv://").unwrap());
static MONGO_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^mongodb://").unwrap());

#[derive(Debug, Clone)]
pub struct ParsedConnectionUri {
    pub engine: DatabaseEngine,
    pub host: String,
    pub port: u16,
    pub database: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub auth_source: Option<String>,
    pub ssl: bool,
    #[allow(dead_code)]
    pub is_srv: bool,
    #[allow(dead_code)]
    pub options: HashMap<String, String>,
}

pub fn extract_uri_from_input(raw: &str) -> String {
    let mut text = raw.trim().to_string();
    if text.is_empty() {
        return String::new();
    }
    text = EXPORT_RE.replace(&text, "").to_string();
    if let Some(caps) = ENV_ASSIGN_RE.captures(&text) {
        if let Some(rhs) = caps.get(1) {
            let candidate = rhs.as_str().trim();
            if PROTO_TEST_RE.is_match(candidate) {
                text = candidate.to_string();
            }
        }
    }
    text.trim_matches(|c| matches!(c, '"' | '\'' | '`' | ';'))
        .trim()
        .to_string()
}

pub fn percent_decode(s: &str) -> String {
    let mut out = Vec::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Ok(hi), Ok(lo)) = (
                u8::from_str_radix(&s[i + 1..i + 2], 16),
                u8::from_str_radix(&s[i + 2..i + 3], 16),
            ) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let is_unreserved = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~');
        if is_unreserved {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub fn parse_connection_uri(raw: &str) -> Result<ParsedConnectionUri, String> {
    let trimmed = extract_uri_from_input(raw);
    if trimmed.is_empty() {
        return Err("Connection URI cannot be empty".to_string());
    }

    let (engine, is_srv, normalized) = if PG_RE.is_match(&trimmed) {
        (
            DatabaseEngine::Postgres,
            false,
            PG_RE.replace(&trimmed, "http://").into_owned(),
        )
    } else if MONGO_SRV_RE.is_match(&trimmed) {
        (
            DatabaseEngine::Mongodb,
            true,
            MONGO_SRV_RE.replace(&trimmed, "http://").into_owned(),
        )
    } else if MONGO_RE.is_match(&trimmed) {
        (
            DatabaseEngine::Mongodb,
            false,
            MONGO_RE.replace(&trimmed, "http://").into_owned(),
        )
    } else {
        return Err(
            "Unsupported URI protocol. Use postgres://, postgresql://, mongodb://, or mongodb+srv://"
                .to_string(),
        );
    };

    // Handle multi-host replica URIs by stripping extra hosts for URL parsing
    let url = Url::parse(&normalized).map_err(|_| "Invalid connection URI format".to_string())?;
    let default_port = match engine {
        DatabaseEngine::Postgres => 5432,
        DatabaseEngine::Mongodb => 27017,
    };

    let host = url.host_str().unwrap_or("localhost").to_string();
    let port = url.port().unwrap_or(default_port);
    let db_raw = url.path().trim_start_matches('/');
    let database = if db_raw.is_empty() {
        None
    } else {
        Some(percent_decode(db_raw))
    };

    let username = if url.username().is_empty() {
        None
    } else {
        Some(percent_decode(url.username()))
    };

    let password = url.password().map(percent_decode);

    let mut options = HashMap::new();
    for (k, v) in url.query_pairs() {
        options.insert(k.into_owned(), v.into_owned());
    }

    let ssl_param = options
        .get("ssl")
        .or_else(|| options.get("tls"))
        .or_else(|| options.get("sslmode"))
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let ssl = is_srv
        || matches!(
            ssl_param.as_str(),
            "true" | "1" | "require" | "verify-ca" | "verify-full"
        );

    let auth_source = options.get("authSource").cloned();

    Ok(ParsedConnectionUri {
        engine,
        host,
        port,
        database,
        username,
        password,
        auth_source,
        ssl,
        is_srv,
        options,
    })
}

pub fn format_connection_target(host: &str, port: u16, database: Option<&str>) -> String {
    match database {
        Some(db) if !db.is_empty() => format!("{}:{}/{}", host, port, db),
        _ => format!("{}:{}", host, port),
    }
}
