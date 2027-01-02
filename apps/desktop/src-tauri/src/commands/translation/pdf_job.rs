// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::AppState;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter};
use zoro_core::{
    models::{AiConfig, PdfTranslationConfig},
    research::{Term, TranslationContext},
};
use zoro_llm_proxy::pdf_translation::{BridgeStats, PdfTranslationBridge};
use zoro_metadata::{
    pdf_quality::{Quality, Verdict},
    translation_job::{
        bounded_tail, collect_secret_values, find_translated_pdf, parse_extra_argv,
        pdf_glossary_options, redact_tail, redacted_args, with_pdf_cache_policy,
        PdfGlossaryOptions,
    },
};
use zoro_storage::{file_digest::file_hash, pdf_translation::TranslationSource};

/// The job owns a snapshot of its inputs, not a borrowed AppState mutex guard.
pub(super) struct PdfJob {
    db: Arc<Mutex<zoro_db::Database>>,
    http: reqwest::Client,
    paper_id: String,
    source: TranslationSource,
    full_ai: AiConfig,
    native_lang: String,
    lang_out: String,
    config: PdfTranslationConfig,
    provider: Provider,
    external_terms: Vec<Term>,
    glossary_options: PdfGlossaryOptions,
    extra: Vec<String>,
    debug_mode: bool,
    uuid: String,
    task_id: String,
    output_filename: String,
}

struct Provider {
    key: String,
    base: String,
    model: String,
}

impl Provider {
    fn resolve(ai: &AiConfig, pdf: &PdfTranslationConfig) -> Result<Self, String> {
        let (key, base, model) = if pdf.use_ai_config {
            let resolved = ai.resolve_for_model(&ai.model);
            (resolved.api_key, resolved.base_url, resolved.model)
        } else {
            (
                pdf.custom_api_key.clone(),
                pdf.custom_base_url.clone(),
                pdf.custom_model.clone(),
            )
        };
        if key.is_empty() || base.is_empty() || model.is_empty() {
            return Err(
                "AI API not configured for PDF translation. Set API key, base URL, and model."
                    .into(),
            );
        }
        Ok(Self { key, base, model })
    }
}

/// Resources successfully prepared for one invocation of the external engine.
struct PreparedJob {
    snapshot: PathBuf,
    source_digest: String,
    engine: PathBuf,
    shell_path: Option<String>,
    engine_version: String,
    workflow: TranslationContext,
    glossary_path: PathBuf,
    term_model: Option<String>,
    save_extracted: bool,
    output_dir: PathBuf,
}

/// Only an actual successful process exit with a unique mono PDF produces this.
struct Candidate {
    file: PathBuf,
    stats: BridgeStats,
    secrets: Vec<String>,
}

struct Published {
    filename: String,
    message: String,
}

impl PdfJob {
    pub(super) fn prepare(
        state: &AppState,
        paper_id: String,
        filename: Option<&str>,
    ) -> Result<Self, String> {
        let config = state
            .config
            .lock()
            .map_err(|e| format!("Config lock error: {e}"))?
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
        let source = {
            let db = state.db.lock().map_err(|e| format!("DB lock error: {e}"))?;
            TranslationSource::load(&db.conn, &state.data_dir, &paper_id, filename)?
        }
        .canonicalize()?;
        let lang_out = babeldoc_language(&native_lang).to_string();
        let uuid = uuid::Uuid::new_v4().simple().to_string();
        let output_filename = versioned_filename(&source.pdf_path, &native_lang, &uuid);
        let pdf = config.ai.pdf_translation.clone();
        let provider = Provider::resolve(&config.ai, &pdf)?;
        let extra = pdf
            .extra_argv
            .clone()
            .map(Ok)
            .unwrap_or_else(|| parse_extra_argv(&pdf.extra_args))?;
        let glossary_options = pdf_glossary_options(extra)?;
        let external_terms = read_external_terms(&glossary_options.files, &lang_out)?;
        let debug_mode = state.debug_mode.load(std::sync::atomic::Ordering::Relaxed);
        let extra = with_pdf_cache_policy(
            glossary_options.extra.clone(),
            source.has_translation || debug_mode,
        );
        Ok(Self {
            db: state.db.clone(),
            http: state.http_client.clone(),
            paper_id,
            source,
            full_ai: config.ai,
            native_lang,
            lang_out,
            config: pdf,
            provider,
            external_terms,
            glossary_options,
            extra,
            debug_mode,
            task_id: format!("pdf-translate-{uuid}"),
            uuid,
            output_filename,
        })
    }

