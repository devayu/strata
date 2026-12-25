use crate::error::{ApiError, ApiResult};
use crate::models::ConnectionConfig;
use crate::uri::percent_encode;
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use mongodb::{options::ClientOptions, Client as MongoClient};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::RwLock;
use tokio_postgres::{Config as PgConfig, NoTls};
use tokio_postgres_rustls::MakeRustlsConnect;

/// Matches Node `pg` `{ rejectUnauthorized: false }` when `ssl: true`,
/// allowing self-signed certs on managed cloud poolers & local TLS instances.
#[derive(Debug)]
struct AcceptAnyCert;

impl ServerCertVerifier for AcceptAnyCert {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

pub fn make_rustls_connector() -> MakeRustlsConnect {
    let config = ClientConfig::builder()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(AcceptAnyCert))
        .with_no_client_auth();
    MakeRustlsConnect::new(config)
}

pub fn build_pg_config(conn: &ConnectionConfig, database_override: Option<&str>) -> PgConfig {
    let mut cfg = if let Some(ref uri) = conn.uri {
        uri.parse::<PgConfig>().unwrap_or_else(|_| PgConfig::new())
    } else {
        PgConfig::new()
    };

    if conn.uri.is_none() {
        cfg.host(&conn.host);
        cfg.port(conn.port);
        if let Some(ref u) = conn.username {
            cfg.user(u);
        }
        if let Some(ref p) = conn.password {
            cfg.password(p);
        }
    }

    if let Some(db) = database_override.filter(|s| !s.is_empty()) {
        cfg.dbname(db);
    } else if let Some(ref db) = conn.database {
        if !db.is_empty() {
            cfg.dbname(db);
        }
    } else if cfg.get_dbname().is_none() {
        cfg.dbname("postgres");
    }

    cfg.connect_timeout(Duration::from_secs(8));
    cfg.application_name("Strata");
    cfg
}

pub fn should_use_pg_tls(conn: &ConnectionConfig) -> bool {
    if conn.ssl {
        return true;
    }
    if let Some(ref uri) = conn.uri {
        let lower = uri.to_lowercase();
        if lower.contains("sslmode=require")
            || lower.contains("sslmode=verify-ca")
            || lower.contains("sslmode=verify-full")
            || lower.contains("ssl=true")
        {
            return true;
        }
    }
    false
}

pub fn build_mongo_uri(conn: &ConnectionConfig) -> String {
    if let Some(ref uri) = conn.uri {
        if !uri.trim().is_empty() {
            return uri.trim().to_string();
        }
    }

    let auth = match conn.username.as_deref() {
        Some(u) if !u.is_empty() => {
            let eu = percent_encode(u);
            match conn.password.as_deref() {
                Some(p) if !p.is_empty() => format!("{}:{}@", eu, percent_encode(p)),
                _ => format!("{}@", eu),
            }
        }
        _ => String::new(),
    };

    let db_path = match conn.database.as_deref() {
        Some(db) if !db.is_empty() => format!("/{}", percent_encode(db)),
        _ => "/".to_string(),
    };

    let mut params = Vec::new();
    if let Some(ref auth_src) = conn.auth_source {
        if !auth_src.is_empty() {
            params.push(format!("authSource={}", percent_encode(auth_src)));
        }
    }
    if conn.ssl {
        params.push("tls=true".to_string());
    }

    let query = if params.is_empty() {
        String::new()
    } else {
        format!("?{}", params.join("&"))
    };

    format!("mongodb://{}{}:{}{}{}", auth, conn.host, conn.port, db_path, query)
}

pub struct PoolManager {
    pg_pools: RwLock<HashMap<String, Pool>>,
    mongo_clients: RwLock<HashMap<String, MongoClient>>,
}

impl PoolManager {
    pub fn new() -> Self {
        Self {
            pg_pools: RwLock::new(HashMap::new()),
            mongo_clients: RwLock::new(HashMap::new()),
        }
    }

    pub async fn get_pg_pool(
        &self,
        conn: &ConnectionConfig,
        database_override: Option<&str>,
    ) -> ApiResult<Pool> {
        let db_key = database_override
            .filter(|s| !s.is_empty())
            .or(conn.database.as_deref())
            .unwrap_or("postgres");
        let cache_key = format!("{}::{}", conn.id, db_key);

        {
            let guard = self.pg_pools.read().await;
            if let Some(pool) = guard.get(&cache_key) {
                return Ok(pool.clone());
            }
        }

        let pg_cfg = build_pg_config(conn, database_override);
        let mgr_cfg = ManagerConfig {
            recycling_method: RecyclingMethod::Fast,
        };

        let pool = if should_use_pg_tls(conn) {
            let mgr = Manager::from_config(pg_cfg, make_rustls_connector(), mgr_cfg);
            Pool::builder(mgr)
                .max_size(12)
                .build()
                .map_err(|e| ApiError::database(format!("Failed to build Postgres TLS pool: {}", e)))?
        } else {
            let mgr = Manager::from_config(pg_cfg, NoTls, mgr_cfg);
            Pool::builder(mgr)
                .max_size(12)
                .build()
                .map_err(|e| ApiError::database(format!("Failed to build Postgres pool: {}", e)))?
        };

        let mut guard = self.pg_pools.write().await;
        guard.insert(cache_key, pool.clone());
        Ok(pool)
    }

    pub async fn get_mongo_client(&self, conn: &ConnectionConfig) -> ApiResult<MongoClient> {
        {
            let guard = self.mongo_clients.read().await;
            if let Some(client) = guard.get(&conn.id) {
                return Ok(client.clone());
            }
        }

        let uri = build_mongo_uri(conn);
        let mut opts = ClientOptions::parse(&uri)
            .await
            .map_err(|e| ApiError::database(format!("Invalid MongoDB connection options: {}", e)))?;
        opts.connect_timeout = Some(Duration::from_secs(8));
        opts.server_selection_timeout = Some(Duration::from_secs(8));
        opts.app_name = Some("Strata".to_string());

        let client = MongoClient::with_options(opts)
            .map_err(|e| ApiError::database(format!("Failed to initialize MongoDB client: {}", e)))?;

        let mut guard = self.mongo_clients.write().await;
        guard.insert(conn.id.clone(), client.clone());
        Ok(client)
    }

    pub async fn invalidate_connection(&self, connection_id: &str) {
        let prefix = format!("{}::", connection_id);
        {
            let mut guard = self.pg_pools.write().await;
            guard.retain(|k, _| !k.starts_with(&prefix));
        }
        {
            let mut guard = self.mongo_clients.write().await;
            guard.remove(connection_id);
        }
    }
}
