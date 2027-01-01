// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::error::ArxivError;
use futures::stream::{self, StreamExt};
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tokio::sync::Mutex;
use zoro_core::models::AiConfig;
use zoro_core::research::{term_present, TranslationContext};

const TRANSLATION_CLASS: &str = "zr-translation-block";
const TRANSLATION_ATTR: &str = "data-zotero-translation";
const TRANSLATION_STYLE_ID: &str = "zotero-arxiv-translation-style";

const TRANSLATION_STYLE: &str = r#"
.zr-translation-block {
  border: 1.5px dashed #9ca3af;
  border-radius: 6px;
  padding: 8px 12px;
  margin-top: 6px;
  margin-bottom: 4px;
}
.zr-translation-block,
.zr-translation-block[data-zotero-translation] * {
  color: #374151;
}
html.zr-dark .zr-translation-block {
  border-color: #4b5563;
}
html.zr-dark .zr-translation-block,
html.zr-dark .zr-translation-block[data-zotero-translation] * {
  color: #c8cfd8 !important;
}
"#;

const DEFAULT_HTML_SYSTEM_PROMPT: &str = concat!(
    "You are a professional academic translator. ",
    "Translate the following paragraph from an academic paper to {{target_lang}}. ",
    "Maintain academic tone and technical accuracy. ",
    "Keep all [MATH_N] placeholders exactly as they are — do NOT translate, ",
    "modify, or remove them. ",
    "Preserve all formatting markers: **bold** and __italic__. ",
    "If the original text has **bold text**, the translation must keep the same ",
    "words wrapped in ** markers. Same for __italic__. ",
    "Output ONLY the translated text, nothing else.",
);