    fn notify(&self, app: &AppHandle, status: &str, message: &str) {
        let _=app.emit("background-task",serde_json::json!({
            "task_id":self.task_id,"paper_id":self.paper_id,"paper_title":self.source.paper_title,
            "task_type":"pdf-translation","status":status,"message":message,
        }));
    }

    pub(super) async fn run(self, app: AppHandle) {
        self.notify(&app, "running", "Starting PDF translation…");
        let temp = self
            .source
            .paper_dir
            .join(format!("_babeldoc_job_{}", self.uuid));
        match self.execute(&temp).await {
            Ok(published) => {
                let _ = app.emit(
                    "pdf-translation-complete",
                    serde_json::json!({
                        "paperId":self.paper_id,"paperTitle":self.source.paper_title,
                        "outputFilename":published.filename,"status":"completed"
                    }),
                );
                let _ = app.emit(
                    "paper-updated",
                    serde_json::json!({"paperId":self.paper_id}),
                );
                if let Err(error) = std::fs::remove_dir_all(&temp) {
                    tracing::warn!(%error,"Could not remove completed PDF job directory");
                }
                self.notify(&app, "completed", &published.message);
            }
            Err(error) => self.notify(
                &app,
                "failed",
                &format!("{error}. Job retained at {}", temp.display()),
            ),
        }
    }

    async fn execute(&self, temp: &Path) -> Result<Published, String> {
        let prepared = self.prepare_engine(temp).await?;
        let candidate = self.run_engine(temp, &prepared).await?;
        let (a, b, language) = (
            prepared.snapshot.clone(),
            candidate.file.clone(),
            self.lang_out.clone(),
        );
        let quality = tokio::task::spawn_blocking(move || {
            zoro_metadata::pdf_quality::inspect_translation(&a, &b, &language)
        })
        .await
        .map_err(|e| e.to_string())?;
        self.validate_and_publish(temp, &prepared, candidate, quality)
    }

    async fn prepare_engine(&self, temp: &Path) -> Result<PreparedJob, String> {
        std::fs::create_dir(temp).map_err(|e| e.to_string())?;
        // Snapshot source bytes so a concurrent edit cannot change the job input.
        let snapshot = temp.join(
            self.source
                .pdf_path
                .file_name()
                .ok_or("Missing source name")?,
        );
        std::fs::copy(&self.source.pdf_path, &snapshot).map_err(|e| e.to_string())?;
        let source_digest = file_hash(&snapshot).map_err(|e| e.to_string())?;
        let engine = super::resolve_command_path(&self.config.babeldoc_command)
            .ok_or("PDF translation executable not found")?;
        let shell_path = super::get_shell_path();
        let engine_version = engine_version(&engine, shell_path.as_deref()).await;
        let mut workflow = self.prepare_workflow(&snapshot, &source_digest).await?;
        workflow.terms =
            zoro_core::research::merge_terms([self.external_terms.clone(), workflow.terms]);
        let glossary_path = temp.join("glossary.csv");
        if !workflow.terms.is_empty() {
            std::fs::write(
                &glossary_path,
                zoro_core::research::glossary_csv(&workflow.terms)?,
            )
            .map_err(|e| e.to_string())?;
        }
        let term_model = if workflow.prefs.term_extraction_model.is_empty() {
            self.glossary_options.term_model.clone()
        } else {
            Some(workflow.prefs.term_extraction_model.clone())
        };
        let save_extracted =
            workflow.prefs.save_auto_extracted_glossary || self.glossary_options.save_extracted;
        let output_dir = temp.join("output");
        std::fs::create_dir(&output_dir).map_err(|e| e.to_string())?;
        Ok(PreparedJob {
            snapshot,
            source_digest,
            engine,
            shell_path,
            engine_version,
            workflow,
            glossary_path,
            term_model,
            save_extracted,
            output_dir,
        })
    }

