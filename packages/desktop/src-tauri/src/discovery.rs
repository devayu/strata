use crate::models::{DatabaseEngine, DiscoveredDatabase};
use crate::uri::percent_encode;
use futures_util::future::join_all;
use once_cell::sync::Lazy;
use regex::Regex;
use serde::Deserialize;
use std::collections::HashMap;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::process::Command;
use tokio::time::timeout;

const PORT_PROBE_TIMEOUT: Duration = Duration::from_millis(250);
const DOCKER_TIMEOUT: Duration = Duration::from_millis(1500);

static PG_IMG_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^(postgres|postgresql|postgis|timescaledb(-ha)?|pgvector)$").unwrap());
static MONGO_IMG_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(mongo|mongodb|mongodb-community-server|mongodb-enterprise-server)$").unwrap()
});
static CONTAINER_PORT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(\d+)(?:-\d+)?/(tcp|udp)$").unwrap());
static HOST_PORT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(\d+)").unwrap());

const EXCLUDED_TERMS: &[&str] = &[
    "exporter", "express", "admin", "bouncer", "proxy", "backup", "migrate", "client", "cli",
    "compass", "studio",
];

struct LocalPortSpec {
    engine: DatabaseEngine,
    port: u16,
    default_port: u16,
    base_name: &'static str,
}

const LOCAL_PROBES: &[LocalPortSpec] = &[
    LocalPortSpec {
        engine: DatabaseEngine::Postgres,
        port: 5432,
        default_port: 5432,
        base_name: "Local PostgreSQL",
    },
    LocalPortSpec {
        engine: DatabaseEngine::Postgres,
        port: 5433,
        default_port: 5432,
        base_name: "Local PostgreSQL",
    },
    LocalPortSpec {
        engine: DatabaseEngine::Postgres,
        port: 5439,
        default_port: 5432,
        base_name: "Local PostgreSQL",
    },
    LocalPortSpec {
        engine: DatabaseEngine::Mongodb,
        port: 27017,
        default_port: 27017,
        base_name: "Local MongoDB",
    },
    LocalPortSpec {
        engine: DatabaseEngine::Mongodb,
        port: 27018,
        default_port: 27017,
        base_name: "Local MongoDB",
    },
    LocalPortSpec {
        engine: DatabaseEngine::Mongodb,
        port: 27019,
        default_port: 27017,
        base_name: "Local MongoDB",
    },
];

#[derive(Deserialize)]
struct DockerPsRow {
    #[serde(rename = "ID")]
    id: Option<String>,
    #[serde(rename = "Image")]
    image: Option<String>,
    #[serde(rename = "Names")]
    names: Option<String>,
    #[serde(rename = "Ports")]
    ports: Option<String>,
}

#[derive(Deserialize)]
struct DockerInspectEntry {
    #[serde(rename = "Id")]
    id: Option<String>,
    #[serde(rename = "Name")]
    name: Option<String>,
    #[serde(rename = "Config")]
    config: Option<DockerInspectConfig>,
}

#[derive(Deserialize)]
struct DockerInspectConfig {
    #[serde(rename = "Env")]
    env: Option<Vec<String>>,
}

struct PortMapping {
    host: String,
    port: u16,
    container_port: u16,
    is_local: bool,
}

fn detect_engine_from_image(image: &str) -> Option<DatabaseEngine> {
    let without_digest = image.split('@').next().unwrap_or("");
    let without_tag = without_digest.split(':').next().unwrap_or("");
    let repo = without_tag.trim().to_lowercase();
    if repo.is_empty() {
        return None;
    }

    let base = repo.rsplit('/').next().unwrap_or(&repo);
    if EXCLUDED_TERMS.iter().any(|t| base.contains(t)) {
        return None;
    }

    if repo == "supabase/postgres"
        || repo.ends_with("/supabase/postgres")
        || PG_IMG_RE.is_match(base)
        || repo.contains("postgis/")
        || repo.contains("timescale/")
        || repo.contains("pgvector/")
    {
        return Some(DatabaseEngine::Postgres);
    }

    if MONGO_IMG_RE.is_match(base) {
        return Some(DatabaseEngine::Mongodb);
    }

    None
}

