import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("agent send failure after switching conversations cannot insert an orphan error in the new chat", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let rejectSend;
	const calls = [];
	globalThis.window = {
		__TAURI_INTERNALS__: {
			invoke: async (cmd, args) => {
				calls.push({ cmd, args });
				if (cmd === "chat_send_message")
					return new Promise((_resolve, reject) => {
						rejectSend = reject;
					});
				return null;
			},
		},
	};
	const root = fileURLToPath(new URL("../", import.meta.url));
	const server = await createServer({
		configFile: false,
		root,
		resolve: {
			alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
		},
		server: { middlewareMode: true, watch: null, hmr: false },
		appType: "custom",
		optimizeDeps: { noDiscovery: true, include: [] },
	});
	try {
		const { useAgentStore } = await server.ssrLoadModule(
			"/src/stores/agentStore.ts",
		);
		useAgentStore.setState({
			activeAgentName: "__chat__",
			activeChatId: "old",
			messageMap: {},
			rootMessageIds: [],
			activeLeafId: null,
		});
		const pending = useAgentStore.getState().sendPrompt("old prompt");
		assert.equal(calls.at(-1).cmd, "chat_send_message");
		useAgentStore.setState({
			activeChatId: "new",
			messageMap: {},
			rootMessageIds: [],
			activeLeafId: null,
			streaming: true,
		});
		rejectSend(new Error("old command rejected"));
		await pending;
		const state = useAgentStore.getState();
		assert.deepEqual(
			{
				active: state.activeChatId,
				nodes: Object.keys(state.messageMap),
				leaf: state.activeLeafId,
				streaming: state.streaming,
			},
			{ active: "new", nodes: [], leaf: null, streaming: true },
		);
	} finally {
		await server.close();
	}
});

test("new, edited and regenerated messages share the same history projection without changing current request inputs", async () => {
	const { buildConversationPrompt } = await import(
		"../src/lib/conversationPrompt.ts"
	);
	const node = (id, role, text) => ({
		id,
		role,
		text,
		parentId: null,
		childrenIds: [],
		timestamp: 1,
	});
	const [old, sep, user] = [
		node("a", "user", "prior"),
		node("s", "separator", ""),
		node("b", "user", "now"),
	];
	user.images = [{ base64Data: "AA==", mimeType: "image/png" }];
	const settings = {
		chatPresets: [{ name: "p", prompt: "system" }],
		chatActivePreset: "p",
		chatPaperId: "paper",
		chatModel: "model",
		chatProviderId: "provider",
		chatConfirmWrites: false,
	};
	const chat = buildConversationPrompt([old, sep, user], user, true, settings);
	assert.equal(chat.kind, "chat");
	assert.equal(chat.input.userMessage, "now");
	assert.equal(chat.input.systemPrompt, "system");
	assert.equal(chat.input.paperId, "paper");
	assert.deepEqual(chat.input.images, user.images);
	assert.equal(chat.input.confirmWrites, false);
	assert.equal(chat.input.messages.length, 2);
	assert.equal(chat.input.messages[0].role, "assistant");
	assert.match(chat.input.messages[1].content, /prior/);
	const acp = buildConversationPrompt([old, sep, user], user, false, settings);
	assert.equal(acp.kind, "acp");
	assert.match(acp.text, /prior[\s\S]*now/);
	const next = node("c", "user", "next");
	assert.deepEqual(
		buildConversationPrompt([user, next], next, true, settings).input.messages,
		[{ role: "user", content: "now" }],
	);
	assert.deepEqual(
		buildConversationPrompt([user, next], next, false, settings),
		{ kind: "acp", text: "next" },
	);
});
