// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::AppState;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use zoro_db::queries::attachments;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationResponse {
    pub field: String,
    pub original_text: String,
    pub translated_text: String,
    pub model: Option<String>,
    pub created_date: String,
    pub quality_warnings: Vec<String>,
}

/// Get cached translations for an entity. Returns empty vec if none exist.
#[tauri::command]
pub async fn get_translations(
    state: State<'_, AppState>,
    entity_type: String,
    entity_id: String,
) -> Result<Vec<TranslationResponse>, String> {
    let target_lang = state
        .config
        .lock()
        .map_err(|e| format!("Config lock error: {e}"))?
        .general
        .native_lang
        .clone();
    let db = state.db.lock().map_err(|e| format!("DB lock error: {e}"))?;

    if target_lang.is_empty() {
        return Ok(Vec::new());
    }

    let rows = zoro_db::queries::translations::get_translations(
        &db.conn,
        &entity_type,
        &entity_id,
        &target_lang,
    )
    .map_err(|e| format!("DB error: {}", e))?;

    // Fetch original texts to pair with translations
    let originals = get_original_texts(&db.conn, &entity_type, &entity_id);

    let result = rows
        .into_iter()
        .map(|r| {
            let original = originals.get(&r.field).cloned().unwrap_or_default();
            let quality_warnings =
                zoro_db::queries::research::quality(&db.conn, &r.id, &r.modified_date)
                    .unwrap_or_default();
            TranslationResponse {
                field: r.field,
                original_text: original,
                translated_text: r.translated_text,
                model: r.model,
                created_date: r.created_date,
                quality_warnings,
            }
        })
        .collect();

    Ok(result)
}

/// Batch get translations for multiple entities.
#[tauri::command]
pub async fn get_translations_batch(
    state: State<'_, AppState>,
    entity_type: String,
    entity_ids: Vec<String>,
) -> Result<Vec<BatchTranslationResponse>, String> {
    let target_lang = state
        .config
        .lock()
        .map_err(|e| format!("Config lock error: {e}"))?
        .general
        .native_lang
        .clone();
    let db = state.db.lock().map_err(|e| format!("DB lock error: {e}"))?;

    if target_lang.is_empty() || entity_ids.is_empty() {
        return Ok(Vec::new());
    }

    let rows = zoro_db::queries::translations::get_translations_batch(
        &db.conn,
        &entity_type,
        &entity_ids,
        &target_lang,
    )
    .map_err(|e| format!("DB error: {}", e))?;

    let result = rows
        .into_iter()
        .map(|r| BatchTranslationResponse {
            entity_id: r.entity_id,
            field: r.field,
            quality_warnings: zoro_db::queries::research::quality(
                &db.conn,
                &r.id,
                &r.modified_date,
            )
            .unwrap_or_default(),
            translated_text: r.translated_text,
        })
        .collect();

    Ok(result)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchTranslationResponse {
    pub entity_id: String,
    pub field: String,
    pub translated_text: String,
    pub quality_warnings: Vec<String>,
}

/// Translate specified fields for an entity using the configured LLM.
/// Results are cached in the DB and returned.
#[tauri::command]
pub async fn translate_fields(
    state: State<'_, AppState>,
    entity_type: String,
    entity_id: String,
    fields: Vec<String>,
) -> Result<Vec<TranslationResponse>, String> {
    // Read config (release lock immediately)
    let (ai_config, target_lang) = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        (config.ai.clone(), config.general.native_lang.clone())
    };

    if target_lang.is_empty() {
        return Err(
            "Native language not configured. Set it in Settings > AI / Translation.".into(),
        );
    }

    // Resolve the per-task model for title/abstract ("normal" translation)
    let normal_model = ai_config
        .task_model_defaults
        .resolve("normal", &ai_config.model);
    // resolve_for_model also resolves provider-specific base_url/api_key
    let task_ai_config = ai_config.resolve_for_model(&normal_model);

    // Get original texts (need DB lock briefly)
    let originals = {
        let db = state
            .db
            .lock()
            .map_err(|e| format!("DB lock error: {}", e))?;
        get_original_texts(&db.conn, &entity_type, &entity_id)
    };

    let mut results = Vec::new();
    let source = format!(
        "Title: {}\nAbstract: {}",
        originals.get("title").map(String::as_str).unwrap_or(""),
        originals
            .get("abstract_text")
            .map(String::as_str)
            .unwrap_or("")
    );
    let paper = (entity_type == "paper").then_some(entity_id.as_str());
    let context = super::research::prepare_context(
        &state.db,
        &state.http_client,
        &ai_config,
        paper,
        &target_lang,
        &source,
        false,
    )
    .await?;
    let review = if context.prefs.review_model.is_empty() {
        task_ai_config.clone()
    } else {
        ai_config.resolve_for_model(&context.prefs.review_model)
    };
    let mut seen = std::collections::HashSet::new();

    for field in &fields {
        let original = match originals.get(field.as_str()) {
            Some(text) if !text.is_empty() => text.clone(),
            _ => continue,
        };

        let outcome = zoro_ai::translate::translate_field_workflow(
            &state.http_client,
            &task_ai_config,
            &review,
            &ai_config.translation_prompts,
            field,
            &original,
            &target_lang,
            &context,
            &seen,
        )
        .await
        .map_err(|e| format!("Translation error: {e}"))?;
        if !outcome.warnings.is_empty() {
            tracing::warn!(paper=%entity_id,field=%field,warnings=?outcome.warnings,"Translation retained corrected or unreviewed draft");
        }
        for term in &context.terms {
            if zoro_core::research::term_present(&original, &term.source) {
                seen.insert(term.source.clone());
            }
        }
        let translated = outcome.text;
        let quality_warnings = outcome.warnings;

        let row = {
            let db = state
                .db
                .lock()
                .map_err(|e| format!("DB lock error: {}", e))?;
            let tx = db.conn.unchecked_transaction().map_err(|e| e.to_string())?;
            let row = zoro_db::queries::translations::upsert_translation(
                &tx,
                &entity_type,
                &entity_id,
                field,
                &target_lang,
                &translated,
                Some(&task_ai_config.model),
            )
            .map_err(|e| format!("DB error: {}", e))?;
            zoro_db::queries::research::save_quality(
                &tx,
                &row.id,
                &row.modified_date,
                &quality_warnings,
            )
            .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
            row
        };

        results.push(TranslationResponse {
            field: row.field,
            original_text: original,
            translated_text: row.translated_text,
            model: row.model,
            created_date: row.created_date,
            quality_warnings,
        });
    }

    Ok(results)
}

