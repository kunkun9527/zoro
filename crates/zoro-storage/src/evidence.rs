// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use zoro_core::evidence::{Anchor, Comparison, RegionKind, SavedAnchor, SourceType};
use zoro_db::{
    queries::{attachments, evidence as db, papers},
    Database,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
#[derive(Debug, Clone)]
struct Source {
    paper_id: String,
    attachment_id: String,
    filename: String,
    selector: String,
    path: PathBuf,
    translated: bool,
    provenance: Option<serde_json::Value>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedAnchor {
    pub anchor: Anchor,
    pub filename: String,
    pub path: String,
    pub matched: bool,
    pub reason: Option<String>,
}

fn sources(database: &Database, data: &Path, paper: &str) -> Result<Vec<Source>> {
    let row = papers::get_paper(&database.conn, paper)?;
    let library = data.join("library").canonicalize()?;
    let dir = library.join(row.dir_path).canonicalize()?;
    if !dir.starts_with(&library) {
        return Err("Paper is outside the authorized library".into());
    }
    let rows = attachments::get_paper_attachments(&database.conn, paper)?;
    let mut list = Vec::new();
    for a in rows.iter().filter(|a| a.file_type == "pdf") {
        let Ok(path) = dir.join(&a.relative_path).canonicalize() else {
            continue;
        };
        if !path.starts_with(&dir) || !path.is_file() {
            continue;
        }
        let provenance = a
            .metadata_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok());
        let translated = a.source == "pdf-translation"
            || provenance
                .as_ref()
                .is_some_and(|v| v.get("source_sha256").is_some());
        list.push(Source {
            paper_id: paper.into(),
            attachment_id: a.id.clone(),
            filename: a.filename.clone(),
            selector: a.relative_path.replace('\\', "/"),
            path,
            translated,
            provenance,
        });
    }
    let legacy = dir.join("paper.pdf");
    if let Ok(path) = legacy.canonicalize() {
        if path.starts_with(&dir) && path.is_file() && !list.iter().any(|s| s.path == path) {
            list.insert(
                0,
                Source {
                    paper_id: paper.into(),
                    attachment_id: "legacy:paper.pdf".into(),
                    filename: "paper.pdf".into(),
                    selector: "paper.pdf".into(),
                    path,
                    translated: false,
                    provenance: None,
                },
            );
        }
    }
    let names: std::collections::HashSet<_> = list
        .iter()
        .filter(|s| !s.translated)
        .map(|s| s.filename.clone())
        .collect();
    for source in &mut list {
        if source.translated {
            continue;
        }
        if let Some((base, lang)) = source
            .filename
            .strip_suffix(".pdf")
            .and_then(|s| s.rsplit_once('.'))
        {
            if matches!(
                lang,
                "zh" | "zh-CN" | "ja" | "ko" | "de" | "fr" | "es" | "ru" | "en"
            ) && names.contains(&format!("{base}.pdf"))
            {
                source.translated = true;
            }
        }
    }
    Ok(list)
}
fn reader_filename(list: &[Source], source: &Source) -> String {
    if list
        .iter()
        .filter(|s| s.filename == source.filename)
        .count()
        == 1
        && (source.selector == source.filename
            || source.selector == format!("attachments/{}", source.filename))
    {
        source.filename.clone()
    } else {
        source.selector.clone()
    }
}
fn source_by_selector(list: &[Source], selector: Option<&str>) -> Option<Source> {
    if let Some(selector) = selector {
        let normalized = selector.replace('\\', "/");
        list.iter()
            .find(|s| s.attachment_id == selector || s.selector == normalized)
            .or_else(|| {
                let mut matches = list.iter().filter(|s| s.filename == selector);
                let first = matches.next()?;
                if matches.next().is_none() {
                    Some(first)
                } else {
                    // Match the reader's root-first then attachments/ lookup.
                    list.iter()
                        .find(|s| s.selector == format!("attachments/{selector}"))
                }
            })
            .cloned()
    } else {
        list.iter()
            .find(|s| s.selector == "paper.pdf" && !s.translated)
            .or_else(|| list.iter().find(|s| !s.translated))
            .cloned()
    }
}
fn original(list: &[Source], selected: &Source) -> Result<Source> {
    if !selected.translated {
        return Ok(selected.clone());
    }
    if let Some(path) = selected
        .provenance
        .as_ref()
        .and_then(|p| p.get("source_path"))
        .and_then(|x| x.as_str())
    {
        if let Some(s) = list
            .iter()
            .find(|s| !s.translated && s.selector == path.replace('\\', "/"))
        {
            return Ok(s.clone());
        }
    }
    let originals: Vec<_> = list.iter().filter(|s| !s.translated).collect();
    if originals.len() == 1 {
        return Ok(originals[0].clone());
    }
    Err("Translated version has no unambiguous original; select the original PDF".into())
}
/// Create only source-backed anchor coordinates. A selection on a translated
/// version is never assumed to share geometry with the source.
#[allow(clippy::too_many_arguments)]
pub fn make_anchor(
    database: &Database,
    data: &Path,
    paper: &str,
    filename: Option<&str>,
    loaded_hash: &str,
    page: u32,
    bbox: Option<[f64; 4]>,
    kind: RegionKind,
    label: String,
    text: Option<String>,
) -> Result<ResolvedAnchor> {
    let list = sources(database, data, paper)?;
    let viewed = if filename.is_none() {
        list.iter()
            .find(|s| s.selector == "paper.pdf")
            .or_else(|| list.first())
            .cloned()
    } else {
        source_by_selector(&list, filename)
    }
    .ok_or("PDF attachment not found")?;
    let source = original(&list, &viewed)?;
    let hash = super::file_digest::file_hash(&source.path)?;
    let loaded_match = hash == loaded_hash
        && !viewed.translated
        && bbox.is_none_or(zoro_core::evidence::valid_bbox);
    let anchor = Anchor {
        paper_id: paper.into(),
        attachment_id: source.attachment_id.clone(),
        source_hash: hash,
        page,
        bbox: if loaded_match {
            bbox.filter(|b| zoro_core::evidence::valid_bbox(*b))
        } else {
            None
        },
        kind,
        label,
        text_anchor: if loaded_match { text } else { None },
        source_type: SourceType::OriginalData,
    };
    if !anchor.valid() {
        return Err("Invalid evidence location".into());
    }
    let doc = lopdf::Document::load(&source.path)?;
    if !doc.get_pages().contains_key(&page) {
        return Err("Original PDF has no such page".into());
    }
    Ok(ResolvedAnchor {
        anchor,
        filename: reader_filename(&list, &source),
        path: source.path.to_string_lossy().into_owned(),
        matched: loaded_match,
        reason: if loaded_match {
            None
        } else {
            Some("Version or geometry mismatch; original page only".into())
        },
    })
}

pub fn resolve(database: &Database, data: &Path, anchor: &Anchor) -> Result<ResolvedAnchor> {
    if !anchor.valid() {
        return Err("Malformed evidence location".into());
    }
    let list = sources(database, data, &anchor.paper_id)?;
    let source = list
        .iter()
        .find(|s| s.attachment_id == anchor.attachment_id && !s.translated)
        .ok_or("Original attachment unavailable; reopen or restore the source file")?;
    let current = super::file_digest::file_hash(&source.path)?;
    let doc = lopdf::Document::load(&source.path)?;
    if !doc.get_pages().contains_key(&anchor.page) {
        return Err("Original page no longer exists".into());
    }
    let matched = current == anchor.source_hash;
    let mut safe = anchor.clone();
    if !matched {
        safe.bbox = None;
        safe.text_anchor = None;
    }
    Ok(ResolvedAnchor {
        anchor: safe,
        filename: reader_filename(&list, source),
        path: source.path.to_string_lossy().into_owned(),
        matched,
        reason: if matched {
            None
        } else {
            Some("Original hash has changed; navigate to page only, not the old region".into())
        },
    })
}

pub fn save(
    database: &Database,
    data: &Path,
    anchor: &Anchor,
    pinned: bool,
    excerpt_note: Option<&str>,
) -> Result<SavedAnchor> {
    let verified = resolve(database, data, anchor)?;
    // Store the originally observed hash, even on mismatch, without a stale
    // region. A later resolve may report page-only again, not false validity.
    let tx = database.conn.unchecked_transaction()?;
    let note = if let Some(content) = excerpt_note {
        Some(zoro_db::queries::notes::insert_note(&tx, &anchor.paper_id, content)?.id)
    } else {
        None
    };
    let saved = db::save_anchor(&tx, &verified.anchor, pinned, note.as_deref())?;
    tx.commit()?;
    Ok(saved)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvidenceHit {
    pub anchor: Anchor,
    pub excerpt: String,
    pub citation_markdown: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchReport {
    pub hits: Vec<EvidenceHit>,
    pub unreadable_pages: usize,
    pub evaluated_pages: usize,
    pub limited: bool,
}
pub fn citation(anchor: &Anchor) -> String {
    let mut url = url::Url::parse("zoro-evidence://cite").expect("constant URL");
    url.query_pairs_mut()
        .append_pair("anchor", &serde_json::to_string(anchor).unwrap_or_default());
    let kind = match anchor.source_type {
        SourceType::OriginalData => "original data",
        SourceType::ModelInference => "model inference",
        SourceType::UserNote => "user note",
    };
    format!("[p. {} · {kind}]({url})", anchor.page)
}
/// Search only explicitly selected papers/attachments. Request is bounded by a
/// result count, and each page uses the established 64 MiB decoded-stream cap
/// to avoid pathological compressed streams. No vectors or paid inference.
pub fn search(
    database: &Database,
    data: &Path,
    paper: &str,
    attachment: Option<&str>,
    query: &str,
    page: Option<u32>,
    limit: usize,
) -> Result<SearchReport> {
    if query.trim().is_empty() && page.is_none() {
        return Err("Specify a query or exact page".into());
    }
    let list = sources(database, data, paper)?;
    let selected = source_by_selector(&list, attachment).ok_or("Original PDF not found")?;
    let source = original(&list, &selected)?;
    let hash = super::file_digest::file_hash(&source.path)?;
    let doc = lopdf::Document::load(&source.path)?;
    let mut hits = Vec::new();
    let limit = limit.clamp(1, 50);
    let needle = query.to_lowercase();
    let pages = doc.get_pages();
    if page.is_some_and(|p| !pages.contains_key(&p)) {
        return Err("Page is outside the original PDF".into());
    }
    let mut unreadable = 0;
    let mut evaluated_pages = 0;
    for p in pages
        .keys()
        .copied()
        .filter(|p| page.is_none_or(|n| n == *p))
    {
        evaluated_pages += 1;
        let text = match doc.extract_text_with_limit(&[p], 64 * 1024 * 1024) {
            Ok(t) => t,
            Err(_) => {
                unreadable += 1;
                continue;
            }
        };
        if text.trim().is_empty() {
            continue;
        }
        // Use exact source excerpts. Case-insensitive matching is just
        // discovery; the label preserves actual PDF text, no invented bbox.
        let lines: Vec<&str> = text.lines().collect();
        let excerpt = if needle.is_empty() {
            Some(text.chars().take(1800).collect::<String>())
        } else {
            lines
                .iter()
                .enumerate()
                .find(|(_, line)| line.to_lowercase().contains(&needle))
                .map(|(i, _)| {
                    lines[i.saturating_sub(1)..(i + 2).min(lines.len())]
                        .join("\n")
                        .chars()
                        .take(1800)
                        .collect::<String>()
                })
                .or_else(|| {
                    let joined = lines.join(" ");
                    let lower = joined.to_lowercase();
                    lower.find(&needle).map(|byte| {
                        let idx = lower[..byte].chars().count();
                        joined
                            .chars()
                            .skip(idx.saturating_sub(200))
                            .take(1800)
                            .collect()
                    })
                })
        };
        if let Some(excerpt) = excerpt {
            let anchor = Anchor {
                paper_id: source.paper_id.clone(),
                attachment_id: source.attachment_id.clone(),
                source_hash: hash.clone(),
                page: p,
                bbox: None,
                kind: RegionKind::Excerpt,
                label: format!("Page {p}"),
                text_anchor: Some(excerpt.chars().take(250).collect()),
                source_type: SourceType::OriginalData,
            };
            hits.push(EvidenceHit {
                citation_markdown: citation(&anchor),
                anchor,
                excerpt,
            });
        }
        if hits.len() >= limit {
            break;
        }
    }
    // Source-backed user notes can also be returned, explicitly labeled.
    for note in db::list_anchors(&database.conn, paper)?
        .into_iter()
        .filter(|a| a.note_id.is_some())
    {
        if hits.len() >= limit {
            break;
        }
        if let Some(note_id) = note.note_id {
            if let Ok(content) =
                database
                    .conn
                    .query_row("SELECT content FROM notes WHERE id=?1", [note_id], |r| {
                        r.get::<_, String>(0)
                    })
            {
                if needle.is_empty() || content.to_lowercase().contains(&needle) {
                    let mut anchor = note.anchor;
                    anchor.source_type = SourceType::UserNote;
                    if let Ok(verified) = resolve(database, data, &anchor) {
                        hits.push(EvidenceHit {
                            citation_markdown: citation(&verified.anchor),
                            anchor: verified.anchor,
                            excerpt: content.chars().take(1800).collect(),
                        });
                    }
                }
            }
        }
    }
    if unreadable > 0 {
        tracing::warn!(
            unreadable,
            "Skipped unreadable PDF text pages; evidence search is partial"
        );
    }
    Ok(SearchReport {
        limited: hits.len() >= limit,
        hits,
        unreadable_pages: unreadable,
        evaluated_pages,
    })
}
pub fn save_comparison(database: &Database, data: &Path, comparison: &Comparison) -> Result<()> {
    let mut verified = comparison.clone();
    for row in &mut verified.rows {
        row.evidence = resolve(database, data, &row.evidence)?.anchor;
    }
    db::save_comparison(&database.conn, &verified)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Document, Object, Stream};
    #[test]
    fn test_anchor_version_and_page_search() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let dir = data.join("library/papers/p");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("paper.pdf");
        let fixture = |path: &Path, content: &str| {
            let mut doc = Document::with_version("1.4");
            let pages = doc.new_object_id();
            let font=doc.add_object(dictionary!{"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica","Encoding"=>"WinAnsiEncoding"});
            let stream = doc.add_object(Stream::new(
                dictionary! {},
                format!("BT /F1 12 Tf 10 10 Td ({content}) Tj ET").into_bytes(),
            ));
            let page=doc.add_object(dictionary!{"Type"=>"Page","Parent"=>pages,"Contents"=>stream,"Resources"=>dictionary!{"Font"=>dictionary!{"F1"=>font}},"MediaBox"=>vec![0.into(),0.into(),600.into(),800.into()]});
            doc.objects.insert(
                pages,
                Object::Dictionary(
                    dictionary! {"Type"=>"Pages","Count"=>1,"Kids"=>vec![page.into()]},
                ),
            );
            let cat = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
            doc.trailer.set("Root", cat);
            doc.save(path).unwrap();
        };
        fixture(&path, "VDD is 1.8 V");
        let database = Database::open_in_memory().unwrap();
        database.conn.execute("INSERT INTO papers(id,slug,title,dir_path,added_date,modified_date) VALUES('p','p','p','papers/p','now','now')",[]).unwrap();
        let hash = super::super::file_digest::file_hash(&path).unwrap();
        let r = make_anchor(
            &database,
            data,
            "p",
            None,
            &hash,
            1,
            Some([0.1, 0.1, 0.2, 0.2]),
            RegionKind::Figure,
            "Fig".into(),
            None,
        )
        .unwrap();
        assert!(r.matched);
        assert!(r.anchor.bbox.is_some());
        let hits = search(&database, data, "p", None, "VDD", None, 10).unwrap();
        assert_eq!(hits.hits.len(), 1);
        assert!(hits.hits[0].excerpt.contains("1.8"));
        assert!(hits.hits[0].citation_markdown.contains("zoro-evidence"));
        save(&database, data, &r.anchor, true, Some("Test excerpt")).unwrap();
        // Same display filename in another attachment must open its exact
        // relative path rather than the original root paper.pdf.
        std::fs::create_dir_all(dir.join("attachments")).unwrap();
        let second = dir.join("attachments/paper.pdf");
        fixture(&second, "VDD is 3.3 V");
        let attachment = attachments::insert_attachment(
            &database.conn,
            "p",
            "paper.pdf",
            "pdf",
            None,
            None,
            "attachments/paper.pdf",
            "manual",
        )
        .unwrap();
        let second_hash = super::super::file_digest::file_hash(&second).unwrap();
        let other = make_anchor(
            &database,
            data,
            "p",
            Some(&attachment.id),
            &second_hash,
            1,
            None,
            RegionKind::Excerpt,
            "other".into(),
            None,
        )
        .unwrap();
        assert!(other.matched);
        assert_eq!(other.filename, "attachments/paper.pdf");
        assert_eq!(
            resolve(&database, data, &other.anchor).unwrap().filename,
            "attachments/paper.pdf"
        );
        assert_eq!(
            resolve(&database, data, &r.anchor).unwrap().filename,
            "paper.pdf"
        );
        fixture(&path, "changed");
        let stale = resolve(&database, data, &r.anchor).unwrap();
        assert!(!stale.matched);
        assert!(stale.anchor.bbox.is_none());
        assert!(search(&database, data, "p", None, "", Some(2), 2).is_err());
        assert!(make_anchor(
            &database,
            data,
            "p",
            Some("../../secret.pdf"),
            &hash,
            1,
            None,
            RegionKind::Excerpt,
            "bad".into(),
            None
        )
        .is_err());
    }
}
