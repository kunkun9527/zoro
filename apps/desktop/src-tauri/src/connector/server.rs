// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use super::handlers;
use axum::{
    routing::{get, post},
    Router,
};
use std::sync::Arc;
use tauri::AppHandle;
use tower_http::cors::{Any, CorsLayer};

pub struct ConnectorState {
    pub app: AppHandle,
}

pub async fn run_server(
    app: AppHandle,
    port: u16,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let state = Arc::new(ConnectorState { app });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let router = Router::new()
        .route("/connector/ping", get(handlers::ping))
        .route("/connector/cli", post(cli_event))
        .route("/connector/focus", post(focus_event))
        .route("/connector/saveItem", post(handlers::save_item))
        .route("/connector/saveHtml", post(handlers::save_html))
        .route("/connector/status", get(handlers::status))
        .route("/connector/collections", get(handlers::list_collections))
        .layer(cors)
        .with_state(state);

    let addr = format!("127.0.0.1:{}", port);
    tracing::info!("Starting connector server on {}", addr);

    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, router).await?;

    Ok(())
}

#[derive(serde::Deserialize)]
struct CliEvent {
    data_dir: std::path::PathBuf,
    paper_id: Option<String>,
}

/// UI notification only; all data operations run in the shared SQLite library.
/// Refuse browser-origin requests (the connector's extension CORS is permissive)
/// and requests addressed to another library, including a custom CLI data-dir.
async fn cli_event(
    axum::extract::State(state): axum::extract::State<Arc<ConnectorState>>,
    headers: axum::http::HeaderMap,
    axum::Json(event): axum::Json<CliEvent>,
) -> axum::http::StatusCode {
    use axum::http::StatusCode;
    use tauri::{Emitter, Manager};
    if headers.contains_key("origin") {
        return StatusCode::FORBIDDEN;
    }
    let app_state = state.app.state::<crate::AppState>();
    let (Ok(expected), Ok(actual)) = (
        app_state.data_dir.canonicalize(),
        event.data_dir.canonicalize(),
    ) else {
        return StatusCode::FORBIDDEN;
    };
    if expected != actual {
        return StatusCode::FORBIDDEN;
    }
    if let Some(id) = event.paper_id {
        let row = {
            let Ok(db) = app_state.db.lock() else {
                return StatusCode::INTERNAL_SERVER_ERROR;
            };
            match zoro_db::queries::papers::get_paper(&db.conn, &id) {
                Ok(row) => row,
                Err(_) => return StatusCode::NOT_FOUND,
            }
        };
        if state
            .app
            .emit(
                "cli-open-paper",
                serde_json::json!({"id":row.id,"title":row.title,"hasPdf":row.pdf_downloaded}),
            )
            .is_err()
        {
            return StatusCode::INTERNAL_SERVER_ERROR;
        }
    } else if state.app.emit("paper-saved", ()).is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    StatusCode::NO_CONTENT
}

/// Native-only wake-up protocol. Require the same canonical library identity,
/// a UUID challenge, and successful scheduling of the actual window focus.
async fn focus_event(
    axum::extract::State(state): axum::extract::State<Arc<ConnectorState>>,
    headers: axum::http::HeaderMap,
    axum::Json(event): axum::Json<zoro_core::desktop::FocusRequest>,
) -> axum::response::Response {
    use axum::{http::StatusCode, response::IntoResponse};
    use tauri::Manager;
    let app = &state.app;
    if headers.contains_key("origin")
        || !event.matches(&app.state::<crate::AppState>().data_dir)
        || crate::desktop::allow_exit(app)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    if app
        .run_on_main_thread(move || {
            let _ = tx.send(crate::desktop::focus(&handle).is_ok());
        })
        .is_err()
    {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    if !matches!(rx.await, Ok(true)) {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    (StatusCode::NO_CONTENT, [("x-zoro-focus-ack", event.nonce)]).into_response()
}
