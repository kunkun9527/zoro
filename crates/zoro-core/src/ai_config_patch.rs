// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

//! Partial AI settings changes. This wire input preserves all existing camelCase keys
//! while applying a config patch independently from the desktop storage lock.
use crate::models::{
    AiProvider, ApiFormat, AppConfig, PdfTranslationConfig, TaskModelDefaults, TranslationPrompts,
};
use serde::Deserialize;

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

/// A missing wire field never overwrites a value already saved in the library.
fn replace<T>(target: &mut T, patch: Option<T>) {
    if let Some(value) = patch {
        *target = value;
    }
}

fn replace_secret(target: &mut String, patch: Option<String>) {
    replace(target, patch.filter(|value| !value.is_empty()));
}

impl UpdateAiConfigInput {
    pub fn apply(self, config: &mut AppConfig) {
        let ai = &mut config.ai;
        replace(&mut ai.provider, self.provider);
        replace(&mut ai.base_url, self.base_url);
        replace_secret(&mut ai.api_key, self.api_key);
        replace(&mut ai.model, self.model);
        replace(&mut ai.auto_translate, self.auto_translate);
        replace(&mut config.general.native_lang, self.native_lang);
        replace(
            &mut ai.html_concurrency,
            self.html_concurrency.map(|n| n.max(1)),
        );
        if let Some(prompts) = self.translation_prompts {
            prompts.apply(&mut ai.translation_prompts);
        }
        replace(&mut ai.glossary_enabled, self.glossary_enabled);
        replace(
            &mut ai.glossary_threshold,
            self.glossary_threshold.map(|n| n.max(1)),
        );
        if let Some(pdf) = self.pdf_translation {
            pdf.apply(&mut ai.pdf_translation);
        }
        if let Some(models) = self.task_model_defaults {
            models.apply(&mut ai.task_model_defaults);
        }
        if let Some(providers) = self.providers {
            ai.providers = providers
                .into_iter()
                // The runtime-only ACP provider must never persist.
                .filter(|p| p.id != "__acp_proxy__")
                .map(|p| p.reconcile(&ai.providers))
                .collect();
        }
        ai.trim_identifiers();
    }
}

impl UpdateTranslationPromptsInput {
    fn apply(self, prompts: &mut TranslationPrompts) {
        replace(&mut prompts.title_system, self.title_system);
        replace(&mut prompts.title_user, self.title_user);
        replace(&mut prompts.abstract_system, self.abstract_system);
        replace(&mut prompts.abstract_user, self.abstract_user);
        replace(&mut prompts.html_system, self.html_system);
        replace(&mut prompts.html_user, self.html_user);
    }
}

impl UpdatePdfTranslationInput {
    fn apply(self, pdf: &mut PdfTranslationConfig) {
        replace(&mut pdf.enabled, self.enabled);
        replace(&mut pdf.babeldoc_command, self.babeldoc_command);
        replace(&mut pdf.use_ai_config, self.use_ai_config);
        replace_secret(&mut pdf.custom_api_key, self.custom_api_key);
        replace(&mut pdf.custom_base_url, self.custom_base_url);
        replace(&mut pdf.custom_model, self.custom_model);
        replace(&mut pdf.qps, self.qps.map(|n| n.max(1)));
        // A legacy string edit invalidates the previous parsed argv. If this
        // very patch supplies structured argv, it takes precedence.
        if let Some(extra_args) = self.extra_args {
            pdf.extra_args = extra_args;
            pdf.extra_argv = None;
        }
        if let Some(argv) = self.extra_argv {
            pdf.extra_argv = Some(argv);
        }
    }
}

impl UpdateTaskModelDefaultsInput {
    fn apply(self, models: &mut TaskModelDefaults) {
        replace(&mut models.quick_translation, self.quick_translation);
        replace(&mut models.normal_translation, self.normal_translation);
        replace(&mut models.heavy_translation, self.heavy_translation);
        replace(&mut models.glossary_extraction, self.glossary_extraction);
    }
}

