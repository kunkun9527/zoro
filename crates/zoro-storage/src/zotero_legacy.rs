// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
};
use zoro_core::slug_utils::generate_paper_slug;
use zoro_db::queries::{annotations, collections, notes, papers};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroScanResult {
    pub valid: bool,
    pub error: Option<String>,
    pub total_items: usize,
    pub total_collections: usize,
    pub total_tags: usize,
    pub total_attachments: usize,
    pub total_notes: usize,
    pub total_annotations: usize,
    /// Number of PDF attachments whose local files are missing (still in cloud).
    pub cloud_attachments: usize,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroImportResult {
    pub papers_imported: usize,
    pub papers_skipped: usize,
    pub collections_imported: usize,
    pub notes_imported: usize,
    pub attachments_copied: usize,
    pub attachments_missing: usize,
    pub annotations_imported: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroImportOptions {
    pub zotero_dir: String,
    pub import_collections: bool,
    pub import_notes: bool,
    pub import_attachments: bool,
    pub import_annotations: bool,
}

// Internal intermediate types for Zotero data
struct ZoteroItemData {
    item_id: i64,
    item_type: String,
    fields: HashMap<String, String>,
    creators: Vec<ZoteroCreatorData>,
    tags: Vec<String>,
    attachment_keys: Vec<ZoteroAttachmentData>,
    note_texts: Vec<String>,
    collection_keys: Vec<String>,
    date_added: Option<String>,
}

struct ZoteroCreatorData {
    first_name: Option<String>,
    last_name: Option<String>,
    name: Option<String>,
    creator_type: String,
}

struct ZoteroAttachmentData {
    key: String,
    content_type: Option<String>,
    path: Option<String>,
    link_mode: i64,
}

struct ZoteroCollectionData {
    key: String,
    name: String,
    parent_key: Option<String>,
}

struct ZoteroAnnotationData {
    annotation_type: String,
    text: Option<String>,
    comment: Option<String>,
    color: Option<String>,
    page_label: Option<String>,
    position: Option<String>,
    parent_item_id: i64,
}

pub fn scan_library(path: String) -> Result<ZoteroScanResult, String> {
    let db_path = PathBuf::from(&path).join("zotero.sqlite");
    let conn = open_zotero_db(&db_path)?;

    // Count top-level items (not attachments/notes)
    let total_items: usize =
        conn.query_row(
            "SELECT COUNT(*) FROM items i
             JOIN itemTypes it ON i.itemTypeID = it.itemTypeID
             WHERE it.typeName NOT IN ('attachment', 'note', 'annotation')
             AND i.itemID NOT IN (SELECT itemID FROM deletedItems)",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|e| format!("Failed to count items: {}", e))? as usize;

    let total_collections: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM collections
             WHERE collectionID NOT IN (SELECT collectionID FROM deletedCollections WHERE 1=0)",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0) as usize;

    let total_tags: usize = conn
        .query_row("SELECT COUNT(DISTINCT tagID) FROM itemTags", [], |row| {
            row.get::<_, i64>(0)
        })
        .unwrap_or(0) as usize;

    let total_attachments: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM itemAttachments ia
             JOIN items i ON ia.itemID = i.itemID
             WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)
             AND ia.contentType LIKE 'application/pdf%'",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0) as usize;

    let total_notes: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM itemNotes inn
             JOIN items i ON inn.itemID = i.itemID
             WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)
             AND inn.parentItemID IS NOT NULL",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0) as usize;

    // Zotero 6+ annotations
    let total_annotations: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM itemAnnotations ia
             JOIN items i ON ia.itemID = i.itemID
             WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0) as usize;

    // Count PDF attachments whose local file is missing (still in cloud).
    // For imported files (linkMode 0 or 1), the file lives in storage/<KEY>/.
    // We check whether that directory exists and contains at least one file.
    let storage_dir = PathBuf::from(&path).join("storage");
    let cloud_attachments: usize = {
        let mut stmt = conn
            .prepare(
                "SELECT i.key, ia.path, ia.linkMode
                 FROM itemAttachments ia
                 JOIN items i ON ia.itemID = i.itemID
                 WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)
                 AND ia.contentType LIKE 'application/pdf%'
                 AND ia.linkMode IN (0, 1)",
            )
            .map_err(|e| format!("Failed to query cloud attachments: {}", e))?;

        let rows: Vec<(String, Option<String>)> = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| format!("{}", e))?
            .filter_map(|r| r.ok())
            .collect();

        let mut missing = 0usize;
        for (key, path_hint) in &rows {
            let att_dir = storage_dir.join(key);
            if !att_dir.exists() {
                missing += 1;
                continue;
            }
            // Directory exists — check if the expected file is present
            let file_found = if let Some(p) = path_hint {
                let filename = p.strip_prefix("storage:").unwrap_or(p);
                att_dir.join(filename).is_file()
            } else {
                false
            };
            if !file_found {
                // Fallback: scan for any non-hidden file
                let has_file = std::fs::read_dir(&att_dir)
                    .ok()
                    .map(|entries| {
                        entries.flatten().any(|e| {
                            let p = e.path();
                            p.is_file()
                                && p.file_name()
                                    .and_then(|n| n.to_str())
                                    .map(|n| !n.starts_with('.'))
                                    .unwrap_or(false)
                        })
                    })
                    .unwrap_or(false);
                if !has_file {
                    missing += 1;
                }
            }
        }
        missing
    };

    Ok(ZoteroScanResult {
        valid: true,
        error: None,
        total_items,
        total_collections,
        total_tags,
        total_attachments,
        total_notes,
        total_annotations,
        cloud_attachments,
    })
}

fn open_zotero_db(path: &Path) -> Result<Connection, String> {
    // Open in read-only mode — we never write to Zotero's database
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Failed to open Zotero database: {}", e))
}

