import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("real plugin SDK waits for both listeners and releases both on success or command failure", async () => {
	const listeners = new Map();
	let fail = false;
	let earlyStarts = 0;
	const callbacks = new Map();
	let callbackId = 0;
	globalThis.window = {
		__TAURI_EVENT_PLUGIN_INTERNALS__: {
			unregisterListener(event) {
				listeners.delete(event);
			},
		},
		__TAURI_INTERNALS__: {
			transformCallback(fn) {
				const id = ++callbackId;
				callbacks.set(id, fn);
				return id;
			},
			invoke: async (cmd, args) => {
				if (cmd === "plugin:event|listen") {
					if (args.event.startsWith("plugin-ai-done"))
						await new Promise((r) => setTimeout(r, 15));
					listeners.set(args.event, callbacks.get(args.handler));
					return args.handler;
				}
				if (cmd === "plugin:event|unlisten") {
					listeners.delete(args.event);
					callbacks.delete(args.eventId);
					return null;
				}
				if (cmd !== "plugin_ai_chat_stream") return null;
				const chunk = listeners.get(`plugin-ai-stream-${args.requestId}`);
				const done = listeners.get(`plugin-ai-done-${args.requestId}`);
				if (!done) {
					earlyStarts++;
					throw new Error("listener not ready");
				}
				if (fail) throw new Error("command failed");
				chunk({ payload: "token" });
				done({ payload: { ok: true } });
				return null;
			},
		},
	};
	const server = await createServer({
		configFile: false,
		root: fileURLToPath(new URL("../", import.meta.url)),
		resolve: {
			alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
		},
		server: { middlewareMode: true, watch: null },
		appType: "custom",
		optimizeDeps: { noDiscovery: true },
	});
	try {
		const { createPluginSDK } = await server.ssrLoadModule(
			"/src/plugins/PluginManager.ts",
		);
		const sdk = createPluginSDK({ manifest: { id: "test" } });
		const chunks = [];
		await sdk.ai.chatStream([{ role: "user", content: "fixture" }], (x) =>
			chunks.push(x),
		);
		assert.deepEqual(chunks, ["token"]);
		assert.equal(earlyStarts, 0);
		assert.equal(listeners.size, 0);
		fail = true;
		await assert.rejects(
			sdk.ai.chatStream([], () => {}),
			/command failed/,
		);
		assert.equal(listeners.size, 0);
	} finally {
		await server.close();
	}
});