/// Delete all cached translations for an entity (e.g. before re-translating).
#[tauri::command]
pub async fn delete_translations(
    state: State<'_, AppState>,
    entity_type: String,
    entity_id: String,
) -> Result<usize, String> {
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    zoro_db::queries::translations::delete_translations(&db.conn, &entity_type, &entity_id)
        .map_err(|e| format!("DB error: {}", e))
}

/// Get the current AI configuration.
#[tauri::command]
pub async fn get_ai_config(
    state: State<'_, AppState>,
    acp_proxy_state: State<'_, crate::commands::lab_acp::AcpProxyState>,
) -> Result<AiConfigResponse, String> {
    // Read ACP Proxy config first (async lock) before acquiring the sync lock
    let acp_proxy_info = {
        let proxy_cfg = acp_proxy_state.config.lock().await;
        if proxy_cfg.enabled {
            Some((proxy_cfg.port,))
        } else {
            None
        }
    };

    let config = state
        .config
        .lock()
        .map_err(|e| format!("Config lock error: {}", e))?;
    Ok(AiConfigResponse {
        provider: config.ai.provider.clone(),
        base_url: config.ai.base_url.clone(),
        api_key_set: !config.ai.api_key.is_empty(),
        model: config.ai.model.clone(),
        auto_translate: config.ai.auto_translate,
        native_lang: config.general.native_lang.clone(),
        translation_prompts: TranslationPromptsResponse {
            title_system: config.ai.translation_prompts.title_system.clone(),
            title_user: config.ai.translation_prompts.title_user.clone(),
            abstract_system: config.ai.translation_prompts.abstract_system.clone(),
            abstract_user: config.ai.translation_prompts.abstract_user.clone(),
            html_system: config.ai.translation_prompts.html_system.clone(),
            html_user: config.ai.translation_prompts.html_user.clone(),
        },
        html_concurrency: config.ai.html_concurrency,
        glossary_enabled: config.ai.glossary_enabled,
        glossary_threshold: config.ai.glossary_threshold,
        pdf_translation: PdfTranslationConfigResponse {
            enabled: config.ai.pdf_translation.enabled,
            babeldoc_command: config.ai.pdf_translation.babeldoc_command.clone(),
            use_ai_config: config.ai.pdf_translation.use_ai_config,
            custom_api_key_set: !config.ai.pdf_translation.custom_api_key.is_empty(),
            custom_base_url: config.ai.pdf_translation.custom_base_url.clone(),
            custom_model: config.ai.pdf_translation.custom_model.clone(),
            qps: config.ai.pdf_translation.qps,
            extra_args: config.ai.pdf_translation.extra_args.clone(),
            extra_argv: config.ai.pdf_translation.extra_argv.clone(),
        },
        providers: {
            let mut providers: Vec<AiProviderResponse> = config
                .ai
                .providers
                .iter()
                .map(|p| AiProviderResponse {
                    id: p.id.clone(),
                    name: p.name.clone(),
                    base_url: p.base_url.clone(),
                    api_key_set: !p.api_key.is_empty(),
                    models: p.models.clone(),
                    format: match p.format {
                        zoro_core::models::ApiFormat::Gemini => "gemini".to_string(),
                        zoro_core::models::ApiFormat::Anthropic => "anthropic".to_string(),
                        _ => "openai".to_string(),
                    },
                    headers: p.headers.clone(),
                })
                .collect();

            // Inject ACP Proxy as a virtual provider if enabled
            if let Some((port,)) = acp_proxy_info {
                providers.push(AiProviderResponse {
                    id: "__acp_proxy__".to_string(),
                    name: "ACP Proxy".to_string(),
                    base_url: format!("http://127.0.0.1:{}/v1", port),
                    api_key_set: true, // No real key needed
                    models: vec!["Zoro-ACP-Proxy".to_string()],
                    format: "openai".to_string(),
                    headers: std::collections::HashMap::new(),
                });
            }

            providers
        },
        task_model_defaults: TaskModelDefaultsResponse {
            quick_translation: config.ai.task_model_defaults.quick_translation.clone(),
            normal_translation: config.ai.task_model_defaults.normal_translation.clone(),
            heavy_translation: config.ai.task_model_defaults.heavy_translation.clone(),
            glossary_extraction: config.ai.task_model_defaults.glossary_extraction.clone(),
        },
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigResponse {
    pub provider: String,
    pub base_url: String,
    pub api_key_set: bool,
    pub model: String,
    pub auto_translate: bool,
    pub native_lang: String,
    pub translation_prompts: TranslationPromptsResponse,
    pub html_concurrency: usize,
    pub pdf_translation: PdfTranslationConfigResponse,
    pub glossary_enabled: bool,
    pub glossary_threshold: u32,
    pub providers: Vec<AiProviderResponse>,
    pub task_model_defaults: TaskModelDefaultsResponse,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskModelDefaultsResponse {
    pub quick_translation: String,
    pub normal_translation: String,
    pub heavy_translation: String,
    pub glossary_extraction: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderResponse {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub api_key_set: bool,
    pub models: Vec<String>,
    pub format: String,
    pub headers: std::collections::HashMap<String, String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfTranslationConfigResponse {
    pub enabled: bool,
    pub babeldoc_command: String,
    pub use_ai_config: bool,
    pub custom_api_key_set: bool,
    pub custom_base_url: String,
    pub custom_model: String,
    pub qps: u32,
    pub extra_args: String,
    pub extra_argv: Option<Vec<String>>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationPromptsResponse {
    pub title_system: String,
    pub title_user: String,
    pub abstract_system: String,
    pub abstract_user: String,
    pub html_system: String,
    pub html_user: String,
}

/// Update AI configuration. API key is only updated if provided (non-empty).
#[tauri::command]
pub async fn update_ai_config(
    state: State<'_, AppState>,
    input: UpdateAiConfigInput,
) -> Result<(), String> {
    let mut config = state
        .config
        .lock()
        .map_err(|e| format!("Config lock error: {}", e))?;

    if let Some(provider) = input.provider {
        config.ai.provider = provider;
    }
    if let Some(base_url) = input.base_url {
        config.ai.base_url = base_url;
    }
    if let Some(api_key) = input.api_key {
        if !api_key.is_empty() {
            config.ai.api_key = api_key;
        }
    }
    if let Some(model) = input.model {
        config.ai.model = model;
    }
    if let Some(auto_translate) = input.auto_translate {
        config.ai.auto_translate = auto_translate;
    }
    if let Some(native_lang) = input.native_lang {
        config.general.native_lang = native_lang;
    }
    if let Some(concurrency) = input.html_concurrency {
        config.ai.html_concurrency = concurrency.max(1);
    }
    if let Some(prompts) = input.translation_prompts {
        if let Some(v) = prompts.title_system {
            config.ai.translation_prompts.title_system = v;
        }
        if let Some(v) = prompts.title_user {
            config.ai.translation_prompts.title_user = v;
        }
        if let Some(v) = prompts.abstract_system {
            config.ai.translation_prompts.abstract_system = v;
        }
        if let Some(v) = prompts.abstract_user {
            config.ai.translation_prompts.abstract_user = v;
        }
        if let Some(v) = prompts.html_system {
            config.ai.translation_prompts.html_system = v;
        }
        if let Some(v) = prompts.html_user {
            config.ai.translation_prompts.html_user = v;
        }
    }
    if let Some(glossary_enabled) = input.glossary_enabled {
        config.ai.glossary_enabled = glossary_enabled;
    }
    if let Some(threshold) = input.glossary_threshold {
        config.ai.glossary_threshold = threshold.max(1);
    }
    if let Some(pdf) = input.pdf_translation {
        if let Some(v) = pdf.enabled {
            config.ai.pdf_translation.enabled = v;
        }
        if let Some(v) = pdf.babeldoc_command {
            config.ai.pdf_translation.babeldoc_command = v;
        }
        if let Some(v) = pdf.use_ai_config {
            config.ai.pdf_translation.use_ai_config = v;
        }
        if let Some(v) = pdf.custom_api_key {
            if !v.is_empty() {
                config.ai.pdf_translation.custom_api_key = v;
            }
        }
        if let Some(v) = pdf.custom_base_url {
            config.ai.pdf_translation.custom_base_url = v;
        }
        if let Some(v) = pdf.custom_model {
            config.ai.pdf_translation.custom_model = v;
        }
        if let Some(v) = pdf.qps {
            config.ai.pdf_translation.qps = v.max(1);
        }
        if let Some(v) = pdf.extra_args {
            config.ai.pdf_translation.extra_args = v;
            config.ai.pdf_translation.extra_argv = None;
        }
        if let Some(argv) = pdf.extra_argv {
            config.ai.pdf_translation.extra_argv = Some(argv);
        }
    }
    if let Some(tmd) = input.task_model_defaults {
        if let Some(v) = tmd.quick_translation {
            config.ai.task_model_defaults.quick_translation = v;
        }
        if let Some(v) = tmd.normal_translation {
            config.ai.task_model_defaults.normal_translation = v;
        }
        if let Some(v) = tmd.heavy_translation {
            config.ai.task_model_defaults.heavy_translation = v;
        }
        if let Some(v) = tmd.glossary_extraction {
            config.ai.task_model_defaults.glossary_extraction = v;
        }
    }
    if let Some(new_providers) = input.providers {
        config.ai.providers = new_providers
            .into_iter()
            // Filter out virtual ACP proxy provider – it is injected at runtime
            // by get_ai_config and must never be persisted to the config file.
            .filter(|p| p.id != "__acp_proxy__")
            .map(|p| {
                // Preserve existing api_key if no new one is provided
                let existing = config.ai.providers.iter().find(|ep| ep.id == p.id);
                let existing_key = existing.map(|ep| ep.api_key.clone()).unwrap_or_default();
                let existing_headers = existing.map(|ep| ep.headers.clone()).unwrap_or_default();
                zoro_core::models::AiProvider {
                    id: p.id,
                    name: p.name,
                    base_url: p.base_url,
                    api_key: match p.api_key {
                        Some(k) if !k.is_empty() => k,
                        _ => existing_key,
                    },
                    models: p.models,
                    format: match p.format.as_deref() {
                        Some("gemini") => zoro_core::models::ApiFormat::Gemini,
                        Some("anthropic") => zoro_core::models::ApiFormat::Anthropic,
                        _ => zoro_core::models::ApiFormat::OpenAI,
                    },
                    headers: p.headers.unwrap_or(existing_headers),
                }
            })
            .collect();
    }

    config.ai.trim_identifiers();
    crate::storage::config::save_config(&state.data_dir, &config)
        .map_err(|e| format!("Failed to save config: {}", e))?;

    Ok(())
}

/// Retrieve the saved API key for a specific provider.
/// Used by the frontend when fetching model lists for providers whose keys
/// were previously saved (and thus not held in frontend memory).
#[tauri::command]
pub async fn get_provider_api_key(
    state: State<'_, AppState>,
    provider_id: String,
) -> Result<String, String> {
    let config = state
        .config
        .lock()
        .map_err(|e| format!("Config lock error: {}", e))?;

    // Check the main config first
    if provider_id == "__main__" {
        return Ok(config.ai.api_key.clone());
    }

    // Then check additional providers
    if let Some(p) = config.ai.providers.iter().find(|p| p.id == provider_id) {
        return Ok(p.api_key.clone());
    }

    Ok(String::new())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAiConfigInput {
    pub provider: Option<String>,
    pub base_url: Option<String>,
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub auto_translate: Option<bool>,
    pub native_lang: Option<String>,
    pub translation_prompts: Option<UpdateTranslationPromptsInput>,
    pub html_concurrency: Option<usize>,
    pub pdf_translation: Option<UpdatePdfTranslationInput>,
    pub glossary_enabled: Option<bool>,
    pub glossary_threshold: Option<u32>,
    pub providers: Option<Vec<UpdateAiProviderInput>>,
    pub task_model_defaults: Option<UpdateTaskModelDefaultsInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskModelDefaultsInput {
    pub quick_translation: Option<String>,
    pub normal_translation: Option<String>,
    pub heavy_translation: Option<String>,
    pub glossary_extraction: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAiProviderInput {
    pub id: String,
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub headers: Option<std::collections::HashMap<String, String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePdfTranslationInput {
    pub enabled: Option<bool>,
    pub babeldoc_command: Option<String>,
    pub use_ai_config: Option<bool>,
    pub custom_api_key: Option<String>,
    pub custom_base_url: Option<String>,
    pub custom_model: Option<String>,
    pub qps: Option<u32>,
    pub extra_args: Option<String>,
    pub extra_argv: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTranslationPromptsInput {
    pub title_system: Option<String>,
    pub title_user: Option<String>,
    pub abstract_system: Option<String>,
    pub abstract_user: Option<String>,
    pub html_system: Option<String>,
    pub html_user: Option<String>,
}

/// Test the AI connection by sending a simple request.
#[tauri::command]
pub async fn test_ai_connection(state: State<'_, AppState>) -> Result<String, String> {
    let resolved = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;

        if config.ai.model.is_empty() {
            return Err("AI not configured. Set a default model first.".into());
        }

        // Resolve the correct base_url/api_key for the selected model
        // (e.g. lab free models route to their own provider endpoints)
        config.ai.resolve_for_model(&config.ai.model)
    };

    if resolved.base_url.is_empty() || resolved.api_key.is_empty() {
        return Err("AI not configured. Set base URL, API key, and model first.".into());
    }

    let client = zoro_ai::client::ChatClient::new(
        state.http_client.clone(),
        &resolved.base_url,
        &resolved.api_key,
        &resolved.model,
        resolved.resolved_format,
        resolved.resolved_headers.clone(),
    );

    client
        .test_connection()
        .await
        .map_err(|e| format!("Connection test failed: {}", e))
}

/// Translate arbitrary selected text using the configured LLM.
/// Unlike `translate_fields`, this does not look up entity texts from the DB —
/// it translates the provided text directly and returns the result without
/// persisting it.
#[tauri::command]
pub async fn translate_selection(
    state: State<'_, AppState>,
    text: String,
) -> Result<String, String> {
    let (ai_config, target_lang) = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        (config.ai.clone(), config.general.native_lang.clone())
    };

    if target_lang.is_empty() {
        return Err(
            "Native language not configured. Set it in Settings > AI / Translation.".into(),
        );
    }

    if text.trim().is_empty() {
        return Ok(String::new());
    }

    // Resolve the per-task model for quick (inline) translation
    // resolve_for_model also resolves provider-specific base_url/api_key
    let quick_config = ai_config.resolve_for_model(
        &ai_config
            .task_model_defaults
            .resolve("quick", &ai_config.model),
    );

    let glossary = if ai_config.glossary_enabled {
        let db = state
            .db
            .lock()
            .map_err(|e| format!("DB lock error: {}", e))?;
        zoro_db::queries::glossary::list_active_glossary(
            &db.conn,
            &target_lang,
            ai_config.glossary_threshold as i64,
        )
        .unwrap_or_default()
        .into_iter()
        .map(|r| zoro_ai::translate::GlossaryEntry {
            source: r.source_term,
            translated: r.translated_term,
        })
        .collect::<Vec<_>>()
    } else {
        Vec::new()
    };

    let translated = zoro_ai::translate::translate_text(
        &state.http_client,
        &quick_config,
        &ai_config.translation_prompts,
        "abstract_text",
        &text,
        &target_lang,
        &glossary,
    )
    .await
    .map_err(|e| format!("Translation error: {}", e))?;

    Ok(translated)
}

/// Reset translation prompts to defaults.
#[tauri::command]
pub async fn reset_translation_prompts(state: State<'_, AppState>) -> Result<(), String> {
    let mut config = state
        .config
        .lock()
        .map_err(|e| format!("Config lock error: {}", e))?;

    config.ai.translation_prompts = zoro_core::models::TranslationPrompts::default();

    crate::storage::config::save_config(&state.data_dir, &config)
        .map_err(|e| format!("Failed to save config: {}", e))?;

    Ok(())
}

// --- PDF Translation via BabelDOC CLI ---

/// Resolve a command name to an absolute path by probing the user's login shell PATH.
/// GUI apps on macOS / Linux don't inherit the interactive-shell PATH, so plain
/// `Command::new("babeldoc")` fails with "No such file or directory".
/// On Windows, use `where` command and probe Windows-specific install locations.
/// If the command is already an absolute path we just check it exists.
fn resolve_command_path(cmd: &str) -> Option<std::path::PathBuf> {
    let path = std::path::Path::new(cmd);

    // Already absolute – just verify it exists
    if path.is_absolute() {
        if path.exists() {
            return Some(path.to_path_buf());
        }
        return None;
    }

    #[cfg(windows)]
    {
        // On Windows, use `where` to locate the command on PATH
        if let Ok(output) = std::process::Command::new("where").arg(cmd).output() {
            if output.status.success() {
                // `where` may return multiple lines; take the first one
                let out = String::from_utf8_lossy(&output.stdout);
                if let Some(first_line) = out.lines().next() {
                    let p = first_line.trim().to_string();
                    if !p.is_empty() {
                        return Some(std::path::PathBuf::from(p));
                    }
                }
            }
        }

        // Also try with common extensions appended (.exe, .cmd, .bat)
        for ext in &[".exe", ".cmd", ".bat"] {
            let cmd_with_ext = format!("{}{}", cmd, ext);
            if let Ok(output) = std::process::Command::new("where")
                .arg(&cmd_with_ext)
                .output()
            {
                if output.status.success() {
                    let out = String::from_utf8_lossy(&output.stdout);
                    if let Some(first_line) = out.lines().next() {
                        let p = first_line.trim().to_string();
                        if !p.is_empty() {
                            return Some(std::path::PathBuf::from(p));
                        }
                    }
                }
            }
        }

        // Probe well-known Windows locations where pip / pipx / uv install tools
        let userprofile = std::env::var("USERPROFILE").unwrap_or_default();
        let localappdata = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let candidates = [
            format!(
                "{}\\AppData\\Local\\Programs\\Python\\Scripts\\{}.exe",
                userprofile, cmd
            ),
            format!("{}\\Programs\\Python\\Scripts\\{}.exe", localappdata, cmd),
            format!(
                "{}\\AppData\\Roaming\\Python\\Scripts\\{}.exe",
                userprofile, cmd
            ),
            format!("{}\\.local\\bin\\{}.exe", userprofile, cmd),
            format!("{}\\.cargo\\bin\\{}.exe", userprofile, cmd),
            // pipx default install location
            format!(
                "{}\\pipx\\venvs\\{}\\Scripts\\{}.exe",
                localappdata, cmd, cmd
            ),
            // uv tool install location
            format!("{}\\uv\\tools\\{}\\Scripts\\{}.exe", localappdata, cmd, cmd),
        ];
        for c in &candidates {
            let p = std::path::PathBuf::from(c);
            if p.exists() {
                return Some(p);
            }
        }
    }

    #[cfg(not(windows))]
    {
        // First, try the current (restricted) process PATH
        if let Ok(output) = std::process::Command::new("which").arg(cmd).output() {
            if output.status.success() {
                let p = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !p.is_empty() {
                    return Some(std::path::PathBuf::from(p));
                }
            }
        }

        // Ask the user's login shell for PATH and re-try `which`
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        if let Ok(output) = std::process::Command::new(&shell)
            .arg("-lc")
            .arg("which \"$1\"")
            .arg("zoro-which")
            .arg(cmd)
            .output()
        {
            if output.status.success() {
                let p = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !p.is_empty() {
                    return Some(std::path::PathBuf::from(p));
                }
            }
        }

        // Probe well-known locations where uv / pipx typically install tools
        let home = std::env::var("HOME").unwrap_or_default();
        let candidates = [
            format!("{}/.local/bin/{}", home, cmd),
            format!("{}/.cargo/bin/{}", home, cmd),
            format!("/usr/local/bin/{}", cmd),
            format!("/opt/homebrew/bin/{}", cmd),
        ];
        for c in &candidates {
            let p = std::path::PathBuf::from(c);
            if p.exists() {
                return Some(p);
            }
        }
    }

    None
}

/// Get the full shell PATH from the user's login shell.
/// This is needed because GUI apps on macOS don't inherit the user's PATH.
/// On Windows, GUI apps already inherit the user's PATH, so we just return it.
fn get_shell_path() -> Option<String> {
    #[cfg(windows)]
    {
        // On Windows, the PATH is inherited from the user's environment
        std::env::var("PATH").ok()
    }

    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        if let Ok(output) = std::process::Command::new(&shell)
            .arg("-lc")
            .arg("echo $PATH")
            .output()
        {
            if output.status.success() {
                let p = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !p.is_empty() {
                    return Some(p);
                }
            }
        }
        None
    }
}

/// Test whether the configured babeldoc command is reachable.
/// Returns the version string on success.
#[tauri::command]
pub async fn test_babeldoc(state: State<'_, AppState>) -> Result<String, String> {
    let cmd = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        config.ai.pdf_translation.babeldoc_command.clone()
    };

    let resolved = resolve_command_path(&cmd).ok_or_else(|| {
        format!(
            "Command '{}' not found. Make sure BabelDOC is installed and the path is correct.\n\n\
             Install with: uv tool install --python 3.12 BabelDOC\n\
             Or specify the full path in the settings.",
            cmd
        )
    })?;

    let mut command = tokio::process::Command::new(&resolved);
    command.arg("--version");

    // Inject the user's shell PATH so babeldoc can find its own dependencies
    if let Some(path) = get_shell_path() {
        command.env("PATH", &path);
    }

    let output = command
        .output()
        .await
        .map_err(|e| format!("Failed to run '{}': {}", resolved.display(), e))?;

    if output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let version_text = if !stdout.is_empty() { stdout } else { stderr };
        Ok(format!(
            "PDF translation server is working!\nPath: {}\n{}",
            resolved.display(),
            version_text
        ))
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(format!(
            "PDF translation server command found at {} but exited with error:\n{}",
            resolved.display(),
            stderr
        ))
    }
}

/// Map the app's native_lang code to PDF translation server's --lang-out value.
fn babeldoc_lang_out(native_lang: &str) -> &str {
    match native_lang {
        "zh" => "zh-CN",
        "en" => "en",
        "ja" => "ja",
        "ko" => "ko",
        "es" => "es",
        "fr" => "fr",
        "de" => "de",
        "pt" => "pt",
        "ru" => "ru",
        "ar" => "ar",
        "it" => "it",
        "vi" => "vi",
        "th" => "th",
        "id" => "id",
        "hi" => "hi",
        other => other,
    }
}

/// Translate a paper's PDF using the external PDF translation server.
/// Spawns babeldoc as a separate subprocess (AGPL isolation) and emits
/// background-task events for progress tracking.
#[tauri::command]
pub async fn translate_pdf(
    state: State<'_, AppState>,
    app: AppHandle,
    paper_id: String,
    pdf_filename: Option<String>,
) -> Result<(), String> {
    let (
        pdf_path,
        paper_dir,
        paper_title,
        native_lang,
        pdf_cfg,
        ai_base_url,
        ai_api_key,
        ai_model,
        full_ai,
        context_source,
        has_translation,
    ) = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?
            .clone();

        if !config.ai.pdf_translation.enabled {
            return Err(
                "PDF translation is not enabled. Enable it in Settings > AI / Translation.".into(),
            );
        }

        let native_lang = config.general.native_lang.clone();
        if native_lang.is_empty() {
            return Err(
                "Native language not configured. Set it in Settings > AI / Translation.".into(),
            );
        }

        let db = state
            .db
            .lock()
            .map_err(|e| format!("DB lock error: {}", e))?;
        let row = zoro_db::queries::papers::get_paper(&db.conn, &paper_id)
            .map_err(|e| format!("{}", e))?;
        let paper_dir = state.data_dir.join("library").join(&row.dir_path);
        let paper_title = row.title.clone();
        let context_source = format!(
            "Title: {}\nAbstract: {}",
            row.title,
            row.abstract_text.as_deref().unwrap_or("")
        );

        // Find the PDF to translate.
        // If a specific filename is given, resolve it; otherwise fall back to
        // paper.pdf, then the first available PDF attachment.
        let pdf_path = if let Some(ref fname) = pdf_filename {
            // Try root-level first (e.g. paper.pdf), then attachments/ subdir
            let root = paper_dir.join(fname);
            if root.exists() {
                root
            } else {
                let att = paper_dir.join("attachments").join(fname);
                if att.exists() {
                    att
                } else {
                    return Err(format!("PDF file not found: {}", fname));
                }
            }
        } else {
            let default_path = paper_dir.join("paper.pdf");
            if default_path.exists() {
                default_path
            } else {
                let mut found: Option<std::path::PathBuf> = None;
                if let Ok(atts) = attachments::get_paper_attachments(&db.conn, &paper_id) {
                    for att in &atts {
                        if att.file_type == "pdf" {
                            let att_path = paper_dir.join(&att.relative_path);
                            if att_path.exists() {
                                found = Some(att_path);
                                break;
                            }
                        }
                    }
                }
                found.ok_or_else(|| "No PDF file found for this paper.".to_string())?
            }
        };

        let legacy_translation = std::fs::read_dir(&paper_dir).ok().is_some_and(|entries| {
            entries.flatten().any(|e| {
                let name = e.file_name();
                let name = name.to_string_lossy();
                if e.file_type().is_ok_and(|kind| kind.is_dir())
                    && name.starts_with("_babeldoc_job_")
                {
                    return true;
                }
                let stem = pdf_path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("paper");
                let prefix = format!("{stem}.");
                name.strip_prefix(&prefix)
                    .and_then(|x| x.strip_suffix(".pdf"))
                    .is_some_and(|x| !x.is_empty())
            })
        });
        let has_translation = legacy_translation
            || attachments::get_paper_attachments(&db.conn, &paper_id)
                .map_err(|e| e.to_string())?
                .iter()
                .any(|a| a.source == "pdf-translation");
        let pdf_cfg = config.ai.pdf_translation.clone();
        // Resolve the correct provider base_url/api_key for the current model
        let resolved_ai = config.ai.resolve_for_model(&config.ai.model);
        let ai_base_url = resolved_ai.base_url.clone();
        let ai_api_key = resolved_ai.api_key.clone();
        let ai_model = resolved_ai.model.clone();

        (
            pdf_path,
            paper_dir,
            paper_title,
            native_lang,
            pdf_cfg,
            ai_base_url,
            ai_api_key,
            ai_model,
            config.ai.clone(),
            context_source,
            has_translation,
        )
    };

    let pdf_path = pdf_path.canonicalize().map_err(|e| e.to_string())?;
    let paper_dir = paper_dir.canonicalize().map_err(|e| e.to_string())?;
    if !pdf_path.starts_with(&paper_dir) || !pdf_path.is_file() {
        return Err("Source PDF must be an existing file inside the paper directory".into());
    }
    let lang_out = babeldoc_lang_out(&native_lang).to_string();
    let source_stem = pdf_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("paper");
    let task_uuid = uuid::Uuid::new_v4().simple().to_string();
    let safe_language = native_lang
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>();
    let output_filename = format!("{source_stem}.{safe_language}_{task_uuid}.pdf");

    let (api_key, base_url, model) = if pdf_cfg.use_ai_config {
        (ai_api_key, ai_base_url, ai_model)
    } else {
        (
            pdf_cfg.custom_api_key.clone(),
            pdf_cfg.custom_base_url.clone(),
            pdf_cfg.custom_model.clone(),
        )
    };

    if api_key.is_empty() || base_url.is_empty() || model.is_empty() {
        return Err(
            "AI API not configured for PDF translation. Set API key, base URL, and model.".into(),
        );
    }

    use zoro_metadata::translation_job::{
        bounded_tail, collect_secret_values, find_translated_pdf, parse_extra_argv,
        pdf_glossary_options, redact_tail, redacted_args, with_pdf_cache_policy,
    };
    let extra = pdf_cfg
        .extra_argv
        .clone()
        .map(Ok)
        .unwrap_or_else(|| parse_extra_argv(&pdf_cfg.extra_args))?;
    let glossary_options = pdf_glossary_options(extra)?;
    let mut external_terms = Vec::new();
    for filename in &glossary_options.files {
        let content = std::fs::read_to_string(filename)
            .map_err(|e| format!("Could not read user glossary {filename}: {e}"))?;
        external_terms.extend(zoro_core::research::babel_terms_from_csv(
            &content, &lang_out,
        )?);
    }
    let debug_mode = state.debug_mode.load(std::sync::atomic::Ordering::Relaxed);
    let extra = with_pdf_cache_policy(
        glossary_options.extra.clone(),
        has_translation || debug_mode,
    );
    let http_client = state.http_client.clone();
    let pid = paper_id.clone();
    let task_id = format!("pdf-translate-{task_uuid}");
    let cmd = pdf_cfg.babeldoc_command.clone();
    let qps = pdf_cfg.qps;
    let db_handle = state.db.clone();
    let activity = crate::desktop::PdfActivity::begin(&app)?;
    tokio::spawn(async move {
        let _activity = activity;
        let notify = |status: &str, message: &str| {
            let _ = app.emit(
                "background-task",
                serde_json::json!({
                    "task_id": task_id, "paper_id": pid, "paper_title": paper_title,
                    "task_type": "pdf-translation", "status": status, "message": message,
                }),
            );
        };
        notify("running", "Starting PDF translation…");
        let temp_out = paper_dir.join(format!("_babeldoc_job_{task_uuid}"));
        let result: Result<String, String> = async {
            use sha2::{Digest, Sha256};
            use std::process::Stdio;
            std::fs::create_dir(&temp_out).map_err(|e| e.to_string())?;
            // Snapshot the actual source so a concurrent agent edit cannot change the job input.
            let snapshot = temp_out.join(pdf_path.file_name().ok_or("Missing source name")?);
            std::fs::copy(&pdf_path,&snapshot).map_err(|e| e.to_string())?;
            let source_digest = file_sha256(&snapshot)?;
            let resolved_cmd = resolve_command_path(&cmd).ok_or("PDF translation executable not found")?;
            let shell_path = get_shell_path();
            let mut version_command = tokio::process::Command::new(&resolved_cmd);
            if let Some(path) = &shell_path { version_command.env("PATH",path); }
            version_command.arg("--version").kill_on_drop(true);
            let engine_version = match tokio::time::timeout(std::time::Duration::from_secs(10),version_command.output()).await {
                Ok(Ok(out)) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().chars().take(160).collect::<String>(),
                _ => "unknown".into(),
            };
            let preview_prefs={let db=db_handle.lock().map_err(|e|e.to_string())?;zoro_db::queries::research::prefs(&db.conn).map_err(|e|e.to_string())?};
            let preflight_source=if preview_prefs.preflight_pdf {
                let sample=snapshot.clone();
                let text=tokio::task::spawn_blocking(move||{
                    let doc=lopdf::Document::load(sample).ok()?;
                    let pages:Vec<u32>=doc.get_pages().keys().copied().take(3).collect();
                    doc.extract_text(&pages).ok()
                }).await.ok().flatten().unwrap_or_default();
                format!("{context_source}\nSource SHA-256: {source_digest}\n{}",text.chars().take(12000).collect::<String>())
            }else{context_source.clone()};
            let mut workflow=super::research::prepare_context(&db_handle,&http_client,&full_ai,Some(&pid),&native_lang,&preflight_source,true).await?;
            workflow.terms=zoro_core::research::merge_terms([external_terms,workflow.terms]);
            let glossary_path=temp_out.join("glossary.csv");
            let has_glossary=!workflow.terms.is_empty();
            if has_glossary {std::fs::write(&glossary_path,zoro_core::research::glossary_csv(&workflow.terms)?).map_err(|e|e.to_string())?;}
            let term_model=if workflow.prefs.term_extraction_model.is_empty(){glossary_options.term_model.clone()}else{Some(workflow.prefs.term_extraction_model.clone())};
            let save_extracted=workflow.prefs.save_auto_extracted_glossary||glossary_options.save_extracted;
            let output_dir = temp_out.join("output");
            std::fs::create_dir(&output_dir).map_err(|e| e.to_string())?;
            let bridge_token = uuid::Uuid::new_v4().to_string();
            let bridge = zoro_llm_proxy::pdf_translation::PdfTranslationBridge::start(
                http_client.clone(), &base_url, api_key.clone(), bridge_token.clone(), workflow.prefs.quality
            ).await?;
            let mut command = tokio::process::Command::new(&resolved_cmd);
            // Ensure a user's HTTP proxy cannot intercept task-local requests.
            let no_proxy = std::env::var("NO_PROXY").or_else(|_|std::env::var("no_proxy")).unwrap_or_default();
            let no_proxy = format!("{no_proxy},127.0.0.1,localhost");
            command.env("NO_PROXY",&no_proxy).env("no_proxy",&no_proxy).env_remove("OPENAI_API_KEY");
            if let Some(path) = shell_path { command.env("PATH",path); }
            command.env("COLUMNS","9999").arg("--openai")
                .arg("--openai-model").arg(&model)
                .args(bridge.child_args())
                .arg("--files").arg(&snapshot)
                .arg("--output").arg(&output_dir)
                .arg("--lang-out").arg(&lang_out)
                .arg("--qps").arg(qps.to_string())
                .arg("--watermark-output-mode").arg("no_watermark")
                .arg("--no-dual")
                .args(&extra);
            if has_glossary {
                // The CLI splits glossary-files by comma. Use a relative,
                // task-local file name so even Windows paths with commas work.
                if glossary_path.to_string_lossy().contains(',') {command.current_dir(&temp_out).arg("--glossary-files").arg("glossary.csv");}else{command.arg("--glossary-files").arg(&glossary_path);}
            }
            if let Some(model)=&term_model {if !model.trim().is_empty(){command.arg("--openai-term-extraction-model").arg(model);}}
            if save_extracted{command.arg("--save-auto-extracted-glossary");}
            if debug_mode { command.arg("--debug"); }
            // Never log the argv, stdout or stderr before scrubbing. Unknown engine
            // flags may carry secrets, so only an exit code and sanitized tail escape.
            let mut secrets = collect_secret_values(&extra);
            secrets.push(api_key.clone());
            secrets.push(base_url.clone());
            secrets.push(bridge_token);
            let mut child = command.stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true)
                .spawn().map_err(|e| format!("Failed to run PDF translation server: {e}"))?;
            let out = child.stdout.take().ok_or("Missing stdout")?;
            let err = child.stderr.take().ok_or("Missing stderr")?;
            let (status, _, tail) = tokio::join!(child.wait(), bounded_tail(out), bounded_tail(err));
            let bridge_stats = bridge.stats();
            drop(bridge);
            let status = status.map_err(|e| e.to_string())?;
            if !status.success() {
                return Err(format!("PDF translator exited: {status}; {}", redact_tail(&tail, &secrets)));
            }
            let candidate = find_translated_pdf(&output_dir).ok_or("No unique monolingual translated PDF in job output")?;
            let a = snapshot.clone(); let b = candidate.clone();
            let lang = lang_out.clone();
            let mut quality = tokio::task::spawn_blocking(move || zoro_metadata::pdf_quality::inspect_translation(&a,&b,&lang)).await.map_err(|e| e.to_string())?;
            if bridge_stats.incomplete_requests > 0 && quality.verdict != zoro_metadata::pdf_quality::Verdict::Invalid {
                quality.verdict = zoro_metadata::pdf_quality::Verdict::Suspect;
                quality.reasons.push(format!("{} provider requests exhausted retries; some text may be untranslated / 部分段落可能未译，请重译",bridge_stats.incomplete_requests));
            }
            let config_fingerprint = format!("{:x}", Sha256::digest(serde_json::to_vec(&(&model,&lang_out,qps,debug_mode,redacted_args(&extra),&workflow.terms,&term_model,save_extracted,workflow.prefs.quality,has_translation)).map_err(|e| e.to_string())?));
            let output_filename = if matches!(quality.verdict, zoro_metadata::pdf_quality::Verdict::Unchecked | zoro_metadata::pdf_quality::Verdict::Suspect) {
                output_filename.replace(&task_uuid,&format!("unchecked_{task_uuid}"))
            } else { output_filename.clone() };
            let output_path = paper_dir.join(&output_filename);
            let provenance = serde_json::json!({
                "task_id":task_id,"source_sha256": source_digest,"source_path": pdf_path.strip_prefix(&paper_dir).ok().map(|p|p.to_string_lossy().into_owned()), "engine_path":resolved_cmd.to_string_lossy(),
                "engine_version":redact_tail(engine_version.as_bytes(),&secrets),"config_fingerprint":config_fingerprint,
                "artifact_type":"mono","quality":quality,"translation_proxy":bridge_stats,"ignore_cache":extra.iter().any(|a|a=="--ignore-cache"),"workflow_warnings":workflow.degradation,"output":output_filename,
            });
            std::fs::write(temp_out.join("provenance.json"),serde_json::to_vec_pretty(&provenance).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
            use zoro_metadata::pdf_quality::Verdict;
            if quality.verdict == Verdict::Invalid || quality.severe_structure_damage {
                return Err(format!("Candidate rejected: {}. Original and previous translations are retained.", quality.reasons.join("; ")));
            }
            if file_sha256(&pdf_path)? != source_digest {
                return Err("Original changed during translation; candidate retained".into());
            }
            // Versioned final names never replace an open or previously verified file.
            // Register only after the exact candidate exists; preserve output on any failure.
            let db = db_handle.lock().map_err(|e| format!("DB lock error: {e}"))?;
            zoro_storage::paper_dir::publish_translation(&db,&pid,&candidate,&output_path,&provenance.to_string()).map_err(|e| e.to_string())?;
            if save_extracted {
                let mut candidates=Vec::new();
                if let Ok(entries)=std::fs::read_dir(&output_dir) {
                    for entry in entries.flatten() {
                        if entry.file_type().is_ok_and(|kind|kind.is_file()) && entry.file_name().to_string_lossy().ends_with(".glossary.csv"){
                            match std::fs::read_to_string(entry.path()).map_err(|e|e.to_string()).and_then(|data|zoro_core::research::babel_extracted_terms_from_csv(&data,&lang_out)){
                                Ok((terms,skipped))=>{candidates.extend(terms);if skipped>0{tracing::warn!(skipped,"Skipped malformed extracted glossary rows; other candidates retained");}},
                                Err(error)=>tracing::warn!(%error,"Could not parse extracted glossary; translated PDF retained"),
                            }
                        }
                    }
                }
                if let Err(error)=zoro_db::queries::research::add_pending(&db.conn,&pid,&native_lang,&candidates){tracing::warn!(%error,"Could not register extracted terms; PDF retained");}
            }
            let mut quality_message = if !quality.reasons.is_empty() { format!("PDF translation completed with warnings: {}",quality.reasons.join("; ")) }
                else { "PDF translation completed (structural and available text checks passed)".into() };
            if bridge_stats.reasoning_fallbacks > 0 || bridge_stats.capability_downgrades > 0 {
                quality_message.push_str(&format!("; adaptive provider fallback: {} reasoning retries, {} model capability adjustments / 自适应兼容降级",bridge_stats.reasoning_fallbacks,bridge_stats.capability_downgrades));
            }
            if !workflow.degradation.is_empty(){quality_message.push_str(&format!("; {}",workflow.degradation.join("; ")));}
            let _ = app.emit("pdf-translation-complete",serde_json::json!({"paperId":pid,"paperTitle":paper_title,"outputFilename":output_filename,"status":"completed"}));
            let _ = app.emit("paper-updated", serde_json::json!({"paperId":pid}));
            // Job directory contains only this specific task. Cleanup after confirmed registration.
            if let Err(error)=std::fs::remove_dir_all(&temp_out) { tracing::warn!(%error,"Could not remove completed PDF job directory"); }
            Ok(quality_message)
        }.await;
        match result {
            Ok(message) => notify("completed", &message),
            Err(error) => notify(
                "failed",
                &format!("{error}. Job retained at {}", temp_out.display()),
            ),
        }
    });
    Ok(())
}

fn file_sha256(path: &std::path::Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

// --- Helpers ---

/// Fetch original text fields for an entity from the DB.
fn get_original_texts(
    conn: &rusqlite::Connection,
    entity_type: &str,
    entity_id: &str,
) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();

    match entity_type {
        "paper" => {
            if let Ok(paper) = zoro_db::queries::papers::get_paper(conn, entity_id) {
                map.insert("title".to_string(), paper.title);
                if let Some(abs) = paper.abstract_text {
                    map.insert("abstract_text".to_string(), abs);
                }
            }
        }
        "subscription_item" => {
            if let Ok(item) =
                zoro_db::queries::subscriptions::get_subscription_item(conn, entity_id)
            {
                map.insert("title".to_string(), item.title);
                if let Some(ref data_json) = item.data_json {
                    if let Ok(data) = serde_json::from_str::<serde_json::Value>(data_json) {
                        if let Some(abs) = data.get("abstract_text").and_then(|v| v.as_str()) {
                            map.insert("abstract_text".to_string(), abs.to_string());
                        }
                        if let Some(summary) = data.get("ai_summary").and_then(|v| v.as_str()) {
                            map.insert("ai_summary".to_string(), summary.to_string());
                        }
                    }
                }
            }
        }
        "note" => {
            if let Ok(note) = zoro_db::queries::notes::get_note(conn, entity_id) {
                map.insert("content".to_string(), note.content);
            }
        }
        "papers_cool_paper" => {
            if let Ok(Some((title, abs))) =
                zoro_db::queries::papers_cool_cache::get_paper_text(conn, entity_id)
            {
                map.insert("title".to_string(), title);
                if let Some(abs) = abs {
                    map.insert("abstract_text".to_string(), abs);
                }
            }
        }
        _ => {}
    }

    map
}

// --- Glossary Commands ---

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlossaryTermResponse {
    pub id: String,
    pub source_term: String,
    pub translated_term: String,
    pub target_lang: String,
    pub source: String,
    pub occurrence_count: i64,
    pub created_date: String,
    pub updated_date: String,
}

impl From<zoro_db::queries::glossary::GlossaryRow> for GlossaryTermResponse {
    fn from(r: zoro_db::queries::glossary::GlossaryRow) -> Self {
        Self {
            id: r.id,
            source_term: r.source_term,
            translated_term: r.translated_term,
            target_lang: r.target_lang,
            source: r.source,
            occurrence_count: r.occurrence_count,
            created_date: r.created_date,
            updated_date: r.updated_date,
        }
    }
}

#[tauri::command]
pub async fn get_glossary(state: State<'_, AppState>) -> Result<Vec<GlossaryTermResponse>, String> {
    let target_lang = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        config.general.native_lang.clone()
    };
    if target_lang.is_empty() {
        return Ok(Vec::new());
    }
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    let rows = zoro_db::queries::glossary::list_glossary(&db.conn, &target_lang)
        .map_err(|e| format!("DB error: {}", e))?;
    Ok(rows.into_iter().map(GlossaryTermResponse::from).collect())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddGlossaryTermInput {
    pub source_term: String,
    pub translated_term: String,
}

#[tauri::command]
pub async fn add_glossary_term(
    state: State<'_, AppState>,
    input: AddGlossaryTermInput,
) -> Result<GlossaryTermResponse, String> {
    let target_lang = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        config.general.native_lang.clone()
    };
    if target_lang.is_empty() {
        return Err("Native language not configured.".into());
    }
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    let row = zoro_db::queries::glossary::add_glossary_term(
        &db.conn,
        &input.source_term,
        &input.translated_term,
        &target_lang,
        "manual",
    )
    .map_err(|e| format!("DB error: {}", e))?;
    Ok(GlossaryTermResponse::from(row))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateGlossaryTermInput {
    pub id: String,
    pub translated_term: String,
}

#[tauri::command]
pub async fn update_glossary_term(
    state: State<'_, AppState>,
    input: UpdateGlossaryTermInput,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    zoro_db::queries::glossary::update_glossary_term(&db.conn, &input.id, &input.translated_term)
        .map_err(|e| format!("DB error: {}", e))
}

#[tauri::command]
pub async fn promote_glossary_term(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    zoro_db::queries::glossary::promote_glossary_term(&db.conn, &id)
        .map_err(|e| format!("DB error: {}", e))
}

#[tauri::command]
pub async fn delete_glossary_term(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    zoro_db::queries::glossary::delete_glossary_term(&db.conn, &id)
        .map_err(|e| format!("DB error: {}", e))
}

#[tauri::command]
pub async fn clear_glossary(state: State<'_, AppState>) -> Result<usize, String> {
    let target_lang = {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {}", e))?;
        config.general.native_lang.clone()
    };
    if target_lang.is_empty() {
        return Ok(0);
    }
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    zoro_db::queries::glossary::clear_glossary(&db.conn, &target_lang)
        .map_err(|e| format!("DB error: {}", e))
}
