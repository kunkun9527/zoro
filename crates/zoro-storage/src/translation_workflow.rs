// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
use std::sync::Mutex;
use zoro_core::{
    models::AiConfig,
    research::{merge_terms, ContextCard, QualityMode, TranslationContext},
};
use zoro_db::queries::research as db;
/// Snapshot scope and cached card without holding a DB lock across HTTP.
pub async fn prepare_context(
    database: &Mutex<zoro_db::Database>,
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
        let sample: String = source.chars().take(16000).collect();
        match zoro_ai::workflow::preflight(&client, &sample, lang).await {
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
                context
                    .degradation
                    .push("Pre-flight unavailable; existing glossary used".into());
                ContextCard::default()
            }
        }
    };
    // Model-derived candidates only fill gaps; explicit user terms win.
    context.terms = merge_terms([card.terms.clone(), context.terms]);
    context.card = card;
    Ok(context)
}
