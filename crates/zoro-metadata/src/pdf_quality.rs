// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use lopdf::{content::Content, Document};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Verdict {
    VerifiedStructure,
    Unchecked,
    Suspect,
    Invalid,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Quality {
    pub verdict: Verdict,
    pub reasons: Vec<String>,
    #[serde(default)]
    pub severe_structure_damage: bool,
    pub source_pages: usize,
    pub target_pages: usize,
    pub source_font_bytes: u64,
    pub target_font_bytes: u64,
}

#[derive(Default)]
struct Counts {
    graphics: usize,
    text: usize,
    images: usize,
}

// Bound decompression and repeated Form invocation work for untrusted PDFs.
// Going beyond the inspection budget is Unchecked, not a failed translation.
const PAGE_INSPECTION_BYTES: usize = 64 * 1024 * 1024;
const FORM_DEPTH: usize = 32;

fn counts(doc: &Document, page: lopdf::ObjectId) -> Option<Counts> {
    let bytes = doc
        .get_page_content_with_limit(page, PAGE_INSPECTION_BYTES)
        .ok()?;
    let (direct, refs) = doc.get_page_resources(page).ok()?;
    let resources = direct.or_else(|| refs.first().and_then(|r| doc.get_dictionary(*r).ok()));
    let mut count = Counts::default();
    let mut budget = PAGE_INSPECTION_BYTES.saturating_sub(bytes.len());
    count_ops(doc, &bytes, resources, &mut count, &mut budget, 0)?;
    Some(count)
}
fn count_ops(
    doc: &Document,
    bytes: &[u8],
    resources: Option<&lopdf::Dictionary>,
    count: &mut Counts,
    budget: &mut usize,
    depth: usize,
) -> Option<()> {
    if depth > FORM_DEPTH {
        return None;
    }
    let content = Content::decode(bytes).ok()?;
    for op in content.operations {
        match op.operator.as_str() {
            "S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" | "sh" => count.graphics += 1,
            "Tj" | "TJ" | "'" | "\"" => count.text += 1,
            "BI" | "INLINE IMAGE" => count.images += 1,
            "Do" => {
                let name = op.operands.first()?.as_name().ok()?;
                let objects = doc.get_dict_in_dict(resources?, b"XObject").ok()?;
                let stream = doc
                    .dereference(objects.get(name).ok()?)
                    .ok()?
                    .1
                    .as_stream()
                    .ok()?;
                match stream.dict.get(b"Subtype").ok()?.as_name().ok()? {
                    b"Image" => count.images += 1,
                    b"Form" => {
                        let child = stream.get_plain_content_with_limit(*budget).ok()?;
                        *budget = budget.checked_sub(child.len().max(1))?;
                        let child_resources = doc
                            .get_dict_in_dict(&stream.dict, b"Resources")
                            .ok()
                            .or(resources);
                        count_ops(doc, &child, child_resources, count, budget, depth + 1)?;
                    }
                    _ => return None,
                }
            }
            _ => {}
        }
    }
    Some(())
}

fn font_bytes(doc: &Document) -> u64 {
    let mut ids = std::collections::HashSet::new();
    let mut bytes = 0u64;
    for object in doc.objects.values() {
        let Ok(dict) = object.as_dict() else {
            continue;
        };
        for field in [b"FontFile".as_slice(), b"FontFile2", b"FontFile3"] {
            if let Ok(value) = dict.get(field) {
                if let Ok((id, resolved)) = doc.dereference(value) {
                    if id.is_some_and(|id| !ids.insert(id)) {
                        continue;
                    }
                    if let Ok(stream) = resolved.as_stream() {
                        bytes = bytes.saturating_add(stream.content.len() as u64);
                    }
                }
            }
        }
    }
    bytes
}

/// Conservative structural triage (not a rendering-quality or translation-accuracy proof).
/// Unsupported filters or inline decoding are marked unchecked, never counted as zero.
pub fn inspect(source: &Path, candidate: &Path) -> Quality {
    inspect_translation(source, candidate, "")
}