    async fn prepare_workflow(
        &self,
        snapshot: &Path,
        digest: &str,
    ) -> Result<TranslationContext, String> {
        let preview_prefs = {
            let db = self.db.lock().map_err(|e| e.to_string())?;
            zoro_db::queries::research::prefs(&db.conn).map_err(|e| e.to_string())?
        };
        let preflight_source = if preview_prefs.preflight_pdf {
            let sample = snapshot.to_path_buf();
            let text = tokio::task::spawn_blocking(move || {
                let doc = lopdf::Document::load(sample).ok()?;
                let pages: Vec<u32> = doc.get_pages().keys().copied().take(3).collect();
                doc.extract_text(&pages).ok()
            })
            .await
            .ok()
            .flatten()
            .unwrap_or_default();
            format!(
                "{}\nSource SHA-256: {digest}\n{}",
                self.source.context_source,
                text.chars().take(12000).collect::<String>()
            )
        } else {
            self.source.context_source.clone()
        };
        zoro_storage::translation_workflow::prepare_context(
            &self.db,
            &self.http,
            &self.full_ai,
            Some(&self.paper_id),
            &self.native_lang,
            &preflight_source,
            true,
        )
        .await
    }

    fn engine_command(
        &self,
        temp: &Path,
        prepared: &PreparedJob,
        bridge: &PdfTranslationBridge,
    ) -> tokio::process::Command {
        let mut command = tokio::process::Command::new(&prepared.engine);
        let no_proxy = std::env::var("NO_PROXY")
            .or_else(|_| std::env::var("no_proxy"))
            .unwrap_or_default();
        let no_proxy = format!("{no_proxy},127.0.0.1,localhost");
        command
            .env("NO_PROXY", &no_proxy)
            .env("no_proxy", &no_proxy)
            .env_remove("OPENAI_API_KEY");
        if let Some(path) = &prepared.shell_path {
            command.env("PATH", path);
        }
        command
            .env("COLUMNS", "9999")
            .arg("--openai")
            .arg("--openai-model")
            .arg(&self.provider.model)
            .args(bridge.child_args())
            .arg("--files")
            .arg(&prepared.snapshot)
            .arg("--output")
            .arg(&prepared.output_dir)
            .arg("--lang-out")
            .arg(&self.lang_out)
            .arg("--qps")
            .arg(self.config.qps.to_string())
            .arg("--watermark-output-mode")
            .arg("no_watermark")
            .arg("--no-dual")
            .args(&self.extra);
        if !prepared.workflow.terms.is_empty() {
            // BabelDOC uses commas as CSV path separators.
            if prepared.glossary_path.to_string_lossy().contains(',') {
                command
                    .current_dir(temp)
                    .arg("--glossary-files")
                    .arg("glossary.csv");
            } else {
                command.arg("--glossary-files").arg(&prepared.glossary_path);
            }
        }
        if let Some(model) = prepared
            .term_model
            .as_ref()
            .filter(|m| !m.trim().is_empty())
        {
            command.arg("--openai-term-extraction-model").arg(model);
        }
        if prepared.save_extracted {
            command.arg("--save-auto-extracted-glossary");
        }
        if self.debug_mode {
            command.arg("--debug");
        }
        command
    }

