use crate::error::{ApiError, ApiResult};
use crate::models::{
    ConnectionConfig, CreateConnectionInput, CreateSavedQueryInput, DatabaseEngine,
    EnvironmentTag, QueryHistoryEntry, SafeConnection, SavedQuery, UpdateConnectionInput,
};
use crate::uri::{format_connection_target, parse_connection_uri};
use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use uuid::Uuid;

const ENC_PREFIX: &str = "enc:v1:";
const MAX_HISTORY_ENTRIES: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoreData {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    connections: Vec<ConnectionConfig>,
    #[serde(default)]
    history: Vec<QueryHistoryEntry>,
    #[serde(default)]
    saved_queries: Vec<SavedQuery>,
}

fn default_version() -> u32 {
    1
}

impl Default for StoreData {
    fn default() -> Self {
        Self {
            version: 1,
            connections: Vec::new(),
            history: Vec::new(),
            saved_queries: Vec::new(),
        }
    }
}

pub fn default_color_for_engine(engine: DatabaseEngine) -> &'static str {
    match engine {
        DatabaseEngine::Postgres => "#3b82f6",
        DatabaseEngine::Mongodb => "#10b981",
    }
}

pub fn default_port_for_engine(engine: DatabaseEngine) -> u16 {
    match engine {
        DatabaseEngine::Postgres => 5432,
        DatabaseEngine::Mongodb => 27017,
    }
}

pub fn to_safe_connection(conn: &ConnectionConfig) -> SafeConnection {
    SafeConnection {
        id: conn.id.clone(),
        name: conn.name.clone(),
        engine: conn.engine,
        environment: conn.environment,
        color: conn.color.clone(),
        read_only: conn.read_only,
        host: conn.host.clone(),
        port: conn.port,
        database: conn.database.clone(),
        username: conn.username.clone(),
        auth_source: conn.auth_source.clone(),
        ssl: conn.ssl,
        has_password: conn.password.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
        has_uri: conn.uri.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
        display_target: format_connection_target(&conn.host, conn.port, conn.database.as_deref()),
        created_at: conn.created_at.clone(),
        updated_at: conn.updated_at.clone(),
        last_connected_at: conn.last_connected_at.clone(),
    }
}

pub struct LocalStore {
    data_dir: PathBuf,
    store_path: PathBuf,
    key_path: PathBuf,
    cached_key: Mutex<Option<[u8; 32]>>,
    io_lock: Mutex<()>,
}

impl LocalStore {
    pub fn new(data_dir: Option<PathBuf>) -> Self {
        let resolved_dir = data_dir
            .or_else(|| std::env::var("STRATA_DATA_DIR").ok().map(PathBuf::from))
            .unwrap_or_else(|| {
                dirs::home_dir()
                    .unwrap_or_else(|| PathBuf::from("."))
                    .join(".strata")
            });
        let store_path = resolved_dir.join("store.json");
        let key_path = resolved_dir.join(".master.key");
        Self {
            data_dir: resolved_dir,
            store_path,
            key_path,
            cached_key: Mutex::new(None),
            io_lock: Mutex::new(()),
        }
    }

