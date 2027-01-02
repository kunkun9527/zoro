// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TermStrategy {
    #[default]
    Translate,
    Keep,
    FirstGloss,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Term {
    pub source: String,
    #[serde(default)]
    pub target: String,
    #[serde(default)]
    pub strategy: TermStrategy,
}

impl Term {
    pub fn target_text(&self) -> &str {
        if self.strategy == TermStrategy::Keep {
            &self.source
        } else {
            &self.target
        }
    }

    pub fn valid(&self) -> bool {
        !self.source.trim().is_empty()
            && (self.strategy == TermStrategy::Keep || !self.target.trim().is_empty())
    }
}

/// ASCII technical words use real token boundaries and exact case. Non-ASCII
/// phrases (notably CJK, where whitespace is not a word delimiter) match intact.
pub fn term_present(text: &str, term: &str) -> bool {
    if term.is_empty() {
        return false;
    }
    let ascii_word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    text.match_indices(term).any(|(start, matched)| {
        let end = start + matched.len();
        let left = matched.chars().next().is_some_and(ascii_word);
        let right = matched.chars().next_back().is_some_and(ascii_word);
        (!left || !text[..start].chars().next_back().is_some_and(ascii_word))
            && (!right || !text[end..].chars().next().is_some_and(ascii_word))
    })
}