/// A read-only source snapshot prepared before the application DB lock.
pub struct LegacyImport {
    zconn: Connection,
    zotero_dir: PathBuf,
    storage_dir: PathBuf,
    items: Vec<ZoteroItemData>,
    collections: Vec<ZoteroCollectionData>,
    read_issues: Vec<String>,
}
impl LegacyImport {
    pub fn prepare(
        options: &ZoteroImportOptions,
        progress: &impl Fn(&str, usize, usize, &str),
    ) -> Result<Self, String> {
        let zotero_dir = PathBuf::from(&options.zotero_dir);
        let zconn = open_zotero_db(&zotero_dir.join("zotero.sqlite"))?;
        let storage_dir = zotero_dir.join("storage");
        progress("reading", 0, 1, "Reading Zotero database...");
        let mut issues = BTreeMap::new();
        let items = read_zotero_items(&zconn, &mut issues)?;
        let collections = if options.import_collections {
            match read_zotero_collections(&zconn) {
                Ok(rows) => rows,
                Err(error) => {
                    issues.insert(
                        "collections",
                        format!("Zotero collections unavailable: {error}"),
                    );
                    Vec::new()
                }
            }
        } else {
            Vec::new()
        };
        progress("reading", 1, 1, &format!("Found {} items", items.len()));
        Ok(Self {
            zconn,
            zotero_dir,
            storage_dir,
            items,
            collections,
            read_issues: issues.into_values().collect(),
        })
    }
    pub fn apply(
        self,
        conn: &Connection,
        data_dir: &Path,
        options: &ZoteroImportOptions,
        progress: &impl Fn(&str, usize, usize, &str),
    ) -> Result<ZoteroImportResult, String> {
        let mut result = ZoteroImportResult {
            errors: self.read_issues,
            ..Default::default()
        };
        let collection_map = import_collections(conn, &self.collections, progress, &mut result);
        let papers_dir = data_dir.join("library/papers");
        let ctx = LegacyPaperContext {
            conn,
            options,
            zotero_dir: &self.zotero_dir,
            storage_dir: &self.storage_dir,
            papers_dir: &papers_dir,
            collection_map: &collection_map,
        };
        let total = self.items.len();
        let mut imported = HashMap::new();
        for (idx, item) in self.items.iter().enumerate() {
            if idx % 10 == 0 {
                progress(
                    "papers",
                    idx,
                    total,
                    &format!("Importing paper {}/{}...", idx + 1, total),
                );
            }
            if let Some(id) = ctx.import_item(item, &mut result) {
                imported.insert(item.item_id, id);
            }
        }
        progress(
            "papers",
            total,
            total,
            &format!("Imported {} papers", result.papers_imported),
        );
        import_annotations(&self.zconn, conn, options, &imported, progress, &mut result);
        progress("done", 1, 1, "Import complete!");
        tracing::info!(
            papers = result.papers_imported,
            collections = result.collections_imported,
            notes = result.notes_imported,
            attachments = result.attachments_copied,
            missing = result.attachments_missing,
            annotations = result.annotations_imported,
            skipped = result.papers_skipped,
            errors = result.errors.len(),
            "Zotero import complete"
        );
        Ok(result)
    }
}
fn import_collections(
    conn: &Connection,
    zotero_collections: &[ZoteroCollectionData],
    progress: &impl Fn(&str, usize, usize, &str),
    result: &mut ZoteroImportResult,
) -> HashMap<String, String> {
    let mut collection_map: HashMap<String, String> = HashMap::new();

    if !zotero_collections.is_empty() {
        progress(
            "collections",
            0,
            zotero_collections.len(),
            "Importing collections...",
        );

        // Topological sort: create root collections first, then children.
        // We iterate in rounds until all collections are created or no progress is made.
        let mut remaining: Vec<&ZoteroCollectionData> = zotero_collections.iter().collect();
        let mut made_progress = true;

        while !remaining.is_empty() && made_progress {
            made_progress = false;
            let mut still_remaining = Vec::new();

            for zc in remaining {
                let parent_id: Option<&str> = match &zc.parent_key {
                    None => None, // Root collection
                    Some(pk) => {
                        // Parent must already be created
                        match collection_map.get(pk) {
                            Some(id) => Some(id.as_str()),
                            None => {
                                // Parent not created yet — defer to next round
                                still_remaining.push(zc);
                                continue;
                            }
                        }
                    }
                };

                match collections::create_collection(conn, &zc.name, parent_id, None) {
                    Ok(row) => {
                        collection_map.insert(zc.key.clone(), row.id);
                        result.collections_imported += 1;
                        made_progress = true;
                    }
                    Err(e) => {
                        result
                            .errors
                            .push(format!("Collection '{}': {}", zc.name, e));
                        made_progress = true; // Still counts as progress (error handled)
                    }
                }
            }

            remaining = still_remaining;
        }

        // Any remaining collections had unresolvable parent references
        for zc in remaining {
            // Create as root collection as fallback
            match collections::create_collection(conn, &zc.name, None, None) {
                Ok(row) => {
                    collection_map.insert(zc.key.clone(), row.id);
                    result.collections_imported += 1;
                }
                Err(e) => {
                    result
                        .errors
                        .push(format!("Collection '{}': {}", zc.name, e));
                }
            }
        }

        progress(
            "collections",
            zotero_collections.len(),
            zotero_collections.len(),
            &format!("Imported {} collections", result.collections_imported),
        );
    }

    collection_map
}
struct LegacyPaperContext<'a> {
    conn: &'a Connection,
    options: &'a ZoteroImportOptions,
    zotero_dir: &'a Path,
    storage_dir: &'a Path,
    papers_dir: &'a Path,
    collection_map: &'a HashMap<String, String>,
}
impl LegacyPaperContext<'_> {
    fn import_item(
        &self,
        item: &ZoteroItemData,
        result: &mut ZoteroImportResult,
    ) -> Option<String> {
        let Self {
            conn,
            options,
            zotero_dir,
            storage_dir,
            papers_dir,
            collection_map,
        } = self;
        let input = legacy_paper_input(item);
        if let Some(existing) = find_zoro_paper(
            conn,
            input.doi.as_deref(),
            input.arxiv_id.as_deref(),
            input.url.as_deref(),
            None,
        ) {
            result.papers_skipped += 1;
            return Some(existing);
        }
        let row = match papers::insert_paper(conn, &input) {
            Ok(row) => row,
            Err(error) => {
                result
                    .errors
                    .push(format!("Paper '{}': {error}", input.title));
                return None;
            }
        };
        let paper_id = &row.id;
        let authors: Vec<_> = item
            .creators
            .iter()
            .filter(|c| c.creator_type == "author")
            .map(|c| (format_creator_name(c), None, None))
            .collect();
        let _ = papers::set_paper_authors(conn, paper_id, &authors);
        for key in &item.collection_keys {
            if let Some(id) = collection_map.get(key) {
                let _ = collections::add_paper_to_collection(conn, paper_id, id);
            }
        }
        let paper_dir = papers_dir.join(&row.slug);
        // Use the DB's collision-resolved identity, never overwrite an orphaned
        // pre-existing folder or another paper's files.
        let directory_result = std::fs::create_dir_all(papers_dir)
            .and_then(|()| std::fs::create_dir(&paper_dir))
            .and_then(|()| crate::paper_dir::create_paper_dir(papers_dir, &row.slug));
        match directory_result {
            Ok(dir) if options.import_attachments => {
                import_attachments(conn, item, paper_id, &dir, zotero_dir, storage_dir, result)
            }
            Ok(_) => {}
            Err(error) => {
                result.errors.push(format!(
                    "Paper directory for '{}': {error}; existing files retained",
                    input.title
                ));
                if item
                    .attachment_keys
                    .iter()
                    .any(ZoteroAttachmentData::is_pdf)
                {
                    let _ = papers::set_pdf_downloaded(conn, paper_id, false);
                }
            }
        }
        if options.import_notes {
            import_notes(conn, item, paper_id, &input.title, result);
        }
        result.papers_imported += 1;
        Some(row.id)
    }
}

