mod api;
mod discovery;
mod error;
mod models;
mod mongo;
mod pools;
mod postgres;
mod safety;
mod store;
mod uri;

use api::{build_router, AppState, SERVER_VERSION};
use pools::PoolManager;
use rand::RngCore;
use std::sync::Arc;
use store::LocalStore;
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::window::Color;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::net::TcpListener;

#[cfg(target_os = "macos")]
use tauri::{LogicalPosition, TitleBarStyle};

fn generate_auth_token() -> String {
    let mut buf = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

fn node_platform_name() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "darwin"
    }
    #[cfg(target_os = "windows")]
    {
        "win32"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "linux"
    }
}

fn build_init_script(api_base_url: &str, auth_token: &str) -> String {
    let platform = node_platform_name();
    format!(
        r#"
(function() {{
  const listeners = new Set();
  window.__strataEmitMenuAction = function(action) {{
    listeners.forEach(function(fn) {{
      try {{ fn(action); }} catch (e) {{ console.error(e); }}
    }});
  }};
  Object.defineProperty(window, 'strataDesktop', {{
    value: Object.freeze({{
      apiBaseUrl: {api_base_url:?},
      authToken: {auth_token:?},
      platform: {platform:?},
      version: {version:?},
      isDesktop: true,
      onMenuAction: function(callback) {{
        listeners.add(callback);
        return function() {{ listeners.delete(callback); }};
      }}
    }}),
    writable: false,
    configurable: false
  }});
}})();
"#,
        api_base_url = api_base_url,
        auth_token = auth_token,
        platform = platform,
        version = SERVER_VERSION,
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let auth_token = generate_auth_token();
    let store = LocalStore::new(None);
    let pools = PoolManager::new();
    let state = Arc::new(AppState {
        store,
        pools,
        auth_token: auth_token.clone(),
    });

    tauri::Builder::default()
        .setup(move |app| {
            // Bind ephemeral localhost port immediately (< 1ms) before opening window
            let (port, listener) = tauri::async_runtime::block_on(async {
                let listener = TcpListener::bind("127.0.0.1:0")
                    .await
                    .expect("Failed to bind local Strata API port");
                let port = listener
                    .local_addr()
                    .expect("Failed to read bound port")
                    .port();
                (port, listener)
            });

            let router = build_router(state.clone());
            tauri::async_runtime::spawn(async move {
                if let Err(err) = axum::serve(listener, router).await {
                    eprintln!("[strata-rust] embedded API server exited: {}", err);
                }
            });

            let api_base_url = format!("http://127.0.0.1:{}", port);
            let init_script = build_init_script(&api_base_url, &auth_token);

            // Build native application menu with shortcuts
            let new_conn = MenuItemBuilder::with_id("new-connection", "New Connection")
                .accelerator("CmdOrCtrl+Shift+N")
                .build(app)?;
            let new_query = MenuItemBuilder::with_id("new-query", "New Query")
                .accelerator("CmdOrCtrl+T")
                .build(app)?;

            let file_menu = SubmenuBuilder::new(app, "File")
                .item(&new_conn)
                .item(&new_query)
                .separator()
                .item(&PredefinedMenuItem::close_window(app, None)?)
                .build()?;

            let edit_menu = SubmenuBuilder::new(app, "Edit")
                .undo()
                .redo()
                .separator()
                .cut()
                .copy()
                .paste()
                .select_all()
                .build()?;

            let window_menu = SubmenuBuilder::new(app, "Window")
                .minimize()
                .maximize()
                .separator()
                .close_window()
                .build()?;

            #[cfg(target_os = "macos")]
            let menu = {
                let app_menu = SubmenuBuilder::new(app, "Strata")
                    .about(None)
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?;
                MenuBuilder::new(app)
                    .item(&app_menu)
                    .item(&file_menu)
                    .item(&edit_menu)
                    .item(&window_menu)
                    .build()?
            };

            #[cfg(not(target_os = "macos"))]
            let menu = MenuBuilder::new(app)
                .item(&file_menu)
                .item(&edit_menu)
                .item(&window_menu)
                .build()?;

            app.set_menu(menu)?;

            app.on_menu_event(|app_handle, event| {
                let action = match event.id().as_ref() {
                    "new-connection" => Some("new-connection"),
                    "new-query" => Some("new-query"),
                    _ => None,
                };
                if let Some(act) = action {
                    if let Some(win) = app_handle.get_webview_window("main") {
                        let js = format!(
                            "window.__strataEmitMenuAction && window.__strataEmitMenuAction({:?});",
                            act
                        );
                        let _ = win.eval(&js);
                    }
                }
            });

            // Create main window with instant dark background and synchronous desktop bridge
            let mut builder = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App("index.html".into()),
            )
            .title("Strata")
            .inner_size(1360.0, 860.0)
            .min_inner_size(960.0, 620.0)
            .center()
            .background_color(Color(20, 5, 3, 255))
            .initialization_script(&init_script);

            #[cfg(target_os = "macos")]
            {
                builder = builder
                    .title_bar_style(TitleBarStyle::Overlay)
                    .hidden_title(true)
                    .traffic_light_position(LogicalPosition::new(14.0, 20.0));
            }

            builder.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Strata");
}

#[cfg(test)]
mod tests {
    use super::safety::{analyze_mongo_safety, analyze_sql_safety, SafetyLevel};
    use super::uri::{extract_uri_from_input, parse_connection_uri};
    use crate::models::DatabaseEngine;

    #[test]
    fn test_uri_extraction_and_parsing() {
        let env_line = r#"DATABASE_URL="postgres://admin:secret@localhost:5439/commerce_demo?sslmode=require""#;
        let extracted = extract_uri_from_input(env_line);
        assert_eq!(
            extracted,
            "postgres://admin:secret@localhost:5439/commerce_demo?sslmode=require"
        );
        let parsed = parse_connection_uri(&extracted).unwrap();
        assert_eq!(parsed.engine, DatabaseEngine::Postgres);
        assert_eq!(parsed.host, "localhost");
        assert_eq!(parsed.port, 5439);
        assert_eq!(parsed.database.as_deref(), Some("commerce_demo"));
        assert_eq!(parsed.username.as_deref(), Some("admin"));
        assert_eq!(parsed.password.as_deref(), Some("secret"));
        assert!(parsed.ssl);
    }

    #[test]
    fn test_sql_and_mongo_safety() {
        assert_eq!(analyze_sql_safety("SELECT * FROM users").level, SafetyLevel::Safe);
        assert_eq!(analyze_sql_safety("DELETE FROM users").level, SafetyLevel::Destructive);
        assert_eq!(
            analyze_sql_safety("DELETE FROM users WHERE id = 1").level,
            SafetyLevel::Write
        );
        assert_eq!(analyze_sql_safety("DROP TABLE orders").level, SafetyLevel::Destructive);
        assert_eq!(
            analyze_mongo_safety("deleteMany", None, None).level,
            SafetyLevel::Destructive
        );
        assert_eq!(
            analyze_mongo_safety("find", None, None).level,
            SafetyLevel::Safe
        );
    }

    #[test]
    fn test_encrypted_store_roundtrip() {
        let dir = std::env::temp_dir().join(format!("strata-rust-test-{}", uuid::Uuid::new_v4()));
        let store = super::store::LocalStore::new(Some(dir.clone()));
        let created = store
            .create_connection(crate::models::CreateConnectionInput {
                name: "Local PG".to_string(),
                engine: DatabaseEngine::Postgres,
                environment: None,
                color: None,
                read_only: Some(true),
                uri: Some("postgres://admin:supersecret@127.0.0.1:5439/commerce_demo".to_string()),
                host: None,
                port: None,
                database: None,
                username: None,
                password: None,
                auth_source: None,
                ssl: None,
            })
            .unwrap();

        let raw_file = std::fs::read_to_string(dir.join("store.json")).unwrap();
        assert!(!raw_file.contains("supersecret"), "Secret must be encrypted on disk");
        assert!(raw_file.contains("enc:v1:"), "Secret must use enc:v1 format");

        let loaded = store.get_connection(&created.id).unwrap();
        assert_eq!(loaded.password.as_deref(), Some("supersecret"));
        assert_eq!(loaded.host, "127.0.0.1");
        assert_eq!(loaded.port, 5439);
        assert!(loaded.read_only);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
