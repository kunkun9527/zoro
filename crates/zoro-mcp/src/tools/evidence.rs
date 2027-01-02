// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
use crate::state::AppState;
use rmcp::model::*;
use std::sync::Arc;
use zoro_core::evidence::Comparison;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct SearchInput {
    pub paper_id: String,
    /// Optional original attachment ID. Default is the paper's original PDF.
    pub attachment_id: Option<String>,
    /// Text to find; an empty query requires an exact one-based page.
    pub query: String,
    pub page: Option<u32>,
    pub limit: Option<usize>,
}
pub fn search(
    state: &Arc<AppState>,
    input: SearchInput,
) -> Result<CallToolResult, rmcp::ErrorData> {
    let db = zoro_db::Database::open(&state.data_dir.join("library.db"))
        .map_err(|e| rmcp::ErrorData::internal_error(e.to_string(), None))?;
    let report = zoro_storage::evidence::search(
        &db,
        &state.data_dir,
        &input.paper_id,
        input.attachment_id.as_deref(),
        &input.query,
        input.page,
        input.limit.unwrap_or(10),
    )
    .map_err(|e| rmcp::ErrorData::internal_error(e.to_string(), None))?;
    Ok(CallToolResult::success(vec![Content::text(
        serde_json::to_string_pretty(&report)
            .map_err(|e| rmcp::ErrorData::internal_error(e.to_string(), None))?,
    )]))
}
pub fn save_comparison(
    state: &Arc<AppState>,
    comparison: Comparison,
) -> Result<CallToolResult, rmcp::ErrorData> {
    let db = state
        .db
        .lock()
        .map_err(|e| rmcp::ErrorData::internal_error(e.to_string(), None))?;
    zoro_storage::evidence::save_comparison(&db, &state.data_dir, &comparison)
        .map_err(|e| rmcp::ErrorData::internal_error(e.to_string(), None))?;
    Ok(CallToolResult::success(vec![Content::text(format!(
        "Saved comparison {}",
        comparison.id
    ))]))
}