    async fn run_engine(&self, temp: &Path, prepared: &PreparedJob) -> Result<Candidate, String> {
        let bridge_token = uuid::Uuid::new_v4().to_string();
        let bridge = PdfTranslationBridge::start(
            self.http.clone(),
            &self.provider.base,
            self.provider.key.clone(),
            bridge_token.clone(),
            prepared.workflow.prefs.quality,
        )
        .await?;
        let mut command = self.engine_command(temp, prepared, &bridge);
        // No process argv or output escapes before credential redaction.
        let mut secrets = collect_secret_values(&self.extra);
        secrets.extend([
            self.provider.key.clone(),
            self.provider.base.clone(),
            bridge_token,
        ]);
        let mut child = command
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("Failed to run PDF translation server: {e}"))?;
        let out = child.stdout.take().ok_or("Missing stdout")?;
        let err = child.stderr.take().ok_or("Missing stderr")?;
        let (status, _, tail) = tokio::join!(child.wait(), bounded_tail(out), bounded_tail(err));
        let stats = bridge.stats();
        drop(bridge);
        let status = status.map_err(|e| e.to_string())?;
        if !status.success() {
            return Err(format!(
                "PDF translator exited: {status}; {}",
                redact_tail(&tail, &secrets)
            ));
        }
        let file = find_translated_pdf(&prepared.output_dir)
            .ok_or("No unique monolingual translated PDF in job output")?;
        Ok(Candidate {
            file,
            stats,
            secrets,
        })
    }

    fn provenance(
        &self,
        prepared: &PreparedJob,
        quality: &Quality,
        candidate: &Candidate,
        filename: &str,
    ) -> Result<serde_json::Value, String> {
        let config_fingerprint = format!(
            "{:x}",
            Sha256::digest(
                serde_json::to_vec(&(
                    &self.provider.model,
                    &self.lang_out,
                    self.config.qps,
                    self.debug_mode,
                    redacted_args(&self.extra),
                    &prepared.workflow.terms,
                    &prepared.term_model,
                    prepared.save_extracted,
                    prepared.workflow.prefs.quality,
                    self.source.has_translation
                ))
                .map_err(|e| e.to_string())?
            )
        );
        Ok(serde_json::json!({
            "task_id":self.task_id,"source_sha256":prepared.source_digest,
            "source_path":self.source.pdf_path.strip_prefix(&self.source.paper_dir).ok().map(|p|p.to_string_lossy().into_owned()),
            "engine_path":prepared.engine.to_string_lossy(),
            "engine_version":redact_tail(prepared.engine_version.as_bytes(),&candidate.secrets),
            "config_fingerprint":config_fingerprint,"artifact_type":"mono","quality":quality,
            "translation_proxy":candidate.stats,"ignore_cache":self.extra.iter().any(|a|a=="--ignore-cache"),
            "workflow_warnings":prepared.workflow.degradation,"output":filename,
        }))
    }

    fn validate_and_publish(
        &self,
        temp: &Path,
        prepared: &PreparedJob,
        candidate: Candidate,
        mut quality: Quality,
    ) -> Result<Published, String> {
        if candidate.stats.incomplete_requests > 0 && quality.verdict != Verdict::Invalid {
            quality.verdict = Verdict::Suspect;
            quality.reasons.push(format!("{} provider requests exhausted retries; some text may be untranslated / 部分段落可能未译，请重译",candidate.stats.incomplete_requests));
        }
        let filename = if matches!(quality.verdict, Verdict::Unchecked | Verdict::Suspect) {
            self.output_filename
                .replace(&self.uuid, &format!("unchecked_{}", self.uuid))
        } else {
            self.output_filename.clone()
        };
        let output_path = self.source.paper_dir.join(&filename);
        let provenance = self.provenance(prepared, &quality, &candidate, &filename)?;
        std::fs::write(
            temp.join("provenance.json"),
            serde_json::to_vec_pretty(&provenance).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        if quality.verdict == Verdict::Invalid || quality.severe_structure_damage {
            return Err(format!(
                "Candidate rejected: {}. Original and previous translations are retained.",
                quality.reasons.join("; ")
            ));
        }
        if file_hash(&self.source.pdf_path).map_err(|e| e.to_string())? != prepared.source_digest {
            return Err("Original changed during translation; candidate retained".into());
        }
        let db = self.db.lock().map_err(|e| format!("DB lock error: {e}"))?;
        zoro_storage::paper_dir::publish_translation(
            &db,
            &self.paper_id,
            &candidate.file,
            &output_path,
            &provenance.to_string(),
        )
        .map_err(|e| e.to_string())?;
        if prepared.save_extracted {
            let candidates = read_extracted_terms(&prepared.output_dir, &self.lang_out);
            if let Err(error) = zoro_db::queries::research::add_pending(
                &db.conn,
                &self.paper_id,
                &self.native_lang,
                &candidates,
            ) {
                tracing::warn!(%error,"Could not register extracted terms; PDF retained");
            }
        }
        Ok(Published {
            filename,
            message: quality_message(&quality, &candidate.stats, &prepared.workflow.degradation),
        })
    }
}

