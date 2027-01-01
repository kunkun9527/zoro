// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use std::path::Path;
use tracing::{debug, info, warn};

use crate::client::WebDavClient;
use crate::error::WebDavError;

/// Root-level files (paper.pdf, paper.html) that should also be synced.
const ROOT_SYNC_FILES: &[&str] = &["paper.pdf", "paper.html"];

/// Synchronize files (notes, attachments, and primary PDF/HTML) for a single paper
/// between the local filesystem and remote WebDAV.
///
/// This handles:
/// - Root-level `paper.pdf` and `paper.html`
/// - `notes/*.md` files
/// - `attachments/` files
///
/// `max_file_size` controls the upper bound in bytes; 0 means unlimited.
///
/// Conflict resolution: last-write-wins by modification time; the losing
/// version is saved as `{name}.conflict-{device_id}.ext`.
pub async fn sync_small_files_for_paper(
    client: &WebDavClient,
    remote_root: &str,
    device_id: &str,
    slug: &str,
    local_paper_dir: &Path,
    max_file_size: u64,
) -> Result<SyncSmallFilesStats, WebDavError> {
    let mut stats = SyncSmallFilesStats::default();
    let remote_paper_dir = format!(
        "{}/zoro/library/papers/{}",
        remote_root.trim_end_matches('/'),
        slug
    );

    // Sync root-level files (paper.pdf, paper.html)
    sync_root_files(
        client,
        device_id,
        local_paper_dir,
        &remote_paper_dir,
        max_file_size,
        &mut stats,
    )
    .await?;

    // Sync notes/ directory
    let local_notes = local_paper_dir.join("notes");
    let remote_notes = format!("{}/notes", remote_paper_dir);
    if local_notes.exists() {
        sync_directory(
            client,
            device_id,
            &local_notes,
            &remote_notes,
            max_file_size,
            &mut stats,
        )
        .await?;
    } else {
        // Local notes dir doesn't exist — download any remote notes
        download_missing_directory(
            client,
            &local_notes,
            &remote_notes,
            max_file_size,
            &mut stats,
        )
        .await?;
    }

    // Sync files in attachments/ directory
    let local_attachments = local_paper_dir.join("attachments");
    let remote_attachments = format!("{}/attachments", remote_paper_dir);
    if local_attachments.exists() {
        sync_directory(
            client,
            device_id,
            &local_attachments,
            &remote_attachments,
            max_file_size,
            &mut stats,
        )
        .await?;
    } else {
        download_missing_directory(
            client,
            &local_attachments,
            &remote_attachments,
            max_file_size,
            &mut stats,
        )
        .await?;
    }

    if stats.uploaded > 0 || stats.downloaded > 0 || stats.conflicts > 0 {
        info!(
            slug,
            uploaded = stats.uploaded,
            downloaded = stats.downloaded,
            conflicts = stats.conflicts,
            "L2 file sync complete for paper"
        );
    }

    Ok(stats)
}

/// Stats from syncing small files.
#[derive(Debug, Default)]
pub struct SyncSmallFilesStats {
    pub uploaded: u32,
    pub downloaded: u32,
    pub conflicts: u32,
    pub skipped: u32,
}