const DEFAULT_HTML_USER_PROMPT: &str = "{{text}}";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranslateProgress {
    pub total: usize,
    pub done: usize,
    pub failed: usize,
    pub status: String,
    pub current_paragraph: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranslateResult {
    pub total_paragraphs: usize,
    pub translated: usize,
    pub skipped: usize,
    pub failed: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranslatedParagraph {
    pub tag: String,
    pub original_text_snippet: String,
    pub translation_html: String,
}

const TRANSLATABLE_SELECTOR: &str = "p, h1, h2, h3, h4, h5, figcaption, blockquote";

/// A translatable element extracted from the HTML.
#[derive(Debug, Clone)]
struct TranslatableElement {
    tag: String,
    /// Plain text for locating the element in raw HTML
    text: String,
    /// Text with `[MATH_N]` placeholders sent to the LLM
    text_for_llm: String,
    /// Original `<math>...</math>` blocks to restore after translation
    math_blocks: Vec<String>,
    translated: bool,
    occurrence: usize,
    section: String,
}

/// Process inner HTML for translation:
/// - Replace `<math>...</math>` with `[MATH_N]` placeholders (restored after translation)
/// - Remove `<cite>...</cite>` blocks (citations omitted from translation)
///
/// Returns (text_for_llm, math_blocks_to_restore).
fn prepare_for_translation(inner_html: &str) -> (String, Vec<String>) {
    // Remove <cite>...</cite> blocks (inline citations like "(Wu et al., 2025)")
    let cite_re = regex::Regex::new(r"(?si)<cite\b[^>]*>.*?</cite>").unwrap();
    let no_cites = cite_re.replace_all(inner_html, "").to_string();

    // Replace <math>...</math> with placeholders
    let math_re = regex::Regex::new(r"(?si)<math\b[^>]*>.*?</math>").unwrap();

    let mut math_blocks = Vec::new();
    for m in math_re.find_iter(&no_cites) {
        math_blocks.push(m.as_str().to_string());
    }

    let mut idx = 0;
    let replaced = math_re
        .replace_all(&no_cites, |_caps: &regex::Captures| {
            let placeholder = format!("[MATH_{}]", idx);
            idx += 1;
            placeholder
        })
        .to_string();

    let clean = strip_tags_keep_formatting(&replaced);
    // Collapse multiple spaces left by removed citations
    let collapsed = regex::Regex::new(r"\s{2,}")
        .unwrap()
        .replace_all(clean.trim(), " ")
        .to_string();
    (collapsed, math_blocks)
}

/// Extract translatable elements from HTML that haven't been translated yet.
fn extract_elements(html: &str) -> Vec<TranslatableElement> {
    let doc = Html::parse_document(html);
    let sel = Selector::parse(TRANSLATABLE_SELECTOR).unwrap();
    let mut elements = Vec::new();
    let mut counts: HashMap<(String, String), usize> = HashMap::new();
    let mut section = String::new();
    for el in doc.select(&sel) {
        if el.value().classes().any(|c| c == TRANSLATION_CLASS)
            || el
                .ancestors()
                .filter_map(scraper::ElementRef::wrap)
                .any(|a| a.value().classes().any(|c| c == TRANSLATION_CLASS))
        {
            continue;
        }
        let text = el.text().collect::<String>().trim().to_string();
        let tag = el.value().name().to_string();
        if matches!(tag.as_str(), "h1" | "h2" | "h3" | "h4" | "h5") {
            section = text.clone();
        }
        let min_len = if matches!(tag.as_str(), "p" | "figcaption" | "blockquote") {
            10
        } else {
            2
        };
        if text.len() < min_len {
            continue;
        }
        let occurrence = counts.entry((tag.clone(), text.clone())).or_insert(0);
        let (text_for_llm, math_blocks) = prepare_for_translation(&el.inner_html());
        elements.push(TranslatableElement {
            tag,
            text,
            text_for_llm,
            math_blocks,
            translated: el.value().attr(TRANSLATION_ATTR) == Some("true"),
            occurrence: *occurrence,
            section: section.clone(),
        });
        *occurrence += 1;
    }
    deduplicate_elements(elements)
}
fn extract_untranslated_elements(html: &str) -> Vec<TranslatableElement> {
    extract_elements(html)
        .into_iter()
        .filter(|e| !e.translated)
        .collect()
}

/// Only headings and definition-like original paragraphs are included in the
/// lightweight pre-flight; the 12k-character cap applies to the model prompt,
/// not to the paper or subsequent paragraph translation.
pub fn preflight_source(html: &str) -> String {
    let mut out = String::new();
    for e in extract_elements(html) {
        let lower = e.text.to_lowercase();
        if e.tag.starts_with('h')
            || [
                "denotes",
                "defined as",
                "where ",
                "stands for",
                "abbreviation",
                "notation",
                "symbols",
                "定义",
                "表示",
            ]
            .iter()
            .any(|p| lower.contains(p))
        {
            out.push_str(&e.text);
            out.push('\n');
        }
        if out.chars().count() >= 12000 {
            break;
        }
    }
    out.chars().take(12000).collect()
}

/// Ensure the translation style block is present in the HTML.
fn ensure_translation_style(html: &str) -> String {
    if html.contains(TRANSLATION_STYLE_ID) {
        return html.to_string();
    }

    let style_tag = format!(
        "<style id=\"{}\">{}</style>",
        TRANSLATION_STYLE_ID,
        TRANSLATION_STYLE.trim()
    );

    if let Some(pos) = html.find("</head>") {
        let mut result = html.to_string();
        result.insert_str(pos, &style_tag);
        result
    } else if let Some(pos) = html.find("<body") {
        let mut result = html.to_string();
        result.insert_str(pos, &format!("<head>{}</head>", style_tag));
        result
    } else {
        format!("{}{}", style_tag, html)
    }
}

/// Build the translation block HTML to insert after an element.
/// Uses the same tag so it inherits the same styles as the original.
/// Restores `[MATH_N]` placeholders with the original `<math>` HTML,
/// and converts markdown `**bold**` / `__italic__` back to HTML tags.
fn build_translation_block(tag: &str, translated_text: &str, math_blocks: &[String]) -> String {
    let mut text = translated_text
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");

    // Convert markdown-style formatting to HTML (`*` is not HTML-escaped)
    text = restore_formatting(&text);

    // Restore math blocks (raw HTML from original document, safe to inject)
    for (i, math_html) in math_blocks.iter().enumerate() {
        let placeholder = format!("[MATH_{}]", i);
        text = text.replace(&placeholder, math_html);
    }

    format!(
        "<{} class=\"{}\" {}=\"true\">{}</{}>",
        tag, TRANSLATION_CLASS, TRANSLATION_ATTR, text, tag
    )
}

/// Render prompt templates with target language.
fn render_prompt(template: &str, target_lang: &str) -> String {
    template.replace(
        "{{target_lang}}",
        zoro_ai::translate::lang_code_to_name(target_lang),
    )
}

/// Strip HTML tags but convert bold/italic formatting to markdown markers.
/// Uses a stack to track which `</span>` closes which formatting span.
fn strip_tags_keep_formatting(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    let mut fmt_stack: Vec<&str> = Vec::new();

    while let Some(ch) = chars.next() {
        if ch != '<' {
            out.push(ch);
            continue;
        }
        let mut tag = String::from('<');
        for c in chars.by_ref() {
            tag.push(c);
            if c == '>' {
                break;
            }
        }
        let lower = tag.to_lowercase();
        if lower.starts_with("<b>") || lower.starts_with("<b ") || lower.starts_with("<strong") {
            out.push_str("**");
            fmt_stack.push("bold");
        } else if lower.starts_with("</b>") || lower.starts_with("</strong>") {
            out.push_str("**");
        } else if lower.starts_with("<em") || lower.starts_with("<i>") || lower.starts_with("<i ") {
            out.push_str("__");
            fmt_stack.push("italic");
        } else if lower.starts_with("</em>") || lower.starts_with("</i>") {
            out.push_str("__");
        } else if lower.contains("ltx_font_bold") {
            out.push_str("**");
            fmt_stack.push("bold");
        } else if lower.contains("ltx_font_italic") {
            out.push_str("__");
            fmt_stack.push("italic");
        } else if lower.starts_with("</span>") {
            if let Some(fmt) = fmt_stack.pop() {
                match fmt {
                    "bold" => out.push_str("**"),
                    "italic" => out.push_str("__"),
                    _ => {}
                }
            }
        } else if lower.starts_with("<span") {
            fmt_stack.push("other");
        }
        // all other tags are silently dropped
    }
    out
}

/// Convert markdown-style bold/italic back to HTML tags.
fn restore_formatting(text: &str) -> String {
    let bold_re = regex::Regex::new(r"\*\*(.+?)\*\*").unwrap();
    let result = bold_re.replace_all(text, "<b>$1</b>").to_string();
    let italic_re = regex::Regex::new(r"__(.+?)__").unwrap();
    italic_re.replace_all(&result, "<i>$1</i>").to_string()
}

/// Remove elements whose text is fully contained in another element's text
/// (e.g. individual list items that are already part of a larger paragraph).
fn deduplicate_elements(elements: Vec<TranslatableElement>) -> Vec<TranslatableElement> {
    let texts: Vec<String> = elements.iter().map(|e| e.text.clone()).collect();
    elements
        .into_iter()
        .enumerate()
        .filter(|(i, elem)| {
            !texts.iter().enumerate().any(|(j, other)| {
                j != *i && other.len() > elem.text.len() && other.contains(elem.text.as_str())
            })
        })
        .map(|(_, elem)| elem)
        .collect()
}

/// Truncate a string to at most `max_bytes` on a valid UTF-8 char boundary.
fn safe_truncate(s: &str, max_bytes: usize) -> &str {
    if max_bytes >= s.len() {
        return s;
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// Locate an exact original paragraph, skipping translated copies. For
/// duplicates, preserve the ordinal in original document order.
fn apply_block(html: &str, elem: &TranslatableElement, block: &str) -> Option<String> {
    let open_re = regex::Regex::new(&format!(r"<{}[\s>]", regex::escape(&elem.tag))).ok()?;
    let close = format!("</{}>", elem.tag);
    let mut ordinal = 0;
    for m in open_re.find_iter(html) {
        let start = m.start();
        let open_end = start + html[start..].find('>')?;
        let opening = &html[start..=open_end];
        if opening.contains(TRANSLATION_CLASS) {
            continue;
        }
        let end = open_end + 1 + html[open_end + 1..].find(&close)? + close.len();
        let fragment = Html::parse_fragment(&html[open_end + 1..end - close.len()]);
        if fragment.root_element().text().collect::<String>().trim() != elem.text {
            continue;
        }
        if ordinal != elem.occurrence {
            ordinal += 1;
            continue;
        }
        let mut result = html.to_owned();
        if elem.translated {
            // Replace only a directly adjacent generated translation. Never
            // search by translated text, and leave the old block on failure.
            let rest = &html[end..];
            let trimmed = rest.trim_start();
            let start_old = end + rest.len() - trimmed.len();
            if !trimmed.starts_with(&format!("<{} ", elem.tag)) {
                return None;
            }
            let opening_old = trimmed.get(..trimmed.find('>')?)?;
            if !opening_old.contains(TRANSLATION_CLASS) {
                return None;
            }
            let end_old = start_old + trimmed.find(&close)? + close.len();
            result.replace_range(start_old..end_old, block);
        } else {
            if opening.contains(TRANSLATION_ATTR) {
                return None;
            }
            result.insert_str(end, block);
            result.insert_str(open_end, &format!(" {}=\"true\"", TRANSLATION_ATTR));
        }
        return Some(result);
    }
    None
}
const DEFAULT_CONCURRENCY: usize = 8;

#[derive(Debug, Clone, Default)]
pub struct Selection {
    /// If specified, only original paragraphs with this exact term are processed.
    pub term: Option<String>,
    pub force_refined: bool,
}
#[allow(clippy::too_many_arguments)]
pub async fn translate_html<F, G>(
    html: &str,
    ai_config: &AiConfig,
    review_config: &AiConfig,
    target_lang: &str,
    html_system_prompt: Option<&str>,
    html_user_prompt: Option<&str>,
    workflow: &TranslationContext,
    selection: &Selection,
    concurrency: usize,
    http_client: reqwest::Client,
    on_progress: F,
    mut on_inserted: G,
) -> Result<(String, TranslateResult), ArxivError>
where
    F: FnMut(TranslateProgress) + Send + 'static,
    G: FnMut(&str, &TranslatedParagraph) -> Result<(), ArxivError> + Send + 'static,
{
    let concurrency = if concurrency == 0 {
        DEFAULT_CONCURRENCY
    } else {
        concurrency
    };
    if ai_config.base_url.is_empty() || ai_config.api_key.is_empty() || ai_config.model.is_empty() {
        return Err(ArxivError::AiNotConfigured(
            "AI config is incomplete".into(),
        ));
    }
    let all = extract_elements(html);
    let mut planned = Vec::new();
    let mut seen = HashSet::new();
    for (idx, elem) in all.iter().enumerate() {
        let selected = match &selection.term {
            Some(term) => term_present(&elem.text_for_llm, term),
            None => !elem.translated,
        };
        if selected {
            let adjacent = format!(
                "Previous: {}\nNext: {}",
                idx.checked_sub(1)
                    .and_then(|i| all.get(i))
                    .map(|e| safe_truncate(&e.text, 400))
                    .unwrap_or(""),
                all.get(idx + 1)
                    .map(|e| safe_truncate(&e.text, 400))
                    .unwrap_or("")
            );
            planned.push((elem.clone(), seen.clone(), adjacent));
        }
        for t in &workflow.terms {
            if term_present(&elem.text_for_llm, &t.source) {
                seen.insert(t.source.clone());
            }
        }
    }
    let total = planned.len();
    let mut result = TranslateResult {
        total_paragraphs: total,
        translated: 0,
        skipped: 0,
        failed: 0,
        error: None,
    };
    let on_progress = Arc::new(Mutex::new(on_progress));
    if total == 0 {
        on_progress.lock().await(TranslateProgress {
            total,
            done: 0,
            failed: 0,
            status: "no_paragraphs".into(),
            current_paragraph: None,
        });
        return Ok((html.into(), result));
    }
    let system = render_prompt(
        html_system_prompt.unwrap_or(DEFAULT_HTML_SYSTEM_PROMPT),
        target_lang,
    );
    let user = render_prompt(
        html_user_prompt.unwrap_or(DEFAULT_HTML_USER_PROMPT),
        target_lang,
    );
    let draft = Arc::new(zoro_ai::workflow::build_client(
        http_client.clone(),
        ai_config,
    ));
    let review = Arc::new(zoro_ai::workflow::build_client(http_client, review_config));
    let workflow = Arc::new(workflow.clone());
    let force = selection.force_refined;
    let mut stream = stream::iter(planned.into_iter().map(|(elem, seen, adjacent)| {
        let draft = draft.clone();
        let review = review.clone();
        let workflow = workflow.clone();
        let system = system.clone();
        let user = user.replace("{{text}}", &elem.text_for_llm);
        async move {
            let response = zoro_ai::workflow::translate(
                &draft,
                &review,
                &elem.text_for_llm,
                &system,
                &user,
                &elem.section,
                &adjacent,
                &workflow,
                &seen,
                force,
            )
            .await;
            (elem, response)
        }
    }))
    .buffer_unordered(concurrency);
    let mut current = ensure_translation_style(html);
    let mut degraded = 0;
    while let Some((elem, response)) = stream.next().await {
        match response {
            Ok(output) => {
                if !output.warnings.is_empty() {
                    degraded += 1;
                }
                let block = build_translation_block(&elem.tag, &output.text, &elem.math_blocks);
                if let Some(next) = apply_block(&current, &elem, &block) {
                    let para = TranslatedParagraph {
                        tag: elem.tag.clone(),
                        original_text_snippet: safe_truncate(&elem.text, 80).into(),
                        translation_html: block,
                    };
                    // Commit before success accounting or frontend event.
                    on_inserted(&next, &para)?;
                    current = next;
                    result.translated += 1;
                } else {
                    result.skipped += 1;
                }
            }
            Err(error) => {
                result.failed += 1;
                if result.error.is_none() {
                    result.error = Some(error.to_string());
                }
            }
        }
        on_progress.lock().await(TranslateProgress {
            total,
            done: result.translated,
            failed: result.failed,
            status: "translating".into(),
            current_paragraph: Some(safe_truncate(&elem.text, 80).into()),
        });
    }
    if degraded > 0 && result.error.is_none() {
        result.error = Some(format!(
            "{degraded} paragraphs used a corrected or unreviewed draft"
        ));
    }
    if result.failed > 0 || result.skipped > 0 || degraded > 0 {
        tracing::warn!(
            failed = result.failed,
            skipped = result.skipped,
            degraded,
            "HTML translation completed with local problems"
        );
    }
    on_progress.lock().await(TranslateProgress {
        total,
        done: result.translated,
        failed: result.failed,
        status: if result.failed > 0 || result.skipped > 0 {
            "partial"
        } else {
            "done"
        }
        .into(),
        current_paragraph: None,
    });
    Ok((current, result))
}

#[allow(clippy::too_many_arguments)]
pub async fn translate_html_file<F, G>(
    path: &std::path::Path,
    ai_config: &AiConfig,
    review_config: &AiConfig,
    target_lang: &str,
    html_system_prompt: Option<&str>,
    html_user_prompt: Option<&str>,
    workflow: &TranslationContext,
    selection: &Selection,
    concurrency: usize,
    http_client: reqwest::Client,
    on_progress: F,
    mut on_inserted: G,
) -> Result<TranslateResult, ArxivError>
where
    F: FnMut(TranslateProgress) + Send + 'static,
    G: FnMut(&TranslatedParagraph) + Send + 'static,
{
    let html = tokio::fs::read_to_string(path).await?;
    let path_buf = path.to_path_buf();
    let mut previous = html.clone();
    let wrapped = move |next: &str, para: &TranslatedParagraph| {
        if std::fs::read_to_string(&path_buf)? != previous {
            return Err(ArxivError::Translation(
                "HTML changed during translation; previously committed paragraphs retained".into(),
            ));
        }
        zoro_storage::paper_dir::atomic_write(&path_buf, next.as_bytes(), true)?;
        previous = next.to_owned();
        on_inserted(para);
        Ok(())
    };
    let (_, result) = translate_html(
        &html,
        ai_config,
        review_config,
        target_lang,
        html_system_prompt,
        html_user_prompt,
        workflow,
        selection,
        concurrency,
        http_client,
        on_progress,
        wrapped,
    )
    .await?;
    Ok(result)
}

/// Update the text of a specific translation block identified by its index.
/// `block_index` is the 0-based index among all .zr-translation-block elements.
pub fn update_translation_block(
    html: &str,
    block_index: usize,
    new_text: &str,
) -> Result<String, ArxivError> {
    let doc = Html::parse_document(html);
    let sel = Selector::parse(&format!(".{}", TRANSLATION_CLASS)).unwrap();
    let blocks: Vec<_> = doc.select(&sel).collect();

    if block_index >= blocks.len() {
        return Err(ArxivError::ParseError(format!(
            "Translation block index {} out of range (total {})",
            block_index,
            blocks.len()
        )));
    }

    let block = &blocks[block_index];
    let tag = block.value().name();
    let old_html = block.html();
    let escaped = new_text
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let new_block = format!(
        "<{} class=\"{}\" {}=\"true\">{}</{}>",
        tag, TRANSLATION_CLASS, TRANSLATION_ATTR, escaped, tag
    );

    Ok(html.replacen(&old_html, &new_block, 1))
}

/// Count the number of untranslated elements in an HTML string.
pub fn count_untranslated(html: &str) -> usize {
    extract_untranslated_elements(html).len()
}

#[cfg(test)]
mod workflow_tests {
    use super::*;
    #[test]
    fn test_retranslate_exact_original_preserves_other_blocks() {
        let html="<p data-zotero-translation=\"true\">The gate voltage is VDD.</p><p class=\"zr-translation-block\" data-zotero-translation=\"true\">old gate translation</p><p data-zotero-translation=\"true\">The aggregate voltage is high.</p><p class=\"zr-translation-block\" data-zotero-translation=\"true\">untouched</p>";
        let selected: Vec<_> = extract_elements(html)
            .into_iter()
            .filter(|e| term_present(&e.text_for_llm, "gate"))
            .collect();
        assert_eq!(selected.len(), 1);
        let new = build_translation_block("p", "new [MATH_0]", &[]);
        let result = apply_block(html, &selected[0], &new).unwrap();
        assert!(!result.contains("old gate translation"));
        assert!(result.contains("untouched"));
        assert!(result.contains("The gate voltage is VDD."));
        assert_eq!(result.matches(TRANSLATION_CLASS).count(), 2);
    }
    #[test]
    fn test_utf8_and_duplicate_original_ordinals() {
        let html = "<p>中文段落足够长。</p><p>中文段落足够长。</p>";
        let elems = extract_elements(html);
        assert_eq!(elems.len(), 2);
        let result = apply_block(
            html,
            &elems[1],
            &build_translation_block("p", "second", &[]),
        )
        .unwrap();
        assert!(result.starts_with("<p>中文段落足够长。</p><p data-zotero-translation"));
    }
}
