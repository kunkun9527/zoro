// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use rusqlite::Connection;
use std::path::{Path, PathBuf};
use zoro_db::queries::{attachments, papers};

/// Immutable snapshot of the selected library paper. File identity is checked
/// again after releasing the database guard, before any external process starts.
pub struct TranslationSource {
    pub pdf_path: PathBuf,
    pub paper_dir: PathBuf,
    pub paper_title: String,
    pub context_source: String,
    pub has_translation: bool,
}

impl TranslationSource {
    pub fn load(
        conn: &Connection,
        data_dir: &Path,
        paper_id: &str,
        filename: Option<&str>,
    ) -> Result<Self, String> {
        let row = papers::get_paper(conn, paper_id).map_err(|e| e.to_string())?;
        let paper_dir = data_dir.join("library").join(&row.dir_path);
        let context_source = format!(
            "Title: {}\nAbstract: {}",
            row.title,
            row.abstract_text.as_deref().unwrap_or("")
        );
        let pdf_path = select_pdf(conn, paper_id, &paper_dir, filename)?;
        // Existing legacy or retained jobs count as retranslations. Preserve
        // the old DB-error behavior: a legacy hit short-circuits the query.
        let has_translation = legacy_translation(&paper_dir, &pdf_path)
            || attachments::get_paper_attachments(conn, paper_id)
                .map_err(|e| e.to_string())?
                .iter()
                .any(|a| a.source == "pdf-translation");
        Ok(Self {
            pdf_path,
            paper_dir,
            paper_title: row.title,
            context_source,
            has_translation,
        })
    }

    pub fn canonicalize(mut self) -> Result<Self, String> {
        self.pdf_path = self.pdf_path.canonicalize().map_err(|e| e.to_string())?;
        self.paper_dir = self.paper_dir.canonicalize().map_err(|e| e.to_string())?;
        if !self.pdf_path.starts_with(&self.paper_dir) || !self.pdf_path.is_file() {
            return Err("Source PDF must be an existing file inside the paper directory".into());
        }
        Ok(self)
    }
}

fn select_pdf(
    conn: &Connection,
    paper_id: &str,
    paper_dir: &Path,
    filename: Option<&str>,
) -> Result<PathBuf, String> {
    if let Some(fname) = filename {
        return [
            paper_dir.join(fname),
            paper_dir.join("attachments").join(fname),
        ]
        .into_iter()
        .find(|p| p.exists())
        .ok_or_else(|| format!("PDF file not found: {fname}"));
    }
    find_primary_document(conn, paper_id, paper_dir, DocumentKind::Pdf)
        .ok_or_else(|| "No PDF file found for this paper.".to_string())
}

/// The primary full-text reader and translation pipeline share this policy.
/// Abstract-page snapshots (`abs.html`) are not full text.
#[derive(Clone, Copy)]
pub enum DocumentKind {
    Pdf,
    Html,
}

impl DocumentKind {
    fn extension(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Html => "html",
        }
    }
    fn default_path(self, paper_dir: &Path) -> PathBuf {
        paper_dir.join(format!("paper.{}", self.extension()))
    }
}

fn find_primary_document(
    conn: &Connection,
    paper_id: &str,
    paper_dir: &Path,
    kind: DocumentKind,
) -> Option<PathBuf> {
    let default_path = kind.default_path(paper_dir);
    if default_path.exists() {
        return Some(default_path);
    }
    attachments::get_paper_attachments(conn, paper_id)
        .unwrap_or_default()
        .into_iter()
        .filter(|a| a.file_type == kind.extension())
        .map(|a| paper_dir.join(a.relative_path))
        .find(|p| p.exists())
}

pub fn primary_document_path(
    conn: &Connection,
    data_dir: &Path,
    paper_id: &str,
    kind: DocumentKind,
) -> Result<String, String> {
    let row = papers::get_paper(conn, paper_id).map_err(|e| e.to_string())?;
    let paper_dir = data_dir.join("library").join(&row.dir_path);
    let path = find_primary_document(conn, paper_id, &paper_dir, kind).ok_or_else(|| {
        format!(
            "{} file not found: {}",
            kind.extension().to_uppercase(),
            kind.default_path(&paper_dir).display()
        )
    })?;
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| "Invalid path encoding".into())
}