/// Sync root-level files (paper.pdf, paper.html) for a single paper.
/// These are the primary document files that live directly in the paper directory.
async fn sync_root_files(
    client: &WebDavClient,
    device_id: &str,
    local_paper_dir: &Path,
    remote_paper_dir: &str,
    max_file_size: u64,
    stats: &mut SyncSmallFilesStats,
) -> Result<(), WebDavError> {
    // Ensure remote paper directory exists
    let _ = client.mkcol(remote_paper_dir).await;

    // List remote files at the paper root level
    let remote_entries = match client.list(remote_paper_dir).await {
        Ok(entries) => entries,
        Err(WebDavError::NotFound(_)) => {
            let _ = client.mkcol(remote_paper_dir).await;
            Vec::new()
        }
        Err(e) => return Err(e),
    };

    let remote_files: std::collections::HashMap<String, _> = remote_entries
        .into_iter()
        .filter(|e| !e.is_collection)
        .filter_map(|e| {
            let name = e.href.trim_end_matches('/').rsplit('/').next()?.to_string();
            Some((name, e))
        })
        .collect();

    for &filename in ROOT_SYNC_FILES {
        let local_path = local_paper_dir.join(filename);
        let remote_path = format!("{}/{}", remote_paper_dir, filename);

        let local_exists = local_path.exists();
        let remote_exists = remote_files.contains_key(filename);

        match (local_exists, remote_exists) {
            (true, true) => {
                // Both exist — compare by hash
                let local_metadata = match std::fs::metadata(&local_path) {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                if max_file_size > 0 && local_metadata.len() > max_file_size {
                    stats.skipped += 1;
                    continue;
                }

                let remote_entry = &remote_files[filename];
                if let Err(error) = resolve_existing(
                    client,
                    device_id,
                    &local_path,
                    &remote_path,
                    remote_entry.last_modified.as_deref(),
                    max_file_size,
                    stats,
                )
                .await
                {
                    stats.skipped += 1;
                    warn!(filename, %error, "File conflict unresolved; both versions retained");
                }
            }
            (true, false) => {
                // Local only — upload
                let metadata = match std::fs::metadata(&local_path) {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                if max_file_size > 0 && metadata.len() > max_file_size {
                    stats.skipped += 1;
                    continue;
                }
                let local_data = std::fs::read(&local_path)?;
                if let Err(e) = client.put(&remote_path, local_data).await {
                    warn!(filename, error = %e, "Failed to upload root file");
                } else {
                    stats.uploaded += 1;
                }
            }
            (false, true) => {
                // Remote only — download
                match client.get(&remote_path).await {
                    Ok(data) => {
                        if max_file_size > 0 && data.len() as u64 > max_file_size {
                            stats.skipped += 1;
                            continue;
                        }
                        if let Err(error) =
                            zoro_storage::paper_dir::atomic_write(&local_path, &data, false)
                        {
                            stats.skipped += 1;
                            warn!(%error,"Download not published; local file retained");
                            continue;
                        }
                        stats.downloaded += 1;
                        debug!(filename, "Downloaded root file from remote");
                    }
                    Err(e) => {
                        warn!(filename, error = %e, "Failed to download root file");
                    }
                }
            }
            (false, false) => {
                // Neither exists — nothing to do
            }
        }
    }

    Ok(())
}

/// Sync a local directory against a remote WebDAV directory.
/// Files are compared by MD5 hash; conflicts use last-write-wins.
async fn sync_directory(
    client: &WebDavClient,
    device_id: &str,
    local_dir: &Path,
    remote_dir: &str,
    max_file_size: u64,
    stats: &mut SyncSmallFilesStats,
) -> Result<(), WebDavError> {
    // Ensure remote directory exists
    let _ = client.mkcol(remote_dir).await;

    // List remote files
    let remote_entries = match client.list(remote_dir).await {
        Ok(entries) => entries,
        Err(WebDavError::NotFound(_)) => {
            let _ = client.mkcol(remote_dir).await;
            Vec::new()
        }
        Err(e) => return Err(e),
    };

    let remote_files: std::collections::HashMap<String, _> = remote_entries
        .into_iter()
        .filter(|e| !e.is_collection)
        .filter_map(|e| {
            let name = e.href.trim_end_matches('/').rsplit('/').next()?.to_string();
            // Skip conflict files
            if !safe_filename(&name) || name.contains(".conflict-") {
                return None;
            }
            Some((name, e))
        })
        .collect();

    // Scan local files
    let local_entries = match std::fs::read_dir(local_dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(()),
    };

    let mut seen_remote: std::collections::HashSet<String> = std::collections::HashSet::new();

    for entry in local_entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }

        let filename = match path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };

        // Skip conflict files and files too large for L2 sync
        if !safe_filename(&filename) || filename.contains(".conflict-") {
            continue;
        }
        let metadata = match std::fs::metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if max_file_size > 0 && metadata.len() > max_file_size {
            stats.skipped += 1;
            continue;
        }

        seen_remote.insert(filename.clone());
        let remote_path = format!("{}/{}", remote_dir, filename);

        if let Some(remote_entry) = remote_files.get(&filename) {
            if let Err(error) = resolve_existing(
                client,
                device_id,
                &path,
                &remote_path,
                remote_entry.last_modified.as_deref(),
                max_file_size,
                stats,
            )
            .await
            {
                stats.skipped += 1;
                warn!(filename, %error, "File conflict unresolved; both versions retained");
            }
        } else {
            // File exists locally but not remotely — upload
            let local_data = std::fs::read(&path)?;
            if let Err(e) = client.put(&remote_path, local_data).await {
                warn!(filename, error = %e, "Failed to upload file");
            } else {
                stats.uploaded += 1;
            }
        }
    }

    // Download files that exist remotely but not locally
    for filename in remote_files.keys() {
        if seen_remote.contains(filename) {
            continue;
        }

        let remote_path = format!("{}/{}", remote_dir, filename);
        let local_path = local_dir.join(filename);

        match client.get(&remote_path).await {
            Ok(data) => {
                if max_file_size > 0 && data.len() as u64 > max_file_size {
                    stats.skipped += 1;
                    continue;
                }
                std::fs::create_dir_all(local_dir)?;
                if let Err(error) = zoro_storage::paper_dir::atomic_write(&local_path, &data, false)
                {
                    stats.skipped += 1;
                    warn!(%error,"Download not published; local file retained");
                    continue;
                }
                stats.downloaded += 1;
                debug!(filename, "Downloaded remote file");
            }
            Err(e) => {
                warn!(filename, error = %e, "Failed to download remote file");
            }
        }
    }

    Ok(())
}

