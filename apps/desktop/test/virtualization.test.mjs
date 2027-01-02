// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import assert from "node:assert/strict";
import test from "node:test";
import { Virtualizer } from "@tanstack/react-virtual";
import { createLatestWindowWork } from "../src/lib/visibleWork.ts";

function virtualizer(count, offset, updates = []) {
	return new Virtualizer({
		count,
		getScrollElement: () => null,
		estimateSize: () => 40,
		scrollToFn: (position, options) => updates.push({ position, ...options }),
		observeElementRect: () => {},
		observeElementOffset: () => {},
		initialRect: { width: 850, height: 480 },
		initialOffset: offset,
		getItemKey: (index) => `paper-${index}`,
		overscan: 4,
	});
}

test("3000 papers: real window core returns bounded visible rows at first, middle and end", () => {
	for (const offset of [0, 80000, 119520]) {
		const v = virtualizer(3000, offset);
		const rows = v.getVirtualItems();
		assert.ok(rows.length > 0 && rows.length <= 20);
		assert.ok(rows.every((row) => row.key === `paper-${row.index}`));
		assert.equal(v.getTotalSize(), 120000);
	}
	assert.equal(virtualizer(3000, 119520).getVirtualItems().at(-1).index, 2999);
});

test("expanded row above a 3000-item viewport adjusts anchor by exactly the measured delta", () => {
	const adjustments = [];
	const v = virtualizer(3000, 80000, adjustments);
	const before = v.getVirtualItems().find((row) => row.index === 2000).start;
	v.resizeItem(30, 80);
	assert.equal(v.getTotalSize(), 120040);
	assert.equal(
		v.getVirtualItems().find((row) => row.index === 2000).start - before,
		40,
	);
	assert.equal(adjustments.at(-1).adjustments, 40);
});

test("rapid window changes retain only the latest queued translation work", async () => {
	const calls = [];
	let finish;
	const q = createLatestWindowWork((error) => {
		throw error;
	});
	const first = q.schedule(async (current) => {
		calls.push("first");
		await new Promise((resolve) => {
			finish = resolve;
		});
		assert.equal(current(), false);
	});
	q.schedule(async () => {
		calls.push("obsolete");
	});
	q.schedule(async (current) => {
		assert.equal(current(), true);
		calls.push("latest");
	});
	finish();
	await first;
	assert.deepEqual(calls, ["first", "latest"]);
});

test("cancel pending visible work, let current I/O finish, and accept the next viewport", async () => {
	const calls = [];
	let finish;
	const q = createLatestWindowWork((error) => {
		throw error;
	});
	const first = q.schedule(async (current) => {
		calls.push("first");
		await new Promise((resolve) => {
			finish = resolve;
		});
		assert.equal(current(), false);
	});
	q.schedule(async () => {
		calls.push("canceled");
	});
	q.cancel();
	finish();
	await first;
	assert.deepEqual(calls, ["first"]);
	await q.schedule(async () => {
		calls.push("next");
	});
	assert.deepEqual(calls, ["first", "next"]);
});