    fn ensure_dir(&self) -> ApiResult<()> {
        if !self.data_dir.exists() {
            fs::create_dir_all(&self.data_dir)
                .map_err(|e| ApiError::internal(format!("Failed to create data dir: {}", e)))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&self.data_dir, fs::Permissions::from_mode(0o700));
            }
        }
        Ok(())
    }

    fn get_master_key(&self) -> ApiResult<[u8; 32]> {
        let mut guard = self.cached_key.lock().unwrap();
        if let Some(k) = *guard {
            return Ok(k);
        }

        if let Ok(env_secret) = std::env::var("STRATA_SECRET") {
            if !env_secret.is_empty() {
                let mut hasher = Sha256::new();
                hasher.update(env_secret.as_bytes());
                let digest = hasher.finalize();
                let mut key = [0u8; 32];
                key.copy_from_slice(&digest);
                *guard = Some(key);
                return Ok(key);
            }
        }

        self.ensure_dir()?;

        if self.key_path.exists() {
            if let Ok(raw) = fs::read_to_string(&self.key_path) {
                if let Ok(bytes) = hex::decode(raw.trim()) {
                    if bytes.len() == 32 {
                        let mut key = [0u8; 32];
                        key.copy_from_slice(&bytes);
                        *guard = Some(key);
                        return Ok(key);
                    }
                }
            }
        }

        let mut key = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        let tmp_path = self.data_dir.join(format!(".master.key.{}.tmp", Uuid::new_v4()));
        fs::write(&tmp_path, hex::encode(key))
            .map_err(|e| ApiError::internal(format!("Failed to write master key: {}", e)))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
        }
        fs::rename(&tmp_path, &self.key_path)
            .map_err(|e| ApiError::internal(format!("Failed to persist master key: {}", e)))?;
        *guard = Some(key);
        Ok(key)
    }

    fn encrypt_secret(&self, value: Option<String>) -> ApiResult<Option<String>> {
        let Some(val) = value else {
            return Ok(None);
        };
        if val.is_empty() || val.starts_with(ENC_PREFIX) {
            return Ok(Some(val));
        }

        let key = self.get_master_key()?;
        let cipher = Aes256Gcm::new_from_slice(&key)
            .map_err(|e| ApiError::internal(format!("Cipher init error: {}", e)))?;
        let mut iv = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut iv);
        let nonce = Nonce::from_slice(&iv);

        let encrypted = cipher
            .encrypt(nonce, val.as_bytes())
            .map_err(|e| ApiError::internal(format!("Encryption failed: {}", e)))?;
        // aes-gcm appends the 16-byte authentication tag to the end of ciphertext
        let tag_start = encrypted.len().saturating_sub(16);
        let ciphertext = &encrypted[..tag_start];
        let auth_tag = &encrypted[tag_start..];

        Ok(Some(format!(
            "{}{}:{}:{}",
            ENC_PREFIX,
            hex::encode(iv),
            hex::encode(auth_tag),
            hex::encode(ciphertext)
        )))
    }

    fn decrypt_secret(&self, value: Option<String>) -> Option<String> {
        let val = value?;
        if val.is_empty() || !val.starts_with(ENC_PREFIX) {
            return Some(val);
        }

        let payload = &val[ENC_PREFIX.len()..];
        let parts: Vec<&str> = payload.split(':').collect();
        if parts.len() != 3 {
            return None;
        }

        let iv = hex::decode(parts[0]).ok()?;
        let tag = hex::decode(parts[1]).ok()?;
        let ciphertext = hex::decode(parts[2]).ok()?;
        if iv.len() != 12 || tag.len() != 16 {
            return None;
        }

        let key = self.get_master_key().ok()?;
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        let nonce = Nonce::from_slice(&iv);

        let mut combined = Vec::with_capacity(ciphertext.len() + tag.len());
        combined.extend_from_slice(&ciphertext);
        combined.extend_from_slice(&tag);

        let plaintext = cipher.decrypt(nonce, combined.as_ref()).ok()?;
        String::from_utf8(plaintext).ok()
    }

    fn decrypt_connection(&self, mut conn: ConnectionConfig) -> ConnectionConfig {
        conn.password = self.decrypt_secret(conn.password);
        conn.uri = self.decrypt_secret(conn.uri);
        conn
    }

    fn encrypt_connection(&self, mut conn: ConnectionConfig) -> ApiResult<ConnectionConfig> {
        conn.password = self.encrypt_secret(conn.password)?;
        conn.uri = self.encrypt_secret(conn.uri)?;
        Ok(conn)
    }

    fn read_raw(&self) -> StoreData {
        if !self.store_path.exists() {
            return StoreData::default();
        }
        match fs::read_to_string(&self.store_path) {
            Ok(content) if !content.trim().is_empty() => {
                serde_json::from_str(&content).unwrap_or_default()
            }
            _ => StoreData::default(),
        }
    }

    fn write_raw(&self, data: &StoreData) -> ApiResult<()> {
        self.ensure_dir()?;
        let tmp_path = self.data_dir.join(format!("store.json.{}.tmp", Uuid::new_v4()));
        let serialized = serde_json::to_string_pretty(data)
            .map_err(|e| ApiError::internal(format!("Failed to serialize store: {}", e)))?;
        fs::write(&tmp_path, serialized)
            .map_err(|e| ApiError::internal(format!("Failed to write store: {}", e)))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
        }
        fs::rename(&tmp_path, &self.store_path)
            .map_err(|e| ApiError::internal(format!("Failed to rename store: {}", e)))?;
        Ok(())
    }

    pub fn list_connections(&self) -> Vec<ConnectionConfig> {
        let _lock = self.io_lock.lock().unwrap();
        let data = self.read_raw();
        data.connections
            .into_iter()
            .map(|c| self.decrypt_connection(c))
            .collect()
    }

    pub fn get_connection(&self, id: &str) -> Option<ConnectionConfig> {
        let _lock = self.io_lock.lock().unwrap();
        let data = self.read_raw();
        data.connections
            .into_iter()
            .find(|c| c.id == id)
            .map(|c| self.decrypt_connection(c))
    }

    pub fn create_connection(&self, input: CreateConnectionInput) -> ApiResult<ConnectionConfig> {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err(ApiError::bad_request(
                "VALIDATION_ERROR",
                "Connection name is required",
            ));
        }

        let uri = input
            .uri
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let parsed = if let Some(ref u) = uri {
            let p = parse_connection_uri(u).map_err(|e| ApiError::bad_request("INVALID_URI", e))?;
            if p.engine != input.engine {
                return Err(ApiError::bad_request(
                    "ENGINE_MISMATCH",
                    format!(
                        "URI protocol is for {}, but connection engine is {}",
                        p.engine, input.engine
                    ),
                ));
            }
            Some(p)
        } else {
            None
        };

        let now = Utc::now().to_rfc3339();
        let conn = ConnectionConfig {
            id: Uuid::new_v4().to_string(),
            name,
            engine: input.engine,
            environment: input.environment.unwrap_or(EnvironmentTag::Local),
            color: input
                .color
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| default_color_for_engine(input.engine).to_string()),
            read_only: input.read_only.unwrap_or(false),
            uri,
            host: input
                .host
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(|| parsed.as_ref().map(|p| p.host.clone()))
                .unwrap_or_else(|| "localhost".to_string()),
            port: input
                .port
                .or_else(|| parsed.as_ref().map(|p| p.port))
                .unwrap_or_else(|| default_port_for_engine(input.engine)),
            database: input
                .database
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(|| parsed.as_ref().and_then(|p| p.database.clone())),
            username: input
                .username
                .filter(|s| !s.is_empty())
                .or_else(|| parsed.as_ref().and_then(|p| p.username.clone())),
            password: input
                .password
                .filter(|s| !s.is_empty())
                .or_else(|| parsed.as_ref().and_then(|p| p.password.clone())),
            auth_source: input
                .auth_source
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(|| parsed.as_ref().and_then(|p| p.auth_source.clone())),
            ssl: input
                .ssl
                .or_else(|| parsed.as_ref().map(|p| p.ssl))
                .unwrap_or(false),
            created_at: now.clone(),
            updated_at: now,
            last_connected_at: None,
        };

        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        data.connections.push(self.encrypt_connection(conn.clone())?);
        self.write_raw(&data)?;
        Ok(conn)
    }

    pub fn update_connection(
        &self,
        id: &str,
        input: UpdateConnectionInput,
    ) -> ApiResult<Option<ConnectionConfig>> {
        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        let Some(idx) = data.connections.iter().position(|c| c.id == id) else {
            return Ok(None);
        };

        let existing = self.decrypt_connection(data.connections[idx].clone());
        let next_engine = input.engine.unwrap_or(existing.engine);

        let mut next_uri = existing.uri.clone();
        let mut parsed = None;
        if let Some(raw_uri) = input.uri {
            let trimmed = raw_uri.trim().to_string();
            if trimmed.is_empty() {
                next_uri = None;
            } else {
                let p = parse_connection_uri(&trimmed)
                    .map_err(|e| ApiError::bad_request("INVALID_URI", e))?;
                if p.engine != next_engine {
                    return Err(ApiError::bad_request(
                        "ENGINE_MISMATCH",
                        format!(
                            "URI protocol is for {}, but connection engine is {}",
                            p.engine, next_engine
                        ),
                    ));
                }
                parsed = Some(p);
                next_uri = Some(trimmed);
            }
        }

        let updated = ConnectionConfig {
            id: existing.id,
            name: input
                .name
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(existing.name),
            engine: next_engine,
            environment: input.environment.unwrap_or(existing.environment),
            color: input
                .color
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(existing.color),
            read_only: input.read_only.unwrap_or(existing.read_only),
            uri: next_uri,
            host: match input.host {
                Some(h) if !h.trim().is_empty() => h.trim().to_string(),
                _ => parsed
                    .as_ref()
                    .map(|p| p.host.clone())
                    .unwrap_or(existing.host),
            },
            port: input
                .port
                .or_else(|| parsed.as_ref().map(|p| p.port))
                .unwrap_or(existing.port),
            database: match input.database {
                Some(db) => {
                    let t = db.trim().to_string();
                    if t.is_empty() { None } else { Some(t) }
                }
                None => parsed
                    .as_ref()
                    .and_then(|p| p.database.clone())
                    .or(existing.database),
            },
            username: match input.username {
                Some(u) => {
                    if u.is_empty() { None } else { Some(u) }
                }
                None => parsed
                    .as_ref()
                    .and_then(|p| p.username.clone())
                    .or(existing.username),
            },
            password: match input.password {
                Some(p) => {
                    if p.is_empty() { None } else { Some(p) }
                }
                None => parsed
                    .as_ref()
                    .and_then(|p| p.password.clone())
                    .or(existing.password),
            },
            auth_source: match input.auth_source {
                Some(a) => {
                    let t = a.trim().to_string();
                    if t.is_empty() { None } else { Some(t) }
                }
                None => parsed
                    .as_ref()
                    .and_then(|p| p.auth_source.clone())
                    .or(existing.auth_source),
            },
            ssl: input
                .ssl
                .or_else(|| parsed.as_ref().map(|p| p.ssl))
                .unwrap_or(existing.ssl),
            created_at: existing.created_at,
            updated_at: Utc::now().to_rfc3339(),
            last_connected_at: existing.last_connected_at,
        };

        data.connections[idx] = self.encrypt_connection(updated.clone())?;
        self.write_raw(&data)?;
        Ok(Some(updated))
    }

    pub fn delete_connection(&self, id: &str) -> ApiResult<bool> {
        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        let before = data.connections.len();
        data.connections.retain(|c| c.id != id);
        if data.connections.len() == before {
            return Ok(false);
        }
        self.write_raw(&data)?;
        Ok(true)
    }

    pub fn touch_connection_last_used(&self, id: &str) {
        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        if let Some(conn) = data.connections.iter_mut().find(|c| c.id == id) {
            conn.last_connected_at = Some(Utc::now().to_rfc3339());
            let _ = self.write_raw(&data);
        }
    }

    pub fn list_history(&self, connection_id: Option<&str>, limit: usize) -> Vec<QueryHistoryEntry> {
        let _lock = self.io_lock.lock().unwrap();
        let data = self.read_raw();
        let clamped = limit.clamp(1, MAX_HISTORY_ENTRIES);
        data.history
            .into_iter()
            .filter(|e| connection_id.map(|cid| e.connection_id == cid).unwrap_or(true))
            .take(clamped)
            .collect()
    }

    pub fn add_history_entry(&self, entry: QueryHistoryEntry) {
        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        data.history.insert(0, entry);
        data.history.truncate(MAX_HISTORY_ENTRIES);
        let _ = self.write_raw(&data);
    }

    pub fn clear_history(&self, connection_id: Option<&str>) -> ApiResult<()> {
        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        match connection_id {
            Some(cid) => data.history.retain(|e| e.connection_id != cid),
            None => data.history.clear(),
        }
        self.write_raw(&data)
    }

    pub fn list_saved_queries(&self, engine: Option<DatabaseEngine>) -> Vec<SavedQuery> {
        let _lock = self.io_lock.lock().unwrap();
        let data = self.read_raw();
        match engine {
            Some(eng) => data
                .saved_queries
                .into_iter()
                .filter(|q| q.engine == eng)
                .collect(),
            None => data.saved_queries,
        }
    }

    pub fn create_saved_query(&self, input: CreateSavedQueryInput) -> ApiResult<SavedQuery> {
        let now = Utc::now().to_rfc3339();
        let query = SavedQuery {
            id: Uuid::new_v4().to_string(),
            name: input.name.trim().to_string(),
            description: input
                .description
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
            engine: input.engine,
            connection_id: input.connection_id.filter(|s| !s.is_empty()),
            database: input.database.filter(|s| !s.is_empty()),
            collection: input.collection.filter(|s| !s.is_empty()),
            query: input.query,
            tags: input.tags.unwrap_or_default(),
            created_at: now.clone(),
            updated_at: now,
        };

        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        data.saved_queries.insert(0, query.clone());
        self.write_raw(&data)?;
        Ok(query)
    }

    pub fn delete_saved_query(&self, id: &str) -> ApiResult<bool> {
        let _lock = self.io_lock.lock().unwrap();
        let mut data = self.read_raw();
        let before = data.saved_queries.len();
        data.saved_queries.retain(|q| q.id != id);
        if data.saved_queries.len() == before {
            return Ok(false);
        }
        self.write_raw(&data)?;
        Ok(true)
    }
}
