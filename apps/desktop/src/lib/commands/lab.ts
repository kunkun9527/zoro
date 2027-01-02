// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";
import { type ConfigOptionInfo } from "./agent";

export interface AcpProxyWorkerInfo {
	index: number;
	status: "warming" | "idle" | "busy" | "error";
}

export interface AcpProxyStatus {
	running: boolean;
	/** True while the proxy is being auto-started at app launch. */
	starting: boolean;
	port: number;
	listenAddr: string;
	workerCount: number;
	queueSize: number;
	workers: AcpProxyWorkerInfo[];
}

export interface AcpProxyConfig {
	enabled: boolean;
	agentName: string;
	modeConfigId: string;
	modeValue: string;
	modelConfigId: string;
	modelValue: string;
	workerCount: number;
	port: number;
	lanAccess: boolean;
	accessToken: string;
}

export const acpProxyGetConfig = () =>
	invoke<AcpProxyConfig>("acp_proxy_get_config");

export const acpProxyUpdateConfig = (config: AcpProxyConfig) =>
	invoke<void>("acp_proxy_update_config", { config });

export const acpProxyGetStatus = () =>
	invoke<AcpProxyStatus>("acp_proxy_get_status");

export const acpProxyStart = () => invoke<AcpProxyStatus>("acp_proxy_start");

export const acpProxyStop = () => invoke<void>("acp_proxy_stop");

export const acpProxySetEnabled = (enabled: boolean) =>
	invoke<AcpProxyStatus>("acp_proxy_set_enabled", { enabled });

export const acpProxyFetchConfigOptions = (agentName: string) =>
	invoke<ConfigOptionInfo[]>("acp_proxy_fetch_config_options", { agentName });

export const acpProxyGetOptionsCache = () =>
	invoke<Record<string, ConfigOptionInfo[]>>("acp_proxy_get_options_cache");

export const acpProxySaveOptionsCache = (
	cache: Record<string, ConfigOptionInfo[]>,
) => invoke<void>("acp_proxy_save_options_cache", { cache });

export const acpProxyApplyConfigOption = (configId: string, value: string) =>
	invoke<void>("acp_proxy_apply_config_option", { configId, value });
