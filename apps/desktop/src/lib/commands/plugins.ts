// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export interface PluginManifestResponse {
	id: string;
	name: string;
	version: string;
	description: string;
	author: string | null;
	icon: string | null;
	min_host_version: string | null;
	main: string;
	style: string | null;
	permissions: string[];
	contributions: {
		reader_sidebar_tabs: ContributionItemResponse[];
		reader_toolbar_actions: ContributionItemResponse[];
		reader_overlays: OverlayContributionResponse[];
		settings_sections: ContributionItemResponse[];
		sidebar_nav_items: ContributionItemResponse[];
	};
}

export interface ContributionItemResponse {
	id: string;
	titleKey: string;
	icon: string;
	component: string;
}

export interface OverlayContributionResponse {
	id: string;
	trigger: string;
	component: string;
}

export interface PluginInfoResponse {
	manifest: PluginManifestResponse;
	mode: "installed" | "dev";
	path: string;
	enabled: boolean;
}

export const listPlugins = () => invoke<PluginInfoResponse[]>("list_plugins");

export const installPluginFromFile = (zcxPath: string) =>
	invoke<PluginInfoResponse>("install_plugin_from_file", { zcxPath });

export const uninstallPlugin = (pluginId: string) =>
	invoke<void>("uninstall_plugin", { pluginId });

export const togglePlugin = (pluginId: string, enabled: boolean) =>
	invoke<void>("toggle_plugin", { pluginId, enabled });

export const loadDevPlugin = (folderPath: string) =>
	invoke<PluginInfoResponse>("load_dev_plugin", { folderPath });

export const unloadDevPlugin = (pluginId: string) =>
	invoke<void>("unload_dev_plugin", { pluginId });

export const reloadDevPlugin = (pluginId: string) =>
	invoke<PluginInfoResponse>("reload_dev_plugin", { pluginId });

export const pluginStorageGet = (pluginId: string, key: string) =>
	invoke<string | null>("plugin_storage_get", { pluginId, key });

export const pluginStorageSet = (
	pluginId: string,
	key: string,
	value: string,
) => invoke<void>("plugin_storage_set", { pluginId, key, value });

export const pluginStorageDelete = (pluginId: string, key: string) =>
	invoke<void>("plugin_storage_delete", { pluginId, key });

export interface PluginAiChatInput {
	messages: Array<{ role: string; content: string }>;
	model?: string;
	providerId?: string;
	temperature?: number;
	maxTokens?: number;
}

export interface PluginModelInfo {
	id: string;
	name: string;
	models: string[];
}

export const pluginAiChat = (input: PluginAiChatInput) =>
	invoke<string>("plugin_ai_chat", { input });

export const pluginAiChatStream = (
	input: PluginAiChatInput,
	requestId: string,
) => invoke<void>("plugin_ai_chat_stream", { input, requestId });

export const pluginAiGetModels = () =>
	invoke<PluginModelInfo[]>("plugin_ai_get_models");