fn parse_published_port(ports_raw: &str, preferred_container_port: u16) -> Option<PortMapping> {
    if ports_raw.is_empty() {
        return None;
    }

    let mut mappings = Vec::new();
    for raw_part in ports_raw.split(',') {
        let part = raw_part.trim();
        let Some((host_part, container_part)) = part.split_once("->") else {
            continue;
        };
        let Some(caps) = CONTAINER_PORT_RE.captures(container_part.trim()) else {
            continue;
        };
        if caps.get(2).map(|m| m.as_str().to_lowercase()).as_deref() != Some("tcp") {
            continue;
        }
        let Ok(container_port) = caps[1].parse::<u16>() else {
            continue;
        };

        let host_trimmed = host_part.trim();
        let (raw_host, port_str) = match host_trimmed.rfind(':') {
            Some(idx) => (host_trimmed[..idx].trim(), host_trimmed[idx + 1..].trim()),
            None => ("", host_trimmed),
        };
        let Some(pcaps) = HOST_PORT_RE.captures(port_str) else {
            continue;
        };
        let Ok(port) = pcaps[1].parse::<u16>() else {
            continue;
        };

        let is_local = matches!(
            raw_host,
            "" | "0.0.0.0" | "127.0.0.1" | "localhost" | "::" | "[::]" | "::1" | "[::1]"
        );
        let host = if is_local {
            "127.0.0.1".to_string()
        } else {
            raw_host.trim_matches(|c| c == '[' || c == ']').to_string()
        };

        mappings.push(PortMapping {
            host,
            port,
            container_port,
            is_local,
        });
    }

    if mappings.is_empty() {
        return None;
    }

    if let Some(pos) = mappings
        .iter()
        .position(|m| m.container_port == preferred_container_port && m.is_local)
    {
        return Some(mappings.swap_remove(pos));
    }
    if let Some(pos) = mappings
        .iter()
        .position(|m| m.container_port == preferred_container_port)
    {
        return Some(mappings.swap_remove(pos));
    }
    if let Some(pos) = mappings.iter().position(|m| m.is_local) {
        return Some(mappings.swap_remove(pos));
    }
    Some(mappings.swap_remove(0))
}

fn build_discovered_uri(
    engine: DatabaseEngine,
    host: &str,
    port: u16,
    database: Option<&str>,
    username: Option<&str>,
    password: Option<&str>,
    auth_source: Option<&str>,
) -> String {
    let scheme = match engine {
        DatabaseEngine::Postgres => "postgres",
        DatabaseEngine::Mongodb => "mongodb",
    };

    let auth = match username {
        Some(u) => {
            let enc_u = percent_encode(u);
            match password {
                Some(p) => format!("{}:{}@", enc_u, percent_encode(p)),
                None => format!("{}@", enc_u),
            }
        }
        None => String::new(),
    };

    let db_path = match database {
        Some(db) if !db.is_empty() => format!("/{}", percent_encode(db)),
        _ => String::new(),
    };

    let query = match (engine, auth_source) {
        (DatabaseEngine::Mongodb, Some(src)) if !src.is_empty() => {
            let slash = if db_path.is_empty() { "/" } else { "" };
            format!("{}?authSource={}", slash, percent_encode(src))
        }
        _ => String::new(),
    };

    format!("{}://{}{}:{}{}{}", scheme, auth, host, port, db_path, query)
}

async fn inspect_docker_containers(ids: &[String]) -> HashMap<String, HashMap<String, String>> {
    let mut result = HashMap::new();
    if ids.is_empty() {
        return result;
    }

    let mut cmd = Command::new("docker");
    cmd.arg("inspect").args(ids);
    let Ok(Ok(output)) = timeout(DOCKER_TIMEOUT, cmd.output()).await else {
        return result;
    };
    if !output.status.success() {
        return result;
    }

    let Ok(entries) = serde_json::from_slice::<Vec<DockerInspectEntry>>(&output.stdout) else {
        return result;
    };

    for entry in entries {
        let mut env_map = HashMap::new();
        if let Some(env_list) = entry.config.and_then(|c| c.env) {
            for item in env_list {
                if let Some((k, v)) = item.split_once('=') {
                    env_map.insert(k.to_string(), v.to_string());
                }
            }
        }
        if let Some(id) = entry.id {
            if id.len() >= 12 {
                result.insert(id[..12].to_string(), env_map.clone());
            }
            result.insert(id, env_map.clone());
        }
        if let Some(name) = entry.name {
            result.insert(name.trim_start_matches('/').to_string(), env_map);
        }
    }

    result
}

