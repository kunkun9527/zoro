// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use super::*;
use crate::types::DavResource;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path};
use zoro_core::models::PaperMetadata;
use zoro_db::{queries::papers, DbError};

struct RemotePaper {
    metadata: PaperMetadata,
    bytes: Vec<u8>,
    etag: Option<String>,
}

struct RemoteReceipt {
    id: String,
    etag: Option<String>,
    digest: [u8; 32],
}
impl RemotePaper {
    fn receipt(&self) -> RemoteReceipt {
        RemoteReceipt {
            id: self.metadata.id.clone(),
            etag: self.etag.clone(),
            digest: Sha256::digest(&self.bytes).into(),
        }
    }
}

/// An entry is occupied even if its metadata cannot be read. Never treat a
/// listing parse/fetch failure as permission to upload over that remote slug.
#[derive(Default)]
struct InitialInventory {
    remote: HashMap<String, Option<RemoteReceipt>>,
    conflicts: BTreeMap<String, String>,
}
impl InitialInventory {
    fn conflict(&mut self, slug: &str, reason: impl std::fmt::Display) {
        self.conflicts.entry(slug.into()).or_insert_with(|| {
            let detail = reason.to_string();
            warn!(%slug,reason=%detail,"Initial sync entry retained for recovery");
            detail
        });
    }
    fn check(&self) -> Result<(), WebDavError> {
        if self.conflicts.is_empty() {
            return Ok(());
        }
        let examples = self
            .conflicts
            .iter()
            .take(4)
            .map(|(slug, reason)| format!("{slug}: {reason}"))
            .collect::<Vec<_>>()
            .join("; ");
        Err(WebDavError::SyncConflict(format!("Initial sync incomplete for {} entries; versions retained, resolve or retry before advancing sync state. {examples}",self.conflicts.len())))
    }
}

impl SyncEngine {
    /// Synchronize the initial metadata snapshot, then register the baseline
    /// sequences. No cursor advances past a known conflicting paper identity.
    /// Unrelated healthy papers still import/upload during the same attempt.
    pub async fn initial_sync<F>(
        &self,
        db: &DbHandle,
        data_dir: &Path,
        progress_cb: Option<F>,
    ) -> Result<(), WebDavError>
    where
        F: Fn(SyncProgress) + Send,
    {
        self.reset_cancel();
        info!(device_id=%self.device_id,"Starting initial full sync");
        self.report_progress(
            &progress_cb,
            "init",
            0,
            1,
            "Initializing remote directories",
        );
        self.client.init_remote_dirs(&self.remote_root).await?;
        self.check_cancelled()?;
        let remote_state = self.pull_remote_state().await?;
        let remote_entries = self.initial_remote_entries().await?;
        self.check_cancelled()?;
        let local_papers = initial_local_papers(db)?;
        info!(
            remote_count = remote_entries.len(),
            local_count = local_papers.len(),
            "Initial sync: assessing state"
        );
        let mut inventory = InitialInventory::default();
        self.download_initial_metadata(db, data_dir, &remote_entries, &progress_cb, &mut inventory)
            .await?;
        self.upload_initial_metadata(data_dir, &local_papers, &progress_cb, &mut inventory)
            .await?;
        inventory.check()?;
        self.complete_initial_sync(db, remote_state).await?;
        self.report_progress(&progress_cb, "done", 1, 1, "Initial sync complete");
        info!("Initial full sync completed");
        Ok(())
    }

    async fn initial_remote_entries(&self) -> Result<Vec<String>, WebDavError> {
        let path = format!("{}/zoro/library/papers/", self.remote_root);
        match self.client.list(&path).await {
            Ok(entries) => Ok(entries.iter().filter_map(listed_paper_slug).collect()),
            Err(WebDavError::NotFound(_)) => Ok(Vec::new()),
            Err(error) => Err(error),
        }
    }

    async fn fetch_initial_paper(&self, slug: &str) -> Result<RemotePaper, WebDavError> {
        let (bytes, etag) = self
            .client
            .get_versioned(&self.paper_metadata_path(slug))
            .await?;
        let metadata: PaperMetadata = serde_json::from_slice(&bytes)?;
        if metadata.slug != slug || metadata.id.is_empty() {
            return Err(WebDavError::SyncConflict(
                "Remote metadata does not identify its listed paper directory".into(),
            ));
        }
        Ok(RemotePaper {
            metadata,
            bytes,
            etag,
        })
    }

