// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export interface LogEntry {
	id: number;
	timestamp: string;
	level: string;
	target: string;
	message: string;
}

export const getLogs = (sinceId?: number) =>
	invoke<LogEntry[]>("get_logs", { sinceId: sinceId ?? null });

export const setDebugMode = (enabled: boolean) =>
	invoke<void>("set_debug_mode", { enabled });

export const clearLogs = () => invoke<void>("clear_logs");

export const pushFrontendLog = (
	level: string,
	source: string,
	message: string,
) => invoke<void>("push_frontend_log", { level, source, message });

export interface LogConfigResponse {
	logToFile: boolean;
	logRetentionDays: number;
}

export const getLogConfig = () => invoke<LogConfigResponse>("get_log_config");

export const updateLogConfig = (
	logToFile?: boolean,
	logRetentionDays?: number,
) =>
	invoke<void>("update_log_config", {
		logToFile: logToFile ?? null,
		logRetentionDays: logRetentionDays ?? null,
	});

export interface HtmlFetchConfigResponse {
	autoFetchArxivHtml: boolean;
	htmlFetchConcurrency: number;
	htmlFetchDelaySecs: number;
}

export const getHtmlFetchConfig = () =>
	invoke<HtmlFetchConfigResponse>("get_html_fetch_config");

export const updateHtmlFetchConfig = (
	autoFetchArxivHtml?: boolean,
	htmlFetchConcurrency?: number,
	htmlFetchDelaySecs?: number,
) =>
	invoke<void>("update_html_fetch_config", {
		autoFetchArxivHtml: autoFetchArxivHtml ?? null,
		htmlFetchConcurrency: htmlFetchConcurrency ?? null,
		htmlFetchDelaySecs: htmlFetchDelaySecs ?? null,
	});

export const fetchAllMissingArxivHtml = () =>
	invoke<number>("fetch_all_missing_arxiv_html");

export interface ProxyConfigResponse {
	enabled: boolean;
	url: string;
	noProxy: string;
}

export const getProxyConfig = () =>
	invoke<ProxyConfigResponse>("get_proxy_config");

export const updateProxyConfig = (
	enabled?: boolean,
	url?: string,
	noProxy?: string,
) =>
	invoke<void>("update_proxy_config", {
		enabled: enabled ?? null,
		url: url ?? null,
		noProxy: noProxy ?? null,
	});

export interface ProxyTestResult {
	success: boolean;
	status: number | null;
	latencyMs: number;
	error: string | null;
}

export const testProxyConnection = (
	url: string,
	proxyUrl: string,
	noProxy: string,
) =>
	invoke<ProxyTestResult>("test_proxy_connection", {
		url,
		proxyUrl,
		noProxy,
	});

export interface UpdateCheckResponse {
	available: boolean;
	version: string;
	body: string;
	currentVersion: string;
}

export interface UpdaterConfigResponse {
	autoCheck: boolean;
	skippedVersion: string;
}

export const checkForUpdate = () =>
	invoke<UpdateCheckResponse>("check_for_update");

export const installUpdate = () => invoke<void>("install_update");

export const getUpdaterConfig = () =>
	invoke<UpdaterConfigResponse>("get_updater_config");

export const updateUpdaterConfig = (
	autoCheck?: boolean | null,
	skippedVersion?: string | null,
) =>
	invoke<void>("update_updater_config", {
		autoCheck: autoCheck ?? null,
		skippedVersion: skippedVersion ?? null,
	});

export const setMenuLanguage = (lang: string) =>
	invoke<void>("set_menu_language", { lang });
