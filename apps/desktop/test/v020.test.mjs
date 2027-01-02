import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import test from "node:test";
import {
	originalPdfFor,
	translationsForPdf,
} from "../src/lib/translationFiles.ts";
test("quality warnings stay attached to reviewable translations and retranslate original identity", () => {
	const base = { is_local: true, file_type: "pdf" };
	const files = [
		{ ...base, filename: "paper.pdf", relative_path: "paper.pdf" },
		{ ...base, filename: "paper.pdf", relative_path: "attachments/paper.pdf" },
		{ ...base, filename: "paper.zh.pdf", relative_path: "paper.zh.pdf" },
		{
			...base,
			filename: `paper.zh_unchecked_${"a".repeat(32)}.pdf`,
			translation_source: "attachments\\paper.pdf",
			quality_warnings: ["text loss"],
		},
		{ ...base, filename: "10.1109.TX.pdf" },
	];
	assert.equal(translationsForPdf(files, "paper.pdf").length, 1);
	assert.equal(
		translationsForPdf(files, "attachments/paper.pdf")[0].quality_warnings[0],
		"text loss",
	);
	assert.equal(
		originalPdfFor(files, files[3].filename),
		"attachments/paper.pdf",
	);
	assert.equal(originalPdfFor(files, "10.1109.TX.pdf"), undefined);
});
test("all nine locales contain quality and collapsed advanced-mode labels", () => {
	const dir = new URL("../src/locales/", import.meta.url);
	const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
	assert.equal(files.length, 9);
	for (const file of files) {
		const v = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
		assert.ok(v.settings.translationAdvanced);
		assert.ok(v.reader.translationNeedsReview);
		for (const key of ["quick", "standard", "refined"])
			assert.ok(v.research[key] && v.research[`${key}Description`]);
		assert.equal(v.settings.navMcpServer, undefined);
	}
	const src = readFileSync(
		new URL("../src/components/research/ResearchSettings.tsx", import.meta.url),
		"utf8",
	);
	assert.match(src, /<AdvancedDetails className=/);
	assert.doesNotMatch(src, /<AdvancedDetails[^>]*\bopen[=\s>]/);
	const controls = readFileSync(
		new URL("../src/components/ui/desktop-controls.tsx", import.meta.url),
		"utf8",
	);
	assert.match(controls, /<details\s+open=\{expanded\}/);
	assert.match(
		readFileSync(new URL("../src/stores/uiStore.ts", import.meta.url), "utf8"),
		/advancedSettings:\s*loadSetting<boolean>\("zoro-advanced-settings",\s*false\)/,
	);
});

test("translation picker prioritizes checked local PDFs, never unavailable attachments", () => {
	const pdf = {
		is_local: true,
		file_type: "pdf",
		translation_source: "attachments/paper.pdf",
	};
	const checked = {
		...pdf,
		filename: "paper.zh_0123456789abcdef0123456789abcdef.pdf",
	};
	const unchecked = {
		...pdf,
		filename: "paper.zh_unchecked_0123456789abcdef0123456789abcdef.pdf",
	};
	const remote = { ...checked, filename: "remote.pdf", is_local: false };
	const html = { ...checked, filename: "not.pdf", file_type: "html" };
	const original = {
		is_local: true,
		file_type: "pdf",
		filename: "paper.pdf",
		relative_path: "attachments/paper.pdf",
	};
	assert.deepEqual(
		translationsForPdf(
			[original, checked, unchecked, remote, html],
			"attachments/paper.pdf",
		).map((x) => x.filename),
		[checked.filename, unchecked.filename],
	);
	assert.deepEqual(
		translationsForPdf(
			[original, unchecked, checked, remote, html],
			"attachments/paper.pdf",
		).map((x) => x.filename),
		[checked.filename, unchecked.filename],
	);
});

test("all nine desktop locales have identical leaf keys", () => {
	const dir = new URL("../src/locales/", import.meta.url);
	function keys(value, prefix = "") {
		return Object.entries(value)
			.flatMap(([key, item]) =>
				item !== null && typeof item === "object"
					? keys(item, `${prefix}${key}.`)
					: [`${prefix}${key}`],
			)
			.sort();
	}
	const expected = keys(
		JSON.parse(readFileSync(new URL("en.json", dir), "utf8")),
	);
	for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")))
		assert.deepEqual(
			keys(JSON.parse(readFileSync(new URL(file, dir), "utf8"))),
			expected,
			file,
		);
});
