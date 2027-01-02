// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

function hasOwn(object: Record<string, ChatMessage>, id: string): boolean {
	return Object.prototype.hasOwnProperty.call(object, id);
}

export interface ChatMessage {
	id: string;
	role: "user" | "agent" | "thought" | "tool" | "plan" | "error" | "separator";
	text: string;
	images?: { base64Data: string; mimeType: string }[];
	toolCallId?: string;
	toolTitle?: string;
	toolStatus?: string;
	toolArguments?: string;
	toolResult?: string;
	needsConfirmation?: boolean;
	planEntries?: { content: string; status: string }[];
	timestamp: number;
	// Tree structure fields for conversation branching
	parentId: string | null;
	childrenIds: string[];
}
export function chatTitle(messages: ChatMessage[]): string {
	const first = messages.find((m) => m.role === "user");
	if (!first) return "New chat";
	const text = first.text.trim();
	return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

export function findLastIndex<T>(
	arr: T[],
	predicate: (item: T) => boolean,
): number {
	for (let i = arr.length - 1; i >= 0; i--) {
		if (predicate(arr[i])) return i;
	}
	return -1;
}

export function buildContextSummary(messages: ChatMessage[]): string | null {
	const relevant = messages.filter(
		(m) => m.role === "user" || m.role === "agent",
	);
	if (relevant.length === 0) return null;
	return relevant
		.map((m) => {
			const role = m.role === "user" ? "User" : "Assistant";
			return `${role}: ${m.text}`;
		})
		.join("\n");
}

// ── Tree helper functions ────────────────────────────────────────────────────

/**
 * Walk from a given message up to the root, returning the path in root→leaf order.
 */
export function getPathToRoot(
	messageMap: Record<string, ChatMessage>,
	leafId: string,
): ChatMessage[] {
	const path: ChatMessage[] = [];
	let currentId: string | null = leafId;
	const seen = new Set<string>();
	while (currentId && hasOwn(messageMap, currentId) && !seen.has(currentId)) {
		seen.add(currentId);
		path.push(messageMap[currentId]);
		currentId = messageMap[currentId].parentId;
	}
	return path.reverse();
}

/**
 * Walk from root down following the "active" child at each level (last child = active).
 * This gives us the currently visible conversation branch.
 */
export function getActiveBranchFromRoots(
	messageMap: Record<string, ChatMessage>,
	rootIds: string[],
	activeLeafId: string | null,
): ChatMessage[] {
	if (activeLeafId && messageMap[activeLeafId]) {
		return getPathToRoot(messageMap, activeLeafId);
	}
	// Fallback: follow last child from last root
	if (rootIds.length === 0) return [];
	const branch: ChatMessage[] = [];
	let currentId: string | null = rootIds[rootIds.length - 1];
	const seen = new Set<string>();
	while (currentId && hasOwn(messageMap, currentId) && !seen.has(currentId)) {
		seen.add(currentId);
		const node: ChatMessage = messageMap[currentId];
		branch.push(node);
		if (node.childrenIds.length === 0) break;
		currentId = node.childrenIds[node.childrenIds.length - 1];
	}
	return branch;
}

/**
 * Add a new message to the tree, linking it as a child of parentId.
 * Returns the updated messageMap and rootMessageIds.
 */
export function addMessageToTree(
	messageMap: Record<string, ChatMessage>,
	rootIds: string[],
	msg: ChatMessage,
): { messageMap: Record<string, ChatMessage>; rootMessageIds: string[] } {
	const newMap = { ...messageMap, [msg.id]: msg };
	let newRootIds = rootIds;

	if (msg.parentId && newMap[msg.parentId]) {
		const parent = newMap[msg.parentId];
		if (!parent.childrenIds.includes(msg.id)) {
			newMap[msg.parentId] = {
				...parent,
				childrenIds: [...parent.childrenIds, msg.id],
			};
		}
	} else if (!msg.parentId && !rootIds.includes(msg.id)) {
		newRootIds = [...rootIds, msg.id];
	}

	return { messageMap: newMap, rootMessageIds: newRootIds };
}

/**
 * Serialize tree into flat array in stable chronological order.
 * This ensures backward compatibility when saving.
 */
export function treeToFlat(
	messageMap: Record<string, ChatMessage>,
	_rootIds: string[],
	_activeLeafId: string | null,
): ChatMessage[] {
	// First, get all messages preserving tree fields
	const allMessages = Object.values(messageMap);
	// Sort by timestamp for stable ordering
	allMessages.sort((a, b) => a.timestamp - b.timestamp);
	return allMessages;
}

/**
 * Find the deepest leaf node starting from a given message, following the last child.
 */
export function findDeepestLeaf(
	messageMap: Record<string, ChatMessage>,
	startId: string,
): string {
	let currentId = startId;
	const seen = new Set<string>([startId]);
	while (hasOwn(messageMap, currentId)) {
		const children = messageMap[currentId].childrenIds;
		const next = children[children.length - 1];
		if (!next || seen.has(next) || !hasOwn(messageMap, next)) break;
		seen.add(next);
		currentId = next;
	}
	return currentId;
}

/** Rebuild links by persisted message identity; the old parent-less format
 * alone receives a linear predecessor. Bad optional link metadata never
 * discards unrelated messages or loops while traversing a restored chat. */
export function restoreConversation(rawMessages: ChatMessage[]) {
	if (!Array.isArray(rawMessages))
		throw new Error("Invalid saved conversation");
	const messages = rawMessages.filter(
		(m) => m && typeof m.id === "string" && m.id.length > 0,
	);
	let repairs = rawMessages.length - messages.length;
	const legacy = !messages.some(
		(m) => m.parentId !== undefined || m.childrenIds !== undefined,
	);
	const messageMap: Record<string, ChatMessage> = Object.create(null);
	const preferredChildren = new Map<string, string[]>();
	let previous: string | null = null;
	for (const m of messages) {
		if (hasOwn(messageMap, m.id)) repairs++;
		preferredChildren.set(
			m.id,
			Array.isArray(m.childrenIds) ? m.childrenIds : [],
		);
		messageMap[m.id] = {
			...m,
			parentId: legacy
				? previous
				: typeof m.parentId === "string"
					? m.parentId
					: null,
			childrenIds: [],
		};
		previous = m.id;
	}
	const entries = Object.values(messageMap);
	for (const m of entries) {
		if (m.parentId !== null && !hasOwn(messageMap, m.parentId)) {
			m.parentId = null;
			repairs++;
		}
	}
	repairs += breakParentCycles(messageMap, entries);
	for (const m of entries) {
		if (m.parentId !== null) messageMap[m.parentId].childrenIds.push(m.id);
	}
	for (const m of entries) {
		const actual = new Set(m.childrenIds);
		const ordered: string[] = [];
		for (const id of preferredChildren.get(m.id) ?? []) {
			if (actual.delete(id)) ordered.push(id);
			else repairs++;
		}
		m.childrenIds = [...ordered, ...actual];
	}
	const rootMessageIds = entries
		.filter((m) => m.parentId === null)
		.map((m) => m.id);
	const root = rootMessageIds[rootMessageIds.length - 1];
	const activeLeafId = root ? findDeepestLeaf(messageMap, root) : null;
	return { messageMap, rootMessageIds, activeLeafId, repairs };
}

function breakParentCycles(
	messageMap: Record<string, ChatMessage>,
	entries: ChatMessage[],
): number {
	let repairs = 0;
	const done = new Set<string>();
	for (const m of entries) {
		const path = new Set<string>();
		let id: string | null = m.id;
		while (id !== null && !done.has(id)) {
			if (path.has(id)) {
				messageMap[id].parentId = null;
				repairs++;
				break;
			}
			path.add(id);
			id = messageMap[id].parentId;
		}
		for (const member of path) done.add(member);
	}
	return repairs;
}
