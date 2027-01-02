// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import type { ChatSendInput, SystemPromptPreset } from "./commands";
import {
	type ChatMessage,
	buildContextSummary,
	findLastIndex,
} from "./conversationTree.ts";
interface ChatSettings {
	chatPresets: SystemPromptPreset[];
	chatActivePreset: string;
	chatPaperId: string | null;
	chatModel: string;
	chatProviderId: string | null;
	chatConfirmWrites: boolean;
}
type PromptRequest =
	| { kind: "chat"; input: ChatSendInput }
	| { kind: "acp"; text: string };

/** Build an identical request for send, edited sibling and regeneration. */
export function buildConversationPrompt(
	branch: ChatMessage[],
	user: ChatMessage,
	isChat: boolean,
	settings: ChatSettings,
): PromptRequest {
	const separator = findLastIndex(branch, (m) => m.role === "separator");
	const segment = separator >= 0 ? branch.slice(separator + 1) : branch;
	const prior = separator >= 0 ? branch.slice(0, separator) : [];
	if (!isChat) {
		const summary =
			prior.length && segment.filter((m) => m.role === "user").length <= 1
				? buildContextSummary(prior)
				: null;
		return {
			kind: "acp",
			text: summary
				? `[Previous conversation context]\n${summary}\n[End of context]\n\n${user.text}`
				: user.text,
		};
	}
	const history = segment
		.filter((m) => m.role === "user" || m.role === "agent")
		.map((m) => ({
			role: m.role === "agent" ? "assistant" : "user",
			content: m.text,
		}));
	if (prior.length > 0 && history.length <= 1) {
		const summary = buildContextSummary(prior);
		if (summary)
			history.unshift(
				{
					role: "assistant",
					content:
						"I have the context from your previous conversation. How can I help?",
				},
				{
					role: "user",
					content: `[Previous conversation context]\n${summary}\n[End of context]`,
				},
			);
	}
	return {
		kind: "chat",
		input: {
			messages: history.slice(0, -1),
			userMessage: user.text,
			images: user.images?.length ? user.images : undefined,
			systemPrompt:
				settings.chatPresets.find((p) => p.name === settings.chatActivePreset)
					?.prompt ?? "",
			paperId: settings.chatPaperId ?? null,
			model: settings.chatModel || null,
			providerId: settings.chatProviderId ?? null,
			confirmWrites: settings.chatConfirmWrites,
		},
	};
}