    async fn download_initial_metadata<F>(
        &self,
        db: &DbHandle,
        data_dir: &Path,
        entries: &[String],
        progress: &Option<F>,
        inventory: &mut InitialInventory,
    ) -> Result<(), WebDavError>
    where
        F: Fn(SyncProgress) + Send,
    {
        for (idx, slug) in entries.iter().enumerate() {
            self.check_cancelled()?;
            if inventory.remote.contains_key(slug) {
                continue;
            }
            self.report_progress(
                progress,
                "download_metadata",
                idx as u64 + 1,
                entries.len() as u64,
                &format!("Downloading metadata: {slug}"),
            );
            match self.fetch_initial_paper(slug).await {
                Ok(paper) => {
                    if let Err(error) = import_initial_paper(db, data_dir, &paper) {
                        inventory.conflict(slug, error);
                    }
                    inventory.remote.insert(slug.clone(), Some(paper.receipt()));
                }
                Err(error) => {
                    warn!(%slug,%error,"Remote metadata unavailable; retaining occupied slug and continuing");
                    if !matches!(error, WebDavError::NotFound(_) | WebDavError::JsonError(_)) {
                        inventory.conflict(slug, error);
                    }
                    inventory.remote.insert(slug.clone(), None);
                }
            }
        }
        Ok(())
    }

    async fn upload_initial_metadata<F>(
        &self,
        data_dir: &Path,
        papers: &[papers::PaperRow],
        progress: &Option<F>,
        inventory: &mut InitialInventory,
    ) -> Result<(), WebDavError>
    where
        F: Fn(SyncProgress) + Send,
    {
        for (idx, paper) in papers.iter().enumerate() {
            self.check_cancelled()?;
            let slug = &paper.slug;
            self.report_progress(
                progress,
                "upload_metadata",
                idx as u64 + 1,
                papers.len() as u64,
                &format!("Uploading metadata: {slug}"),
            );
            if let Err(error) = self
                .upload_initial_paper(data_dir, paper, inventory.remote.get(slug))
                .await
            {
                inventory.conflict(slug, error);
            }
        }
        Ok(())
    }

    async fn upload_initial_paper(
        &self,
        data_dir: &Path,
        paper: &papers::PaperRow,
        remote: Option<&Option<RemoteReceipt>>,
    ) -> Result<(), WebDavError> {
        let slug = &paper.slug;
        if !safe_slug(slug) {
            return Err(WebDavError::SyncConflict(
                "Unsafe local paper directory identity".into(),
            ));
        }
        if let Some(occupied) = remote {
            if !occupied.as_ref().is_some_and(|r| r.id == paper.id) {
                return Err(WebDavError::SyncConflict("Remote slug is already occupied by a different or unreadable paper; not overwritten".into()));
            }
        }
        let root = data_dir.join("library/papers");
        let path = root.join(slug).join("metadata.json");
        let canonical = match path.canonicalize() {
            Ok(path) => path,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                debug!(%slug,"No local metadata.json, skipping upload");
                return Ok(());
            }
            Err(e) => return Err(e.into()),
        };
        if !canonical.starts_with(root.canonicalize()?) {
            return Err(WebDavError::SyncConflict(
                "Local metadata escapes the library root".into(),
            ));
        }
        let bytes = match std::fs::read(&canonical) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                debug!(%slug,"No local metadata.json, skipping upload");
                return Ok(());
            }
            Err(e) => return Err(e.into()),
        };
        let local: PaperMetadata = serde_json::from_slice(&bytes)?;
        if local.id != paper.id || local.slug != *slug {
            return Err(WebDavError::SyncConflict(
                "Local metadata does not identify its database paper; not uploaded".into(),
            ));
        }
        let target = self.paper_metadata_path(slug);
        match remote.and_then(Option::as_ref) {
            Some(remote) if remote.digest == <[u8; 32]>::from(Sha256::digest(&bytes)) => Ok(()),
            Some(remote) => {
                let Some(etag) = remote
                    .etag
                    .as_deref()
                    .filter(|t| t.starts_with('"') && t.ends_with('"'))
                else {
                    return Err(WebDavError::SyncConflict(
                        "Remote metadata differs without a strong ETag; both versions retained"
                            .into(),
                    ));
                };
                self.upload_conditionally(&target, bytes, "If-Match", etag)
                    .await
            }
            None => {
                self.client.mkcol(&self.paper_remote_dir(slug)).await?;
                self.upload_conditionally(&target, bytes, "If-None-Match", "*")
                    .await
            }
        }
    }

    async fn upload_conditionally(
        &self,
        path: &str,
        bytes: Vec<u8>,
        header: &str,
        value: &str,
    ) -> Result<(), WebDavError> {
        match self
            .client
            .put_conditionally(path, bytes.clone(), header, value)
            .await
        {
            Err(WebDavError::ServerError { status: 412, .. }) => {
                // A lost response or a stale listing can produce a precondition
                // failure even when the exact intended bytes are already there.
                if self.client.get(path).await.ok().as_deref() == Some(bytes.as_slice()) {
                    Ok(())
                } else {
                    Err(WebDavError::SyncConflict(
                        "Remote metadata changed during publication; local version retained".into(),
                    ))
                }
            }
            other => other,
        }
    }

    async fn complete_initial_sync(
        &self,
        db: &DbHandle,
        mut remote: RemoteSyncState,
    ) -> Result<(), WebDavError> {
        remote.devices.insert(
            self.device_id.clone(),
            DeviceSyncInfo {
                device_id: self.device_id.clone(),
                device_name: self.device_name.clone(),
                last_sync_time: Some(chrono::Utc::now().to_rfc3339()),
                last_sequence: 0,
            },
        );
        self.push_remote_state(&remote).await?;
        let initial_remote_seqs: HashMap<String, i64> = remote
            .devices
            .iter()
            .filter(|(id, _)| *id != &self.device_id)
            .map(|(id, info)| (id.clone(), info.last_sequence as i64))
            .collect();
        let remote_seqs_json = serde_json::to_string(&initial_remote_seqs)?;
        let guard = db.lock().map_err(|e| WebDavError::Other(e.to_string()))?;
        sync_queries::get_or_create_sync_state(&guard.conn, &self.device_id).map_err(db_error)?;
        sync_queries::update_sync_state(
            &guard.conn,
            &self.device_id,
            &chrono::Utc::now().to_rfc3339(),
            0,
            &remote_seqs_json,
        )
        .map_err(db_error)
    }
}