fn legacy_paper_input(item: &ZoteroItemData) -> papers::CreatePaperInput {
    // Check for duplicates by DOI or arXiv ID or URL
    let doi = item.fields.get("DOI").cloned();
    let url = item.fields.get("url").cloned();
    let arxiv_id = extract_arxiv_from_fields(&item.fields);
    let title = item
        .fields
        .get("title")
        .cloned()
        .unwrap_or_else(|| "Untitled".to_string());

    // Build identifier for slug
    let identifier = doi
        .as_deref()
        .or(arxiv_id.as_deref())
        .or(url.as_deref())
        .unwrap_or(&title);
    let published_date = item.fields.get("date").cloned();
    let slug = generate_paper_slug(&title, identifier, published_date.as_deref());

    // Build extra_json with labels (tags) and Zotero metadata
    let mut extra = serde_json::Map::new();
    if !item.tags.is_empty() {
        extra.insert("labels".to_string(), serde_json::json!(item.tags));
    }
    extra.insert(
        "zotero_item_type".to_string(),
        serde_json::json!(item.item_type),
    );
    // Store non-author creators
    let non_authors: Vec<&ZoteroCreatorData> = item
        .creators
        .iter()
        .filter(|c| c.creator_type != "author")
        .collect();
    if !non_authors.is_empty() {
        let creator_vals: Vec<serde_json::Value> = non_authors
            .iter()
            .map(|c| {
                serde_json::json!({
                    "creatorType": c.creator_type,
                    "firstName": c.first_name,
                    "lastName": c.last_name,
                    "name": c.name,
                })
            })
            .collect();
        extra.insert(
            "zotero_creators".to_string(),
            serde_json::json!(creator_vals),
        );
    }

    let extra_json = serde_json::to_string(&serde_json::Value::Object(extra)).ok();

    let entry_type = map_zotero_item_type(&item.item_type);

    papers::CreatePaperInput {
        slug: slug.clone(),
        title: title.clone(),
        short_title: item.fields.get("shortTitle").cloned(),
        abstract_text: item.fields.get("abstractNote").cloned(),
        doi,
        arxiv_id,
        url,
        pdf_url: None,
        html_url: None,
        thumbnail_url: None,
        published_date,
        source: Some("zotero-import".to_string()),
        dir_path: format!("papers/{}", slug),
        extra_json,
        entry_type: Some(entry_type),
        journal: item.fields.get("publicationTitle").cloned(),
        volume: item.fields.get("volume").cloned(),
        issue: item.fields.get("issue").cloned(),
        pages: item.fields.get("pages").cloned(),
        publisher: item.fields.get("publisher").cloned(),
        issn: item.fields.get("ISSN").cloned(),
        isbn: item.fields.get("ISBN").cloned(),
        added_date: item.date_added.clone(),
    }
}

fn import_notes(
    conn: &Connection,
    item: &ZoteroItemData,
    paper_id: &str,
    title: &str,
    result: &mut ZoteroImportResult,
) {
    for html in &item.note_texts {
        let content = strip_html_for_note(html);
        if content.trim().is_empty() {
            continue;
        }
        match notes::insert_note(conn, paper_id, &content) {
            Ok(_) => result.notes_imported += 1,
            Err(error) => result.errors.push(format!("Note for '{title}': {error}")),
        }
    }
}
impl ZoteroAttachmentData {
    fn is_pdf(&self) -> bool {
        self.content_type
            .as_deref()
            .is_some_and(|mime| mime.contains("pdf"))
    }
    fn source(&self, zotero_dir: &Path, storage_dir: &Path) -> Option<PathBuf> {
        match self.link_mode {
            2 => self.path.as_deref().and_then(|p| {
                let absolute = PathBuf::from(p);
                [absolute, zotero_dir.join(p)]
                    .into_iter()
                    .find(|path| path.is_file())
            }),
            0 | 1 => self.stored_source(storage_dir),
            _ => None,
        }
    }
    fn stored_source(&self, storage_dir: &Path) -> Option<PathBuf> {
        let root = storage_dir.canonicalize().ok()?;
        if !crate::zotero_sync::safe_key(&self.key) {
            return None;
        }
        let dir = root.join(&self.key).canonicalize().ok()?;
        if !dir.starts_with(&root) {
            return None;
        }
        let hinted = self.path.as_deref().and_then(|p| {
            let name = p.strip_prefix("storage:").unwrap_or(p);
            let target = dir.join(name).canonicalize().ok()?;
            (target.starts_with(&dir) && target.is_file()).then_some(target)
        });
        hinted.or_else(|| find_attachment_file(&dir))
    }
}

struct AttachmentImport<'a> {
    conn: &'a Connection,
    paper_id: &'a str,
    paper_dir: &'a Path,
    title: &'a str,
    any_pdf: bool,
    main_pdf: bool,
}
impl AttachmentImport<'_> {
    fn import(
        &mut self,
        att: &ZoteroAttachmentData,
        zotero_dir: &Path,
        storage_dir: &Path,
        result: &mut ZoteroImportResult,
    ) {
        if att.link_mode > 2 {
            return;
        }
        let is_pdf = att.is_pdf();
        self.any_pdf |= is_pdf;
        let Some(source) = att.source(zotero_dir, storage_dir) else {
            if is_pdf {
                result.attachments_missing += 1;
            }
            return;
        };
        let primary = is_pdf && !self.main_pdf;
        match self.copy(&source, is_pdf, primary) {
            Ok(()) => {
                result.attachments_copied += 1;
                if primary {
                    self.main_pdf = true;
                }
            }
            Err(error) => result
                .errors
                .push(format!("Copy attachment for '{}': {error}", self.title)),
        }
    }
    fn copy(
        &self,
        source: &Path,
        is_pdf: bool,
        primary: bool,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let name = source
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("Invalid attachment filename")?;
        let dir = if primary {
            self.paper_dir.to_path_buf()
        } else {
            self.paper_dir.join("attachments")
        };
        let preferred = if primary { "paper.pdf" } else { name };
        let hash = crate::file_digest::file_hash(source)?;
        let staged = crate::file_digest::stage_verified_copy(source, &dir, &hash)?;
        let path = if primary {
            let target = dir.join(preferred);
            staged.persist_noclobber(&target).map_err(|e| e.error)?;
            target
        } else {
            persist_unique(staged, &dir, preferred)?
        };
        if !primary {
            let filename = path
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or("Invalid attachment filename")?;
            let file_type = if is_pdf {
                "pdf"
            } else if filename.ends_with(".html") || filename.ends_with(".htm") {
                "html"
            } else {
                "other"
            };
            register_attachment(
                self.conn,
                self.paper_id,
                filename,
                file_type,
                &format!("attachments/{filename}"),
                path.metadata().ok().map(|m| m.len() as i64),
            )?;
        }
        Ok(())
    }
}
fn import_attachments(
    conn: &Connection,
    item: &ZoteroItemData,
    paper_id: &str,
    paper_dir: &Path,
    zotero_dir: &Path,
    storage_dir: &Path,
    result: &mut ZoteroImportResult,
) {
    let title = item
        .fields
        .get("title")
        .map(String::as_str)
        .unwrap_or("Untitled");
    let mut importer = AttachmentImport {
        conn,
        paper_id,
        paper_dir,
        title,
        any_pdf: false,
        main_pdf: false,
    };
    for att in &item.attachment_keys {
        importer.import(att, zotero_dir, storage_dir, result);
    }
    if importer.any_pdf {
        let _ = papers::set_pdf_downloaded(conn, paper_id, importer.main_pdf);
    }
}
fn persist_unique(
    mut staged: tempfile::NamedTempFile,
    dir: &Path,
    name: &str,
) -> std::io::Result<PathBuf> {
    let name_path = Path::new(name);
    let stem = name_path
        .file_stem()
        .and_then(|v| v.to_str())
        .unwrap_or("attachment");
    let ext = name_path
        .extension()
        .and_then(|v| v.to_str())
        .map(|v| format!(".{v}"))
        .unwrap_or_default();
    let mut index = 1_u64;
    loop {
        let path = if index == 1 {
            dir.join(name)
        } else {
            dir.join(format!("{stem}-{index}{ext}"))
        };
        match staged.persist_noclobber(&path) {
            Ok(_) => return Ok(path),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                staged = error.file;
                index += 1;
            }
            Err(error) => return Err(error.error),
        }
    }
}