impl UpdateAiProviderInput {
    fn reconcile(self, providers: &[AiProvider]) -> AiProvider {
        let existing = providers.iter().find(|p| p.id == self.id);
        let existing_key = existing.map(|p| p.api_key.clone()).unwrap_or_default();
        let existing_headers = existing.map(|p| p.headers.clone()).unwrap_or_default();
        AiProvider {
            id: self.id,
            name: self.name,
            base_url: self.base_url,
            api_key: self
                .api_key
                .filter(|key| !key.is_empty())
                .unwrap_or(existing_key),
            models: self.models,
            format: match self.format.as_deref() {
                Some("gemini") => ApiFormat::Gemini,
                Some("anthropic") => ApiFormat::Anthropic,
                _ => ApiFormat::OpenAI,
            },
            headers: self.headers.unwrap_or(existing_headers),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AiProvider, ApiFormat};
    use std::collections::HashMap;

    #[test]
    fn test_partial_wire_update_preserves_credentials_and_argv_precedence() {
        let mut config = AppConfig::default();
        config.ai.api_key = " old-secret ".into();
        config.ai.pdf_translation.custom_api_key = " pdf-secret ".into();
        config.ai.pdf_translation.extra_argv = Some(vec!["old".into()]);
        config.ai.providers = vec![AiProvider {
            id: "existing".into(),
            name: "Before".into(),
            base_url: "https://example.invalid/".into(),
            api_key: " old-provider-key ".into(),
            models: vec!["old".into()],
            format: ApiFormat::OpenAI,
            headers: HashMap::from([("X-Example".into(), "value".into())]),
        }];
        let patch: UpdateAiConfigInput=serde_json::from_value(serde_json::json!({
            "apiKey":"","nativeLang":"zh-CN","model":" model ","htmlConcurrency":0,
            "glossaryThreshold":0,"translationPrompts":{"titleSystem":" prompt "},
            "pdfTranslation":{"customApiKey":"","qps":0,"extraArgs":"--legacy","extraArgv":["--new"],"customModel":" pdf "},
            "taskModelDefaults":{"heavyTranslation":" heavy "},
            "providers":[{"id":"existing","name":" After ","baseUrl":" https://next.invalid ","apiKey":"","models":[" model "],"format":"anthropic"},
             {"id":"__acp_proxy__","name":"Virtual","baseUrl":"http://localhost"},
             {"id":"new","name":"New","baseUrl":"https://new.invalid","headers":{},"format":"not-known"}]
        })).unwrap();
        patch.apply(&mut config);
        assert_eq!(config.ai.api_key, " old-secret ");
        assert_eq!(config.ai.model, "model");
        assert_eq!(config.general.native_lang, "zh-CN");
        assert_eq!(config.ai.html_concurrency, 1);
        assert_eq!(config.ai.glossary_threshold, 1);
        assert_eq!(config.ai.translation_prompts.title_system, " prompt ");
        assert_eq!(config.ai.pdf_translation.custom_api_key, " pdf-secret ");
        assert_eq!(config.ai.pdf_translation.custom_model, "pdf");
        assert_eq!(config.ai.pdf_translation.qps, 1);
        assert_eq!(config.ai.pdf_translation.extra_args, "--legacy");
        assert_eq!(
            config.ai.pdf_translation.extra_argv,
            Some(vec!["--new".into()])
        );
        assert_eq!(config.ai.task_model_defaults.heavy_translation, "heavy");
        assert_eq!(config.ai.providers.len(), 2);
        let p = &config.ai.providers[0];
        assert_eq!(p.id, "existing");
        assert_eq!(p.api_key, " old-provider-key ");
        assert_eq!(p.base_url, "https://next.invalid");
        assert_eq!(p.models, ["model"]);
        assert!(matches!(p.format, ApiFormat::Anthropic));
        assert_eq!(p.headers["X-Example"], "value");
        assert!(matches!(config.ai.providers[1].format, ApiFormat::OpenAI));
        assert!(config.ai.providers[1].headers.is_empty());
        let legacy: UpdateAiConfigInput =
            serde_json::from_str(r#"{"pdfTranslation":{"extraArgs":"--legacy-only"}}"#).unwrap();
        legacy.apply(&mut config);
        assert_eq!(config.ai.pdf_translation.extra_argv, None);
        assert_eq!(config.ai.pdf_translation.extra_args, "--legacy-only");
        let before = serde_json::to_value(&config).unwrap();
        serde_json::from_str::<UpdateAiConfigInput>("{}")
            .unwrap()
            .apply(&mut config);
        assert_eq!(serde_json::to_value(&config).unwrap(), before);
    }
}
