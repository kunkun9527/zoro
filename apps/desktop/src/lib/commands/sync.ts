// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export interface SyncConfig {
	enabled: boolean;
	url: string;
	username: string;
	password: string;
	remote_path: string;
	device_id: string;
	device_name: string;
	interval_minutes: number;
	// Sync content options
	sync_collections: boolean;
	sync_tags: boolean;
	sync_annotations: boolean;
	sync_reader_state: boolean;
	sync_notes: boolean;
	sync_attachments: boolean;
	max_file_size_mb: number;
	pdf_download_mode: string; // "on_demand" | "full"
	// Conflict strategy
	conflict_strategy: string; // "auto_merge" | "prefer_local" | "prefer_remote"
}

export interface SyncProgress {
	phase: string;
	current: number;
	total: number;
	message: string;
}

export interface DeviceSyncInfo {
	device_id: string;
	device_name: string;
	last_sync_time: string | null;
	last_sequence: number;
}

export interface SyncStatus {
	enabled: boolean;
	syncing: boolean;
	last_sync_time: string | null;
	last_error: string | null;
	progress: SyncProgress | null;
	devices: DeviceSyncInfo[];
}

export const testWebdavConnection = (
	url: string,
	username: string,
	password: string,
) => invoke<string>("test_webdav_connection", { url, username, password });

export const saveSyncConfig = (config: SyncConfig) =>
	invoke<void>("save_sync_config", { config });

export const triggerSync = () => invoke<void>("trigger_sync");

export interface SyncConfigResponse {
	enabled: boolean;
	url: string;
	username: string;
	password_set: boolean;
	remote_path: string;
	interval_minutes: number;
	device_id: string;
	device_name: string;
	sync_collections: boolean;
	sync_tags: boolean;
	sync_annotations: boolean;
	sync_reader_state: boolean;
	sync_notes: boolean;
	sync_attachments: boolean;
	max_file_size_mb: number;
	pdf_download_mode: string;
	conflict_strategy: string;
}

export const getSyncConfig = () =>
	invoke<SyncConfigResponse>("get_sync_config");

export const getSyncStatus = () => invoke<SyncStatus>("get_sync_status");

export const downloadPaperFile = (paperId: string, fileType: string) =>
	invoke<string>("download_paper_file", { paperId, fileType });

export const cancelSync = () => invoke<void>("cancel_sync");
