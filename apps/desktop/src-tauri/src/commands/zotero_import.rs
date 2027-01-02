// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use crate::AppState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, State};
use zoro_storage::zotero_legacy::{
    LegacyImport, ZoteroImportOptions, ZoteroImportResult, ZoteroScanResult,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZoteroImportProgress {
    pub phase: String,
    pub current: usize,
    pub total: usize,
    pub message: String,
}

/// Auto-detect the default Zotero data directory.
#[tauri::command]
pub async fn detect_zotero_dir() -> Result<Option<String>, String> {
    let home = dirs_home().ok_or("Cannot determine home directory")?;

    // Platform-specific defaults
    let candidates = vec![
        home.join("Zotero"),
        #[cfg(target_os = "macos")]
        home.join("Library/Application Support/Zotero/Profiles"),
    ];

    for dir in &candidates {
        if dir.join("zotero.sqlite").exists() {
            return Ok(Some(dir.to_string_lossy().to_string()));
        }
    }

    // macOS: check Zotero profile directory for a redirect
    #[cfg(target_os = "macos")]
    {
        let profiles_dir = home.join("Library/Application Support/Zotero/Profiles");
        if profiles_dir.exists() {
            if let Ok(entries) = std::fs::read_dir(&profiles_dir) {
                for entry in entries.flatten() {
                    let prefs_path = entry.path().join("prefs.js");
                    if prefs_path.exists() {
                        if let Ok(content) = std::fs::read_to_string(&prefs_path) {
                            for line in content.lines() {
                                if line.contains("extensions.zotero.dataDir")
                                    || line.contains("extensions.zotero.lastDataDir")
                                {
                                    // Extract path from: user_pref("...", "/path/to/dir");
                                    if let Some(start) = line.rfind('"') {
                                        let before = &line[..start];
                                        if let Some(second) = before.rfind('"') {
                                            let path_str = &line[second + 1..start];
                                            let p = PathBuf::from(path_str);
                                            if p.join("zotero.sqlite").exists() {
                                                return Ok(Some(p.to_string_lossy().to_string()));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Fallback: just check ~/Zotero
    let default = home.join("Zotero");
    if default.join("zotero.sqlite").exists() {
        return Ok(Some(default.to_string_lossy().to_string()));
    }

    Ok(None)
}

/// Validate that a directory is a valid Zotero data directory.
#[tauri::command]
pub async fn validate_zotero_dir(path: String) -> Result<bool, String> {
    let dir = PathBuf::from(&path);
    if !dir.exists() {
        return Err("Directory does not exist".to_string());
    }
    if !dir.join("zotero.sqlite").exists() {
        return Err("zotero.sqlite not found in this directory".to_string());
    }
    if !dir.join("storage").exists() {
        return Err(
            "storage/ directory not found — this may not be a Zotero data directory".to_string(),
        );
    }
    Ok(true)
}

/// Scan a Zotero library and return statistics without importing.
#[tauri::command]
pub async fn scan_zotero_library(path: String) -> Result<ZoteroScanResult, String> {
    zoro_storage::zotero_legacy::scan_library(path)
}

/// Import the Zotero library into Zoro.
#[tauri::command]
pub async fn import_zotero_library(
    state: State<'_, AppState>,
    app: AppHandle,
    options: ZoteroImportOptions,
) -> Result<ZoteroImportResult, String> {
    let progress = |phase: &str, current: usize, total: usize, message: &str| {
        emit_progress(&app, phase, current, total, message)
    };
    let import = LegacyImport::prepare(&options, &progress)?;
    let db = state
        .db
        .lock()
        .map_err(|e| format!("DB lock error: {}", e))?;
    import.apply(&db.conn, &state.data_dir, &options, &progress)
}

fn dirs_home() -> Option<PathBuf> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .map(PathBuf::from)
}

fn emit_progress(app: &AppHandle, phase: &str, current: usize, total: usize, message: &str) {
    let _ = app.emit(
        "zotero-import-progress",
        ZoteroImportProgress {
            phase: phase.to_string(),
            current,
            total,
            message: message.to_string(),
        },
    );
}

/// Incremental read-only mode is independent of the historical one-shot import.
#[tauri::command]
pub async fn zotero_sync_libraries(
    path: String,
) -> Result<Vec<zoro_storage::zotero_sync::Library>, String> {
    tokio::task::spawn_blocking(move || {
        zoro_storage::zotero_sync::scan(Path::new(&path)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn zotero_incremental_sync(
    state: State<'_, AppState>,
    app: AppHandle,
    options: zoro_storage::zotero_sync::SyncOptions,
) -> Result<zoro_storage::zotero_sync::SyncResult, String> {
    let data = state.data_dir.clone();
    let gate = state.zotero_sync_gate.clone().lock_owned().await;
    let result = tokio::task::spawn_blocking(move || {
        let _gate = gate;
        // Own SQLite connection so local reading/UI does not wait for hashing
        // large attachments under the shared AppState database mutex.
        let db = zoro_db::Database::open(&data.join("library.db")).map_err(|e| e.to_string())?;
        zoro_storage::zotero_sync::synchronize(&db, &data, &options).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("library-updated", ());
    Ok(result)
}
#[tauri::command]
pub async fn zotero_links(
    state: State<'_, AppState>,
    paper_id: String,
) -> Result<Vec<zoro_db::queries::zotero_sync::Link>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    zoro_db::queries::zotero_sync::for_paper(&db.conn, &paper_id).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn zotero_open_item(
    state: State<'_, AppState>,
    paper_id: String,
    library_id: String,
    item_key: String,
) -> Result<(), String> {
    let uri = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let link = zoro_db::queries::zotero_sync::get(&db.conn, &library_id, &item_key, "")
            .map_err(|e| e.to_string())?
            .filter(|l| l.paper_id == paper_id)
            .ok_or("Zotero identity is not associated with this paper")?;
        zoro_storage::zotero_sync::select_uri(&link).ok_or("Invalid Zotero identity")?
    };
    open::that_detached(uri).map_err(|e| e.to_string())
}