fn babeldoc_language(native_lang: &str) -> &str {
    if native_lang == "zh" {
        "zh-CN"
    } else {
        native_lang
    }
}
fn versioned_filename(path: &Path, language: &str, uuid: &str) -> String {
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("paper");
    let language = language
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>();
    format!("{stem}.{language}_{uuid}.pdf")
}
fn read_external_terms(files: &[String], lang: &str) -> Result<Vec<Term>, String> {
    let mut terms = Vec::new();
    for filename in files {
        let content = std::fs::read_to_string(filename)
            .map_err(|e| format!("Could not read user glossary {filename}: {e}"))?;
        terms.extend(zoro_core::research::babel_terms_from_csv(&content, lang)?);
    }
    Ok(terms)
}
async fn engine_version(engine: &Path, shell_path: Option<&str>) -> String {
    let mut command = tokio::process::Command::new(engine);
    if let Some(path) = shell_path {
        command.env("PATH", path);
    }
    command.arg("--version").kill_on_drop(true);
    match tokio::time::timeout(std::time::Duration::from_secs(10), command.output()).await {
        Ok(Ok(out)) if out.status.success() => String::from_utf8_lossy(&out.stdout)
            .trim()
            .chars()
            .take(160)
            .collect(),
        _ => "unknown".into(),
    }
}
fn read_extracted_terms(output: &Path, lang: &str) -> Vec<Term> {
    let mut candidates = Vec::new();
    if let Ok(entries) = std::fs::read_dir(output) {
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|kind| kind.is_file())
                && entry
                    .file_name()
                    .to_string_lossy()
                    .ends_with(".glossary.csv")
            {
                match std::fs::read_to_string(entry.path())
                    .map_err(|e| e.to_string())
                    .and_then(|data| {
                        zoro_core::research::babel_extracted_terms_from_csv(&data, lang)
                    }) {
                    Ok((terms, skipped)) => {
                        candidates.extend(terms);
                        if skipped > 0 {
                            tracing::warn!(skipped,"Skipped malformed extracted glossary rows; other candidates retained");
                        }
                    }
                    Err(error) => {
                        tracing::warn!(%error,"Could not parse extracted glossary; translated PDF retained")
                    }
                }
            }
        }
    }
    candidates
}
fn quality_message(quality: &Quality, stats: &BridgeStats, warnings: &[String]) -> String {
    let mut message = if !quality.reasons.is_empty() {
        format!(
            "PDF translation completed with warnings: {}",
            quality.reasons.join("; ")
        )
    } else {
        "PDF translation completed (structural and available text checks passed)".into()
    };
    if stats.reasoning_fallbacks > 0 || stats.capability_downgrades > 0 {
        message.push_str(&format!("; adaptive provider fallback: {} reasoning retries, {} model capability adjustments / 自适应兼容降级",stats.reasoning_fallbacks,stats.capability_downgrades));
    }
    if !warnings.is_empty() {
        message.push_str(&format!("; {}", warnings.join("; ")));
    }
    message
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_versioned_output_language_and_quality_message() {
        assert_eq!(babeldoc_language("zh"), "zh-CN");
        assert_eq!(babeldoc_language("zh-TW"), "zh-TW");
        assert_eq!(
            versioned_filename(Path::new("attachments/other.pdf"), "zh-CN", "123"),
            "other.zh_CN_123.pdf"
        );
        let quality = Quality {
            verdict: Verdict::Suspect,
            reasons: vec!["review".into()],
            severe_structure_damage: false,
            source_pages: 1,
            target_pages: 1,
            source_font_bytes: 0,
            target_font_bytes: 0,
        };
        let stats = BridgeStats {
            requests: 1,
            retries: 1,
            failed_requests: 0,
            incomplete_requests: 0,
            capability_downgrades: 1,
            reasoning_fallbacks: 1,
        };
        assert_eq!(quality_message(&quality,&stats,&["existing glossary used".into()]),"PDF translation completed with warnings: review; adaptive provider fallback: 1 reasoning retries, 1 model capability adjustments / 自适应兼容降级; existing glossary used");
    }
}
