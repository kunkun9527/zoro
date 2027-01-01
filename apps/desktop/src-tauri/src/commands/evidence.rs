// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
use crate::AppState;
use tauri::State;
use zoro_core::evidence::{Anchor, Comparison, RegionKind, SavedAnchor};
use zoro_storage::evidence::{ResolvedAnchor, SearchReport};

#[derive(Debug, serde::Deserialize)]
pub struct AnchorInput {
    pub paper_id: String,
    pub filename: Option<String>,
    pub loaded_hash: String,
    pub page: u32,
    pub bbox: Option<[f64; 4]>,
    pub kind: RegionKind,
    pub label: String,
    pub text: Option<String>,
}
#[tauri::command]
pub async fn evidence_make(
    state: State<'_, AppState>,
    input: AnchorInput,
) -> Result<ResolvedAnchor, String> {
    let data = state.data_dir.clone();
    let db = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let db = db.lock().map_err(|e| e.to_string())?;
        zoro_storage::evidence::make_anchor(
            &db,
            &data,
            &input.paper_id,
            input.filename.as_deref(),
            &input.loaded_hash,
            input.page,
            input.bbox,
            input.kind,
            input.label,
            input.text,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn evidence_resolve(
    state: State<'_, AppState>,
    anchor: Anchor,
) -> Result<ResolvedAnchor, String> {
    let data = state.data_dir.clone();
    let db = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let db = db.lock().map_err(|e| e.to_string())?;
        zoro_storage::evidence::resolve(&db, &data, &anchor).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn evidence_save(
    state: State<'_, AppState>,
    anchor: Anchor,
    pinned: bool,
    excerpt_note: Option<String>,
) -> Result<SavedAnchor, String> {
    let data = state.data_dir.clone();
    let db = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let db = db.lock().map_err(|e| e.to_string())?;
        zoro_storage::evidence::save(&db, &data, &anchor, pinned, excerpt_note.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn evidence_list(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<Vec<SavedAnchor>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    zoro_db::queries::evidence::list_anchors(&db.conn, &paper_id).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn evidence_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    zoro_db::queries::evidence::remove_anchor(&db.conn, &id).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn evidence_search(
    state: State<'_, AppState>,
    paper_id: String,
    attachment: Option<String>,
    query: String,
    page: Option<u32>,
    limit: Option<usize>,
) -> Result<SearchReport, String> {
    let data = state.data_dir.clone();
    tokio::task::spawn_blocking(move || {
        // Own read connection: PDF extraction does not hold the app's mutex.
        let db = zoro_db::Database::open(&data.join("library.db")).map_err(|e| e.to_string())?;
        zoro_storage::evidence::search(
            &db,
            &data,
            &paper_id,
            attachment.as_deref(),
            &query,
            page,
            limit.unwrap_or(10),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn evidence_comparisons(state: State<'_, AppState>) -> Result<Vec<Comparison>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    zoro_db::queries::evidence::comparisons(&db.conn).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn evidence_save_comparison(
    state: State<'_, AppState>,
    comparison: Comparison,
) -> Result<(), String> {
    let data = state.data_dir.clone();
    let db = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let db = db.lock().map_err(|e| e.to_string())?;
        zoro_storage::evidence::save_comparison(&db, &data, &comparison).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