async fn discover_docker_databases() -> Vec<DiscoveredDatabase> {
    let mut cmd = Command::new("docker");
    cmd.args(["ps", "--format", "{{json .}}"]);
    let Ok(Ok(output)) = timeout(DOCKER_TIMEOUT, cmd.output()).await else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut matched = Vec::new();

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(row) = serde_json::from_str::<DockerPsRow>(trimmed) else {
            continue;
        };
        let image = row.image.unwrap_or_default().trim().to_string();
        let Some(engine) = detect_engine_from_image(&image) else {
            continue;
        };
        let preferred_port = match engine {
            DatabaseEngine::Postgres => 5432,
            DatabaseEngine::Mongodb => 27017,
        };
        let Some(mapping) = parse_published_port(row.ports.as_deref().unwrap_or(""), preferred_port)
        else {
            continue;
        };
        let id = row.id.unwrap_or_default().trim().to_string();
        let container_name = row
            .names
            .unwrap_or_default()
            .trim()
            .trim_start_matches('/')
            .to_string();

        matched.push((id, container_name, image, engine, mapping));
    }

    if matched.is_empty() {
        return Vec::new();
    }

    let ids_to_inspect: Vec<String> = matched
        .iter()
        .filter(|(id, _, _, _, m)| m.is_local && !id.is_empty())
        .map(|(id, _, _, _, _)| id.clone())
        .collect();
    let env_map = inspect_docker_containers(&ids_to_inspect).await;

    let mut results = Vec::new();
    for (id, container_name, image, engine, mapping) in matched {
        let env = if mapping.is_local {
            env_map
                .get(&id)
                .or_else(|| env_map.get(&container_name))
                .cloned()
                .unwrap_or_default()
        } else {
            HashMap::new()
        };

        let mut database = None;
        let mut username = None;
        let mut password = None;
        let mut auth_source = None;

        if mapping.is_local {
            match engine {
                DatabaseEngine::Postgres => {
                    let pg_user = env.get("POSTGRES_USER").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    let pg_pass = env.get("POSTGRES_PASSWORD").cloned().filter(|s| !s.is_empty());
                    let pg_db = env.get("POSTGRES_DB").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    username = pg_user.clone().or_else(|| {
                        if pg_pass.is_some() || pg_db.is_some() {
                            Some("postgres".to_string())
                        } else {
                            None
                        }
                    });
                    password = pg_pass;
                    database = pg_db.or(pg_user);
                }
                DatabaseEngine::Mongodb => {
                    let mongo_db = env.get("MONGO_INITDB_DATABASE").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    let mongo_user = env.get("MONGO_INITDB_ROOT_USERNAME").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    let mongo_pass = env.get("MONGO_INITDB_ROOT_PASSWORD").cloned().filter(|s| !s.is_empty());
                    if mongo_user.is_some() || mongo_pass.is_some() {
                        auth_source = Some("admin".to_string());
                    }
                    database = mongo_db;
                    username = mongo_user;
                    password = mongo_pass;
                }
            }
        }

        let display_name = if !container_name.is_empty() {
            container_name.clone()
        } else {
            format!(
                "{} (:{})",
                match engine {
                    DatabaseEngine::Postgres => "Docker PostgreSQL",
                    DatabaseEngine::Mongodb => "Docker MongoDB",
                },
                mapping.port
            )
        };

        let uri = build_discovered_uri(
            engine,
            &mapping.host,
            mapping.port,
            database.as_deref(),
            username.as_deref(),
            password.as_deref(),
            auth_source.as_deref(),
        );

        results.push(DiscoveredDatabase {
            id: format!("docker:{}:{}:{}", engine, mapping.host, mapping.port),
            name: display_name,
            engine,
            host: mapping.host,
            port: mapping.port,
            source: "docker".to_string(),
            container_name: if container_name.is_empty() {
                None
            } else {
                Some(container_name)
            },
            image: Some(image),
            database,
            username,
            password,
            auth_source,
            uri,
        });
    }

    results
}

async fn discover_local_ports() -> Vec<DiscoveredDatabase> {
    let futures = LOCAL_PROBES.iter().map(|spec| async move {
        let addr = format!("127.0.0.1:{}", spec.port);
        let open = matches!(timeout(PORT_PROBE_TIMEOUT, TcpStream::connect(&addr)).await, Ok(Ok(_)));
        if !open {
            return None;
        }
        let name = if spec.port == spec.default_port {
            spec.base_name.to_string()
        } else {
            format!("{} (:{})", spec.base_name, spec.port)
        };
        Some(DiscoveredDatabase {
            id: format!("local-port:{}:127.0.0.1:{}", spec.engine, spec.port),
            name,
            engine: spec.engine,
            host: "127.0.0.1".to_string(),
            port: spec.port,
            source: "local-port".to_string(),
            container_name: None,
            image: None,
            database: None,
            username: None,
            password: None,
            auth_source: None,
            uri: build_discovered_uri(spec.engine, "127.0.0.1", spec.port, None, None, None, None),
        })
    });

    join_all(futures).await.into_iter().flatten().collect()
}

pub async fn discover_local_databases() -> Vec<DiscoveredDatabase> {
    let (docker_instances, local_instances) =
        tokio::join!(discover_docker_databases(), discover_local_ports());

    let mut by_key: HashMap<String, DiscoveredDatabase> = HashMap::new();
    for inst in docker_instances {
        let key = format!("{}:{}:{}", inst.engine, inst.host, inst.port);
        by_key.entry(key).or_insert(inst);
    }
    for inst in local_instances {
        let key = format!("{}:{}:{}", inst.engine, inst.host, inst.port);
        by_key.entry(key).or_insert(inst);
    }

    let mut list: Vec<DiscoveredDatabase> = by_key.into_values().collect();
    list.sort_by(|a, b| {
        let a_def = matches!(
            (a.engine, a.port),
            (DatabaseEngine::Postgres, 5432) | (DatabaseEngine::Mongodb, 27017)
        );
        let b_def = matches!(
            (b.engine, b.port),
            (DatabaseEngine::Postgres, 5432) | (DatabaseEngine::Mongodb, 27017)
        );
        b_def
            .cmp(&a_def)
            .then_with(|| {
                let a_ord = if a.engine == DatabaseEngine::Postgres { 0 } else { 1 };
                let b_ord = if b.engine == DatabaseEngine::Postgres { 0 } else { 1 };
                a_ord.cmp(&b_ord)
            })
            .then_with(|| a.port.cmp(&b.port))
            .then_with(|| a.name.cmp(&b.name))
    });

    list
}
