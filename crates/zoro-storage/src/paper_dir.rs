// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use zoro_core::models::PaperMetadata;

/// Create the directory structure for a paper.
pub fn create_paper_dir(papers_dir: &Path, slug: &str) -> Result<PathBuf, std::io::Error> {
    let paper_dir = papers_dir.join(slug);
    fs::create_dir_all(paper_dir.join("attachments"))?;
    fs::create_dir_all(paper_dir.join("notes"))?;
    Ok(paper_dir)
}

/// Commit a checked same-directory staging file. A failed replacement leaves the
/// original untouched (including on Windows when another process holds it open).
pub fn atomic_write(path: &Path, bytes: &[u8], replace: bool) -> std::io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| std::io::Error::other("missing parent"))?;
    let mut temp = tempfile::Builder::new()
        .prefix(".zoro-stage-")
        .tempfile_in(parent)?;
    temp.write_all(bytes)?;
    temp.as_file_mut().sync_all()?;
    let mut check = temp.reopen()?;
    let mut chunks = bytes.chunks(8192);
    let mut buf = [0u8; 8192];
    for expected in &mut chunks {
        check.read_exact(&mut buf[..expected.len()])?;
        if buf[..expected.len()] != *expected {
            return Err(std::io::Error::other("staged file verification failed"));
        }
    }
    if check.read(&mut buf[..1])? != 0 {
        return Err(std::io::Error::other("staged file length changed"));
    }
    drop(check);
    if replace {
        temp.persist(path).map_err(|e| e.error)?;
    } else {
        temp.persist_noclobber(path).map_err(|e| e.error)?;
    }
    Ok(())
}

/// Publish immutable PDF version and commit its attachment metadata. The input
/// candidate remains untouched on every failure (including DB commit).
pub fn publish_translation(
    db: &zoro_db::Database,
    paper_id: &str,
    candidate: &Path,
    output: &Path,
    provenance: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let name = output
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid output name")?;
    let data = fs::read(candidate)?;
    let tx = db.conn.unchecked_transaction()?;
    let row = zoro_db::queries::attachments::insert_attachment(
        &tx,
        paper_id,
        name,
        "pdf",
        Some("application/pdf"),
        Some(data.len() as i64),
        name,
        "pdf-translation",
    )?;
    tx.execute(
        "UPDATE attachments SET metadata_json=?1 WHERE id=?2",
        rusqlite::params![provenance, row.id],
    )?;
    atomic_write(output, &data, false)?;
    // If persistence is uncertain, leave the uniquely named file plus the original
    // candidate for recovery. Never delete an attachment a successful commit may reference.
    tx.commit()?;
    Ok(())
}

/// Write metadata.json to a paper directory.
pub fn write_metadata(
    paper_dir: &Path,
    metadata: &PaperMetadata,
) -> Result<(), Box<dyn std::error::Error>> {
    let metadata_path = paper_dir.join("metadata.json");
    let json = serde_json::to_string_pretty(metadata)?;
    atomic_write(&metadata_path, json.as_bytes(), true)?;
    Ok(())
}

/// Read metadata.json from a paper directory.
#[allow(dead_code)]
pub fn read_metadata(paper_dir: &Path) -> Result<PaperMetadata, Box<dyn std::error::Error>> {
    let metadata_path = paper_dir.join("metadata.json");
    let json = fs::read_to_string(metadata_path)?;
    let metadata: PaperMetadata = serde_json::from_str(&json)?;
    Ok(metadata)
}

/// Delete a paper directory entirely.
pub fn delete_paper_dir(papers_dir: &Path, slug: &str) -> Result<(), std::io::Error> {
    let paper_dir = papers_dir.join(slug);
    if paper_dir.exists() {
        fs::remove_dir_all(paper_dir)?;
    }
    Ok(())
}

/// List all paper directories.
#[allow(dead_code)]
pub fn list_paper_dirs(papers_dir: &Path) -> Result<Vec<String>, std::io::Error> {
    let mut slugs = Vec::new();
    if papers_dir.exists() {
        for entry in fs::read_dir(papers_dir)? {
            let entry = entry?;
            if entry.file_type()?.is_dir() {
                if let Some(name) = entry.file_name().to_str() {
                    slugs.push(name.to_string());
                }
            }
        }
    }
    Ok(slugs)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_attachment_registration_keeps_candidate_and_existing_version() {
        let db = zoro_db::Database::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("candidate.pdf");
        let previous = dir.path().join("paper.zh.pdf");
        let next = dir.path().join("paper.zh_version.pdf");
        fs::write(&source, b"candidate").unwrap();
        fs::write(&previous, b"verified").unwrap();
        assert!(publish_translation(&db, "missing-paper", &source, &next, "{}").is_err());
        assert!(!next.exists());
        assert_eq!(fs::read(source).unwrap(), b"candidate");
        assert_eq!(fs::read(previous).unwrap(), b"verified");
    }

    #[test]
    fn two_good_translations_keep_both_versions_and_register_provenance() {
        let db = zoro_db::Database::open_in_memory().unwrap();
        let input:zoro_db::queries::papers::CreatePaperInput=serde_json::from_value(serde_json::json!({"slug":"synthetic","title":"Synthetic paper","dir_path":"papers/synthetic"})).unwrap();
        let paper = zoro_db::queries::papers::insert_paper(&db.conn, &input).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let candidate = dir.path().join("candidate.pdf");
        let one = dir.path().join("paper.zh_1.pdf");
        let two = dir.path().join("paper.zh_2.pdf");
        fs::write(&candidate, b"version1").unwrap();
        publish_translation(&db, &paper.id, &candidate, &one, r#"{"quality":"first"}"#).unwrap();
        fs::write(&candidate, b"version2").unwrap();
        publish_translation(&db, &paper.id, &candidate, &two, r#"{"quality":"second"}"#).unwrap();
        assert_eq!(fs::read(one).unwrap(), b"version1");
        assert_eq!(fs::read(two).unwrap(), b"version2");
        let rows =
            zoro_db::queries::attachments::get_paper_attachments(&db.conn, &paper.id).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|a| a.metadata_json.is_some()));
    }
    #[test]
    fn atomic_backup_never_clobbers() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test");
        atomic_write(&path, b"original", false).unwrap();
        assert!(atomic_write(&path, b"new", false).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        atomic_write(&path, b"new", true).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
