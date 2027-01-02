import assert from "node:assert/strict";
import test from "node:test";
import {
	FieldRevisions,
	providerDisplayName,
} from "../src/lib/settingsDraft.ts";
test("settings hydration is not a user edit and untouched fields can load while an edit is pending", () => {
	const f = new FieldRevisions();
	const initial = f.beginRead();
	assert.equal(f.dirty, false);
	assert.equal(f.canHydrate(initial, "mode"), true);
	f.edit("mode");
	assert.equal(f.canHydrate(initial, "mode"), false);
	assert.equal(f.canHydrate(initial, "unrelated"), true);
	assert.equal(f.dirty, true);
});
test("late reads cannot overwrite newer local edits even after a previous save acknowledges", () => {
	const f = new FieldRevisions();
	const a = f.edit("glossary");
	const dirty = f.beginRead();
	const b = f.edit("provider");
	f.ack(a);
	assert.equal(f.dirty, true);
	assert.equal(f.canHydrate(dirty, "glossary"), false);
	assert.equal(f.canHydrate(dirty, "provider"), false);
	const after = f.beginRead();
	assert.equal(f.canHydrate(after, "glossary"), true);
	assert.equal(f.canHydrate(after, "provider"), false);
	f.ack(b);
	f.ack(a);
	assert.equal(f.dirty, false);
	assert.equal(f.canHydrate(dirty, "glossary"), false);
	assert.equal(f.canHydrate(f.beginRead(), "provider"), true);
});
test("malformed optional provider URL retains the editable value rather than breaking settings hydration", () => {
	assert.equal(providerDisplayName("", "invalid-url"), "invalid-url");
	assert.equal(
		providerDisplayName("", "https://example.invalid/v1"),
		"example.invalid",
	);
	assert.equal(providerDisplayName("openai", "invalid"), "OpenAI");
});
