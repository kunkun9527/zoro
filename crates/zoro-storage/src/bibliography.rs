// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

//! Shared bibliographic import/export projection; no Tauri dependency.
use std::path::{Path, PathBuf};
use zoro_db::{queries::papers, DbError};

fn paper_to_create_input(paper: &zoro_core::models::Paper) -> papers::CreatePaperInput {
    let extra_json = if paper.extra == serde_json::json!({}) {
        None
    } else {
        serde_json::to_string(&paper.extra).ok()
    };

    papers::CreatePaperInput {
        slug: paper.slug.clone(),
        title: paper.title.clone(),
        short_title: paper.short_title.clone(),
        abstract_text: paper.abstract_text.clone(),
        doi: paper.doi.clone(),
        arxiv_id: paper.arxiv_id.clone(),
        url: paper.url.clone(),
        pdf_url: paper.pdf_url.clone(),
        html_url: paper.html_url.clone(),
        thumbnail_url: paper.thumbnail_url.clone(),
        published_date: paper.published_date.clone(),
        source: Some("import".to_string()),
        dir_path: format!("papers/{}", paper.slug),
        extra_json,
        entry_type: paper.entry_type.clone(),
        journal: paper.journal.clone(),
        volume: paper.volume.clone(),
        issue: paper.issue.clone(),
        pages: paper.pages.clone(),
        publisher: paper.publisher.clone(),
        issn: paper.issn.clone(),
        isbn: paper.isbn.clone(),
        added_date: None,
    }
}

pub fn to_core_paper(
    row: &papers::PaperRow,
    authors: Vec<(String, Option<String>, Option<String>)>,
) -> zoro_core::models::Paper {
    zoro_core::models::Paper {
        id: row.id.clone(),
        slug: row.slug.clone(),
        title: row.title.clone(),
        short_title: row.short_title.clone(),
        authors: authors
            .into_iter()
            .map(|(name, aff, orcid)| zoro_core::models::Author {
                name,
                affiliation: aff,
                orcid,
            })
            .collect(),
        abstract_text: row.abstract_text.clone(),
        doi: row.doi.clone(),
        arxiv_id: row.arxiv_id.clone(),
        url: row.url.clone(),
        pdf_url: row.pdf_url.clone(),
        html_url: row.html_url.clone(),
        thumbnail_url: row.thumbnail_url.clone(),
        published_date: row.published_date.clone(),
        added_date: row.added_date.clone(),
        modified_date: row.modified_date.clone(),
        source: row.source.clone(),
        tags: Vec::new(),
        collections: Vec::new(),
        attachments: Vec::new(),
        notes: Vec::new(),
        read_status: zoro_core::models::ReadStatus::Unread,
        rating: row.rating.map(|r| r as u8),
        extra: row
            .extra_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_else(|| serde_json::json!({})),
        entry_type: row.entry_type.clone(),
        journal: row.journal.clone(),
        volume: row.volume.clone(),
        issue: row.issue.clone(),
        pages: row.pages.clone(),
        publisher: row.publisher.clone(),
        issn: row.issn.clone(),
        isbn: row.isbn.clone(),
    }
}

/// Persist one parsed reference, yielding the disk directory used by the
/// existing HTML-fetch continuation. Authors and directory creation are
/// best-effort as in the original two command paths.
pub fn import_one(
    conn: &rusqlite::Connection,
    papers_dir: &Path,
    paper: &zoro_core::models::Paper,
) -> Result<(papers::PaperRow, PathBuf), DbError> {
    let row = papers::insert_paper(conn, &paper_to_create_input(paper))?;
    let authors: Vec<_> = paper
        .authors
        .iter()
        .map(|a| (a.name.clone(), a.affiliation.clone(), a.orcid.clone()))
        .collect();
    let _ = papers::set_paper_authors(conn, &row.id, &authors);
    let _ = super::paper_dir::create_paper_dir(papers_dir, &row.slug);
    let paper_dir = papers_dir.join(&row.slug);
    Ok((row, paper_dir))
}

pub fn export_papers(
    conn: &rusqlite::Connection,
    paper_ids: Option<Vec<String>>,
) -> Result<Vec<zoro_core::models::Paper>, DbError> {
    let rows = if let Some(ids) = paper_ids {
        ids.iter()
            .filter_map(|id| papers::get_paper(conn, id).ok())
            .collect()
    } else {
        let filter = papers::PaperFilter {
            collection_id: None,
            tag_name: None,
            read_status: None,
            search_query: None,
            uncategorized: None,
            sort_by: None,
            sort_order: None,
            limit: Some(10000),
            offset: Some(0),
        };
        papers::list_papers(conn, &filter)?
    };
    Ok(rows
        .iter()
        .map(|row| {
            let authors = papers::get_paper_authors(conn, &row.id).unwrap_or_default();
            to_core_paper(row, authors)
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_duplicate_reference_import_uses_persisted_slug_and_exports_both() {
        let path = tempfile::tempdir().unwrap();
        let db = zoro_db::Database::open_in_memory().unwrap();
        let paper = zoro_core::bibtex::parse_bibtex(
            "@article{k, title={Converter}, author={Ada Lovelace}, year={2024}, journal={Journal}}",
        )
        .unwrap()
        .remove(0);
        let (first, first_dir) = import_one(&db.conn, path.path(), &paper).unwrap();
        let (second, second_dir) = import_one(&db.conn, path.path(), &paper).unwrap();
        assert_ne!(first.id, second.id);
        assert_ne!(first.slug, second.slug);
        assert_ne!(first_dir, second_dir);
        assert_eq!(second_dir, path.path().join(&second.slug));
        assert!(second_dir.join("attachments").is_dir());
        assert!(first_dir.join("notes").is_dir());
        let papers =
            export_papers(&db.conn, Some(vec![first.id, second.id, "missing".into()])).unwrap();
        assert_eq!(papers.len(), 2);
        assert_eq!(papers[1].authors[0].name, "Ada Lovelace");
        assert_eq!(export_papers(&db.conn, None).unwrap().len(), 2);
    }
}
