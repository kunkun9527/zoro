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

test("provider payload keeps the primary model list and omits unchanged keys, excludes stale virtual providers and accepts valid model IDs beside malformed ones", async () => {
	const { buildProviderPayload, parseProxyModelIds } = await import(
		"../src/lib/settingsProviders.ts"
	);
	const provider = (id) => ({
		id,
		name: id,
		baseUrl: "https://example.invalid",
		apiKeySet: true,
		models: ["m"],
		format: "openai",
		headers: { a: "b" },
	});
	const values = [
		provider("normal"),
		provider("__lab_stale"),
		provider("__main__"),
		provider("__acp_proxy__"),
	];
	const models = parseProxyModelIds(
		'{"data":[{"id":"valid"},null,{"id":3},{"id":""},{"id":"second"}]}',
	);
	assert.deepEqual(models, ["valid", "second"]);
	const result = buildProviderPayload(
		values,
		{ normal: "new-key" },
		{ port: 123, models },
	);
	assert.deepEqual(
		result.providers.map((p) => p.id),
		["__main__", "normal", "__lab_proxy__"],
	);
	assert.equal(result.apiKey, undefined);
	assert.equal(result.providers[0].apiKey, undefined);
	assert.equal(result.providers[1].apiKey, "new-key");
	assert.deepEqual(result.providers[0].models, ["m"]);
	assert.deepEqual(result.providers[2].models, ["valid", "second"]);
	assert.equal(buildProviderPayload(values, {}).providers.length, 2);
	assert.equal(
		buildProviderPayload(values, { __main__: "explicit" }).apiKey,
		"explicit",
	);
	assert.deepEqual(parseProxyModelIds("{}"), []);
});

test("two clean configuration reads are still ordered even for a never-edited field", () => {
	const draft = new FieldRevisions();
	const old = draft.beginRead();
	const current = draft.beginRead();
	assert.equal(draft.canHydrate(current, "untouched"), true);
	assert.equal(draft.canHydrate(old, "untouched"), false);
});