fn import_annotations(
    zconn: &Connection,
    conn: &Connection,
    options: &ZoteroImportOptions,
    imported: &HashMap<i64, String>,
    progress: &impl Fn(&str, usize, usize, &str),
    result: &mut ZoteroImportResult,
) {
    // ── Phase 4: Import annotations ─────────────────────────────────────
    if options.import_annotations {
        let zotero_annotations = read_zotero_annotations(zconn).unwrap_or_else(|e| {
            result
                .errors
                .push(format!("Zotero annotations unavailable: {e}"));
            Vec::new()
        });

        if !zotero_annotations.is_empty() {
            progress(
                "annotations",
                0,
                zotero_annotations.len(),
                "Importing annotations...",
            );

            // Build a mapping from Zotero parent attachment itemID → Zoro paper ID
            // We need to find which Zoro paper each annotation belongs to
            let ann_parent_map =
                build_annotation_parent_map(zconn, conn, imported).unwrap_or_else(|e| {
                    result
                        .errors
                        .push(format!("Zotero annotation ownership unavailable: {e}"));
                    HashMap::new()
                });

            for (idx, ann) in zotero_annotations.iter().enumerate() {
                if idx % 50 == 0 {
                    progress(
                        "annotations",
                        idx,
                        zotero_annotations.len(),
                        &format!(
                            "Importing annotation {}/{}...",
                            idx + 1,
                            zotero_annotations.len()
                        ),
                    );
                }

                if let Some(paper_id) = ann_parent_map.get(&ann.parent_item_id) {
                    let ann_type = match ann.annotation_type.as_str() {
                        "highlight" => "highlight",
                        "underline" => "underline",
                        "note" => "note",
                        "ink" => "ink",
                        "image" => "area",
                        _ => "highlight",
                    };
                    let color = ann.color.as_deref().unwrap_or("#ffe28f");
                    let page_number = ann
                        .page_label
                        .as_deref()
                        .and_then(|p| p.parse::<i64>().ok())
                        .unwrap_or(1);

                    // Build position_json from Zotero's position data
                    let position_json = build_annotation_position(&ann.position, page_number);

                    match annotations::insert_annotation(
                        conn,
                        paper_id,
                        ann_type,
                        color,
                        ann.comment.as_deref(),
                        ann.text.as_deref(),
                        None,
                        &position_json,
                        page_number,
                        Some("paper.pdf"),
                    ) {
                        Ok(_) => result.annotations_imported += 1,
                        Err(e) => {
                            if result.errors.len() < 50 {
                                result.errors.push(format!("Annotation: {}", e));
                            }
                        }
                    }
                }
            }

            progress(
                "annotations",
                zotero_annotations.len(),
                zotero_annotations.len(),
                &format!("Imported {} annotations", result.annotations_imported),
            );
        }
    }
}
/// Read all top-level items (papers) from Zotero's EAV schema.
fn read_zotero_items(
    conn: &Connection,
    issues: &mut BTreeMap<&'static str, String>,
) -> Result<Vec<ZoteroItemData>, String> {
    // Get all non-deleted, non-attachment, non-note items
    let mut stmt = conn
        .prepare(
            "SELECT i.itemID, it.typeName, i.key, i.dateAdded
             FROM items i
             JOIN itemTypes it ON i.itemTypeID = it.itemTypeID
             WHERE it.typeName NOT IN ('attachment', 'note', 'annotation')
             AND i.itemID NOT IN (SELECT itemID FROM deletedItems)",
        )
        .map_err(|e| format!("Failed to query items: {}", e))?;

    let items: Vec<(i64, String, String, Option<String>)> = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|e| format!("{}", e))?
        .filter_map(|r| r.ok())
        .collect();

    let mut result = Vec::with_capacity(items.len());

    for (item_id, item_type, _key, date_added) in &items {
        // Read EAV fields
        let fields = read_item_fields(conn, *item_id)?;

        // Read creators
        let creators = read_item_creators(conn, *item_id, issues);

        // Read tags
        let tags = read_item_tags(conn, *item_id, issues);

        // Read attachment keys (child attachments)
        let attachment_keys = read_item_attachments(conn, *item_id, issues);

        // Read child notes
        let note_texts = read_item_notes(conn, *item_id, issues);

        // Read collection memberships
        let collection_keys = read_item_collections(conn, *item_id, issues);

        result.push(ZoteroItemData {
            item_id: *item_id,
            item_type: item_type.clone(),
            fields,
            creators,
            tags,
            attachment_keys,
            note_texts,
            collection_keys,
            date_added: date_added.clone(),
        });
    }

    Ok(result)
}

