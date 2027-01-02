// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::AppState;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use zoro_core::ai_config_patch::UpdateAiConfigInput;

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

    input.apply(&mut config);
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
    if path.is_absolute() {
        return path.exists().then(|| path.to_path_buf());
    }
    resolve_relative_command(cmd)
}

/// Successful locator output is parsed once. Windows where reports multiple
/// candidates and the existing contract chooses the first; Unix which uses
/// the complete trimmed stdout.
fn locator_path(
    output: std::io::Result<std::process::Output>,
    first_line: bool,
) -> Option<std::path::PathBuf> {
    let output = output.ok().filter(|output| output.status.success())?;
    let text = String::from_utf8_lossy(&output.stdout);
    let value = if first_line {
        text.lines().next()?.trim()
    } else {
        text.trim()
    };
    (!value.is_empty()).then(|| std::path::PathBuf::from(value))
}

fn first_existing(candidates: impl IntoIterator<Item = String>) -> Option<std::path::PathBuf> {
    candidates
        .into_iter()
        .map(std::path::PathBuf::from)
        .find(|path| path.exists())
}

#[cfg(windows)]
fn resolve_relative_command(cmd: &str) -> Option<std::path::PathBuf> {
    let located = std::iter::once(cmd.to_string())
        .chain([".exe", ".cmd", ".bat"].map(|ext| format!("{cmd}{ext}")))
        .find_map(|candidate| {
            locator_path(
                std::process::Command::new("where").arg(candidate).output(),
                true,
            )
        });
    if located.is_some() {
        return located;
    }
    let userprofile = std::env::var("USERPROFILE").unwrap_or_default();
    let localappdata = std::env::var("LOCALAPPDATA").unwrap_or_default();
    first_existing([
        format!(r"{userprofile}\AppData\Local\Programs\Python\Scripts\{cmd}.exe"),
        format!(r"{localappdata}\Programs\Python\Scripts\{cmd}.exe"),
        format!(r"{userprofile}\AppData\Roaming\Python\Scripts\{cmd}.exe"),
        format!(r"{userprofile}\.local\bin\{cmd}.exe"),
        format!(r"{userprofile}\.cargo\bin\{cmd}.exe"),
        format!(r"{localappdata}\pipx\venvs\{cmd}\Scripts\{cmd}.exe"),
        format!(r"{localappdata}\uv\tools\{cmd}\Scripts\{cmd}.exe"),
    ])
}

#[cfg(not(windows))]
fn resolve_relative_command(cmd: &str) -> Option<std::path::PathBuf> {
    if let Some(path) = locator_path(std::process::Command::new("which").arg(cmd).output(), false) {
        return Some(path);
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    if let Some(path) = locator_path(
        std::process::Command::new(&shell)
            .args(["-lc", "which \"$1\"", "zoro-which", cmd])
            .output(),
        false,
    ) {
        return Some(path);
    }
    let home = std::env::var("HOME").unwrap_or_default();
    first_existing([
        format!("{home}/.local/bin/{cmd}"),
        format!("{home}/.cargo/bin/{cmd}"),
        format!("/usr/local/bin/{cmd}"),
        format!("/opt/homebrew/bin/{cmd}"),
    ])
}

/// Get the full shell PATH from the user's login shell.
fn get_shell_path() -> Option<String> {
    #[cfg(windows)]
    {
        std::env::var("PATH").ok()
    }
    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let output = std::process::Command::new(&shell)
            .args(["-lc", "echo $PATH"])
            .output()
            .ok()
            .filter(|output| output.status.success())?;
        let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
        (!value.is_empty()).then_some(value)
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

mod pdf_job;

/// Translate a paper's PDF using the external PDF translation server.
/// The command snapshots settings and dispatches a task-local job; storage,
/// launch, validation and registration are owned by their respective stages.
#[tauri::command]
pub async fn translate_pdf(
    state: State<'_, AppState>,
    app: AppHandle,
    paper_id: String,
    pdf_filename: Option<String>,
) -> Result<(), String> {
    let job = pdf_job::PdfJob::prepare(&state, paper_id, pdf_filename.as_deref())?;
    let activity = crate::desktop::PdfActivity::begin(&app)?;
    tokio::spawn(async move {
        let _activity = activity;
        job.run(app).await;
    });
    Ok(())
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
