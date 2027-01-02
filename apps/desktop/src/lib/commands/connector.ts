// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export const getConnectorStatus = () =>
	invoke<{
		enabled: boolean;
		port: number;
		running: boolean;
		zotero_compat_enabled: boolean;
		zotero_compat_port: number;
		zotero_compat_running: boolean;
		zotero_compat_error: string | null;
	}>("get_connector_status");

export interface ConnectorConfigResponse {
	port: number;
	enabled: boolean;
	zotero_compat_enabled: boolean;
	zotero_compat_port: number;
}

export const getConnectorConfig = () =>
	invoke<ConnectorConfigResponse>("get_connector_config");

export const updateConnectorConfig = (input: {
	zotero_compat_enabled?: boolean;
	zotero_compat_port?: number;
}) => invoke<ConnectorConfigResponse>("update_connector_config", { input });

export interface ProxyResponse {
	status: number;
	headers: Record<string, string>;
	body: string;
}

export const httpProxyGet = (url: string, headers?: Record<string, string>) =>
	invoke<ProxyResponse>("http_proxy_get", { url, headers: headers ?? null });
