import assert from "node:assert/strict";
import test from "node:test";
import { saveDetectedPaper } from "../../browser-extension/src/lib/capture.ts";

test("paper HTML follows the original detection, not the newly active tab", async () => {
	const selection = {
		metadata: {
			title: "Paper A",
			authors: ["A"],
			url: "https://example.invalid/a",
		},
		tabId: 7,
		pageUrl: "https://example.invalid/a",
	};
	const writes = [];
	const result = await saveDetectedPaper(selection, true, {
		saveItem: async (metadata) => {
			assert.equal(metadata.title, "Paper A");
			return { success: true, paper_id: "paper-a", message: "ok" };
		},
		activeTabId: async () => 8,
		readHtml: async (tabId) => ({
			pageUrl:
				tabId === 7 ? "https://example.invalid/a" : "https://example.invalid/b",
			html: tabId === 7 ? "<html>A</html>" : "<html>B</html>",
		}),
		saveHtml: async (id, html) => {
			writes.push([id, html]);
			return { success: true, message: "ok" };
		},
	});
	assert.equal(result.html, "saved");
	assert.deepEqual(writes, [["paper-a", "<html>A</html>"]]);
});
test("same-tab navigation or optional HTML failure cannot overwrite a saved paper", async () => {
	const selection = {
		metadata: {
			title: "Paper A",
			authors: [],
			url: "https://example.invalid/a",
		},
		tabId: 7,
		pageUrl: "https://example.invalid/a",
	};
	const writes = [];
	const io = {
		saveItem: async () => ({
			success: true,
			paper_id: "paper-a",
			message: "ok",
		}),
		activeTabId: async () => 7,
		readHtml: async () => ({
			pageUrl: "https://example.invalid/other",
			html: "wrong",
		}),
		saveHtml: async (id, html) => {
			writes.push([id, html]);
			return { success: true, message: "ok" };
		},
	};
	const changed = await saveDetectedPaper(selection, true, io);
	assert.equal(changed.result.success, true);
	assert.equal(changed.html, "skipped");
	assert.deepEqual(writes, []);
	const missing = await saveDetectedPaper(selection, true, {
		...io,
		readHtml: async () => {
			throw Error("tab closed");
		},
	});
	assert.equal(missing.result.success, true);
	assert.equal(missing.html, "skipped");
});

test("unknown extension messages are parsed at their boundary", async () => {
	const { messageType, parseDetectedPaper, parsePageHtml } = await import(
		"../../browser-extension/src/lib/capture.ts"
	);
	assert.equal(messageType(null), undefined);
	assert.equal(messageType({ type: ["GET_PAGE_HTML"] }), undefined);
	assert.equal(
		parseDetectedPaper(
			{
				detected: true,
				metadata: { title: "A", authors: 42, url: "https://example.invalid" },
			},
			0,
			"https://example.invalid",
		),
		null,
	);
	const detected = parseDetectedPaper(
		{
			detected: true,
			pageUrl: "https://example.invalid/p",
			metadata: {
				title: "A",
				authors: ["B"],
				url: "https://example.invalid/p",
				tags: ["t", null],
				doi: 12,
			},
		},
		0,
	);
	assert.deepEqual(detected, {
		metadata: {
			title: "A",
			authors: ["B"],
			url: "https://example.invalid/p",
			tags: ["t"],
		},
		tabId: 0,
		pageUrl: "https://example.invalid/p",
	});
	assert.equal(parsePageHtml({ html: "<html>wrong version</html>" }), null);
});
