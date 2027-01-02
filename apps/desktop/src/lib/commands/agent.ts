// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export interface AgentInfoResponse {
	name: string;
	title: string;
	description: string;
	hasSession: boolean;
}

export interface ImageInput {
	base64Data: string;
	mimeType: string;
}

export const acpListAgents = () =>
	invoke<AgentInfoResponse[]>("acp_list_agents");

export const acpStartSession = (agentName: string, cwd?: string) =>
	invoke<string>("acp_start_session", { agentName, cwd: cwd ?? null });

export const acpGetPaperDir = (paperId: string) =>
	invoke<string>("acp_get_paper_dir", { paperId });

export const acpSendPrompt = (
	agentName: string,
	message: string,
	images?: ImageInput[],
) =>
	invoke<void>("acp_send_prompt", {
		agentName,
		message,
		images: images ?? null,
	});

export const acpCancelPrompt = (agentName: string) =>
	invoke<void>("acp_cancel_prompt", { agentName });

export const acpStopSession = (agentName: string) =>
	invoke<void>("acp_stop_session", { agentName });

export interface ConfigOptionValue {
	value: string;
	name: string;
	description: string | null;
}

export interface ConfigOptionInfo {
	id: string;
	name: string;
	description: string | null;
	category: string | null;
	current_value: string;
	options: ConfigOptionValue[];
}

export const acpSetConfigOption = (
	agentName: string,
	configId: string,
	value: string,
) =>
	invoke<ConfigOptionInfo[]>("acp_set_config_option", {
		agentName,
		configId,
		value,
	});

export interface SaveAgentConfigInput {
	name: string;
	title: string;
	command: string;
	args: string[];
}

export const acpSaveAgentConfig = (agents: SaveAgentConfigInput[]) =>
	invoke<void>("acp_save_agent_config", { agents });

export interface ChatSessionMeta {
	id: string;
	agentName: string;
	title: string;
	messageCount: number;
	createdAt: string;
	updatedAt: string;
	cwd: string | null;
}

export interface ChatSessionFile {
	id: string;
	agentName: string;
	title: string;
	messages: Record<string, unknown>[];
	createdAt: string;
	updatedAt: string;
	cwd?: string | null;
}

export const acpListChatSessions = () =>
	invoke<ChatSessionMeta[]>("acp_list_chat_sessions");

export const acpSaveChatSession = (session: ChatSessionFile) =>
	invoke<void>("acp_save_chat_session", { session });

export const acpLoadChatSession = (sessionId: string) =>
	invoke<ChatSessionFile>("acp_load_chat_session", { sessionId });

export const acpDeleteChatSession = (sessionId: string) =>
	invoke<void>("acp_delete_chat_session", { sessionId });

export interface SystemPromptPreset {
	name: string;
	prompt: string;
}

export interface ProviderInfo {
	id: string;
	name: string;
	models: string[];
}

export interface ChatConfigResponse {
	activePreset: string;
	confirmToolCalls: boolean;
	aiConfigured: boolean;
	defaultModel: string;
	presets: SystemPromptPreset[];
	providers: ProviderInfo[];
}

export interface UpdateChatConfigInput {
	activePreset?: string;
	confirmToolCalls?: boolean;
	presets?: SystemPromptPreset[];
}

export interface ChatHistoryMessage {
	role: string;
	content: string;
}

export interface ChatSendInput {
	messages: ChatHistoryMessage[];
	userMessage: string;
	images?: ImageInput[];
	systemPrompt: string;
	paperId?: string | null;
	model?: string | null;
	providerId?: string | null;
	confirmWrites: boolean;
}

export const chatGetConfig = () =>
	invoke<ChatConfigResponse>("chat_get_config");

export const chatUpdateConfig = (input: UpdateChatConfigInput) =>
	invoke<void>("chat_update_config", { input });

export const chatSendMessage = (input: ChatSendInput) =>
	invoke<void>("chat_send_message", { input });

export const chatConfirmTool = (approved: boolean) =>
	invoke<void>("chat_confirm_tool", { approved });

export const chatCancel = () => invoke<void>("chat_cancel");
