// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import {
	type ChatMessage,
	addMessageToTree,
	chatTitle,
	findDeepestLeaf,
	findLastIndex,
	getActiveBranchFromRoots,
	getPathToRoot,
	restoreConversation,
	treeToFlat,
} from "@/lib/conversationTree";
export type { ChatMessage } from "@/lib/conversationTree";
import * as commands from "@/lib/commands";
import type {
	AgentInfoResponse,
	ChatSessionMeta,
	ConfigOptionInfo,
	ImageInput,
	ProviderInfo,
	SystemPromptPreset,
} from "@/lib/commands";
import {
	type AgentUpdate,
	type ChatUpdate,
	reduceAgentEvent,
	reduceChatEvent,
} from "@/lib/conversationEvents";
import { buildConversationPrompt } from "@/lib/conversationPrompt";
import { logger } from "@/lib/logger";
import { RevisionFence } from "@/lib/revisionFence";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";

export const CHAT_AGENT_NAME = "__chat__";

interface AgentState {
	agents: AgentInfoResponse[];
	activeAgentName: string | null;
	sessionId: string | null;
	activeCwd: string | null;
	// Tree-based message storage
	messageMap: Record<string, ChatMessage>;
	rootMessageIds: string[];
	activeLeafId: string | null;
	streaming: boolean;
	connecting: boolean;
	error: string | null;
	configOptions: ConfigOptionInfo[];

	chatSessions: ChatSessionMeta[];
	activeChatId: string | null;

	// Chat-mode specific
	chatPresets: SystemPromptPreset[];
	chatActivePreset: string;
	chatConfirmWrites: boolean;
	chatModel: string;
	chatProviderId: string | null;
	chatProviders: ProviderInfo[];
	chatConfigLoaded: boolean;
	chatPaperId: string | null;

	fetchAgents: () => Promise<void>;
	startSession: (agentName: string, cwd?: string) => Promise<void>;
	sendPrompt: (text: string, images?: ImageInput[]) => Promise<void>;
	cancelPrompt: () => Promise<void>;
	stopSession: () => Promise<void>;
	clearMessages: () => void;
	setConfigOption: (configId: string, value: string) => Promise<void>;

	fetchChatSessions: () => Promise<void>;
	newChat: () => void;
	switchChat: (chatId: string) => Promise<void>;
	deleteChat: (chatId: string) => Promise<void>;
	saveCurrentChat: () => Promise<void>;

	// Chat-mode actions
	startChat: (paperId?: string, cwd?: string) => Promise<void>;
	confirmTool: (approved: boolean) => Promise<void>;
	fetchChatConfig: () => Promise<void>;
	setChatActivePreset: (name: string) => void;
	setChatModel: (model: string) => void;
	setChatProvider: (providerId: string | null, model?: string) => void;

	// Branching actions
	editAndRegenerate: (
		messageId: string,
		newText: string,
		images?: ImageInput[],
	) => Promise<void>;
	regenerateLastResponse: () => Promise<void>;
	switchSibling: (messageId: string, direction: "prev" | "next") => void;

	// Computed: get active branch as flat array for rendering
	getActiveBranch: () => ChatMessage[];
	// Get sibling info for branch navigation UI
	getSiblingInfo: (
		messageId: string,
	) => { index: number; total: number } | null;
}

let eventUnlisten: (() => void) | null = null;
let chatStartLock = false;
let msgCounter = 0;
const chatNavigation = new RevisionFence();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function nextMsgId(): string {
	return `msg-${++msgCounter}-${Date.now()}`;
}

function generateChatId(): string {
	return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function scheduleSave(get: () => AgentState) {
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		get().saveCurrentChat();
	}, 1500);
}

/** All three user actions dispatch the same branch/segment projection. A
 * rejected command is allowed to settle only the conversation that issued it. */
async function dispatchPrompt(
	get: () => AgentState,
	set: (patch: Partial<AgentState>) => void,
	user: ChatMessage,
	agentName: string,
) {
	const origin = get();
	const epoch = chatNavigation.current;
	const request = buildConversationPrompt(
		getPathToRoot(origin.messageMap, user.id),
		user,
		agentName === CHAT_AGENT_NAME,
		origin,
	);
	try {
		if (request.kind === "chat") await commands.chatSendMessage(request.input);
		else await commands.acpSendPrompt(agentName, request.text, user.images);
	} catch (error) {
		const current = get();
		if (
			!chatNavigation.isCurrent(epoch) ||
			current.activeChatId !== origin.activeChatId ||
			current.activeAgentName !== agentName ||
			!current.messageMap[user.id]
		) {
			logger.warn(
				"agent",
				"Prompt failed after its conversation changed",
				error,
			);
			return;
		}
		const message: ChatMessage = {
			id: nextMsgId(),
			role: "error",
			text: String(error),
			timestamp: Date.now(),
			parentId: user.id,
			childrenIds: [],
		};
		const tree = addMessageToTree(
			current.messageMap,
			current.rootMessageIds,
			message,
		);
		const onBranch =
			current.activeLeafId !== null &&
			getPathToRoot(current.messageMap, current.activeLeafId).some(
				(m) => m.id === user.id,
			);
		set({
			...tree,
			streaming: false,
			...(onBranch ? { activeLeafId: message.id } : {}),
		});
	}
}