fn db_error(error: DbError) -> WebDavError {
    WebDavError::Other(error.to_string())
}
fn initial_local_papers(db: &DbHandle) -> Result<Vec<papers::PaperRow>, WebDavError> {
    let guard = db.lock().map_err(|e| WebDavError::Other(e.to_string()))?;
    papers::list_papers(
        &guard.conn,
        &papers::PaperFilter {
            collection_id: None,
            tag_name: None,
            read_status: None,
            search_query: None,
            uncategorized: None,
            sort_by: None,
            sort_order: None,
            limit: Some(100_000),
            offset: Some(0),
        },
    )
    .map_err(db_error)
}

fn safe_slug(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value.trim_end_matches(['.', ' ']) == value
        && !value.contains(['/', '\\', ':', '?', '#', '%'])
        && !value.chars().any(char::is_control)
}
fn listed_paper_slug(resource: &DavResource) -> Option<String> {
    if !resource.is_collection {
        return None;
    }
    let parsed = url::Url::parse(&resource.href).ok();
    let path = parsed
        .as_ref()
        .map_or(resource.href.as_str(), url::Url::path);
    let (parent, segment) = path.trim_end_matches('/').rsplit_once('/')?;
    // WebDAV Depth:1 also returns the root itself. Check exact parent, not
    // the old suffix `ends_with("papers")` which discarded valid child slugs.
    if parent.rsplit('/').next() != Some("papers") {
        return None;
    }
    let slug = decode_segment(segment)?;
    safe_slug(&slug).then_some(slug)
}
fn decode_segment(segment: &str) -> Option<String> {
    let mut bytes = Vec::new();
    let mut iter = segment.bytes();
    while let Some(b) = iter.next() {
        if b == b'%' {
            let hi = (iter.next()? as char).to_digit(16)?;
            let lo = (iter.next()? as char).to_digit(16)?;
            bytes.push((hi * 16 + lo) as u8);
        } else {
            bytes.push(b);
        }
    }
    String::from_utf8(bytes).ok()
}

fn initial_paper_input(m: &PaperMetadata) -> papers::CreatePaperInput {
    papers::CreatePaperInput {
        slug: m.slug.clone(),
        title: m.title.clone(),
        short_title: m.short_title.clone(),
        abstract_text: m.abstract_text.clone(),
        doi: m.doi.clone(),
        arxiv_id: m.arxiv_id.clone(),
        url: m.url.clone(),
        pdf_url: m.pdf_url.clone(),
        html_url: m.html_url.clone(),
        thumbnail_url: m.thumbnail_url.clone(),
        published_date: m.published_date.clone(),
        source: m.source.clone(),
        dir_path: format!("papers/{}", m.slug),
        extra_json: Some(m.extra.to_string()),
        entry_type: m.entry_type.clone(),
        journal: m.journal.clone(),
        volume: m.volume.clone(),
        issue: m.issue.clone(),
        pages: m.pages.clone(),
        publisher: m.publisher.clone(),
        issn: m.issn.clone(),
        isbn: m.isbn.clone(),
        added_date: Some(m.added_date.clone()),
    }
}

