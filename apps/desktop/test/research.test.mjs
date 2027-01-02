import assert from "node:assert/strict";
import test from "node:test";
import {
	normalizedSelection,
	parseEvidenceLink,
	pdfCoordinateSelection,
	rotateBbox,
} from "../src/lib/research.ts";
test("normalized source coordinates survive zoom and 90-degree rotations", () => {
	const box = [0.2, 0.3, 0.4, 0.5];
	for (const angle of [0, 90, 180, 270]) {
		const rotated = rotateBbox(box, angle);
		assert.deepEqual(rotateBbox(rotated, -angle), box);
		for (const scale of [1, 2, 3]) {
			assert.deepEqual(
				normalizedSelection(
					{
						x1: rotated[0] * 500 * scale,
						y1: rotated[1] * 800 * scale,
						x2: rotated[2] * 500 * scale,
						y2: rotated[3] * 800 * scale,
						width: 500 * scale,
						height: 800 * scale,
					},
					angle,
				),
				box,
			);
		}
	}
	assert.deepEqual(
		pdfCoordinateSelection(
			{ x1: 20, y1: 50, x2: 40, y2: 70 },
			[0, 0, 100, 100],
		),
		box,
	);
	assert.equal(
		normalizedSelection({ x1: 0, y1: 0, x2: 1, y2: 1, width: 0, height: 1 }, 0),
		null,
	);
});
test("evidence links require a complete validated identity", () => {
	const anchor = {
		paper_id: "p",
		attachment_id: "a",
		source_hash: "a".repeat(64),
		page: 1,
		bbox: [0, 0, 0.5, 0.5],
		kind: "figure",
		label: "示例",
		text_anchor: null,
		source_type: "original_data",
	};
	const href =
		"zoro-evidence://cite?anchor=" + encodeURIComponent(JSON.stringify(anchor));
	assert.deepEqual(parseEvidenceLink(href), anchor);
	assert.equal(
		parseEvidenceLink(href.replace("zoro-evidence:", "https:")),
		null,
	);
	assert.equal(parseEvidenceLink("zoro-evidence://cite?anchor=%7B%7D"), null);
});

test("evidence enum fields must be actual strings, and fractional pages are invalid", () => {
	const anchor = {
		paper_id: "p",
		attachment_id: "a",
		source_hash: "a".repeat(64),
		page: 1,
		bbox: [0, 0, 0.5, 0.5],
		kind: "figure",
		label: "fixture",
		text_anchor: null,
		source_type: "original_data",
	};
	const parse = (value) =>
		parseEvidenceLink(
			"zoro-evidence://cite?anchor=" +
				encodeURIComponent(JSON.stringify(value)),
		);
	assert.equal(parse({ ...anchor, kind: ["figure"] }), null);
	assert.equal(parse({ ...anchor, source_type: ["original_data"] }), null);
	assert.equal(parse({ ...anchor, page: 1.5 }), null);
	assert.equal(parse({ ...anchor, page: 0 }), null);
	assert.equal(rotateBbox([0.2, 0.3, 1.2, 0.5], 90), null);
	assert.equal(rotateBbox([0.2, 0.3, 0.4, 0.5], 45), null);
});
