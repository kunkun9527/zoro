import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { getHtmlAnnotationScript } from "../src/lib/htmlAnnotation.ts";

test("injected HTML quote fallback does not attach to an earlier occurrence with missing prefix", () => {
	const script = getHtmlAnnotationScript();
	const match = script.match(/function findTextInDocument[\s\S]*?\n {2}}\n/);
	assert.ok(match);
	const nodes = [
		{ textContent: "MOSFET is not here. " },
		{ textContent: "gate MOSFET is here." },
	];
	let index = -1;
	const document = {
		body: {},
		createTreeWalker: () => ({
			nextNode: () => ++index < nodes.length,
			get currentNode() {
				return nodes[index];
			},
		}),
		createRange: () => ({
			setStart(node, offset) {
				this.start = [nodes.indexOf(node), offset];
			},
			setEnd(node, offset) {
				this.end = [nodes.indexOf(node), offset];
			},
		}),
	};
	const sandbox = { document, NodeFilter: { SHOW_TEXT: 4 } };
	vm.runInNewContext(
		`${script.slice(
			script.indexOf("  // ═══════════════════ Text search fallback"),
			script.indexOf(
				"  // ═══════════════════ Restore highlight from saved position",
			),
		)};result=findTextInDocument('MOSFET','gate ',' is');`,
		sandbox,
	);
	assert.deepEqual(Array.from(sandbox.result.start), [1, 5]);
	assert.deepEqual(Array.from(sandbox.result.end), [1, 11]);
});

import { findQuoteOffset } from "../src/lib/htmlQuoteAnchor.ts";
import {
	buildTypographyCss,
	htmlDirectoryPath,
} from "../src/lib/htmlReaderTypography.ts";
test("quote matching keeps exact context, rejects empty/missing context and walks overlapping occurrences", () => {
	assert.equal(findQuoteOffset("abc abc", "abc", " ", ""), 4);
	assert.equal(findQuoteOffset("abc", "abc", "", " missing"), -1);
	assert.equal(findQuoteOffset("abc", "", "", ""), -1);
	assert.equal(findQuoteOffset("aaaa", "aa", "a", "a"), 1);
});
test("HTML assets resolve from Windows, UNC, POSIX and mixed path directories", () => {
	for (const [path, expected] of [
		["C:\\Users\\Su\\paper\\index.html", "C:\\Users\\Su\\paper\\"],
		["\\\\server\\share\\paper.html", "\\\\server\\share\\"],
		["/library/paper/index.html", "/library/paper/"],
		["C:\\library/paper/index.html", "C:\\library/paper/"],
		["paper.html", ""],
	])
		assert.equal(htmlDirectoryPath(path), expected);
	const defaults = {
		fontSize: 16,
		lineHeight: 1.6,
		fontWeight: 400,
		maxWidth: 800,
		fontFamily: "default",
	};
	assert.equal(buildTypographyCss(defaults), "");
	assert.match(
		buildTypographyCss({ ...defaults, fontFamily: "serif", fontSize: 20 }),
		/font-size: 20px.*font|font-size: 20px/,
	);
	assert.match(
		buildTypographyCss({ ...defaults, fontFamily: "serif" }),
		/pre, code/,
	);
});

test("all document typography families preserve code-font overrides and defaults", () => {
	const defaults = {
		fontSize: 16,
		lineHeight: 1.6,
		fontWeight: 400,
		maxWidth: 800,
	};
	for (const [family, expected] of [
		["serif", "Georgia"],
		["sans-serif", "Inter"],
		["cjk", "Noto Sans SC"],
		["custom", "Fixture Font"],
	]) {
		assert.match(
			buildTypographyCss({
				...defaults,
				fontFamily: family,
				customFontFamily: "Fixture Font",
			}),
			new RegExp(expected),
		);
	}
	assert.match(
		buildTypographyCss({
			...defaults,
			fontFamily: "custom",
			customFontFamily: "",
		}),
		/inherit/,
	);
	assert.equal(buildTypographyCss({ ...defaults, fontFamily: "default" }), "");
});