fn import_initial_paper(
    db: &DbHandle,
    data_dir: &Path,
    paper: &RemotePaper,
) -> Result<(), WebDavError> {
    let m = &paper.metadata;
    let mut guard = db.lock().map_err(|e| WebDavError::Other(e.to_string()))?;
    let tx = guard.begin_immediate().map_err(db_error)?;
    match papers::get_paper(&tx, &m.id) {
        Ok(row) if row.slug == m.slug => return Ok(()),
        Ok(_) => {
            return Err(WebDavError::SyncConflict(
                "Same paper ID has a different local directory identity".into(),
            ))
        }
        Err(DbError::NotFound(_)) => {}
        Err(e) => return Err(db_error(e)),
    }
    match papers::get_paper_by_slug(&tx, &m.slug) {
        Ok(_) => {
            return Err(WebDavError::SyncConflict(
                "Local slug occupied by a different paper; not imported under a misleading alias"
                    .into(),
            ))
        }
        Err(DbError::NotFound(_)) => {}
        Err(e) => return Err(db_error(e)),
    }
    let row =
        papers::insert_paper_with_id(&tx, &initial_paper_input(m), &m.id).map_err(db_error)?;
    if row.slug != m.slug {
        return Err(WebDavError::SyncConflict(
            "Local directory identity changed during import".into(),
        ));
    }
    tx.execute(
        "UPDATE papers SET pdf_downloaded=0,html_downloaded=0 WHERE id=?1",
        [&row.id],
    )
    .map_err(DbError::from)
    .map_err(db_error)?;
    let incomplete = sync_queries::import_initial_associations(&tx, &row.id, m);
    if incomplete > 0 {
        warn!(paper_id=%row.id,incomplete,"Some optional metadata associations could not be imported");
    }
    publish_initial_mirror(data_dir, paper)?;
    tx.commit().map_err(DbError::from).map_err(db_error)?;
    debug!(slug=%m.slug,"Imported remote paper");
    Ok(())
}

fn publish_initial_mirror(data_dir: &Path, paper: &RemotePaper) -> Result<(), WebDavError> {
    let root = data_dir.join("library/papers");
    let dir = root.join(&paper.metadata.slug);
    let target = dir.join("metadata.json");
    if dir.exists() {
        let canonical_dir = dir.canonicalize()?;
        if !canonical_dir.starts_with(root.canonicalize()?) {
            return Err(WebDavError::SyncConflict(
                "Local paper directory escapes the library root".into(),
            ));
        }
        // Recovery after a previous interrupted DB commit is safe only when
        // the existing mirror proves the same paper identity. Never replace
        // an unrelated directory or metadata file.
        if !target
            .canonicalize()
            .is_ok_and(|path| path.starts_with(&canonical_dir))
        {
            return Err(WebDavError::SyncConflict(
                "Existing local metadata is missing or escapes its paper directory".into(),
            ));
        }
        let local = zoro_storage::paper_dir::read_metadata(&dir).map_err(|e| {
            WebDavError::SyncConflict(format!(
                "Existing local directory cannot prove paper identity: {e}"
            ))
        })?;
        if local.id != paper.metadata.id || local.slug != paper.metadata.slug {
            return Err(WebDavError::SyncConflict(
                "Existing local directory belongs to another paper".into(),
            ));
        }
        return Ok(());
    }
    std::fs::create_dir_all(&root)?;
    std::fs::create_dir(&dir)?;
    if let Err(error) = zoro_storage::paper_dir::atomic_write(&target, &paper.bytes, false) {
        let _ = std::fs::remove_dir(&dir);
        return Err(error.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn listing_distinguishes_root_from_valid_child_and_rejects_traversal() {
        let resource = |href: &str| DavResource {
            href: href.into(),
            is_collection: true,
            content_length: None,
            last_modified: None,
            etag: None,
            content_type: None,
        };
        for path in [
            "/dav/zoro/library/papers/",
            "/dav/zoro/library/papers/%2e%2e/",
            "/dav/zoro/library/papers/a%2fb/",
            "/dav/zoro/library/papers/a%5cb/",
            "/dav/zoro/library/papers/other/nested/",
        ] {
            assert_eq!(listed_paper_slug(&resource(path)), None, "{path}");
        }
        assert_eq!(
            listed_paper_slug(&resource("/dav/zoro/library/papers/mypapers/")),
            Some("mypapers".into())
        );
        assert_eq!(
            listed_paper_slug(&resource("/dav/zoro/library/papers/papers/")),
            Some("papers".into())
        );
        assert_eq!(
            listed_paper_slug(&resource("/dav/zoro/library/papers/%E8%AE%BA%E6%96%87/")),
            Some("论文".into())
        );
    }
}