/// Translation inspection adds conservative text checks without treating
/// natural linguistic compression or unreadable fonts as proven corruption.
pub fn inspect_translation(source: &Path, candidate: &Path, language: &str) -> Quality {
    let mut result = Quality {
        verdict: Verdict::VerifiedStructure,
        reasons: vec![],
        severe_structure_damage: false,
        source_pages: 0,
        target_pages: 0,
        source_font_bytes: 0,
        target_font_bytes: 0,
    };
    let (src, dst) = match (Document::load(source), Document::load(candidate)) {
        (Ok(a), Ok(b)) => (a, b),
        _ => {
            result.verdict = Verdict::Invalid;
            result.reasons.push("PDF parsing failed".into());
            return result;
        }
    };
    result.source_font_bytes = font_bytes(&src);
    result.target_font_bytes = font_bytes(&dst);
    let from = src.get_pages();
    let to = dst.get_pages();
    result.source_pages = from.len();
    result.target_pages = to.len();
    if from.is_empty() || from.len() != to.len() {
        result.verdict = Verdict::Invalid;
        result.reasons.push("Missing or mismatched pages".into());
        return result;
    }
    let mut references_started = false;
    let mut totals = (0usize, 0usize);
    for ((page, a), (_, b)) in from.iter().zip(&to) {
        match (counts(&src, *a), counts(&dst, *b)) {
            (Some(a), Some(b)) => {
                if (a.graphics >= 10
                    && b.graphics * 5 < a.graphics * 2
                    && (a.images > b.images || b.text * 4 < a.text))
                    || (a.images + a.graphics + a.text >= 4 && b.images + b.graphics + b.text == 0)
                {
                    result.verdict = Verdict::Suspect;
                    result.severe_structure_damage = true;
                    result
                        .reasons
                        .push(format!("Page {page}: major loss of drawable content"));
                }
                if !language.is_empty() && a.text >= 4 && b.text == 0 {
                    result.verdict = Verdict::Suspect;
                    result.reasons.push(format!("Page {page}: source has text operators but translation has none / 译页缺失文字内容"));
                }
                if !language.is_empty() && a.text == 0 && a.images > 0 && b.text == 0 {
                    if result.verdict == Verdict::VerifiedStructure {
                        result.verdict = Verdict::Unchecked;
                    }
                    result.reasons.push(format!("Page {page}: scanned or graphics-only page; translation text not verified / 无可提取正文"));
                }
                if language.is_empty() || references_started {
                    continue;
                }
                if let (Ok(original), Ok(translated)) = (
                    src.extract_text_with_limit(&[*page], PAGE_INSPECTION_BYTES),
                    dst.extract_text_with_limit(&[*page], PAGE_INSPECTION_BYTES),
                ) {
                    references_started = original.lines().any(reference_heading);
                    if readable(&original) && readable(&translated) {
                        totals.0 = totals.0.saturating_add(
                            body_text(&original)
                                .chars()
                                .filter(|c| !c.is_whitespace())
                                .count(),
                        );
                        totals.1 = totals.1.saturating_add(
                            body_text(&translated)
                                .chars()
                                .filter(|c| !c.is_whitespace())
                                .count(),
                        );
                    }
                    for warning in text_warnings(&original, &translated, language) {
                        result.verdict = Verdict::Suspect;
                        result.reasons.push(format!("Page {page}: {warning}"));
                    }
                    if a.text > 0 && (!readable(&original) || !readable(&translated)) {
                        if result.verdict == Verdict::VerifiedStructure {
                            result.verdict = Verdict::Unchecked;
                        }
                        result.reasons.push(format!("Page {page}: text extraction unavailable; content not verified / 文字提取不可用"));
                    }
                } else if !language.is_empty() && (a.text > 0 || b.text > 0) {
                    if result.verdict == Verdict::VerifiedStructure {
                        result.verdict = Verdict::Unchecked;
                    }
                    result.reasons.push(format!("Page {page}: text extraction unavailable; content not verified / 文字提取不可用"));
                }
            }
            _ => {
                if result.verdict == Verdict::VerifiedStructure {
                    result.verdict = Verdict::Unchecked;
                }
                result
                    .reasons
                    .push(format!("Page {page}: content statistics unavailable"));
            }
        }
    }
    if totals.0 >= 800
        && totals.1.saturating_mul(100) < totals.0.saturating_mul(volume_threshold(language))
        && !result
            .reasons
            .iter()
            .any(|reason| reason.contains("major text loss"))
    {
        result.verdict = Verdict::Suspect;
        result.reasons.push(format!(
            "Document: major text loss ({} → {} non-whitespace characters) / 全文字符量异常骤降",
            totals.0, totals.1
        ));
    }
    if let (Ok(a), Ok(b)) = (source.metadata(), candidate.metadata()) {
        // Flag large growth; don't conflate it with actual corruption.
        if b.len() > a.len().saturating_mul(5) && b.len().saturating_sub(a.len()) > 8 * 1024 * 1024
        {
            if result.verdict == Verdict::VerifiedStructure {
                result.verdict = Verdict::Unchecked;
            }
            result.reasons.push(format!(
                "Output grew more than 5x and 8 MiB; encoded FontFile bytes {} → {}",
                result.source_font_bytes, result.target_font_bytes
            ));
        }
    }
    result
}