export const useAgentStore = create<AgentState>((set, get) => ({
	agents: [],
	activeAgentName: null,
	sessionId: null,
	activeCwd: null,
	messageMap: {},
	rootMessageIds: [],
	activeLeafId: null,
	streaming: false,
	connecting: false,
	error: null,
	configOptions: [],

	chatSessions: [],
	activeChatId: null,

	chatPresets: [],
	chatActivePreset: "",
	chatConfirmWrites: true,
	chatModel: "",
	chatProviderId: null,
	chatProviders: [],
	chatConfigLoaded: false,
	chatPaperId: null,

	// ── Computed: active branch for rendering ────────────────────────────────

	getActiveBranch: () => {
		const { messageMap, rootMessageIds, activeLeafId } = get();
		return getActiveBranchFromRoots(messageMap, rootMessageIds, activeLeafId);
	},

	getSiblingInfo: (messageId: string) => {
		const { messageMap } = get();
		const msg = messageMap[messageId];
		if (!msg) return null;

		if (!msg.parentId) {
			// Root-level message
			const { rootMessageIds } = get();
			const idx = rootMessageIds.indexOf(messageId);
			if (idx === -1 || rootMessageIds.length <= 1) return null;
			return { index: idx, total: rootMessageIds.length };
		}

		const parent = messageMap[msg.parentId];
		if (!parent || parent.childrenIds.length <= 1) return null;

		const idx = parent.childrenIds.indexOf(messageId);
		if (idx === -1) return null;
		return { index: idx, total: parent.childrenIds.length };
	},

	// ── Branch navigation ────────────────────────────────────────────────────

	switchSibling: (messageId: string, direction: "prev" | "next") => {
		const { messageMap, rootMessageIds } = get();
		const msg = messageMap[messageId];
		if (!msg) return;

		let siblingIds: string[];
		if (!msg.parentId) {
			siblingIds = rootMessageIds;
		} else {
			const parent = messageMap[msg.parentId];
			if (!parent) return;
			siblingIds = parent.childrenIds;
		}

		const currentIdx = siblingIds.indexOf(messageId);
		if (currentIdx === -1) return;

		const newIdx = direction === "prev" ? currentIdx - 1 : currentIdx + 1;
		if (newIdx < 0 || newIdx >= siblingIds.length) return;

		const newSiblingId = siblingIds[newIdx];
		// Navigate to the deepest leaf of the new sibling's subtree
		const newLeafId = findDeepestLeaf(messageMap, newSiblingId);
		set({ activeLeafId: newLeafId });
		scheduleSave(get);
	},

	// ── Edit and regenerate ──────────────────────────────────────────────────

	editAndRegenerate: async (
		messageId: string,
		newText: string,
		images?: ImageInput[],
	) => {
		const { activeAgentName, messageMap, rootMessageIds } = get();
		if (!activeAgentName) return;

		const originalMsg = messageMap[messageId];
		if (!originalMsg || originalMsg.role !== "user") return;

		// Create a new user message as sibling (same parent as original)
		const newUserMsg: ChatMessage = {
			id: nextMsgId(),
			role: "user",
			text: newText,
			images,
			timestamp: Date.now(),
			parentId: originalMsg.parentId,
			childrenIds: [],
		};

		// Add the new user message to the tree
		const { messageMap: updatedMap, rootMessageIds: updatedRoots } =
			addMessageToTree(messageMap, rootMessageIds, newUserMsg);

		set({
			messageMap: updatedMap,
			rootMessageIds: updatedRoots,
			activeLeafId: newUserMsg.id,
			streaming: true,
			error: null,
		});

		scheduleSave(get);

		await dispatchPrompt(get, set, newUserMsg, activeAgentName);
	},

	regenerateLastResponse: async () => {
		const { activeAgentName, messageMap, rootMessageIds, activeLeafId } = get();
		if (!activeAgentName || !activeLeafId) return;

		// Find the last agent message in the active branch, then find its parent (user message)
		const branch = getActiveBranchFromRoots(
			messageMap,
			rootMessageIds,
			activeLeafId,
		);
		// Find the last user message in the branch
		const lastUserIdx = findLastIndex(branch, (m) => m.role === "user");
		if (lastUserIdx === -1) return;

		const lastUserMsg = branch[lastUserIdx];

		// Create a placeholder to indicate we're regenerating from this user message
		// The event handler will create the new agent response as a new child of the user msg
		// We just need to set activeLeafId to the user message so new responses attach there
		set({
			activeLeafId: lastUserMsg.id,
			streaming: true,
			error: null,
		});

		await dispatchPrompt(get, set, lastUserMsg, activeAgentName);
	},

	// ── Core actions ─────────────────────────────────────────────────────────

	fetchAgents: async () => {
		try {
			const agents = await commands.acpListAgents();
			set({ agents });
		} catch (e) {
			logger.error("agent", "Failed to fetch agents", e);
		}
	},

	fetchChatConfig: async () => {
		try {
			const cfg = await commands.chatGetConfig();
			const providers = cfg.providers ?? [];
			set({
				chatPresets: cfg.presets,
				chatActivePreset: cfg.activePreset,
				chatConfirmWrites: cfg.confirmToolCalls,
				chatModel: cfg.defaultModel,
				chatProviders: providers,
				chatProviderId: providers.length > 0 ? providers[0].id : null,
				chatConfigLoaded: true,
			});
		} catch (e) {
			logger.error("agent", "Failed to fetch chat config", e);
		}
	},

	startChat: async (paperId?: string, cwd?: string) => {
		const newPaperId = paperId ?? null;

		if (chatStartLock) return;

		if (get().activeAgentName === CHAT_AGENT_NAME && eventUnlisten) {
			if (get().chatPaperId === newPaperId) {
				const newCwd = cwd ?? null;
				if (get().activeCwd !== newCwd) {
					set({ activeCwd: newCwd });
				}
				return;
			}
		}

		chatStartLock = true;
		try {
			const {
				activeChatId,
				messageMap,
				rootMessageIds,
				activeLeafId,
				chatConfigLoaded,
				activeAgentName,
			} = get();

			if (!chatConfigLoaded) {
				await get().fetchChatConfig();
			}

			if (eventUnlisten) {
				eventUnlisten();
				eventUnlisten = null;
			}

			const unlisten = await listen<ChatUpdate>("chat-update", (event) => {
				handleChatUpdate(event.payload, set, get);
			});
			eventUnlisten = unlisten;

			// Preserve messages with a separator when switching from ACP to Chat
			const switchingFromAcp =
				activeAgentName && activeAgentName !== CHAT_AGENT_NAME;

			let newMap = switchingFromAcp ? { ...messageMap } : {};
			let newRoots = switchingFromAcp ? [...rootMessageIds] : [];
			let newLeaf = switchingFromAcp ? activeLeafId : null;

			if (switchingFromAcp) {
				const sepMsg: ChatMessage = {
					id: nextMsgId(),
					role: "separator",
					text: "Switched to Chat mode",
					timestamp: Date.now(),
					parentId: activeLeafId,
					childrenIds: [],
				};
				const result = addMessageToTree(newMap, newRoots, sepMsg);
				newMap = result.messageMap;
				newRoots = result.rootMessageIds;
				newLeaf = sepMsg.id;
			}

			const chatId = activeChatId ?? generateChatId();
			set({
				activeAgentName: CHAT_AGENT_NAME,
				sessionId: CHAT_AGENT_NAME,
				activeCwd: cwd ?? null,
				messageMap: newMap,
				rootMessageIds: newRoots,
				activeLeafId: newLeaf,
				connecting: false,
				error: null,
				configOptions: [],
				activeChatId: chatId,
				chatPaperId: paperId ?? null,
			});
		} finally {
			chatStartLock = false;
		}
	},

	startSession: async (agentName: string, cwd?: string) => {
		if (agentName === CHAT_AGENT_NAME) {
			return get().startChat(undefined, cwd);
		}

		const {
			activeChatId,
			messageMap,
			rootMessageIds,
			activeLeafId,
			activeAgentName,
		} = get();

		// Preserve messages with a separator when switching modes
		const switchingMode =
			activeAgentName &&
			activeAgentName !== agentName &&
			Object.keys(messageMap).length > 0;

		let newMap = switchingMode ? { ...messageMap } : {};
		let newRoots = switchingMode ? [...rootMessageIds] : [];
		let newLeaf = switchingMode ? activeLeafId : null;

		if (switchingMode) {
			const sepMsg: ChatMessage = {
				id: nextMsgId(),
				role: "separator",
				text: `Switched to ${agentName}`,
				timestamp: Date.now(),
				parentId: activeLeafId,
				childrenIds: [],
			};
			const result = addMessageToTree(newMap, newRoots, sepMsg);
			newMap = result.messageMap;
			newRoots = result.rootMessageIds;
			newLeaf = sepMsg.id;
		}

		const chatId = activeChatId ?? generateChatId();
		set({
			activeAgentName: agentName,
			sessionId: null,
			activeCwd: cwd ?? null,
			messageMap: newMap,
			rootMessageIds: newRoots,
			activeLeafId: newLeaf,
			connecting: true,
			error: null,
			configOptions: [],
			activeChatId: chatId,
			chatPaperId: null,
		});
		try {
			if (eventUnlisten) {
				eventUnlisten();
				eventUnlisten = null;
			}
			const unlisten = await listen<AgentUpdate>(
				"acp-session-update",
				(event) => {
					handleAgentUpdate(event.payload, set, get);
				},
			);
			eventUnlisten = unlisten;

			const sessionId = await commands.acpStartSession(agentName, cwd);
			set({ sessionId, connecting: false });
		} catch (e) {
			set({ connecting: false, error: String(e) });
		}
	},

	sendPrompt: async (text: string, images?: ImageInput[]) => {
		const { activeAgentName, messageMap, rootMessageIds, activeLeafId } = get();
		if (!activeAgentName) return;

		const userMsg: ChatMessage = {
			id: nextMsgId(),
			role: "user",
			text,
			images,
			timestamp: Date.now(),
			parentId: activeLeafId,
			childrenIds: [],
		};

		const { messageMap: newMap, rootMessageIds: newRoots } = addMessageToTree(
			messageMap,
			rootMessageIds,
			userMsg,
		);

		set({
			messageMap: newMap,
			rootMessageIds: newRoots,
			activeLeafId: userMsg.id,
			streaming: true,
			error: null,
		});

		scheduleSave(get);

		await dispatchPrompt(get, set, userMsg, activeAgentName);
	},

	cancelPrompt: async () => {
		const { activeAgentName } = get();
		if (!activeAgentName) return;
		try {
			if (activeAgentName === CHAT_AGENT_NAME) {
				await commands.chatCancel();
			} else {
				await commands.acpCancelPrompt(activeAgentName);
			}
		} catch (e) {
			logger.error("agent", "Cancel failed", e);
		}
		set({ streaming: false });
	},

	confirmTool: async (approved: boolean) => {
		try {
			await commands.chatConfirmTool(approved);
		} catch (e) {
			logger.error("agent", "Confirm tool failed", e);
		}
	},

	stopSession: async () => {
		const { activeAgentName, messageMap, activeChatId } = get();
		if (activeChatId && Object.keys(messageMap).length > 0) {
			await get().saveCurrentChat();
		}

		if (activeAgentName === CHAT_AGENT_NAME) {
			try {
				await commands.chatCancel();
			} catch (_) {
				// ignore
			}
		} else if (activeAgentName) {
			try {
				await commands.acpStopSession(activeAgentName);
			} catch (e) {
				logger.error("agent", "Stop session failed", e);
			}
		}

		if (eventUnlisten) {
			eventUnlisten();
			eventUnlisten = null;
		}
		set({
			activeAgentName: null,
			sessionId: null,
			activeCwd: null,
			streaming: false,
			configOptions: [],
			activeChatId: null,
			chatPaperId: null,
		});
	},

	clearMessages: () =>
		set({ messageMap: {}, rootMessageIds: [], activeLeafId: null }),

	setConfigOption: async (configId: string, value: string) => {
		const { activeAgentName, configOptions } = get();
		if (!activeAgentName) return;

		const prev = configOptions;
		set({
			configOptions: configOptions.map((opt) =>
				opt.id === configId ? { ...opt, current_value: value } : opt,
			),
		});

		try {
			const updated = await commands.acpSetConfigOption(
				activeAgentName,
				configId,
				value,
			);
			set({ configOptions: updated });
		} catch (e) {
			set({ configOptions: prev, error: String(e) });
		}
	},

	setChatActivePreset: (name: string) => {
		set({ chatActivePreset: name });
	},

	setChatModel: (model: string) => {
		set({ chatModel: model });
	},

	setChatProvider: (providerId: string | null, model?: string) => {
		const update: Partial<AgentState> = { chatProviderId: providerId };
		if (model !== undefined) {
			update.chatModel = model;
		}
		set(update);
	},

	fetchChatSessions: async () => {
		try {
			const chatSessions = await commands.acpListChatSessions();
			set({ chatSessions });
		} catch (e) {
			logger.error("agent", "Failed to fetch chat sessions", e);
		}
	},

	newChat: () => {
		chatNavigation.edit();
		const { messageMap, activeChatId } = get();
		if (activeChatId && Object.keys(messageMap).length > 0) {
			get().saveCurrentChat();
		}
		set({
			activeChatId: generateChatId(),
			messageMap: {},
			rootMessageIds: [],
			activeLeafId: null,
		});
	},

	switchChat: async (chatId: string) => {
		const epoch = chatNavigation.edit();
		const { activeChatId, messageMap } = get();
		if (activeChatId && Object.keys(messageMap).length > 0) {
			await get().saveCurrentChat();
		}
		try {
			const session = await commands.acpLoadChatSession(chatId);
			if (!chatNavigation.isCurrent(epoch)) return;
			const rawMessages = session.messages as unknown as ChatMessage[];

			const { messageMap, rootMessageIds, activeLeafId, repairs } =
				restoreConversation(rawMessages);
			if (repairs > 0)
				logger.warn(
					"agent",
					`Recovered saved conversation with ${repairs} invalid or repeated links`,
				);
			set({
				activeChatId: chatId,
				activeAgentName: session.agentName,
				activeCwd: session.cwd ?? null,
				messageMap,
				rootMessageIds,
				activeLeafId,
				sessionId:
					session.agentName === CHAT_AGENT_NAME ? CHAT_AGENT_NAME : null,
			});
		} catch (e) {
			logger.error("agent", "Failed to load chat session", e);
		}
	},

	deleteChat: async (chatId: string) => {
		try {
			await commands.acpDeleteChatSession(chatId);
			const { activeChatId } = get();
			if (activeChatId === chatId) {
				set({
					activeChatId: null,
					messageMap: {},
					rootMessageIds: [],
					activeLeafId: null,
				});
			}
			await get().fetchChatSessions();
		} catch (e) {
			logger.error("agent", "Failed to delete chat session", e);
		}
	},

	saveCurrentChat: async () => {
		const {
			activeChatId,
			activeAgentName,
			activeCwd,
			messageMap,
			rootMessageIds,
			activeLeafId,
		} = get();
		if (
			!activeChatId ||
			!activeAgentName ||
			Object.keys(messageMap).length === 0
		)
			return;

		const existing = get().chatSessions.find((s) => s.id === activeChatId);
		const now = new Date().toISOString();
		const msgCount = Object.keys(messageMap).length;
		const hasNewMessages = !existing || msgCount !== existing.messageCount;

		// Serialize: save all messages as flat array with tree fields preserved
		const allMessages = treeToFlat(messageMap, rootMessageIds, activeLeafId);
		const activeBranch = getActiveBranchFromRoots(
			messageMap,
			rootMessageIds,
			activeLeafId,
		);

		try {
			await commands.acpSaveChatSession({
				id: activeChatId,
				agentName: activeAgentName,
				title: chatTitle(activeBranch),
				messages: allMessages as unknown as Record<string, unknown>[],
				createdAt: existing?.createdAt ?? now,
				updatedAt: hasNewMessages ? now : (existing?.updatedAt ?? now),
				cwd: activeCwd,
			});
			await get().fetchChatSessions();
		} catch (e) {
			logger.error("agent", "Failed to save chat session", e);
		}
	},
}));

// The IPC boundary owns side effects; protocol reducers share pure tree changes.
type SetAgentState = {
	(partial: Partial<AgentState>): void;
	(fn: (state: AgentState) => Partial<AgentState>): void;
};
const messageIdentity = () => ({ id: nextMsgId(), timestamp: Date.now() });
function handleAgentUpdate(
	update: AgentUpdate,
	set: SetAgentState,
	get: () => AgentState,
) {
	if (!update || typeof update.kind !== "string") return;
	logger.debug("agent", `AgentUpdate: ${update.kind}`, update);
	set((s) => reduceAgentEvent(s, update, messageIdentity));
	if (update.kind === "prompt_done" || update.kind === "error")
		scheduleSave(get);
}
function handleChatUpdate(
	update: ChatUpdate,
	set: SetAgentState,
	get: () => AgentState,
) {
	if (!update || typeof update.kind !== "string") return;
	set((s) => reduceChatEvent(s, update, messageIdentity));
	if (update.kind === "done" || update.kind === "error") scheduleSave(get);
}
