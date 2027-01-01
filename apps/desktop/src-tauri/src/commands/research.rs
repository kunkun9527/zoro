// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::AppState;
use std::sync::{Arc, Mutex};
use tauri::State;
use zoro_core::{
    models::AiConfig,
    research::{
        merge_terms, ContextCard, QualityMode, Term, TermStrategy, TranslationContext,
        WorkflowPrefs,
    },
};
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

/// Snapshot scope and cached card without holding a DB lock across HTTP.
pub(crate) async fn prepare_context(
    database: &Arc<Mutex<zoro_db::Database>>,
    http: &reqwest::Client,
    config: &AiConfig,
    paper: Option<&str>,
    lang: &str,
    source: &str,
    is_pdf: bool,
) -> Result<TranslationContext, String> {
    let (prefs, terms) = {
        let lock = database.lock().map_err(|e| e.to_string())?;
        let c = &lock.conn;
        (
            db::prefs(c).map_err(|e| e.to_string())?,
            db::effective_terms(
                c,
                paper,
                lang,
                i64::from(config.glossary_threshold),
                config.glossary_enabled,
            )
            .map_err(|e| e.to_string())?,
        )
    };
    let mut context = TranslationContext {
        prefs,
        terms,
        ..Default::default()
    };
    if context.prefs.quality == QualityMode::Quick
        || (is_pdf && !context.prefs.preflight_pdf)
        || source.trim().is_empty()
    {
        return Ok(context);
    }
    let model = config
        .task_model_defaults
        .resolve("glossary", &config.model);
    let preflight = config.resolve_for_model(&model);
    use sha2::{Digest, Sha256};
    let fingerprint = format!(
        "{:x}",
        Sha256::digest(
            serde_json::to_vec(&(
                "context-v1",
                source,
                lang,
                &preflight.model,
                &preflight.base_url
            ))
            .map_err(|e| e.to_string())?
        )
    );
    let cached = if let Some(paper) = paper {
        let lock = database.lock().map_err(|e| e.to_string())?;
        match db::card(&lock.conn, paper, lang, Some(&fingerprint)) {
            Ok(card) => card,
            Err(error) => {
                tracing::warn!(%error,"Paper context cache unreadable; regenerating");
                None
            }
        }
    } else {
        None
    };
    let card = if let Some(card) = cached {
        card
    } else {
        let client = zoro_ai::workflow::build_client(http.clone(), &preflight);
        match zoro_ai::workflow::preflight(&client, source, lang).await {
            Ok(card) => {
                if let Some(paper) = paper {
                    if let Ok(lock) = database.lock() {
                        if let Err(error) =
                            db::save_card(&lock.conn, paper, lang, &fingerprint, &card).and_then(
                                |()| db::add_pending(&lock.conn, paper, lang, &card.terms),
                            )
                        {
                            tracing::warn!(%error,"Context cache or candidate pool could not be saved");
                        }
                    }
                }
                card
            }
            Err(error) => {
                tracing::warn!(%error,"Pre-flight unavailable; using existing scoped terminology");
                ContextCard::default()
            }
        }
    };
    // Model-derived candidates only fill gaps; explicit user terms win.
    context.terms = merge_terms([card.terms.clone(), context.terms]);
    context.card = card;
    Ok(context)
}