fn readable(text: &str) -> bool {
    let visible = text.chars().filter(|c| !c.is_whitespace()).count();
    let letters = text.chars().filter(|c| c.is_alphabetic()).count();
    visible >= 8 && letters * 3 >= visible && !text.contains('\u{fffd}')
}

fn reference_heading(line: &str) -> bool {
    let l = line.trim().trim_end_matches(':').to_lowercase();
    matches!(
        l.as_str(),
        "references"
            | "bibliography"
            | "works cited"
            | "参考文献"
            | "参考資料"
            | "参考文献一覧"
            | "참고문헌"
    )
}

fn body_text(text: &str) -> String {
    let mut lines = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if reference_heading(line) {
            break;
        }
        if line.contains("doi.org/")
            || line.to_ascii_lowercase().starts_with("doi:")
            || line.starts_with("http://")
            || line.starts_with("https://")
            || (line.starts_with('[')
                && line
                    .find(']')
                    .is_some_and(|n| line[1..n].chars().all(|c| c.is_ascii_digit())))
        {
            continue;
        }
        lines.push(line);
    }
    lines.join(" ")
}

fn latin_words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_ascii_alphabetic())
        .filter(|w| w.len() >= 2 && !w.chars().all(|c| c.is_ascii_uppercase()))
        .map(str::to_ascii_lowercase)
        .collect()
}

fn non_latin_language(language: &str) -> bool {
    let primary = language
        .split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        primary.as_str(),
        "zh" | "ja" | "ko" | "ru" | "ar" | "hi" | "th"
    )
}
fn volume_threshold(language: &str) -> usize {
    if non_latin_language(language) {
        34
    } else {
        45
    }
}