/// Download all files from a remote directory to a local directory that
/// doesn't exist yet.
async fn download_missing_directory(
    client: &WebDavClient,
    local_dir: &Path,
    remote_dir: &str,
    max_file_size: u64,
    stats: &mut SyncSmallFilesStats,
) -> Result<(), WebDavError> {
    let remote_entries = match client.list(remote_dir).await {
        Ok(entries) => entries,
        Err(WebDavError::NotFound(_)) => return Ok(()),
        Err(e) => return Err(e),
    };

    for entry in &remote_entries {
        if entry.is_collection {
            continue;
        }
        let filename = match entry.href.trim_end_matches('/').rsplit('/').next() {
            Some(n) => n.to_string(),
            None => continue,
        };
        if !safe_filename(&filename) || filename.contains(".conflict-") {
            continue;
        }

        let remote_path = format!("{}/{}", remote_dir, filename);
        match client.get(&remote_path).await {
            Ok(data) => {
                if max_file_size > 0 && data.len() as u64 > max_file_size {
                    stats.skipped += 1;
                    continue;
                }
                std::fs::create_dir_all(local_dir)?;
                if let Err(error) =
                    zoro_storage::paper_dir::atomic_write(&local_dir.join(&filename), &data, false)
                {
                    stats.skipped += 1;
                    warn!(%error,"Download not published; local file retained");
                    continue;
                }
                stats.downloaded += 1;
            }
            Err(e) => {
                warn!(filename, error = %e, "Failed to download file");
            }
        }
    }
    Ok(())
}

trait ConflictRemote {
    async fn get_version(&self, path: &str) -> Result<(Vec<u8>, Option<String>), WebDavError>;
    async fn fetch(&self, path: &str) -> Result<Vec<u8>, WebDavError>;
    async fn conditional_put(
        &self,
        path: &str,
        data: Vec<u8>,
        header: &str,
        value: &str,
    ) -> Result<(), WebDavError>;
}
impl ConflictRemote for WebDavClient {
    async fn get_version(&self, path: &str) -> Result<(Vec<u8>, Option<String>), WebDavError> {
        self.get_versioned(path).await
    }
    async fn fetch(&self, path: &str) -> Result<Vec<u8>, WebDavError> {
        self.get(path).await
    }
    async fn conditional_put(
        &self,
        path: &str,
        data: Vec<u8>,
        header: &str,
        value: &str,
    ) -> Result<(), WebDavError> {
        self.put_conditionally(path, data, header, value).await
    }
}

