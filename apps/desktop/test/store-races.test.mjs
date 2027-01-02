import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}
test("late library and annotation IPC replies cannot overwrite newer selections; damaged annotation is isolated", async () => {
	const requests = [];
	const ipc = (command, args) => {
		if (command === "push_frontend_log") return Promise.resolve(null);
		const pending = deferred();
		requests.push({ command, args, ...pending });
		return pending.promise;
	};
	globalThis.window = { __TAURI_INTERNALS__: { invoke: ipc } };
	globalThis.localStorage = { getItem: () => null, setItem() {} };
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
		const { useLibraryStore } = await server.ssrLoadModule(
			"/src/stores/libraryStore.ts",
		);
		const { useAnnotationStore } = await server.ssrLoadModule(
			"/src/stores/annotationStore.ts",
		);
		const oldSearch = useLibraryStore.getState().searchPapers("old");
		const newSearch = useLibraryStore.getState().searchPapers("new");
		requests.at(-1).resolve([{ id: "new" }]);
		await newSearch;
		requests.at(-2).resolve([{ id: "old" }]);
		await oldSearch;
		const searchIds = useLibraryStore.getState().papers.map((p) => p.id);
		const oldAnnotations = useAnnotationStore
			.getState()
			.fetchAnnotations("old");
		const newAnnotations = useAnnotationStore
			.getState()
			.fetchAnnotations("new");
		const annotation = (id, position_json) => ({
			id,
			paper_id: "new",
			type: "highlight",
			color: "#ffd400",
			position_json,
			page_number: 1,
			selected_text: "text",
			created_date: "2026-01-01",
			modified_date: "2026-01-01",
		});
		const position = JSON.stringify({
			pageNumber: 1,
			boundingRect: { x1: 1, y1: 1, x2: 2, y2: 2, width: 3, height: 3 },
			rects: [],
		});
		requests
			.at(-1)
			.resolve([annotation("healthy", position), annotation("damaged", "{")]);
		await newAnnotations;
		const partialIds = useAnnotationStore
			.getState()
			.annotations.map((a) => a.id);
		requests.at(-2).resolve([annotation("stale", position)]);
		await oldAnnotations;
		assert.deepEqual(
			{
				searchIds,
				partialIds,
				finalIds: useAnnotationStore.getState().annotations.map((a) => a.id),
			},
			{ searchIds: ["new"], partialIds: ["healthy"], finalIds: ["healthy"] },
		);
	} finally {
		await server.close();
	}
});
