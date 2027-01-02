// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import type { ConfigOptionInfo } from "./commands";
import {
	type ChatMessage,
	addMessageToTree,
	getActiveBranchFromRoots,
} from "./conversationTree.ts";
export interface AgentUpdate {
	kind: string;
	session_id: string;
	text?: string;
	tool_call_id?: string;
	title?: string;
	status?: string;
	content_text?: string;
	raw_input?: string;
	raw_output?: string;
	stop_reason?: string;
	message?: string;
	entries?: { content: string; status: string }[];
	config_options?: ConfigOptionInfo[];
}

export interface ChatUpdate {
	kind: string;
	text?: string;
	tool_call_id?: string;
	name?: string;
	arguments?: string;
	needs_confirmation?: boolean;
	result?: string;
	is_error?: boolean;
	stop_reason?: string;
	message?: string;
}

export interface StreamState {
	messageMap: Record<string, ChatMessage>;
	rootMessageIds: string[];
	activeLeafId: string | null;
	streaming: boolean;
	configOptions?: ConfigOptionInfo[];
}
type Identity = () => Pick<ChatMessage, "id" | "timestamp">;
type NewMessage = Omit<
	ChatMessage,
	"id" | "timestamp" | "parentId" | "childrenIds"
>;

function append(
	state: StreamState,
	message: NewMessage,
	identity: Identity,
): Partial<StreamState> {
	const node: ChatMessage = {
		...identity(),
		...message,
		parentId: state.activeLeafId,
		childrenIds: [],
	};
	return {
		...addMessageToTree(state.messageMap, state.rootMessageIds, node),
		activeLeafId: node.id,
	};
}
function chunk(
	state: StreamState,
	role: "agent" | "thought",
	text: string,
	identity: Identity,
): Partial<StreamState> {
	const branch = getActiveBranchFromRoots(
		state.messageMap,
		state.rootMessageIds,
		state.activeLeafId,
	);
	const last = branch[branch.length - 1];
	if (last?.role === role)
		return {
			messageMap: {
				...state.messageMap,
				[last.id]: { ...last, text: last.text + text },
			},
		};
	return append(state, { role, text }, identity);
}
export function patchTool(
	state: StreamState,
	toolCallId: string | undefined,
	patch: (message: ChatMessage) => Partial<ChatMessage>,
): Partial<StreamState> {
	if (!toolCallId) return {};
	const nodes = Object.values(state.messageMap);
	for (let i = nodes.length - 1; i >= 0; i--) {
		const message = nodes[i];
		if (message.role === "tool" && message.toolCallId === toolCallId)
			return {
				messageMap: {
					...state.messageMap,
					[message.id]: { ...message, ...patch(message) },
				},
			};
	}
	return {};
}
function finish(state: StreamState): Partial<StreamState> {
	const updatedMap = { ...state.messageMap };
	for (const [id, msg] of Object.entries(updatedMap)) {
		if (
			msg.role === "tool" &&
			msg.toolStatus !== "completed" &&
			msg.toolStatus !== "error"
		)
			updatedMap[id] = { ...msg, toolStatus: "completed" };
	}
	return { streaming: false, messageMap: updatedMap };
}
function fail(
	state: StreamState,
	message: string | undefined,
	identity: Identity,
): Partial<StreamState> {
	return {
		...append(
			state,
			{ role: "error", text: message ?? "Unknown error" },
			identity,
		),
		streaming: false,
	};
}

export function reduceAgentEvent(
	state: StreamState,
	update: AgentUpdate,
	identity: Identity,
): Partial<StreamState> {
	switch (update.kind) {
		case "text_chunk":
			return chunk(state, "agent", update.text ?? "", identity);
		case "thought_chunk":
			return chunk(state, "thought", update.text ?? "", identity);
		case "tool_call":
			return append(
				state,
				{
					role: "tool",
					text: "",
					toolCallId: update.tool_call_id,
					toolTitle: update.title ?? "",
					toolStatus: update.status ?? "pending",
					toolArguments: update.raw_input,
					toolResult: update.raw_output,
				},
				identity,
			);
		case "tool_call_update":
			return patchTool(state, update.tool_call_id, (m) => ({
				toolStatus: update.status ?? m.toolStatus,
				text: update.content_text ?? m.text,
				toolArguments: update.raw_input ?? m.toolArguments,
				toolResult: update.raw_output ?? m.toolResult,
			}));
		case "plan":
			return append(
				state,
				{ role: "plan", text: "", planEntries: update.entries },
				identity,
			);
		case "config_options":
			return update.config_options
				? { configOptions: update.config_options }
				: {};
		case "prompt_done":
			return finish(state);
		case "error":
			return fail(state, update.message, identity);
		default:
			return {};
	}
}
export function reduceChatEvent(
	state: StreamState,
	update: ChatUpdate,
	identity: Identity,
): Partial<StreamState> {
	switch (update.kind) {
		case "text_chunk":
			return chunk(state, "agent", update.text ?? "", identity);
		case "tool_call":
			return append(
				state,
				{
					role: "tool",
					text: "",
					toolCallId: update.tool_call_id,
					toolTitle: update.name ?? "",
					toolStatus: update.needs_confirmation
						? "pending_confirmation"
						: "running",
					toolArguments: update.arguments,
					needsConfirmation: update.needs_confirmation,
				},
				identity,
			);
		case "tool_result":
			return patchTool(state, update.tool_call_id, () => ({
				toolStatus: update.is_error ? "error" : "completed",
				toolResult: update.result,
				needsConfirmation: false,
			}));
		case "done":
			return finish(state);
		case "error":
			return fail(state, update.message, identity);
		default:
			return {};
	}
}