/// Resolve using the exact bytes that will be backed up. On servers without a
/// strong ETag, preserve both copies and verify remote bytes again before PUT.
async fn resolve_existing(
    client: &impl ConflictRemote,
    device_id: &str,
    path: &Path,
    remote_path: &str,
    modified: Option<&str>,
    max_file_size: u64,
    stats: &mut SyncSmallFilesStats,
) -> Result<(), WebDavError> {
    let metadata = std::fs::metadata(path)?;
    let local = std::fs::read(path)?;
    let (remote, etag) = client.get_version(remote_path).await?;
    if local == remote {
        return Ok(());
    }
    if max_file_size > 0 && remote.len() as u64 > max_file_size {
        stats.skipped += 1;
        return Ok(());
    }
    let filename = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| WebDavError::Other("invalid filename".into()))?;
    let version = if is_local_newer(&metadata, modified)
        && etag
            .as_ref()
            .is_some_and(|tag| tag.starts_with('"') && tag.ends_with('"'))
    {
        &remote
    } else {
        &local
    };
    let backup = make_conflict_name(filename, device_id, version);
    if is_local_newer(&metadata, modified) {
        let remote_parent = remote_path
            .rsplit_once('/')
            .ok_or_else(|| WebDavError::Other("invalid remote path".into()))?
            .0;
        let remote_backup = format!("{remote_parent}/{backup}");
        if let Some(etag) = etag.filter(|tag| tag.starts_with('"') && tag.ends_with('"')) {
            let backup_result = client
                .conditional_put(&remote_backup, remote.clone(), "If-None-Match", "*")
                .await;
            if let Err(error) = backup_result {
                if client.fetch(&remote_backup).await.ok().as_deref() != Some(remote.as_slice()) {
                    return Err(error);
                }
            }
            if client.fetch(&remote_backup).await? != remote {
                return Err(WebDavError::SyncConflict(
                    "remote backup verification failed".into(),
                ));
            }
            if std::fs::read(path)? != local {
                return Err(WebDavError::SyncConflict(
                    "local file changed while copying".into(),
                ));
            }
            client
                .conditional_put(remote_path, local, "If-Match", &etag)
                .await?;
        } else {
            // Without a strong ETag don't overwrite the remote version: publish only a separate conflict copy.
            let backup_result = client
                .conditional_put(&remote_backup, local.clone(), "If-None-Match", "*")
                .await;
            if let Err(error) = backup_result {
                if client.fetch(&remote_backup).await.ok().as_deref() != Some(local.as_slice()) {
                    return Err(error);
                }
            }
            if client.fetch(&remote_backup).await? != local {
                return Err(WebDavError::SyncConflict(
                    "remote conflict copy verification failed".into(),
                ));
            }
            stats.skipped += 1;
            stats.conflicts += 1;
            return Ok(());
        }
        stats.uploaded += 1;
    } else {
        let local_backup = path.with_file_name(backup);
        preserve_before_replace(path, &local_backup, &local, &remote)?;
        stats.downloaded += 1;
    }
    stats.conflicts += 1;
    Ok(())
}

fn preserve_before_replace(
    path: &Path,
    backup: &Path,
    expected: &[u8],
    replacement: &[u8],
) -> Result<(), WebDavError> {
    if let Err(error) = zoro_storage::paper_dir::atomic_write(backup, expected, false) {
        if std::fs::read(backup).ok().as_deref() != Some(expected) {
            return Err(error.into());
        }
    }
    if std::fs::read(path)? != expected {
        return Err(WebDavError::SyncConflict(
            "local file changed while backing up".into(),
        ));
    }
    zoro_storage::paper_dir::atomic_write(path, replacement, true)?;
    Ok(())
}

fn safe_filename(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', ':'])
        && !name.chars().any(char::is_control)
}

/// Determine if the local file is newer than the remote file.
fn is_local_newer(local_metadata: &std::fs::Metadata, remote_last_modified: Option<&str>) -> bool {
    let local_modified = match local_metadata.modified() {
        Ok(t) => t,
        Err(_) => return true, // If we can't read local time, assume local is newer
    };

    let remote_time = match remote_last_modified {
        Some(s) => {
            // WebDAV dates are typically in RFC 2822 format
            chrono::DateTime::parse_from_rfc2822(s)
                .or_else(|_| chrono::DateTime::parse_from_rfc3339(s))
                .ok()
        }
        None => return true,
    };

    match remote_time {
        Some(rt) => {
            let local_dt: chrono::DateTime<chrono::Utc> = local_modified.into();
            local_dt > rt.with_timezone(&chrono::Utc)
        }
        None => true,
    }
}

/// Generate a conflict backup filename.
/// e.g. "notes.md" -> "notes.conflict-device123.md"
fn make_conflict_name(filename: &str, device_id: &str, bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = format!("{:x}", Sha256::digest(bytes));
    let short_id = device_id
        .chars()
        .take(8)
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>();
    let short_id = format!("{short_id}-{digest}");

    if let Some(dot_pos) = filename.rfind('.') {
        let (name, ext) = filename.split_at(dot_pos);
        format!("{}.conflict-{}{}", name, short_id, ext)
    } else {
        format!("{}.conflict-{}", filename, short_id)
    }
}

