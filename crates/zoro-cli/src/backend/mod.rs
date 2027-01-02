// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

pub mod local;

use std::path::Path;

use serde::Serialize;

/// Information about a paper, used for display and JSON output.
#[derive(Debug, Clone, Serialize)]
pub struct PaperInfo {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub authors_display: String,
    pub abstract_text: Option<String>,
    pub doi: Option<String>,
    pub arxiv_id: Option<String>,
    pub url: Option<String>,
    pub pdf_url: Option<String>,
    pub published_date: Option<String>,
    pub added_date: String,
    pub read_status: String,
    pub rating: Option<i32>,
    pub tags: Vec<String>,
    pub collections: Vec<String>,
    pub entry_type: Option<String>,
    pub journal: Option<String>,
    pub volume: Option<String>,
    pub issue: Option<String>,
    pub pages: Option<String>,
    pub publisher: Option<String>,
}

/// Collection information for display.
#[derive(Debug, Clone, Serialize)]
pub struct CollectionInfo {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub paper_count: i64,
}

/// Tag information for display.
#[derive(Debug, Clone, Serialize)]
pub struct TagInfo {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub paper_count: i64,
}

/// Note information for display.
#[derive(Debug, Clone, Serialize)]
pub struct NoteInfo {
    pub id: String,
    pub paper_id: String,
    pub content: String,
    pub created_date: String,
    pub modified_date: String,
}

/// Library status information.
#[derive(Debug, Clone, Serialize)]
pub struct StatusInfo {
    pub mode: String,
    pub data_dir: String,
    pub paper_count: i64,
    pub collection_count: i64,
    pub tag_count: i64,
}

/// Export result.
#[derive(Debug, Clone, Serialize)]
pub struct ExportResult {
    pub format: String,
    pub content: String,
}

/// Local library data operations.
pub trait Backend {
    fn mode_name(&self) -> &str;
    fn data_dir_display(&self) -> String;

    // Papers
    fn search_papers(&self, query: &str, limit: i64) -> Result<Vec<PaperInfo>, BackendError>;
    fn list_papers(
        &self,
        collection: Option<&str>,
        tag: Option<&str>,
        status: Option<&str>,
        limit: i64,
    ) -> Result<Vec<PaperInfo>, BackendError>;
    fn get_paper(&self, id_or_slug: &str) -> Result<PaperInfo, BackendError>;
    fn add_paper(&self, source: &str) -> Result<PaperInfo, BackendError>;
    fn delete_paper(&self, id_or_slug: &str) -> Result<(), BackendError>;

    // Collections
    fn list_collections(&self) -> Result<Vec<CollectionInfo>, BackendError>;
    fn create_collection(
        &self,
        name: &str,
        description: Option<&str>,
    ) -> Result<CollectionInfo, BackendError>;
    fn add_paper_to_collection(
        &self,
        paper_id_or_slug: &str,
        collection_name_or_id: &str,
    ) -> Result<(), BackendError>;
    fn remove_paper_from_collection(
        &self,
        paper_id_or_slug: &str,
        collection_name_or_id: &str,
    ) -> Result<(), BackendError>;

    // Tags
    fn list_tags(&self) -> Result<Vec<TagInfo>, BackendError>;
    fn add_tag_to_paper(&self, paper_id_or_slug: &str, tag_name: &str) -> Result<(), BackendError>;
    fn remove_tag_from_paper(
        &self,
        paper_id_or_slug: &str,
        tag_name: &str,
    ) -> Result<(), BackendError>;

    // Notes
    fn list_notes(&self, paper_id_or_slug: &str) -> Result<Vec<NoteInfo>, BackendError>;
    fn add_note(&self, paper_id_or_slug: &str, content: &str) -> Result<NoteInfo, BackendError>;
    fn delete_note(&self, note_id: &str) -> Result<(), BackendError>;

    // Export
    fn export_paper(
        &self,
        paper_id_or_slug: &str,
        format: &str,
    ) -> Result<ExportResult, BackendError>;

    // Status
    fn status(&self) -> Result<StatusInfo, BackendError>;
}

#[derive(Debug)]
pub struct BackendError(pub String);

impl std::fmt::Display for BackendError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for BackendError {}

impl From<zoro_db::DbError> for BackendError {
    fn from(e: zoro_db::DbError) -> Self {
        BackendError(e.to_string())
    }
}

/// Data operations always share the same SQLite library as the desktop.
pub fn connect(data_dir: &Path) -> Result<local::LocalBackend, Box<dyn std::error::Error>> {
    zoro_storage::init_data_dir(data_dir)?;
    let db = zoro_db::Database::open(&data_dir.join("library.db"))?;
    Ok(local::LocalBackend::new(db, data_dir.to_path_buf()))
}

/// Optional UI-only connector. No fallback of data operations to HTTP.
pub async fn notify_desktop(data_dir: &Path, paper: Option<&str>) -> bool {
    let port = std::fs::read_to_string(data_dir.join("config.toml"))
        .ok()
        .and_then(|s| toml::from_str::<toml::Value>(&s).ok())
        .and_then(|v| v.get("connector")?.get("port")?.as_integer())
        .and_then(|n| u16::try_from(n).ok())
        .unwrap_or_else(|| zoro_core::models::AppConfig::default().connector.port);
    let Ok(path) = data_dir.canonicalize() else {
        return false;
    };
    let Ok(client) = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(2))
        .build()
    else {
        return false;
    };
    client
        .post(format!("http://127.0.0.1:{}/connector/cli", port))
        .json(&serde_json::json!({"data_dir":path,"paper_id":paper}))
        .send()
        .await
        .is_ok_and(|r| r.status().is_success())
}