fn legacy_translation(paper_dir: &Path, pdf_path: &Path) -> bool {
    let stem = pdf_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("paper");
    let prefix = format!("{stem}.");
    std::fs::read_dir(paper_dir).ok().is_some_and(|entries| {
        entries.flatten().any(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if entry.file_type().is_ok_and(|kind| kind.is_dir())
                && name.starts_with("_babeldoc_job_")
            {
                return true;
            }
            name.strip_prefix(&prefix)
                .and_then(|x| x.strip_suffix(".pdf"))
                .is_some_and(|x| !x.is_empty())
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_translation_source_precedence_cache_and_path_boundary() {
        let dir = tempfile::tempdir().unwrap();
        let db = zoro_db::Database::open_in_memory().unwrap();
        let input:papers::CreatePaperInput=serde_json::from_value(serde_json::json!({"slug":"p","title":"Converter","dir_path":"p","abstract_text":"Abstract"})).unwrap();
        let row = papers::insert_paper(&db.conn, &input).unwrap();
        let paper_dir = dir.path().join("library/p");
        std::fs::create_dir_all(paper_dir.join("attachments")).unwrap();
        let default = paper_dir.join("paper.pdf");
        let alternate = paper_dir.join("attachments/other.pdf");
        std::fs::write(&default, b"source").unwrap();
        std::fs::write(&alternate, b"attachment").unwrap();
        attachments::insert_attachment(
            &db.conn,
            &row.id,
            "other.pdf",
            "pdf",
            None,
            None,
            "attachments/other.pdf",
            "manual",
        )
        .unwrap();
        let get = |file| {
            TranslationSource::load(&db.conn, dir.path(), &row.id, file)
                .and_then(TranslationSource::canonicalize)
        };
        assert_eq!(
            primary_document_path(&db.conn, dir.path(), &row.id, DocumentKind::Pdf).unwrap(),
            default.to_str().unwrap()
        );
        std::fs::write(paper_dir.join("abs.html"), b"abstract").unwrap();
        assert!(
            primary_document_path(&db.conn, dir.path(), &row.id, DocumentKind::Html)
                .unwrap_err()
                .contains("HTML file not found:")
        );
        let html = paper_dir.join("attachments/full.html");
        std::fs::write(&html, b"full").unwrap();
        attachments::insert_attachment(
            &db.conn,
            &row.id,
            "full.html",
            "html",
            None,
            None,
            "attachments/full.html",
            "manual",
        )
        .unwrap();
        assert_eq!(
            primary_document_path(&db.conn, dir.path(), &row.id, DocumentKind::Html).unwrap(),
            html.to_str().unwrap()
        );
        let preferred = paper_dir.join("paper.html");
        std::fs::write(&preferred, b"preferred").unwrap();
        assert_eq!(
            primary_document_path(&db.conn, dir.path(), &row.id, DocumentKind::Html).unwrap(),
            preferred.to_str().unwrap()
        );
        let src = get(None).unwrap();
        assert_eq!(src.pdf_path, default.canonicalize().unwrap());
        assert!(!src.has_translation);
        assert_eq!(src.context_source, "Title: Converter\nAbstract: Abstract");
        assert_eq!(
            get(Some("other.pdf")).unwrap().pdf_path,
            alternate.canonicalize().unwrap()
        );
        let outside = dir.path().join("outside.pdf");
        std::fs::write(&outside, b"outside").unwrap();
        assert!(get(Some(outside.to_str().unwrap()))
            .err()
            .unwrap()
            .contains("inside the paper directory"));
        std::fs::write(paper_dir.join("paper.zh-CN.pdf"), b"previous").unwrap();
        assert!(get(None).unwrap().has_translation);
        std::fs::remove_file(paper_dir.join("paper.zh-CN.pdf")).unwrap();
        std::fs::remove_file(default).unwrap();
        assert_eq!(
            primary_document_path(&db.conn, dir.path(), &row.id, DocumentKind::Pdf).unwrap(),
            alternate.to_str().unwrap()
        );
        assert_eq!(
            get(None).unwrap().pdf_path,
            alternate.canonicalize().unwrap()
        );
        assert!(!get(None).unwrap().has_translation);
        std::fs::create_dir(paper_dir.join("_babeldoc_job_retained")).unwrap();
        assert!(get(None).unwrap().has_translation);
    }
}