fn read_item_fields(conn: &Connection, item_id: i64) -> Result<HashMap<String, String>, String> {
    let mut stmt=conn.prepare("SELECT f.fieldName,idv.value FROM itemData id JOIN fields f ON id.fieldID=f.fieldID JOIN itemDataValues idv ON id.valueID=idv.valueID WHERE id.itemID=?1").map_err(|e|format!("Zotero item metadata unavailable: {e}"))?;
    let rows = stmt
        .query_map([item_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}
fn optional_rows<T>(
    conn: &Connection,
    item_id: i64,
    kind: &'static str,
    sql: &str,
    mapper: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
    issues: &mut BTreeMap<&'static str, String>,
) -> Vec<T> {
    let record = |issues: &mut BTreeMap<&'static str, String>, error: &dyn std::fmt::Display| {
        issues.entry(kind).or_insert_with(|| {
            let message = format!("Zotero optional {kind} quarantined: {error}");
            tracing::warn!(%message);
            message
        });
    };
    let mut stmt = match conn.prepare(sql) {
        Ok(s) => s,
        Err(error) => {
            record(issues, &error);
            return Vec::new();
        }
    };
    let rows = match stmt.query_map([item_id], mapper) {
        Ok(rows) => rows,
        Err(error) => {
            record(issues, &error);
            return Vec::new();
        }
    };
    rows.filter_map(|r| match r {
        Ok(row) => Some(row),
        Err(error) => {
            record(issues, &error);
            None
        }
    })
    .collect()
}
fn read_item_creators(
    conn: &Connection,
    id: i64,
    issues: &mut BTreeMap<&'static str, String>,
) -> Vec<ZoteroCreatorData> {
    optional_rows(conn,id,"creators","SELECT c.firstName,c.lastName,ct.creatorType FROM itemCreators ic JOIN creators c ON ic.creatorID=c.creatorID JOIN creatorTypes ct ON ic.creatorTypeID=ct.creatorTypeID WHERE ic.itemID=?1 ORDER BY ic.orderIndex",|row|{
        let first:Option<String>=row.get(0)?;let last:Option<String>=row.get(1)?;let name=if first.as_deref().unwrap_or("").is_empty()&&!last.as_deref().unwrap_or("").is_empty(){last.clone()}else{None};Ok(ZoteroCreatorData{first_name:first,last_name:last,name,creator_type:row.get(2)?})
    },issues)
}
fn read_item_tags(
    conn: &Connection,
    id: i64,
    issues: &mut BTreeMap<&'static str, String>,
) -> Vec<String> {
    optional_rows(
        conn,
        id,
        "tags",
        "SELECT t.name FROM itemTags it JOIN tags t ON it.tagID=t.tagID WHERE it.itemID=?1",
        |r| r.get(0),
        issues,
    )
}
fn read_item_attachments(
    conn: &Connection,
    id: i64,
    issues: &mut BTreeMap<&'static str, String>,
) -> Vec<ZoteroAttachmentData> {
    optional_rows(conn,id,"attachments","SELECT i.key,ia.contentType,ia.path,ia.linkMode FROM itemAttachments ia JOIN items i ON ia.itemID=i.itemID WHERE ia.parentItemID=?1 AND i.itemID NOT IN (SELECT itemID FROM deletedItems)",|r|Ok(ZoteroAttachmentData{key:r.get(0)?,content_type:r.get(1)?,path:r.get(2)?,link_mode:r.get(3)?}),issues)
}
fn read_item_notes(
    conn: &Connection,
    id: i64,
    issues: &mut BTreeMap<&'static str, String>,
) -> Vec<String> {
    optional_rows(conn,id,"notes","SELECT inn.note FROM itemNotes inn JOIN items i ON inn.itemID=i.itemID WHERE inn.parentItemID=?1 AND i.itemID NOT IN (SELECT itemID FROM deletedItems)",|r|r.get(0),issues)
}
fn read_item_collections(
    conn: &Connection,
    id: i64,
    issues: &mut BTreeMap<&'static str, String>,
) -> Vec<String> {
    optional_rows(conn,id,"collections","SELECT c.key FROM collectionItems ci JOIN collections c ON ci.collectionID=c.collectionID WHERE ci.itemID=?1",|r|r.get(0),issues)
}

fn read_zotero_collections(conn: &Connection) -> Result<Vec<ZoteroCollectionData>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT c.key, c.collectionName, pc.key
             FROM collections c
             LEFT JOIN collections pc ON c.parentCollectionID = pc.collectionID",
        )
        .map_err(|e| format!("Failed to query collections: {}", e))?;

    let rows: Vec<ZoteroCollectionData> = stmt
        .query_map([], |row| {
            Ok(ZoteroCollectionData {
                key: row.get(0)?,
                name: row.get(1)?,
                parent_key: row.get(2)?,
            })
        })
        .map_err(|e| format!("{}", e))?
        .filter_map(|r| r.ok())
        .collect();

    Ok(rows)
}

fn read_zotero_annotations(conn: &Connection) -> Result<Vec<ZoteroAnnotationData>, String> {
    // Zotero 6+ stores annotations in itemAnnotations table
    let has_table: bool = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='itemAnnotations'",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0)
        > 0;

    if !has_table {
        return Ok(Vec::new());
    }

    let mut stmt = conn
        .prepare(
            "SELECT ia.type, ia.text, ia.comment, ia.color, ia.pageLabel,
                    ia.position, ia.parentItemID
             FROM itemAnnotations ia
             JOIN items i ON ia.itemID = i.itemID
             WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)",
        )
        .map_err(|e| format!("Failed to query annotations: {}", e))?;

    let rows: Vec<ZoteroAnnotationData> = stmt
        .query_map([], |row| {
            Ok(ZoteroAnnotationData {
                annotation_type: row.get::<_, String>(0).unwrap_or_default(),
                text: row.get(1)?,
                comment: row.get(2)?,
                color: row.get(3)?,
                page_label: row.get(4)?,
                position: row.get(5)?,
                parent_item_id: row.get(6)?,
            })
        })
        .map_err(|e| format!("{}", e))?
        .filter_map(|r| r.ok())
        .collect();

    Ok(rows)
}

/// Build a mapping from Zotero attachment itemID to Zoro paper ID.
/// Annotations in Zotero are children of attachments, which are children of items.
fn build_annotation_parent_map(
    zconn: &Connection,
    zoro_conn: &Connection,
    imported: &HashMap<i64, String>,
) -> Result<HashMap<i64, String>, String> {
    let mut map = HashMap::new();

    // For each attachment that has annotations, find its parent item's DOI/title,
    // then look up the corresponding Zoro paper.
    let mut stmt = zconn
        .prepare(
            "SELECT DISTINCT ia.parentItemID, att.parentItemID
             FROM itemAnnotations ia
             JOIN itemAttachments att ON ia.parentItemID = att.itemID
             JOIN items i ON att.parentItemID = i.itemID
             WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)",
        )
        .map_err(|e| format!("{}", e))?;

    let pairs: Vec<(i64, i64)> = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|e| format!("{}", e))?
        .filter_map(|r| r.ok())
        .collect();

    for (att_item_id, parent_item_id) in &pairs {
        if let Some(id) = imported.get(parent_item_id) {
            map.insert(*att_item_id, id.clone());
            continue;
        }
        // Only fall back to source identifiers for pre-existing records.
        let fields = read_item_fields(zconn, *parent_item_id)?;
        let doi = fields.get("DOI");
        let title = fields.get("title");
        let url = fields.get("url");
        let arxiv_id = extract_arxiv_from_fields(&fields);

        // Try to find matching Zoro paper
        if let Some(paper_id) = find_zoro_paper(
            zoro_conn,
            doi.map(|s| s.as_str()),
            arxiv_id.as_deref(),
            url.map(|s| s.as_str()),
            title.map(|s| s.as_str()),
        ) {
            map.insert(*att_item_id, paper_id);
        }
    }

    Ok(map)
}

