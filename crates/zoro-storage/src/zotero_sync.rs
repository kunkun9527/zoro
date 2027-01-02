// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};
use zoro_db::{
    queries::{attachments, papers, zotero_sync as links},
    Database,
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub id: i64,
    pub identity: String,
    pub name: String,
    pub collections: Vec<Collection>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Collection {
    pub key: String,
    pub name: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncOptions {
    pub zotero_dir: String,
    pub library_id: i64,
    pub collection_key: Option<String>,
    #[serde(default)]
    pub include_linked: bool,
    pub linked_base_dir: Option<String>,
    pub bib_file: Option<String>,
}
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct SyncResult {
    pub created: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub attachments_copied: usize,
    pub attachments_unchanged: usize,
    pub skipped: usize,
    pub doi_candidates: usize,
    pub errors: Vec<String>,
}
fn open_source(dir: &Path) -> Result<Connection> {
    let conn =
        Connection::open_with_flags(dir.join("zotero.sqlite"), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.execute_batch("PRAGMA query_only=ON;")?;
    Ok(conn)
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub use super::file_digest::file_hash;
fn identity(conn: &Connection, dir: &Path, id: i64) -> String {
    if let Ok(group) = conn.query_row("SELECT groupID FROM groups WHERE libraryID=?1", [id], |r| {
        r.get::<_, i64>(0)
    }) {
        return format!("group:{group}");
    }
    // Account identity survives data-directory relocation. The library number
    // is also included, so two independent libraries never alias same key.
    let account=conn.query_row("SELECT CAST(value AS TEXT) FROM settings WHERE setting='account' AND key IN ('localUserKey','userID') AND CAST(value AS TEXT) NOT IN ('','0') ORDER BY CASE key WHEN 'userID' THEN 0 ELSE 1 END LIMIT 1",[],|r|r.get::<_,String>(0)).ok();
    match account {
        Some(a) => format!("account:{}:{id}", digest(a.as_bytes())),
        None => format!("local:{}:{id}", digest(dir.to_string_lossy().as_bytes())),
    }
}
pub fn scan(dir: &Path) -> Result<Vec<Library>> {
    let dir = dir.canonicalize()?;
    let conn = open_source(&dir)?;
    let mut stmt = conn.prepare("SELECT libraryID FROM libraries ORDER BY libraryID")?;
    let libs = stmt
        .query_map([], |r| r.get::<_, i64>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    libs.into_iter().map(|id|{
        let mut q=conn.prepare("SELECT key,collectionName FROM collections WHERE libraryID=?1 ORDER BY collectionName,key")?;
        let collections=q.query_map([id],|r|Ok(Collection{key:r.get(0)?,name:r.get(1)?}))?.collect::<std::result::Result<Vec<_>,_>>()?;
        let name=conn.query_row("SELECT name FROM groups WHERE libraryID=?1",[id],|r|r.get::<_,String>(0)).unwrap_or_else(|_|format!("Local library {id}"));
        Ok(Library{id,identity:identity(&conn,&dir,id),name,collections})
    }).collect()
}
#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Metadata {
    title: String,
    abstract_text: Option<String>,
    doi: Option<String>,
    url: Option<String>,
    date: Option<String>,
    journal: Option<String>,
    authors: Vec<String>,
}
fn fields(conn: &Connection, id: i64) -> Result<BTreeMap<String, String>> {
    let mut stmt=conn.prepare("SELECT f.fieldName,v.value FROM itemData d JOIN fields f ON f.fieldID=d.fieldID JOIN itemDataValues v ON v.valueID=d.valueID WHERE d.itemID=?1")?;
    let rows = stmt
        .query_map([id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<std::result::Result<BTreeMap<_, _>, _>>()?;
    Ok(rows)
}
fn metadata(conn: &Connection, id: i64, fields: &BTreeMap<String, String>) -> Result<Metadata> {
    let mut stmt=conn.prepare("SELECT COALESCE(c.firstName,''),COALESCE(c.lastName,'') FROM itemCreators ic JOIN creators c ON c.creatorID=ic.creatorID WHERE ic.itemID=?1 ORDER BY ic.orderIndex")?;
    let authors = stmt
        .query_map([id], |r| {
            Ok(
                format!("{} {}", r.get::<_, String>(0)?, r.get::<_, String>(1)?)
                    .trim()
                    .to_owned(),
            )
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let mut seen = HashSet::new();
    let authors = authors
        .into_iter()
        .filter(|a| !a.is_empty() && seen.insert(a.clone()))
        .collect();
    Ok(Metadata {
        title: fields
            .get("title")
            .cloned()
            .unwrap_or_else(|| "Untitled".into()),
        abstract_text: fields.get("abstractNote").cloned(),
        doi: fields.get("DOI").cloned(),
        url: fields.get("url").cloned(),
        date: fields.get("date").cloned(),
        journal: fields.get("publicationTitle").cloned(),
        authors,
    })
}
fn local_metadata(conn: &Connection, row: &papers::PaperRow) -> Result<Metadata> {
    Ok(Metadata {
        title: row.title.clone(),
        abstract_text: row.abstract_text.clone(),
        doi: row.doi.clone(),
        url: row.url.clone(),
        date: row.published_date.clone(),
        journal: row.journal.clone(),
        authors: papers::get_paper_authors(conn, &row.id)?
            .into_iter()
            .map(|a| a.0)
            .collect(),
    })
}
fn write_authors(conn: &Connection, id: &str, authors: &[String]) -> Result<()> {
    papers::set_paper_authors(
        conn,
        id,
        &authors
            .iter()
            .map(|a| (a.clone(), None, None))
            .collect::<Vec<_>>(),
    )?;
    Ok(())
}
fn bib_candidates(dir: &Path, options: &SyncOptions) -> HashMap<String, Vec<String>> {
    let files = if let Some(file) = &options.bib_file {
        vec![PathBuf::from(file)]
    } else {
        fs::read_dir(dir)
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("bib")) && p.is_file())
            .collect()
    };
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    for file in files {
        if let Ok(data) = fs::read_to_string(file) {
            if let Ok(papers) = zoro_core::bibtex::parse_bibtex(&data) {
                for paper in papers {
                    if let (Some(doi), Some(cite)) = (
                        paper.doi,
                        paper.extra.get("cite_key").and_then(|v| v.as_str()),
                    ) {
                        let keys = map.entry(doi.trim().to_ascii_lowercase()).or_default();
                        if !keys.iter().any(|v| v == cite) {
                            keys.push(cite.to_owned());
                        }
                    }
                }
            }
        }
    }
    map
}
fn citekey(
    fields: &BTreeMap<String, String>,
    bib: &HashMap<String, Vec<String>>,
) -> Option<String> {
    fields
        .get("citationKey")
        .filter(|s| !s.trim().is_empty())
        .cloned()
        .or_else(|| {
            fields
                .get("extra")
                .and_then(|s| {
                    s.lines().find_map(|l| {
                        l.split_once(':')
                            .filter(|(k, _)| k.trim().eq_ignore_ascii_case("citation key"))
                            .map(|(_, v)| v.trim().to_owned())
                    })
                })
                .filter(|s| !s.is_empty())
        })
        .or_else(|| {
            fields
                .get("DOI")
                .and_then(|doi| bib.get(&doi.trim().to_ascii_lowercase()))
                .filter(|keys| keys.len() == 1)
                .map(|keys| keys[0].clone())
        })
}
fn safe_key(key: &str) -> bool {
    !key.is_empty()
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}
fn relative_safe(p: &Path) -> bool {
    p.components().all(|c| matches!(c, Component::Normal(_)))
}
fn resolve_attachment(
    dir: &Path,
    key: &str,
    path: &str,
    mode: i64,
    options: &SyncOptions,
) -> Result<PathBuf> {
    if !safe_key(key) {
        return Err("Invalid Zotero attachment key".into());
    }
    match mode {
        0 | 1 => {
            let rel = Path::new(
                path.strip_prefix("storage:")
                    .ok_or("Unknown stored path format")?,
            );
            if !relative_safe(rel) {
                return Err("Stored attachment path escapes its directory".into());
            }
            let root = dir.join("storage").canonicalize()?;
            let folder = root.join(key).canonicalize()?;
            let file = folder.join(rel).canonicalize()?;
            if !folder.starts_with(&root) || !file.starts_with(&folder) || !file.is_file() {
                return Err("Stored attachment is missing or outside storage".into());
            }
            Ok(file)
        }
        2 if options.include_linked => {
            let path = if let Some(rel) = path.strip_prefix("attachments:") {
                let base = PathBuf::from(
                    options
                        .linked_base_dir
                        .as_ref()
                        .ok_or("Linked attachment base directory is required")?,
                )
                .canonicalize()?;
                let rel = Path::new(rel);
                if !relative_safe(rel) {
                    return Err("Linked relative path escapes base".into());
                }
                let path = base.join(rel).canonicalize()?;
                if !path.starts_with(&base) {
                    return Err("Linked attachment escapes selected base".into());
                }
                path
            } else {
                let original = PathBuf::from(path);
                if original.is_absolute() {
                    original.canonicalize()?
                } else {
                    let base =
                        PathBuf::from(options.linked_base_dir.as_ref().ok_or(
                            "Relative linked attachment requires an explicit base directory",
                        )?)
                        .canonicalize()?;
                    if !relative_safe(&original) {
                        return Err("Linked relative path escapes base".into());
                    }
                    let resolved = base.join(original).canonicalize()?;
                    if !resolved.starts_with(&base) {
                        return Err("Linked attachment escapes selected base".into());
                    }
                    resolved
                }
            };
            if !path.is_file() {
                return Err("Linked attachment is unavailable".into());
            }
            Ok(path)
        }
        _ => Err("Linked attachment not enabled or remote URL has no local file".into()),
    }
}
fn copy_checked(source: &Path, dir: &Path, key: &str, hash: &str, ext: &str) -> Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let mut file = fs::File::open(source)?;
    let mut temp = tempfile::Builder::new()
        .prefix(".zoro-zotero-")
        .tempfile_in(dir)?;
    let mut actual = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        actual.update(&buf[..n]);
        temp.write_all(&buf[..n])?;
    }
    if format!("{:x}", actual.finalize()) != hash {
        return Err("Zotero attachment changed during copy; retry synchronization".into());
    }
    temp.as_file_mut().sync_all()?;
    let primary = dir.join(format!("zotero-{key}-{}.{}", &hash[..20], ext));
    let target = if primary.exists() {
        if !fs::symlink_metadata(&primary)?.file_type().is_symlink() && file_hash(&primary)? == hash
        {
            return Ok(primary);
        }
        dir.join(format!("zotero-{key}-{hash}.{ext}"))
    } else {
        primary
    };
    if target.exists() {
        if !fs::symlink_metadata(&target)?.file_type().is_symlink() && file_hash(&target)? == hash {
            return Ok(target);
        }
        return Err("Cached path contains different content; original retained".into());
    }
    temp.persist_noclobber(&target).map_err(|e| e.error)?;
    Ok(target)
}
#[allow(clippy::too_many_arguments)]
fn sync_attachment(
    db: &Database,
    data: &Path,
    root: &Path,
    options: &SyncOptions,
    library: &str,
    item: &str,
    row: &papers::PaperRow,
    att: (&str, i64, &str, &str, i64),
    out: &mut SyncResult,
) -> Result<()> {
    let (key, version, mime, path, mode) = att;
    let ext = match mime {
        "application/pdf" => "pdf",
        "text/html" => "html",
        _ => return Err("Attachment is not a local PDF or HTML snapshot".into()),
    };
    let source = resolve_attachment(root, key, path, mode, options)?;
    let hash = file_hash(&source)?;
    let library_root = data.join("library").canonicalize()?;
    let paper_dir = library_root.join(&row.dir_path).canonicalize()?;
    if !paper_dir.starts_with(&library_root) {
        return Err("Mapped paper directory is outside library".into());
    }
    let attachment_dir = paper_dir.join("attachments");
    fs::create_dir_all(&attachment_dir)?;
    let attachment_dir = attachment_dir.canonicalize()?;
    if !attachment_dir.starts_with(&paper_dir) {
        return Err("Attachment directory is outside mapped paper".into());
    }
    let prior = links::get(&db.conn, library, item, key)?;
    let local = attachments::get_paper_attachments(&db.conn, &row.id)?;
    if let Some(old) = &prior {
        if old.source_hash == hash
            && old
                .attachment_id
                .as_ref()
                .and_then(|id| local.iter().find(|a| &a.id == id))
                .is_some_and(|a| {
                    file_hash(&paper_dir.join(&a.relative_path)).is_ok_and(|h| h == hash)
                })
        {
            if old.last_synced_version != version {
                let mut update = old.clone();
                update.last_synced_version = version;
                links::put(&db.conn, &update)?;
            }
            out.attachments_unchanged += 1;
            return Ok(());
        }
    }
    let target = copy_checked(&source, &attachment_dir, key, &hash, ext)?;
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid attachment filename")?;
    let relative = format!("attachments/{name}");
    let tx = db.conn.unchecked_transaction()?;
    let attachment_id = if let Some(existing) = local.iter().find(|a| a.relative_path == relative) {
        existing.id.clone()
    } else {
        attachments::insert_attachment(
            &tx,
            &row.id,
            name,
            ext,
            Some(mime),
            Some(i64::try_from(fs::metadata(&target)?.len())?),
            &relative,
            "zotero-sync",
        )?
        .id
    };
    links::put(
        &tx,
        &links::Link {
            library_id: library.into(),
            item_key: item.into(),
            attachment_key: key.into(),
            paper_id: row.id.clone(),
            attachment_id: Some(attachment_id),
            source_hash: hash,
            last_synced_version: version,
            citekey: None,
        },
    )?;
    tx.commit()?;
    out.attachments_copied += 1;
    Ok(())
}

struct SelectedItem {
    id: i64,
    key: String,
    version: i64,
    item_type: String,
}

fn selected_items(read: &Connection, options: &SyncOptions) -> Result<Vec<SelectedItem>> {
    let mut stmt=read.prepare("WITH RECURSIVE selected(collectionID) AS (
        SELECT collectionID FROM collections WHERE libraryID=?1 AND key=?2
        UNION SELECT c.collectionID FROM collections c JOIN selected s ON c.parentCollectionID=s.collectionID WHERE c.libraryID=?1
        ) SELECT i.itemID,i.key,COALESCE(i.version,0),t.typeName FROM items i JOIN itemTypes t ON t.itemTypeID=i.itemTypeID
        WHERE i.libraryID=?1 AND t.typeName NOT IN ('attachment','note','annotation') AND NOT EXISTS(SELECT 1 FROM deletedItems d WHERE d.itemID=i.itemID)
        AND (?2 IS NULL OR EXISTS(SELECT 1 FROM collectionItems ci JOIN selected s ON ci.collectionID=s.collectionID WHERE ci.itemID=i.itemID)) ORDER BY i.itemID")?;
    if let Some(key) = &options.collection_key {
        let exists: bool = read.query_row(
            "SELECT EXISTS(SELECT 1 FROM collections WHERE libraryID=?1 AND key=?2)",
            params![options.library_id, key],
            |r| r.get(0),
        )?;
        if !exists {
            return Err("Collection does not exist in the selected library".into());
        }
    }
    let items = stmt
        .query_map(params![options.library_id, options.collection_key], |r| {
            Ok(SelectedItem {
                id: r.get(0)?,
                key: r.get(1)?,
                version: r.get(2)?,
                item_type: r.get(3)?,
            })
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    Ok(items)
}

struct SyncScope<'a> {
    db: &'a Database,
    data: &'a Path,
    root: &'a Path,
    options: &'a SyncOptions,
    library: &'a str,
    read: &'a Connection,
    bib: &'a HashMap<String, Vec<String>>,
}
impl SyncScope<'_> {
    fn sync_item(&self, item: &SelectedItem, out: &mut SyncResult) -> Result<()> {
        let prev = (out.created, out.updated, out.attachments_copied);
        let row = self.sync_metadata(item, out)?;
        self.sync_item_attachments(item, &row, out)?;
        if prev != (out.created, out.updated, out.attachments_copied)
            || !self
                .data
                .join("library")
                .join(&row.dir_path)
                .join("metadata.json")
                .exists()
        {
            super::sync::sync_paper_metadata(self.db, self.data, &row.id);
        }
        Ok(())
    }
    fn sync_metadata(&self, item: &SelectedItem, out: &mut SyncResult) -> Result<papers::PaperRow> {
        let key = item.key.as_str();
        let version = item.version;
        if !safe_key(key) {
            return Err("Invalid Zotero item key".into());
        }
        let fields = fields(self.read, item.id)?;
        let m = metadata(self.read, item.id, &fields)?;
        let hash = digest(&serde_json::to_vec(&m)?);
        let cite = citekey(&fields, self.bib);
        let previous = links::get(&self.db.conn, self.library, key, "")?;
        let tx = self.db.conn.unchecked_transaction()?;
        let row = if let Some(previous) = previous.as_ref() {
            let local = papers::get_paper(&tx, &previous.paper_id)?;
            if previous.source_hash == hash {
                out.unchanged += 1;
            } else if digest(&serde_json::to_vec(&local_metadata(&tx, &local)?)?)
                == previous.source_hash
            {
                tx.execute("UPDATE papers SET title=?1,abstract_text=?2,doi=?3,url=?4,published_date=?5,journal=?6,modified_date=datetime('now') WHERE id=?7",params![m.title,m.abstract_text,m.doi,m.url,m.date,m.journal,local.id])?;
                write_authors(&tx, &local.id, &m.authors)?;
                out.updated += 1;
            } else {
                out.skipped += 1;
                out.errors.push(format!(
                    "{key}: Zotero metadata changed after a local edit; retained local metadata"
                ));
                // Still synchronize attachments using the existing identity.
            }
            papers::get_paper(&tx, &local.id)?
        } else {
            self.create_paper(&tx, item, &m, &fields, out)?
        };
        // Advance metadata version only if the local metadata equals the
        // new source; a conflict keeps the last successful source hash.
        let committed = digest(&serde_json::to_vec(&local_metadata(&tx, &row)?)?) == hash;
        let (stored_hash, stored_version) = if committed {
            (hash, version)
        } else {
            previous
                .as_ref()
                .map(|l| (l.source_hash.clone(), l.last_synced_version))
                .unwrap_or((hash, version))
        };
        links::put(
            &tx,
            &links::Link {
                library_id: self.library.to_string(),
                item_key: key.to_owned(),
                attachment_key: String::new(),
                paper_id: row.id.clone(),
                attachment_id: None,
                source_hash: stored_hash,
                last_synced_version: stored_version,
                citekey: cite,
            },
        )?;
        tx.commit()?;
        Ok(row)
    }
    fn create_paper(
        &self,
        tx: &Connection,
        item: &SelectedItem,
        m: &Metadata,
        fields: &BTreeMap<String, String>,
        out: &mut SyncResult,
    ) -> Result<papers::PaperRow> {
        if let Some(doi) = &m.doi {
            if tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM papers WHERE lower(doi)=lower(?1))",
                [doi],
                |r| r.get::<_, bool>(0),
            )? {
                out.doi_candidates += 1;
            }
        }
        let year = m
            .date
            .as_deref()
            .and_then(|d| d.get(..4))
            .filter(|s| s.chars().all(|c| c.is_ascii_digit()));
        let slug = zoro_core::slug_utils::generate_paper_slug(
            &m.title,
            &format!("{}:{}", self.library, item.key),
            year,
        );
        let row = papers::insert_paper(
            tx,
            &papers::CreatePaperInput {
                slug: slug.clone(),
                title: m.title.clone(),
                short_title: None,
                abstract_text: m.abstract_text.clone(),
                doi: m.doi.clone(),
                arxiv_id: None,
                url: m.url.clone(),
                pdf_url: None,
                html_url: None,
                thumbnail_url: None,
                published_date: m.date.clone(),
                added_date: None,
                source: Some("zotero-sync".into()),
                dir_path: format!("papers/{slug}"),
                extra_json: None,
                entry_type: Some(item.item_type.clone()),
                journal: m.journal.clone(),
                volume: fields.get("volume").cloned(),
                issue: fields.get("issue").cloned(),
                pages: fields.get("pages").cloned(),
                publisher: fields.get("publisher").cloned(),
                issn: fields.get("ISSN").cloned(),
                isbn: fields.get("ISBN").cloned(),
            },
        )?;
        write_authors(tx, &row.id, &m.authors)?;
        super::paper_dir::create_paper_dir(&self.data.join("library/papers"), &row.slug)?;
        out.created += 1;
        Ok(row)
    }
    fn sync_item_attachments(
        &self,
        item: &SelectedItem,
        row: &papers::PaperRow,
        out: &mut SyncResult,
    ) -> Result<()> {
        let mut q=self.read.prepare("SELECT i.key,COALESCE(i.version,0),COALESCE(a.contentType,''),COALESCE(a.path,''),a.linkMode FROM itemAttachments a JOIN items i ON i.itemID=a.itemID WHERE a.parentItemID=?1 AND i.libraryID=?2 AND NOT EXISTS(SELECT 1 FROM deletedItems d WHERE d.itemID=i.itemID)")?;
        let rows = q.query_map(params![item.id, self.options.library_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })?;
        for att in rows {
            match att {
                Ok((att_key, ver, mime, path, mode)) => {
                    if let Err(error) = sync_attachment(
                        self.db,
                        self.data,
                        self.root,
                        self.options,
                        self.library,
                        &item.key,
                        row,
                        (&att_key, ver, &mime, &path, mode),
                        out,
                    ) {
                        out.skipped += 1;
                        out.errors.push(format!("{}/{att_key}: {error}", item.key));
                    }
                }
                Err(error) => {
                    out.skipped += 1;
                    out.errors.push(format!("{}: {error}", item.key));
                }
            }
        }
        Ok(())
    }
}

pub fn synchronize(db: &Database, data: &Path, options: &SyncOptions) -> Result<SyncResult> {
    let root = PathBuf::from(&options.zotero_dir).canonicalize()?;
    let source = open_source(&root)?;
    let library = identity(&source, &root, options.library_id);
    let bib = bib_candidates(&root, options);
    // All metadata/attachment reads are from one independent read-only snapshot.
    let read = source.unchecked_transaction()?;
    let items = selected_items(&read, options)?;
    let scope = SyncScope {
        db,
        data,
        root: &root,
        options,
        library: &library,
        read: &read,
        bib: &bib,
    };
    let mut out = SyncResult::default();
    for item in items {
        if let Err(error) = scope.sync_item(&item, &mut out) {
            out.skipped += 1;
            out.errors.push(format!("{}: {error}", item.key));
        }
    }
    read.commit()?;
    if out.skipped > 0 {
        tracing::warn!(
            skipped = out.skipped,
            "Zotero sync completed with isolated skips"
        );
    }
    Ok(out)
}

pub fn select_uri(link: &links::Link) -> Option<String> {
    if !safe_key(&link.item_key) {
        return None;
    }
    if let Some(id) = link.library_id.strip_prefix("group:") {
        if id.parse::<u64>().is_ok() {
            return Some(format!(
                "zotero://select/groups/{id}/items/{}",
                link.item_key
            ));
        }
        return None;
    }
    if link.library_id.rsplit(':').next() != Some("1") {
        return None;
    }
    Some(format!("zotero://select/library/items/{}", link.item_key))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_read_only_incremental_identity_and_attachment_hash() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("zotero");
        fs::create_dir_all(root.join("storage/ATT")).unwrap();
        fs::write(root.join("storage/ATT/paper.pdf"), b"synthetic pdf bytes").unwrap();
        let path = root.join("zotero.sqlite");
        let fixture = Connection::open(&path).unwrap();
        fixture.execute_batch("
        CREATE TABLE libraries(libraryID INTEGER);
        INSERT INTO libraries VALUES(1),(2);
        CREATE TABLE groups(libraryID INTEGER,groupID INTEGER,name TEXT);
        INSERT INTO groups VALUES(2,99,'Group');
        CREATE TABLE settings(setting TEXT,key TEXT,value TEXT);
        INSERT INTO settings VALUES('account','localUserKey','fixture-user');
        CREATE TABLE itemTypes(itemTypeID INTEGER,typeName TEXT);
        INSERT INTO itemTypes VALUES(1,'journalArticle'),(2,'attachment');
        CREATE TABLE items(itemID INTEGER,key TEXT,version INTEGER,itemTypeID INTEGER,libraryID INTEGER);
        INSERT INTO items VALUES(1,'SAME',1,1,1),(2,'SAME',1,1,2),(3,'ATT',1,2,1),(4,'MISS',1,2,1);
        CREATE TABLE itemAttachments(itemID INTEGER,parentItemID INTEGER,contentType TEXT,path TEXT,linkMode INTEGER);
        INSERT INTO itemAttachments VALUES(3,1,'application/pdf','storage:paper.pdf',0),(4,1,'application/pdf','storage:missing.pdf',0);
        CREATE TABLE deletedItems(itemID INTEGER);
        CREATE TABLE collections(collectionID INTEGER,libraryID INTEGER,key TEXT,collectionName TEXT,parentCollectionID INTEGER);
        INSERT INTO collections VALUES(1,1,'COL','Collection',NULL);
        CREATE TABLE collectionItems(collectionID INTEGER,itemID INTEGER);
        INSERT INTO collectionItems VALUES(1,1);
        CREATE TABLE fields(fieldID INTEGER,fieldName TEXT);
        INSERT INTO fields VALUES(1,'title'),(2,'DOI'),(3,'extra');
        CREATE TABLE itemDataValues(valueID INTEGER,value TEXT);
        INSERT INTO itemDataValues VALUES(1,'Same title'),(2,'10.0/test'),(3,'Citation Key: Author2026');
        CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);
        INSERT INTO itemData VALUES(1,1,1),(2,1,1),(1,2,2),(2,2,2),(1,3,3);
        CREATE TABLE creators(creatorID INTEGER,firstName TEXT,lastName TEXT);
        CREATE TABLE itemCreators(itemID INTEGER,creatorID INTEGER,orderIndex INTEGER);
        ").unwrap();
        drop(fixture);
        let before = fs::read(&path).unwrap();
        let data = tmp.path().join("data");
        fs::create_dir_all(data.join("library/papers")).unwrap();
        let db = Database::open_in_memory().unwrap();
        let mut options = SyncOptions {
            zotero_dir: root.to_string_lossy().into_owned(),
            library_id: 1,
            collection_key: Some("COL".into()),
            include_linked: false,
            linked_base_dir: None,
            bib_file: None,
        };
        let first = synchronize(&db, &data, &options).unwrap();
        assert_eq!(
            (first.created, first.attachments_copied, first.skipped),
            (1, 1, 1)
        );
        let second = synchronize(&db, &data, &options).unwrap();
        assert_eq!((second.created, second.attachments_unchanged), (0, 1));
        options.library_id = 2;
        options.collection_key = None;
        let other = synchronize(&db, &data, &options).unwrap();
        assert_eq!((other.created, other.doi_candidates), (1, 1));
        assert_eq!(
            db.conn
                .query_row("SELECT count(*) FROM papers", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
        let link: String=db.conn.query_row("SELECT citekey FROM zotero_links WHERE item_key='SAME' AND attachment_key='' AND citekey IS NOT NULL",[],|r|r.get(0)).unwrap();
        assert_eq!(link, "Author2026");
        assert_eq!(before, fs::read(&path).unwrap());
        options.library_id = 1;
        fs::write(root.join("storage/ATT/paper.pdf"), b"changed").unwrap();
        let changed = synchronize(&db, &data, &options).unwrap();
        assert_eq!(changed.attachments_copied, 1);
        assert_eq!(
            db.conn
                .query_row("SELECT count(*) FROM attachments", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            2
        );
    }
}