/// Synchronize all small files for all papers that have local directories.
pub async fn sync_all_small_files(
    client: &WebDavClient,
    remote_root: &str,
    device_id: &str,
    data_dir: &Path,
    max_file_size: u64,
) -> Result<SyncSmallFilesStats, WebDavError> {
    let papers_dir = data_dir.join("library/papers");
    let mut total_stats = SyncSmallFilesStats::default();

    if !papers_dir.exists() {
        return Ok(total_stats);
    }

    let entries = match std::fs::read_dir(&papers_dir) {
        Ok(e) => e,
        Err(_) => return Ok(total_stats),
    };

    for entry in entries.flatten() {
        if !entry.path().is_dir() {
            continue;
        }
        let slug = match entry.file_name().into_string() {
            Ok(s) => s,
            Err(_) => continue,
        };

        let paper_stats = sync_small_files_for_paper(
            client,
            remote_root,
            device_id,
            &slug,
            &entry.path(),
            max_file_size,
        )
        .await?;

        total_stats.uploaded += paper_stats.uploaded;
        total_stats.downloaded += paper_stats.downloaded;
        total_stats.conflicts += paper_stats.conflicts;
        total_stats.skipped += paper_stats.skipped;
    }

    if total_stats.uploaded > 0 || total_stats.downloaded > 0 {
        info!(
            uploaded = total_stats.uploaded,
            downloaded = total_stats.downloaded,
            conflicts = total_stats.conflicts,
            "L2 small file sync complete"
        );
    }

    Ok(total_stats)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conflict_backup_failure_preserves_official_file() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        let path = root.join("paper.pdf");
        let backup = root.join("conflict.pdf");
        std::fs::write(&path, b"original").unwrap();
        std::fs::create_dir(&backup).unwrap();
        assert!(preserve_before_replace(&path, &backup, b"original", b"download").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        let backup = root.join("safe.pdf");
        preserve_before_replace(&path, &backup, b"original", b"download").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"download");
        assert_eq!(std::fs::read(&backup).unwrap(), b"original");
        assert!(
            preserve_before_replace(&path, &root.join("raced.pdf"), b"earlier", b"bad").is_err()
        );
        assert_eq!(std::fs::read(&path).unwrap(), b"download");
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod remote_failure_tests {
    use super::*;
    struct Fake {
        fail_backup: bool,
        fail_update: bool,
        official: std::cell::RefCell<Vec<u8>>,
        backup: std::cell::RefCell<Vec<u8>>,
    }
    impl ConflictRemote for Fake {
        async fn get_version(&self, _: &str) -> Result<(Vec<u8>, Option<String>), WebDavError> {
            Ok((self.official.borrow().clone(), Some("\"v1\"".into())))
        }
        async fn fetch(&self, _: &str) -> Result<Vec<u8>, WebDavError> {
            Ok(self.backup.borrow().clone())
        }
        async fn conditional_put(
            &self,
            _: &str,
            data: Vec<u8>,
            header: &str,
            value: &str,
        ) -> Result<(), WebDavError> {
            if header == "If-None-Match" {
                assert_eq!(value, "*");
                if self.fail_backup {
                    return Err(WebDavError::Other("backup failure".into()));
                }
                *self.backup.borrow_mut() = data;
            } else {
                assert_eq!((header, value), ("If-Match", "\"v1\""));
                assert_eq!(*self.backup.borrow(), b"remote");
                if self.fail_update {
                    return Err(WebDavError::SyncConflict("changed".into()));
                }
                *self.official.borrow_mut() = data;
            }
            Ok(())
        }
    }
    #[tokio::test]
    async fn backup_failure_or_etag_conflict_never_overwrites() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        let file = root.join("paper.pdf");
        std::fs::write(&file, b"local").unwrap();
        for (fail_backup, fail_update) in [(true, false), (false, true), (false, false)] {
            let f = Fake {
                fail_backup,
                fail_update,
                official: std::cell::RefCell::new(b"remote".to_vec()),
                backup: std::cell::RefCell::new(vec![]),
            };
            let mut stats = SyncSmallFilesStats::default();
            let r = resolve_existing(&f, "device", &file, "/paper.pdf", None, 0, &mut stats).await;
            assert_eq!(r.is_err(), fail_backup || fail_update);
            assert_eq!(
                &*f.official.borrow(),
                if fail_backup || fail_update {
                    b"remote".as_slice()
                } else {
                    b"local".as_slice()
                }
            );
            assert_eq!(std::fs::read(&file).unwrap(), b"local");
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
