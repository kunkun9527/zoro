// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::AppState;
use tauri::State;
use zoro_core::research::{ContextCard, QualityMode, Term, TermStrategy, WorkflowPrefs};
use zoro_db::queries::research as db;

#[derive(Debug, serde::Serialize)]
pub struct ResearchResponse {
    prefs: WorkflowPrefs,
    profiles: Vec<db::Profile>,
    scoped_terms: Vec<Term>,
    effective_terms: Vec<Term>,
    pending: Vec<db::PendingTerm>,
    card: Option<ContextCard>,
    bound_profiles: Vec<String>,
    lang: String,
}
#[tauri::command]
pub async fn research_get(
    state: State<'_, AppState>,
    paper_id: Option<String>,
    scope: String,
) -> Result<ResearchResponse, String> {
    let (lang, threshold, enabled) = {
        let cfg = state.config.lock().map_err(|e| e.to_string())?;
        (
            cfg.general.native_lang.clone(),
            cfg.ai.glossary_threshold,
            cfg.ai.glossary_enabled,
        )
    };
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let c = &conn.conn;
    Ok(ResearchResponse {
        prefs: db::prefs(c).map_err(|e| e.to_string())?,
        profiles: db::profiles(c).map_err(|e| e.to_string())?,
        scoped_terms: db::terms(c, &scope, &lang).map_err(|e| e.to_string())?,
        effective_terms: db::effective_terms(
            c,
            paper_id.as_deref(),
            &lang,
            i64::from(threshold),
            enabled,
        )
        .map_err(|e| e.to_string())?,
        pending: paper_id
            .as_ref()
            .map(|p| db::pending(c, p))
            .transpose()
            .map_err(|e| e.to_string())?
            .unwrap_or_default(),
        card: paper_id
            .as_ref()
            .map(|p| db::card(c, p, &lang, None))
            .transpose()
            .map_err(|e| e.to_string())?
            .flatten(),
        bound_profiles: paper_id
            .as_ref()
            .map(|p| db::bound_profiles(c, p))
            .transpose()
            .map_err(|e| e.to_string())?
            .unwrap_or_default(),
        lang,
    })
}
#[tauri::command]
pub async fn research_save_prefs(
    state: State<'_, AppState>,
    prefs: WorkflowPrefs,
) -> Result<(), String> {
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    db::save_prefs(&lock.conn, &prefs).map_err(|e| e.to_string())
}
/// Reset all six model overrides without rewriting unrelated research preferences.
#[tauri::command]
pub async fn clear_model_overrides(state: State<'_, AppState>) -> Result<(), String> {
    // Respect existing DB→config readers (bulk HTML fetch, storage info).
    let (mut database, mut config) =
        zoro_core::desktop::lock_library_config(&state.db, &state.config)?;
    let tx = database.conn.transaction().map_err(|e| e.to_string())?;
    let mut prefs = db::prefs(&tx).map_err(|e| e.to_string())?;
    prefs.review_model.clear();
    prefs.term_extraction_model.clear();
    db::save_prefs(&tx, &prefs).map_err(|e| e.to_string())?;
    let mut next = config.clone();
    next.ai.task_model_defaults = Default::default();
    crate::storage::config::save_config(&state.data_dir, &next).map_err(|e| e.to_string())?;
    if let Err(error) = tx.commit() {
        crate::storage::config::save_config(&state.data_dir,&config)
            .map_err(|restore| format!("Could not commit research preferences ({error}); failed to restore previous AI config ({restore})"))?;
        return Err(error.to_string());
    }
    *config = next;
    Ok(())
}
#[tauri::command]
pub async fn research_save_profile(
    state: State<'_, AppState>,
    profile: db::Profile,
) -> Result<(), String> {
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    db::save_profile(&lock.conn, &profile).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn research_delete_profile(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    db::delete_profile(&lock.conn, &id).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn research_save_terms(
    state: State<'_, AppState>,
    scope: String,
    lang: String,
    terms: Vec<Term>,
) -> Result<(), String> {
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    db::save_terms(&lock.conn, &scope, &lang, &terms).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn research_delete_term(
    state: State<'_, AppState>,
    scope: String,
    lang: String,
    source: String,
) -> Result<(), String> {
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    db::delete_term(&lock.conn, &scope, &lang, &source).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn research_import_terms(
    state: State<'_, AppState>,
    scope: String,
    lang: String,
    format: String,
    content: String,
) -> Result<usize, String> {
    let terms = zoro_core::research::terms_from_format(&content, &format)?;
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    db::save_terms(&lock.conn, &scope, &lang, &terms).map_err(|e| e.to_string())?;
    Ok(terms.len())
}
#[tauri::command]
pub async fn research_export_terms(
    state: State<'_, AppState>,
    scope: String,
    lang: String,
    format: String,
) -> Result<String, String> {
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    let terms = db::terms(&lock.conn, &scope, &lang).map_err(|e| e.to_string())?;
    zoro_core::research::terms_to_format(&terms, &format)
}
#[tauri::command]
pub async fn research_review_term(
    state: State<'_, AppState>,
    item: db::PendingTerm,
    scope: Option<String>,
    strategy: TermStrategy,
) -> Result<(), String> {
    let lock = state.db.lock().map_err(|e| e.to_string())?;
    db::review_term(&lock.conn, &item, scope.as_deref(), strategy).map_err(|e| e.to_string())
}

pub(crate) use zoro_storage::translation_workflow::prepare_context;

#[tauri::command]
pub async fn research_refine_selection(
    state: State<'_, AppState>,
    paper_id: String,
    text: String,
) -> Result<String, String> {
    if text.trim().is_empty() {
        return Ok(String::new());
    }
    let (config, lang) = {
        let c = state.config.lock().map_err(|e| e.to_string())?;
        (c.ai.clone(), c.general.native_lang.clone())
    };
    let source = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let p =
            zoro_db::queries::papers::get_paper(&db.conn, &paper_id).map_err(|e| e.to_string())?;
        format!(
            "Title: {}\nAbstract: {}",
            p.title,
            p.abstract_text.unwrap_or_default()
        )
    };
    let mut context = prepare_context(
        &state.db,
        &state.http_client,
        &config,
        Some(&paper_id),
        &lang,
        &source,
        false,
    )
    .await?;
    context.prefs.quality = QualityMode::Refined;
    context.prefs.refine_core_only = false;
    let draft =
        config.resolve_for_model(&config.task_model_defaults.resolve("normal", &config.model));
    let review = if context.prefs.review_model.is_empty() {
        draft.clone()
    } else {
        config.resolve_for_model(&context.prefs.review_model)
    };
    let result = zoro_ai::translate::translate_field_workflow(
        &state.http_client,
        &draft,
        &review,
        &config.translation_prompts,
        "abstract_text",
        &text,
        &lang,
        &context,
        &std::collections::HashSet::new(),
    )
    .await
    .map_err(|e| e.to_string())?;
    if !result.warnings.is_empty() {
        tracing::warn!(warnings=?result.warnings,"Selection refinement used a valid fallback draft");
    }
    Ok(result.text)
}