/// Find a Zoro paper by DOI, arXiv ID, URL, or title match.
fn find_zoro_paper(
    conn: &Connection,
    doi: Option<&str>,
    arxiv_id: Option<&str>,
    url: Option<&str>,
    title: Option<&str>,
) -> Option<String> {
    for (column, value) in [("doi", doi), ("arxiv_id", arxiv_id), ("url", url)] {
        if let Some(value) = value.filter(|s| !s.is_empty()) {
            if let Ok(id) = conn.query_row(
                &format!("SELECT id FROM papers WHERE {column}=?1"),
                [value],
                |r| r.get::<_, String>(0),
            ) {
                return Some(id);
            }
        }
    }
    // Legacy annotation fallback can be used only for an unambiguous title.
    let title = title?;
    let mut stmt = conn
        .prepare("SELECT id FROM papers WHERE title=?1 AND source='zotero-import' LIMIT 2")
        .ok()?;
    let ids = stmt
        .query_map([title], |r| r.get::<_, String>(0))
        .ok()?
        .filter_map(Result::ok)
        .collect::<Vec<_>>();
    (ids.len() == 1).then(|| ids[0].clone())
}

fn extract_arxiv_from_fields(fields: &HashMap<String, String>) -> Option<String> {
    // Check URL for arxiv pattern
    if let Some(url) = fields.get("url") {
        let patterns = ["arxiv.org/abs/", "arxiv.org/pdf/"];
        for pattern in &patterns {
            if let Some(pos) = url.find(pattern) {
                let id_start = pos + pattern.len();
                if let Some(id) = url[id_start..].split(&['?', '#', '/'][..]).next() {
                    if !id.is_empty() {
                        return Some(id.to_string());
                    }
                }
            }
        }
    }
    // Check extra field
    if let Some(extra) = fields.get("extra") {
        for line in extra.lines() {
            let line = line.trim();
            if let Some(id) = line.strip_prefix("arXiv:") {
                return Some(id.trim().to_string());
            }
            if let Some(id) = line.strip_prefix("arxiv:") {
                return Some(id.trim().to_string());
            }
        }
    }
    None
}

fn format_creator_name(creator: &ZoteroCreatorData) -> String {
    if let Some(ref name) = creator.name {
        return name.clone();
    }
    match (&creator.first_name, &creator.last_name) {
        (Some(first), Some(last)) if !first.is_empty() && !last.is_empty() => {
            format!("{} {}", first, last)
        }
        (None, Some(last)) | (Some(_), Some(last)) => last.clone(),
        (Some(first), None) => first.clone(),
        (None, None) => "Unknown".to_string(),
    }
}

fn map_zotero_item_type(zotero_type: &str) -> String {
    match zotero_type {
        "journalArticle" => "article",
        "bookSection" => "incollection",
        "conferencePaper" => "inproceedings",
        "book" => "book",
        "thesis" => "thesis",
        "report" => "techreport",
        "patent" => "patent",
        "webpage" => "webpage",
        "preprint" => "article",
        _ => "article",
    }
    .to_string()
}

/// Find the first file in a Zotero storage/<KEY>/ directory.
fn find_attachment_file(dir: &Path) -> Option<PathBuf> {
    let mut files: Vec<_> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| e.path().canonicalize().ok())
        .filter(|p| {
            p.starts_with(dir)
                && p.is_file()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| !n.starts_with('.'))
        })
        .collect();
    files.sort();
    files.into_iter().next()
}

fn register_attachment(
    conn: &Connection,
    paper_id: &str,
    filename: &str,
    file_type: &str,
    relative_path: &str,
    file_size: Option<i64>,
) -> Result<(), String> {
    zoro_db::queries::attachments::insert_attachment(
        conn,
        paper_id,
        filename,
        file_type,
        None,
        file_size,
        relative_path,
        "zotero-import",
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Build a position_json compatible with Zoro's annotation format from Zotero's position data.
///
/// Zotero stores positions in raw PDF coordinate space (origin at bottom-left,
/// units in PDF points). We set `usePdfCoordinates: true` so that
/// react-pdf-highlighter uses `viewport.convertToViewportRectangle` to convert
/// them into screen coordinates at render time—no manual Y-flip or page-size
/// guessing is needed.
fn build_annotation_position(position: &Option<String>, page_number: i64) -> String {
    if let Some(ref pos_str) = position {
        if let Ok(pos) = serde_json::from_str::<serde_json::Value>(pos_str) {
            // Zotero 6 position format: {"pageIndex":0,"rects":[[x1,y1,x2,y2],...]}
            let page_index = pos["pageIndex"].as_i64().unwrap_or(0);
            let actual_page = if page_number > 0 {
                page_number
            } else {
                page_index + 1
            };

            if let Some(rects) = pos["rects"].as_array() {
                if !rects.is_empty() {
                    let mut min_x1 = f64::MAX;
                    let mut min_y1 = f64::MAX;
                    let mut max_x2 = f64::MIN;
                    let mut max_y2 = f64::MIN;

                    let zoro_rects: Vec<serde_json::Value> = rects
                        .iter()
                        .filter_map(|r| {
                            let arr = r.as_array()?;
                            if arr.len() < 4 {
                                return None;
                            }
                            let x1 = arr[0].as_f64()?;
                            let y1 = arr[1].as_f64()?;
                            let x2 = arr[2].as_f64()?;
                            let y2 = arr[3].as_f64()?;
                            min_x1 = min_x1.min(x1);
                            min_y1 = min_y1.min(y1);
                            max_x2 = max_x2.max(x2);
                            max_y2 = max_y2.max(y2);
                            Some(serde_json::json!({
                                "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                                "width": 1.0, "height": 1.0, "pageNumber": actual_page
                            }))
                        })
                        .collect();

                    return serde_json::json!({
                        "boundingRect": {
                            "x1": min_x1, "y1": min_y1,
                            "x2": max_x2, "y2": max_y2,
                            "width": 1.0, "height": 1.0,
                            "pageNumber": actual_page
                        },
                        "rects": zoro_rects,
                        "pageNumber": actual_page,
                        "usePdfCoordinates": true
                    })
                    .to_string();
                }
            }
        }
    }

    // Fallback: minimal position with standard PDF page size
    serde_json::json!({
        "boundingRect": {
            "x1": 0, "y1": 0, "x2": 100, "y2": 20,
            "width": 612, "height": 792,
            "pageNumber": page_number
        },
        "rects": [],
        "pageNumber": page_number
    })
    .to_string()
}

// Equivalent to <[^>]+>, without importing a second regex dependency into storage.
fn strip_remaining_tags(mut html: &str) -> String {
    let mut out = String::new();
    while let Some((before, after)) = html.split_once('<') {
        out.push_str(before);
        match after.split_once('>') {
            Some(("", rest)) => {
                out.push_str("<>");
                html = rest;
            }
            Some((_, rest)) => html = rest,
            None => {
                out.push('<');
                out.push_str(after);
                return out;
            }
        }
    }
    out.push_str(html);
    out
}

/// Strip HTML tags from Zotero note content, producing plain text / basic markdown.
fn strip_html_for_note(html: &str) -> String {
    // Remove the Zotero-specific wrapper div
    let content = html
        .replace("<div class=\"zotero-note znv1\">", "")
        .replace("</div>", "\n");

    // Basic HTML → Markdown conversions
    let content = content
        .replace("<p>", "")
        .replace("</p>", "\n\n")
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("<strong>", "**")
        .replace("</strong>", "**")
        .replace("<b>", "**")
        .replace("</b>", "**")
        .replace("<em>", "*")
        .replace("</em>", "*")
        .replace("<i>", "*")
        .replace("</i>", "*")
        .replace("<h1>", "# ")
        .replace("</h1>", "\n")
        .replace("<h2>", "## ")
        .replace("</h2>", "\n")
        .replace("<h3>", "### ")
        .replace("</h3>", "\n")
        .replace("<li>", "- ")
        .replace("</li>", "\n")
        .replace("<ul>", "")
        .replace("</ul>", "\n")
        .replace("<ol>", "")
        .replace("</ol>", "\n")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&nbsp;", " ");

    // Strip remaining HTML tags
    let content = strip_remaining_tags(&content);

    // Clean up excessive whitespace
    let lines: Vec<&str> = content.lines().collect();
    let mut cleaned = String::new();
    let mut prev_empty = false;
    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if !prev_empty {
                cleaned.push('\n');
                prev_empty = true;
            }
        } else {
            cleaned.push_str(trimmed);
            cleaned.push('\n');
            prev_empty = false;
        }
    }

    cleaned.trim().to_string()
}