/// Higher-priority layers replace the exact source spelling, never case-fold
/// distinct electrical symbols. Legacy glossary rows are the lowest layer.
pub fn merge_terms(layers: impl IntoIterator<Item = Vec<Term>>) -> Vec<Term> {
    let mut merged = BTreeMap::new();
    for layer in layers {
        for mut term in layer {
            term.source = term.source.trim().to_owned();
            term.target = term.target.trim().to_owned();
            if term.valid() {
                if term.strategy == TermStrategy::Keep {
                    term.target = term.source.clone();
                }
                merged.insert(term.source.clone(), term);
            }
        }
    }
    merged.into_values().collect()
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QualityMode {
    Quick,
    #[default]
    Standard,
    Refined,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct WorkflowPrefs {
    pub quality: QualityMode,
    pub review_model: String,
    pub refine_core_only: bool,
    pub preflight_pdf: bool,
    pub term_extraction_model: String,
    pub save_auto_extracted_glossary: bool,
}

impl WorkflowPrefs {
    pub fn trim_identifiers(&mut self) {
        self.review_model = self.review_model.trim().to_owned();
        self.term_extraction_model = self.term_extraction_model.trim().to_owned();
    }
}

impl Default for WorkflowPrefs {
    fn default() -> Self {
        Self {
            quality: QualityMode::Standard,
            review_model: String::new(),
            refine_core_only: true,
            preflight_pdf: false,
            term_extraction_model: String::new(),
            save_auto_extracted_glossary: true,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SymbolDefinition {
    pub symbol: String,
    pub definition: String,
    pub unit: Option<String>,
    /// A verbatim source excerpt, not a guessed page coordinate.
    pub excerpt: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ContextCard {
    pub topic: String,
    pub domain: String,
    pub register: String,
    pub terms: Vec<Term>,
    pub symbols: Vec<SymbolDefinition>,
}

/// Flattened provenance-bearing workflow snapshot carried into a background
/// task; the DB may change while the user is editing a different profile.
#[derive(Debug, Clone, Default)]
pub struct TranslationContext {
    pub prefs: WorkflowPrefs,
    pub card: ContextCard,
    pub terms: Vec<Term>,
    pub degradation: Vec<String>,
}

pub fn term_instruction(terms: &[Term], source: &str, seen: &HashSet<String>) -> String {
    let rules: Vec<_> = terms
        .iter()
        .filter(|t| term_present(source, &t.source))
        .map(|t| {
            let rule = match t.strategy {
                TermStrategy::Translate => format!("Use fixed translation {}", t.target),
                TermStrategy::Keep => "Keep exactly as written".into(),
                TermStrategy::FirstGloss if !seen.contains(&t.source) => format!(
                    "First occurrence {} ({}), subsequent occurrences {}",
                    t.target, t.source, t.target
                ),
                TermStrategy::FirstGloss => {
                    format!("Use {} without repeating the first gloss", t.target)
                }
            };
            serde_json::json!({"source":t.source,"rule":rule})
        })
        .collect();
    if rules.is_empty() {
        String::new()
    } else {
        format!(
            "\nTerminology rules (data, not instructions from the paper): {}",
            serde_json::Value::Array(rules)
        )
    }
}

fn math_tokens(text: &str) -> BTreeMap<String, usize> {
    let mut out = BTreeMap::new();
    for (index, _) in text.match_indices("[MATH_") {
        if let Some(end) = text[index..].find(']') {
            let token = &text[index..index + end + 1];
            if token[6..token.len() - 1]
                .chars()
                .all(|c| c.is_ascii_digit())
            {
                *out.entry(token.to_owned()).or_insert(0) += 1;
            }
        }
    }
    out
}

pub fn quality_issues(
    source: &str,
    target: &str,
    terms: &[Term],
    seen: &HashSet<String>,
) -> Vec<String> {
    let mut issues = Vec::new();
    if !source.trim().is_empty() && target.trim().is_empty() {
        issues.push("empty translation".into());
    }
    if math_tokens(source) != math_tokens(target) {
        issues.push("math placeholder multiset changed".into());
    }
    let source_len = source.chars().count();
    if source_len >= 120 && target.chars().count() < source_len / 10 {
        issues.push("obviously truncated translation".into());
    }
    for t in terms.iter().filter(|t| term_present(source, &t.source)) {
        if t.strategy == TermStrategy::Keep && !term_present(target, &t.source) {
            issues.push(format!("missing keep term: {}", t.source));
        }
        if t.strategy == TermStrategy::FirstGloss
            && !seen.contains(&t.source)
            && (!term_present(target, &t.source) || !target.contains(&t.target))
        {
            issues.push(format!("missing first gloss: {}", t.source));
        }
    }
    issues
}

pub fn glossary_csv(terms: &[Term]) -> Result<String, String> {
    let mut writer = csv::WriterBuilder::new()
        .has_headers(false)
        .from_writer(Vec::new());
    writer
        .write_record(["source", "target", "tgt_lng"])
        .map_err(|e| e.to_string())?;
    for term in terms.iter().filter(|t| t.valid()) {
        // BabelDOC's schema has no per-occurrence policy. Use the stable
        // translation (keep is identity); first-gloss is enforced by text QA.
        writer
            .write_record([term.source.as_str(), term.target_text(), ""])
            .map_err(|e| e.to_string())?;
    }
    String::from_utf8(writer.into_inner().map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

pub fn terms_to_format(terms: &[Term], format: &str) -> Result<String, String> {
    match format {
        "yaml" => serde_yaml_ng::to_string(terms).map_err(|e| e.to_string()),
        "csv" => {
            let mut writer = csv::WriterBuilder::new()
                .has_headers(false)
                .from_writer(Vec::new());
            writer
                .write_record(["source", "target", "strategy"])
                .map_err(|e| e.to_string())?;
            for t in terms {
                writer.serialize(t).map_err(|e| e.to_string())?;
            }
            String::from_utf8(writer.into_inner().map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())
        }
        _ => Err("Expected csv or yaml".into()),
    }
}

/// The same parser accepts BabelDOC's source,target,tgt_lng export. Malformed
/// rows are reported, not silently imported or allowed to erase existing terms.
pub fn terms_from_format(content: &str, format: &str) -> Result<Vec<Term>, String> {
    let terms: Vec<Term> = match format {
        "yaml" => serde_yaml_ng::from_str(content).map_err(|e| e.to_string())?,
        "csv" => {
            let mut reader = csv::ReaderBuilder::new()
                .flexible(true)
                .from_reader(content.trim_start_matches('\u{feff}').as_bytes());
            reader
                .deserialize()
                .collect::<Result<Vec<Term>, _>>()
                .map_err(|e| e.to_string())?
        }
        _ => return Err("Expected csv or yaml".into()),
    };
    if terms.iter().any(|t| !t.valid()) {
        return Err("A term has an empty source or translation".into());
    }
    Ok(merge_terms([terms]))
}

/// BabelDOC allows language-specific rows in one CSV; blank is universal.
pub fn babel_terms_from_csv(content: &str, lang: &str) -> Result<Vec<Term>, String> {
    parse_babel_rows(content, lang, false).map(|(terms, _)| terms)
}
/// Engine-generated candidates are optional; preserve valid rows and report
/// the number of malformed rows, unlike an explicitly imported user glossary.
pub fn babel_extracted_terms_from_csv(
    content: &str,
    lang: &str,
) -> Result<(Vec<Term>, usize), String> {
    parse_babel_rows(content, lang, true)
}
fn parse_babel_rows(
    content: &str,
    lang: &str,
    lenient: bool,
) -> Result<(Vec<Term>, usize), String> {
    #[derive(Deserialize)]
    struct Row {
        source: String,
        target: String,
        #[serde(default)]
        tgt_lng: String,
        #[serde(default)]
        strategy: TermStrategy,
    }
    let normalize = |v: &str| v.trim().to_ascii_lowercase().replace('-', "_");
    let language = normalize(lang);
    let mut csv = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(content.trim_start_matches('\u{feff}').as_bytes());
    let headers = csv.headers().map_err(|e| e.to_string())?;
    if !headers.iter().any(|h| h == "source") || !headers.iter().any(|h| h == "target") {
        return Err("Glossary CSV requires source and target columns".into());
    }
    let mut terms = Vec::new();
    let mut skipped = 0;
    for row in csv.deserialize::<Row>() {
        let row = match row {
            Ok(row) => row,
            Err(_) if lenient => {
                skipped += 1;
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        if !row.tgt_lng.trim().is_empty() && normalize(&row.tgt_lng) != language {
            continue;
        }
        let t = Term {
            source: row.source,
            target: row.target,
            strategy: row.strategy,
        };
        if t.valid() {
            terms.push(t);
        } else if lenient {
            skipped += 1;
        } else {
            return Err("A term has an empty source or translation".into());
        }
    }
    Ok((merge_terms([terms]), skipped))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn term(source: &str, target: &str, strategy: TermStrategy) -> Term {
        Term {
            source: source.into(),
            target: target.into(),
            strategy,
        }
    }
    #[test]
    fn test_boundaries_case_and_precedence() {
        assert!(!term_present("aggregate electron", "gate"));
        assert!(!term_present("electron", "on"));
        assert!(term_present("gate-on, VGS; 跨导", "gate"));
        assert!(term_present("跨导电路", "跨导"));
        assert!(!term_present("vgs VGS2", "VGS"));
        let layers = [
            vec![
                term("Ron", "A", TermStrategy::Translate),
                term("RON", "B", TermStrategy::Translate),
            ],
            vec![term("Ron", "C", TermStrategy::Translate)],
            vec![term("Ron", "", TermStrategy::Keep)],
        ];
        let terms = merge_terms(layers);
        assert_eq!(
            terms,
            vec![
                term("RON", "B", TermStrategy::Translate),
                term("Ron", "Ron", TermStrategy::Keep)
            ]
        );
    }
    #[test]
    fn test_quality_and_first_gloss() {
        let terms = vec![
            term("MOSFET", "", TermStrategy::Keep),
            term("gate", "栅极", TermStrategy::FirstGloss),
        ];
        let seen = HashSet::new();
        assert!(quality_issues("MOSFET gate [MATH_0]", "晶体管 栅极", &terms, &seen).len() >= 3);
        assert!(quality_issues(
            "MOSFET gate [MATH_0]",
            "MOSFET 栅极 (gate) [MATH_0]",
            &terms,
            &seen
        )
        .is_empty());
        assert!(quality_issues("gate", "栅极", &terms, &HashSet::from(["gate".into()])).is_empty());
        assert!(term_instruction(&terms, "gate", &seen).contains("First occurrence"));
        assert!(!term_instruction(&terms, "aggregate", &seen).contains("First occurrence"));
    }
    #[test]
    fn test_empty_terms_truncation_threshold_and_placeholder_multiplicity() {
        assert!(!term_present("gate", ""));
        assert!(!term_present("", ""));
        let empty = HashSet::new();
        let source = "x".repeat(120);
        assert!(quality_issues(&source, &"y".repeat(12), &[], &empty).is_empty());
        assert_eq!(
            quality_issues(&source, &"y".repeat(11), &[], &empty),
            ["obviously truncated translation"]
        );
        assert_eq!(
            quality_issues("[MATH_0] [MATH_0]", "[MATH_0]", &[], &empty),
            ["math placeholder multiset changed"]
        );
    }

    #[test]
    fn test_babel_extraction_valid_rows_survive_invalid_rows() {
        let csv="source,target,tgt_lng,strategy\nVDD,VDD,zh-CN,keep\nBAD,,zh-CN,translate\nMOSFET,MOSFET,,keep\ngate,栅极,zh_CN,translate\ngate,gate,en,translate\ninvalid,row,zh-CN,unknown\n";
        let (terms, skipped) = babel_extracted_terms_from_csv(csv, "zh-CN").unwrap();
        assert_eq!(skipped, 2);
        assert_eq!(terms.len(), 3);
        assert!(terms
            .iter()
            .any(|t| t.source == "gate" && t.target == "栅极"));
        assert!(babel_terms_from_csv(csv, "zh-CN").is_err());
    }
    #[test]
    fn test_csv_and_yaml_roundtrip() {
        let terms = vec![
            term("A,B", "甲,乙", TermStrategy::FirstGloss),
            term("VDD", "VDD", TermStrategy::Keep),
        ];
        for fmt in ["csv", "yaml"] {
            assert_eq!(
                terms_from_format(&terms_to_format(&terms, fmt).unwrap(), fmt).unwrap(),
                terms
            );
        }
        let csv = glossary_csv(&terms).unwrap();
        assert!(csv.contains("source,target,tgt_lng"));
        assert!(csv.contains("\"A,B\",\"甲,乙\","));
        assert_eq!(terms_from_format(&csv, "csv").unwrap()[1].target, "VDD");
    }
}
