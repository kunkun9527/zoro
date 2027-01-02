// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
	scaledToViewport,
	viewportToScaled,
} from "react-pdf-highlighter/dist/src/lib/coordinates.js";

test("exact one PDF.js package, patched viewer uses the same version and no CDN loader", () => {
	const require = createRequire(import.meta.url);
	const pdf = require.resolve("pdfjs-dist/package.json");
	const highlighter = require.resolve("react-pdf-highlighter/package.json");
	assert.equal(
		realpathSync(createRequire(highlighter).resolve("pdfjs-dist/package.json")),
		realpathSync(pdf),
	);
	assert.equal(JSON.parse(readFileSync(pdf, "utf8")).version, "6.5.438");
	const lock = readFileSync(
		new URL("../../../pnpm-lock.yaml", import.meta.url),
		"utf8",
	);
	assert.deepEqual(
		[
			...new Set(
				[...lock.matchAll(/^ {2}pdfjs-dist@([^:]+):/gm)].map((m) => m[1]),
			),
		],
		["6.5.438"],
	);
	const viewer = readFileSync(
		require.resolve(
			"react-pdf-highlighter/dist/src/components/PdfHighlighter.js",
		),
		"utf8",
	);
	assert.match(viewer, /import\("pdfjs-dist\/web\/pdf_viewer\.mjs"\)/);
	assert.doesNotMatch(viewer, /\.\.\/\.\.\/node_modules\/pdfjs-dist/);
	const loader = readFileSync(
		require.resolve("react-pdf-highlighter/dist/src/components/PdfLoader.js"),
		"utf8",
	);
	assert.doesNotMatch(loader, /https?:\/\/unpkg/);
});

test("actual highlighter coordinate adapter scales and rotates new rectangles, preserves legacy geometry", () => {
	const old = {
		x1: 10,
		y1: 40,
		x2: 30,
		y2: 80,
		width: 100,
		height: 200,
		pageNumber: 2,
	};
	assert.deepEqual(
		scaledToViewport(old, { width: 200, height: 400, rotation: 90 }),
		{ left: 20, top: 80, width: 40, height: 80, pageNumber: 2 },
	);
	const saved = viewportToScaled(
		{ left: 10, top: 40, width: 20, height: 40, pageNumber: 2 },
		{ width: 100, height: 200, rotation: 0 },
	);
	assert.equal(saved.rotation, 0);
	const rotated = scaledToViewport(saved, {
		width: 200,
		height: 100,
		rotation: 90,
	});
	assert.ok(Math.abs(rotated.left - 120) < 1e-8);
	assert.ok(Math.abs(rotated.top - 10) < 1e-8);
	assert.ok(Math.abs(rotated.width - 40) < 1e-8);
	assert.ok(Math.abs(rotated.height - 20) < 1e-8);
	const reread = viewportToScaled(rotated, {
		width: 200,
		height: 100,
		rotation: 90,
	});
	const roundTrip = scaledToViewport(reread, {
		width: 100,
		height: 200,
		rotation: 0,
	});
	for (const [key, value] of Object.entries({
		left: 10,
		top: 40,
		width: 20,
		height: 40,
	}))
		assert.ok(Math.abs(roundTrip[key] - value) < 1e-8);
});