#[cfg(test)]
mod legacy_tests {
    use super::*;
    #[test]
    fn two_unidentified_same_title_papers_use_distinct_persisted_attachment_directories() {
        let root = tempfile::tempdir().unwrap();
        let db = zoro_db::Database::open_in_memory().unwrap();
        let papers_dir = root.path().join("library/papers");
        std::fs::create_dir_all(&papers_dir).unwrap();
        let storage_dir = root.path().join("storage");
        let mut result = ZoteroImportResult::default();
        let opts = ZoteroImportOptions {
            zotero_dir: root.path().to_string_lossy().into_owned(),
            import_collections: false,
            import_notes: false,
            import_attachments: true,
            import_annotations: false,
        };
        let map = HashMap::new();
        let ctx = LegacyPaperContext {
            conn: &db.conn,
            options: &opts,
            zotero_dir: root.path(),
            storage_dir: &storage_dir,
            papers_dir: &papers_dir,
            collection_map: &map,
        };
        let mut ids = Vec::new();
        for (id, key, bytes) in [
            (1, "first", b"first file".as_slice()),
            (2, "second", b"second file".as_slice()),
        ] {
            let dir = storage_dir.join(key);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("paper.pdf"), bytes).unwrap();
            let item = ZoteroItemData {
                item_id: id,
                item_type: "journalArticle".into(),
                fields: HashMap::from([
                    ("title".into(), "Same title".into()),
                    ("date".into(), "2026".into()),
                ]),
                creators: Vec::new(),
                tags: Vec::new(),
                attachment_keys: vec![ZoteroAttachmentData {
                    key: key.into(),
                    content_type: Some("application/pdf".into()),
                    path: Some("storage:paper.pdf".into()),
                    link_mode: 0,
                }],
                note_texts: Vec::new(),
                collection_keys: Vec::new(),
                date_added: None,
            };
            ids.push(ctx.import_item(&item, &mut result).unwrap());
        }
        let a = papers::get_paper(&db.conn, &ids[0]).unwrap();
        let b = papers::get_paper(&db.conn, &ids[1]).unwrap();
        assert_ne!(a.dir_path, b.dir_path);
        assert_eq!(
            std::fs::read(
                root.path()
                    .join("library")
                    .join(&a.dir_path)
                    .join("paper.pdf")
            )
            .unwrap(),
            b"first file"
        );
        assert_eq!(
            std::fs::read(
                root.path()
                    .join("library")
                    .join(&b.dir_path)
                    .join("paper.pdf")
            )
            .unwrap(),
            b"second file"
        );
        assert_eq!(result.attachments_copied, 2);
    }
    #[test]
    fn sparse_optional_source_schema_preserves_identified_paper() {
        let source = Connection::open_in_memory().unwrap();
        source.execute_batch("CREATE TABLE items(itemID INTEGER,itemTypeID INTEGER,key TEXT,dateAdded TEXT);CREATE TABLE itemTypes(itemTypeID INTEGER,typeName TEXT);CREATE TABLE deletedItems(itemID INTEGER);CREATE TABLE fields(fieldID INTEGER,fieldName TEXT);CREATE TABLE itemDataValues(valueID INTEGER,value TEXT);CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);INSERT INTO items VALUES(1,1,'key','2026-01-01');INSERT INTO itemTypes VALUES(1,'journalArticle');INSERT INTO fields VALUES(1,'title');INSERT INTO itemDataValues VALUES(1,'Valid paper');INSERT INTO itemData VALUES(1,1,1);").unwrap();
        let mut issues = BTreeMap::new();
        let items = read_zotero_items(&source, &mut issues).unwrap();
        assert!(issues.contains_key("creators"));
        assert_eq!(items.len(), 1);
        assert_eq!(
            items[0].fields.get("title").map(String::as_str),
            Some("Valid paper")
        );
        assert!(items[0].creators.is_empty());
        assert!(items[0].attachment_keys.is_empty());
    }
    #[test]
    fn missing_initial_pdf_and_same_named_additional_files_keep_successful_content() {
        let root = tempfile::tempdir().unwrap();
        let db = zoro_db::Database::open_in_memory().unwrap();
        let papers_dir = root.path().join("library/papers");
        std::fs::create_dir_all(&papers_dir).unwrap();
        let storage_dir = root.path().join("storage");
        let mut result = ZoteroImportResult::default();
        let opts = ZoteroImportOptions {
            zotero_dir: root.path().to_string_lossy().into_owned(),
            import_collections: false,
            import_notes: false,
            import_attachments: true,
            import_annotations: false,
        };
        let map = HashMap::new();
        let ctx = LegacyPaperContext {
            conn: &db.conn,
            options: &opts,
            zotero_dir: root.path(),
            storage_dir: &storage_dir,
            papers_dir: &papers_dir,
            collection_map: &map,
        };
        let mut attachments = Vec::new();
        for (key, bytes) in [
            ("missing", None),
            ("primary", Some(b"primary file".as_slice())),
            ("secondary", Some(b"secondary file".as_slice())),
            ("third", Some(b"third file".as_slice())),
        ] {
            if let Some(bytes) = bytes {
                let dir = storage_dir.join(key);
                std::fs::create_dir_all(&dir).unwrap();
                std::fs::write(dir.join("shared.pdf"), bytes).unwrap();
            }
            attachments.push(ZoteroAttachmentData {
                key: key.into(),
                content_type: Some("application/pdf".into()),
                path: Some("storage:shared.pdf".into()),
                link_mode: 0,
            });
        }
        let item = ZoteroItemData {
            item_id: 1,
            item_type: "journalArticle".into(),
            fields: HashMap::from([
                ("title".into(), "Attachment recovery".into()),
                ("date".into(), "2026".into()),
            ]),
            creators: Vec::new(),
            tags: Vec::new(),
            attachment_keys: attachments,
            note_texts: Vec::new(),
            collection_keys: Vec::new(),
            date_added: None,
        };
        let id = ctx.import_item(&item, &mut result).unwrap();
        let row = papers::get_paper(&db.conn, &id).unwrap();
        let dir = root.path().join("library").join(row.dir_path);
        assert_eq!(
            std::fs::read(dir.join("paper.pdf")).unwrap(),
            b"primary file"
        );
        assert!(
            row.pdf_downloaded,
            "a later successful PDF must restore the local-availability flag"
        );
        let attachments =
            zoro_db::queries::attachments::get_paper_attachments(&db.conn, &id).unwrap();
        assert_eq!(attachments.len(), 2);
        assert_ne!(attachments[0].relative_path, attachments[1].relative_path);
        let mut stored: Vec<_> = attachments
            .iter()
            .map(|a| std::fs::read(dir.join(&a.relative_path)).unwrap())
            .collect();
        stored.sort();
        assert_eq!(stored, [b"secondary file".to_vec(), b"third file".to_vec()]);
        assert_eq!(result.attachments_copied, 3);
    }
    #[test]
    fn historical_import_real_source_snapshot_progress_and_annotation_ownership() {
        use std::cell::RefCell;
        let root = tempfile::tempdir().unwrap();
        let zotero = root.path().join("zotero");
        let data = root.path().join("zoro");
        std::fs::create_dir_all(zotero.join("storage/KEYA")).unwrap();
        std::fs::create_dir_all(zotero.join("storage/KEYB")).unwrap();
        std::fs::write(zotero.join("storage/KEYA/a.pdf"), b"first source").unwrap();
        std::fs::write(zotero.join("storage/KEYB/b.pdf"), b"second source").unwrap();
        let path = zotero.join("zotero.sqlite");
        let source = Connection::open(&path).unwrap();
        source.execute_batch(r#"
          CREATE TABLE items(itemID INTEGER,itemTypeID INTEGER,key TEXT,dateAdded TEXT);CREATE TABLE itemTypes(itemTypeID INTEGER,typeName TEXT);CREATE TABLE deletedItems(itemID INTEGER);CREATE TABLE deletedCollections(collectionID INTEGER);CREATE TABLE fields(fieldID INTEGER,fieldName TEXT);CREATE TABLE itemDataValues(valueID INTEGER,value TEXT);CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);
          CREATE TABLE itemCreators(itemID INTEGER,creatorID INTEGER,creatorTypeID INTEGER,orderIndex INTEGER);CREATE TABLE creators(creatorID INTEGER,firstName TEXT,lastName TEXT);CREATE TABLE creatorTypes(creatorTypeID INTEGER,creatorType TEXT);CREATE TABLE tags(tagID INTEGER,name TEXT);CREATE TABLE itemTags(itemID INTEGER,tagID INTEGER);
          CREATE TABLE itemAttachments(itemID INTEGER,parentItemID INTEGER,contentType TEXT,path TEXT,linkMode INTEGER);CREATE TABLE itemNotes(itemID INTEGER,parentItemID INTEGER,note TEXT);CREATE TABLE collections(collectionID INTEGER,key TEXT,collectionName TEXT,parentCollectionID INTEGER);CREATE TABLE collectionItems(collectionID INTEGER,itemID INTEGER);
          CREATE TABLE itemAnnotations(itemID INTEGER,parentItemID INTEGER,type TEXT,text TEXT,comment TEXT,color TEXT,pageLabel TEXT,position TEXT);
          INSERT INTO itemTypes VALUES(1,'journalArticle'),(2,'attachment'),(3,'annotation'),(4,'note');
          INSERT INTO items VALUES(1,1,'ITEMA','2026-01-01'),(2,1,'ITEMB','2026-01-01'),(11,2,'KEYA','2026-01-01'),(12,2,'KEYB','2026-01-01'),(21,3,'ANNA','2026-01-01'),(22,3,'ANNB','2026-01-01'),(31,4,'NOTEA','2026-01-01'),(32,4,'NOTEB','2026-01-01');
          INSERT INTO fields VALUES(1,'title'),(2,'date');INSERT INTO itemDataValues VALUES(1,'Identical title'),(2,'2026');INSERT INTO itemData VALUES(1,1,1),(2,1,1),(1,2,2),(2,2,2);
          INSERT INTO itemAttachments VALUES(11,1,'application/pdf','storage:a.pdf',0),(12,2,'application/pdf','storage:b.pdf',0);
          INSERT INTO collections VALUES(2,'CHILD','Child',1),(1,'ROOT','Root',NULL);INSERT INTO collectionItems VALUES(1,1),(2,2);
          INSERT INTO itemNotes VALUES(31,1,'<p>first <b>note</b></p>'),(32,2,'<p>second note</p>');
          INSERT INTO itemAnnotations VALUES(21,11,'highlight','first highlight',NULL,'#ffe28f','2',NULL),(22,12,'highlight','second highlight',NULL,'#ffe28f','3',NULL);
        "#).unwrap();
        drop(source);
        let original = std::fs::read(&path).unwrap();
        let scan = scan_library(zotero.to_string_lossy().into_owned()).unwrap();
        assert_eq!(scan.total_items, 2);
        assert_eq!(scan.total_attachments, 2);
        assert_eq!(scan.cloud_attachments, 0);
        assert_eq!(scan.total_annotations, 2);
        let options = ZoteroImportOptions {
            zotero_dir: zotero.to_string_lossy().into_owned(),
            import_collections: true,
            import_notes: true,
            import_attachments: true,
            import_annotations: true,
        };
        let events = RefCell::new(Vec::new());
        let progress = |phase: &str, current: usize, total: usize, message: &str| {
            events
                .borrow_mut()
                .push((phase.to_owned(), current, total, message.to_owned()))
        };
        let plan = LegacyImport::prepare(&options, &progress).unwrap();
        let db = zoro_db::Database::open_in_memory().unwrap();
        let result = plan.apply(&db.conn, &data, &options, &progress).unwrap();
        assert!(result.errors.is_empty(), "{:?}", result.errors);
        assert_eq!(
            (
                result.papers_imported,
                result.collections_imported,
                result.notes_imported,
                result.attachments_copied,
                result.annotations_imported
            ),
            (2, 2, 2, 2, 2)
        );
        let mut stmt = db
            .conn
            .prepare("SELECT id,dir_path FROM papers ORDER BY slug")
            .unwrap();
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(rows.len(), 2);
        for (id, dir) in rows {
            let content = std::fs::read(data.join("library").join(dir).join("paper.pdf")).unwrap();
            let annotations = annotations::list_all_annotations(&db.conn, &id).unwrap();
            assert_eq!(annotations.len(), 1);
            if content == b"first source" {
                assert_eq!(
                    annotations[0].selected_text.as_deref(),
                    Some("first highlight")
                );
                assert_eq!(annotations[0].page_number, 2);
            } else {
                assert_eq!(content, b"second source");
                assert_eq!(
                    annotations[0].selected_text.as_deref(),
                    Some("second highlight")
                );
                assert_eq!(annotations[0].page_number, 3);
            }
        }
        assert_eq!(events.borrow().first().unwrap().0, "reading");
        assert_eq!(events.borrow().last().unwrap().0, "done");
        assert_eq!(std::fs::read(path).unwrap(), original);
    }
}
