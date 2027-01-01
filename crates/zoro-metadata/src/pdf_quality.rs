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
    let mut result = Quality {
        verdict: Verdict::VerifiedStructure,
        reasons: vec![],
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
    for ((page, a), (_, b)) in from.iter().zip(&to) {
        match (counts(&src, *a), counts(&dst, *b)) {
            (Some(a), Some(b)) => {
                if (a.graphics >= 10
                    && b.graphics * 5 < a.graphics * 2
                    && (a.images > b.images || b.text * 4 < a.text))
                    || (a.images + a.graphics + a.text >= 4 && b.images + b.graphics + b.text == 0)
                {
                    result.verdict = Verdict::Suspect;
                    result
                        .reasons
                        .push(format!("Page {page}: major loss of drawable content"));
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
