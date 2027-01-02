import assert from "node:assert/strict";
import { test } from "node:test";
import { RevisionFence, isReaderMessage } from "../src/lib/revisionFence.ts";

test("late reads cannot replace freshly edited PDF settings", () => {
	const f = new RevisionFence();
	const initial = f.startRead();
	assert.equal(f.canApply(initial), true);
	const a = f.edit();
	assert.equal(f.canApply(initial), false);
	const saving = f.startRead();
	const b = f.edit();
	assert.equal(f.ack(a), false);
	assert.equal(f.canApply(saving), false);
	assert.equal(f.ack(b), true);
	const old = f.startRead();
	const fresh = f.startRead();
	assert.equal(f.canApply(old), false);
	assert.equal(f.canApply(fresh), true);
});
test("read issued during dirty save stays stale even when save acknowledges first", () => {
	const f = new RevisionFence();
	const revision = f.edit();
	const stale = f.startRead();
	assert.equal(f.ack(revision), true);
	assert.equal(f.canApply(stale), false);
	assert.equal(f.canApply(f.startRead()), true);
});
test("reverse navigation cannot claim the current chat", async () => {
	const fence = new RevisionFence();
	const applied = [];
	let finishA;
	const a = new Promise((r) => {
		finishA = r;
	});
	const nav = async (promise) => {
		const epoch = fence.edit();
		const value = await promise;
		if (fence.isCurrent(epoch)) applied.push(value);
	};
	const first = nav(a);
	await nav(Promise.resolve("B"));
	finishA("A");
	await first;
	assert.deepEqual(applied, ["B"]);
});
test("iframe messages require frame, trusted origin and current session", () => {
	const frame = {};
	const origin = "tauri://localhost";
	const session = "session-2";
	const event = {
		source: frame,
		origin,
		data: { type: "zr-html-annotation-ready", zoroSession: session },
	};
	assert.equal(isReaderMessage(event, frame, origin, session), true);
	assert.equal(
		isReaderMessage({ ...event, source: {} }, frame, origin, session),
		false,
	);
	assert.equal(
		isReaderMessage(
			{ ...event, origin: "https://external.invalid" },
			frame,
			origin,
			session,
		),
		false,
	);
	assert.equal(isReaderMessage(event, frame, origin, "session-1"), false);
	assert.equal(
		isReaderMessage({ ...event, data: null }, frame, origin, session),
		false,
	);
});

test("an old clean read cannot cross a completed edit, even if no newer read exists", () => {
	const f = new RevisionFence();
	const old = f.startRead();
	const first = f.edit();
	const second = f.edit();
	assert.equal(f.ack(second), true);
	assert.equal(f.canApply(old), false);
	assert.equal(f.ack(first), false);
	assert.equal(f.canApply(f.startRead()), true);
});