fn text_warnings(source: &str, target: &str, language: &str) -> Vec<String> {
    let mut warnings = Vec::new();
    if !readable(source) || !readable(target) {
        return warnings;
    }
    let src = body_text(source);
    let dst = body_text(target);
    let n = src.chars().filter(|c| !c.is_whitespace()).count();
    let m = dst.chars().filter(|c| !c.is_whitespace()).count();
    let non_latin = non_latin_language(language);
    let threshold = volume_threshold(language);
    if n >= 400 && m * 100 < n * threshold {
        warnings.push(format!(
            "major text loss ({n} → {m} non-whitespace characters) / 正文字符量异常骤降"
        ));
    }
    if non_latin {
        // Exact shared consecutive Latin prose is stronger evidence than a
        // mere English/Chinese ratio. Ignore identifiers, references and short labels.
        const RUN: usize = 18;
        let src = latin_words(&src);
        let dst = latin_words(&dst);
        let shingles: std::collections::HashSet<_> = src.windows(RUN).collect();
        if dst
            .windows(RUN)
            .any(|w| w.iter().map(String::len).sum::<usize>() >= 75 && shingles.contains(w))
        {
            warnings.push("long unchanged source-language passage / 存在大段未译英文正文".into());
        }
    }
    warnings
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Object, Stream};
    fn fixture(path: &Path, drawing_count: usize, image_count: usize, font_bytes: usize) {
        let mut doc = Document::with_version("1.4");
        let pages = doc.new_object_id();
        let mut data = Vec::new();
        for i in 0..drawing_count {
            data.extend_from_slice(format!("{} 10 m {} 40 l S\n", i, i + 1).as_bytes());
        }
        for _ in 0..image_count {
            data.extend_from_slice(b"q BI /IM true /W 8 /H 1 /BPC 1 /D [1 0] ID ");
            data.push(0x80);
            data.extend_from_slice(b" EI Q\n");
        }
        data.extend_from_slice(b"BT /F0 12 Tf 10 10 Td (synthetic) Tj ET\n");
        let image = doc.add_object(Stream::new(dictionary! {"Type"=>"XObject", "Subtype"=>"Image", "Width"=>1, "Height"=>1, "ImageMask"=>true, "BitsPerComponent"=>1},vec![128]));
        let font = doc.add_object(Stream::new(dictionary! {}, vec![36; font_bytes]));
        let descriptor = doc.add_object(dictionary! {"Type"=>"FontDescriptor","FontFile2"=>font});
        let font_obj = doc.add_object(dictionary!{"Type"=>"Font","Subtype"=>"TrueType","BaseFont"=>"Synthetic","FontDescriptor"=>descriptor});
        let contents = doc.add_object(Stream::new(dictionary! {}, data));
        let page = doc.add_object(dictionary!{"Type"=>"Page","Parent"=>pages,"Contents"=>contents,"Resources"=>dictionary!{"XObject"=>dictionary!{"SyntheticImage"=>image},"Font"=>dictionary!{"F0"=>font_obj}},"MediaBox"=>vec![0.into(),0.into(),600.into(),800.into()]});
        doc.objects.insert(
            pages,
            Object::Dictionary(dictionary! {"Type"=>"Pages","Kids"=>vec![page.into()],"Count"=>1}),
        );
        let root = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
        doc.trailer.set("Root", root);
        doc.save(path).unwrap();
    }
    #[test]
    fn test_text_loss_and_reference_exclusion() {
        let prose = "The proposed converter uses feedback to regulate output voltage across different loads and achieves reliable startup without an external auxiliary supply. ";
        let original = prose.repeat(8);
        let truncated = "本文提出一种新型电路。";
        assert!(text_warnings(&original, truncated, "zh-CN")
            .iter()
            .any(|v| v.contains("major text loss")));
        assert!(text_warnings(
            &original,
            &format!(
                "{} {}",
                prose,
                "本文提出的变换器具有稳定性能，反馈用于调节不同负载下的输出电压。".repeat(20)
            ),
            "zh-CN"
        )
        .iter()
        .any(|v| v.contains("unchanged")));
        let normal = format!(
            "{}\nReferences\n{prose}\n[1] DOI: 10.1/example",
            "本文提出的变换器具有稳定性能，反馈用于调节不同负载下的输出电压。VDD GND MOSFET。"
                .repeat(20)
        );
        assert!(text_warnings(&original, &normal, "zh-CN").is_empty());
        assert!(text_warnings(&original, "", "ja").is_empty());
        assert!(text_warnings("", &normal, "ko").is_empty());
    }

    #[test]
    fn test_pdf_content_warnings_are_reviewable_not_structural_rejection() {
        let root = std::env::temp_dir().join(format!("zoro-text-quality-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        fn write_text_pdf(path: &Path, text: &str) {
            let mut doc = Document::with_version("1.4");
            let pages = doc.new_object_id();
            let font=doc.add_object(dictionary!{"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica","Encoding"=>"WinAnsiEncoding"});
            let data = format!("BT /F0 12 Tf 10 10 Td ({text}) Tj ET");
            let stream = doc.add_object(Stream::new(dictionary! {}, data.into_bytes()));
            let page=doc.add_object(dictionary!{"Type"=>"Page","Parent"=>pages,"Contents"=>stream,"Resources"=>dictionary!{"Font"=>dictionary!{"F0"=>font}},"MediaBox"=>vec![0.into(),0.into(),600.into(),800.into()]});
            doc.objects.insert(
                pages,
                Object::Dictionary(
                    dictionary! {"Type"=>"Pages","Kids"=>vec![page.into()],"Count"=>1},
                ),
            );
            let root = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
            doc.trailer.set("Root", root);
            doc.save(path).unwrap();
        }
        let src = root.join("source.pdf");
        let dst = root.join("target.pdf");
        let prose="The proposed converter uses feedback to regulate output voltage across different loads and achieves reliable startup without an external auxiliary supply. ";
        write_text_pdf(&src, &prose.repeat(24));
        write_text_pdf(&dst, &prose.repeat(7));
        let verdict = inspect_translation(&src, &dst, "zh-CN");
        assert_eq!(verdict.verdict, Verdict::Suspect);
        assert!(!verdict.severe_structure_damage);
        assert!(verdict
            .reasons
            .iter()
            .any(|r| r.contains("major text loss")));
        assert!(verdict.reasons.iter().any(|r| r.contains("unchanged")));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn synthetic_integrity_and_truncation() {
        let root = std::env::temp_dir().join(format!("zoro-quality-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let src = root.join("source.pdf");
        let good = root.join("good.pdf");
        let bad = root.join("bad.pdf");
        fixture(&src, 50, 10, 0);
        fixture(&good, 50, 10, 0);
        fixture(&bad, 5, 0, 0);
        assert_eq!(inspect(&src, &good).verdict, Verdict::VerifiedStructure);
        assert!(crate::pdf_extract::extract_pdf_metadata(&src).is_ok());
        assert_eq!(inspect(&src, &bad).verdict, Verdict::Suspect);
        std::fs::write(&bad, b"%PDF-1.4\n1 0 obj").unwrap();
        assert_eq!(inspect(&src, &bad).verdict, Verdict::Invalid);
        assert!(crate::pdf_extract::extract_pdf_metadata(&bad).is_err());
        fixture(&bad, 50, 10, 10 * 1024 * 1024);
        assert!(inspect(&src, &bad)
            .reasons
            .iter()
            .any(|r| r.contains("grew")));
        std::fs::remove_dir_all(root).unwrap();
    }
}
