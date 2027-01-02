// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("CLI settings render their actual isolated view instead of nesting under Connector", async () => {
	// Only external platform/session boundaries are faked. Vite loads the real
	// component and real Zustand stores, and React renders the resulting DOM.
	const storage = new Map();
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key) => storage.get(key) ?? null,
			setItem: (key, value) => storage.set(key, value),
			removeItem: (key) => storage.delete(key),
		},
	});
	globalThis.window = {
		localStorage,
		location: { origin: "http://127.0.0.1", protocol: "http:" },
		matchMedia: () => ({
			matches: false,
			addEventListener() {},
			removeEventListener() {},
		}),
		__TAURI_INTERNALS__: {
			transformCallback: () => 1,
			unregisterCallback() {},
			invoke: async () => null,
			metadata: {
				currentWindow: { label: "main" },
				currentWebview: { label: "main", windowLabel: "main" },
			},
		},
		__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
	};
	globalThis.document = {
		documentElement: {
			classList: { toggle() {}, add() {}, remove() {} },
			style: { setProperty() {} },
			dataset: {},
		},
		addEventListener() {},
		removeEventListener() {},
	};
	const root = fileURLToPath(new URL("../", import.meta.url));
	const server = await createServer({
		configFile: false,
		root,
		resolve: {
			alias: [
				{ find: "@/stores/tabStore", replacement: "\0settings-test-tab" },
				{
					find: "@",
					replacement: fileURLToPath(new URL("../src", import.meta.url)),
				},
			],
		},
		plugins: [
			{
				name: "settings-fixture",
				enforce: "pre",
				resolveId(id) {
					if (id === "@/stores/tabStore" || id === "\0settings-test-tab")
						return "\0settings-test-tab";
				},
				load(id) {
					if (id === "\0settings-test-tab")
						return "export const useTabStore = select => select({tabs:[{id:'settings',settingsSection:'ai-cli'}]});";
				},
			},
		],
		server: { middlewareMode: true, watch: null, hmr: false },
		appType: "custom",
		optimizeDeps: { noDiscovery: true, include: [] },
	});
	try {
		const { Settings } = await server.ssrLoadModule("/src/routes/settings.tsx");
		const markup = renderToStaticMarkup(React.createElement(Settings));
		assert.match(markup.match(/<h2[^>]*>.*?<\/h2>/)?.[0] ?? "", /CLI/);
		assert.match(
			markup,
			/Manage your library from the terminal|settings\.aboutCliDesc/,
		);
	} finally {
		await server.close();
	}
});
