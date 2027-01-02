import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import test from "node:test";
import { filterCommands, moveSelection } from "../src/lib/commandPalette.ts";
import {
	emptyModelOverrides,
	nextTheme,
	readTheme,
	resolveTheme,
} from "../src/lib/desktopPreferences.ts";

test("theme preference survives reload, supports all three modes and invalid storage", () => {
	const saved = new Map();
	const storage = { getItem: (key) => saved.get(key) ?? null };
	assert.equal(readTheme(storage), "system");
	for (const mode of ["system", "light", "dark"]) {
		saved.set("zoro-theme", JSON.stringify(mode));
		assert.equal(readTheme(storage), mode);
		for (const systemDark of [true, false])
			assert.equal(
				resolveTheme(mode, systemDark),
				mode === "system" ? (systemDark ? "dark" : "light") : mode,
			);
	}
	saved.set("zoro-theme", "bad-json");
	assert.equal(readTheme(storage), "system");
	saved.set("zoro-theme", JSON.stringify("unknown"));
	assert.equal(readTheme(storage), "system");
	assert.equal(nextTheme(nextTheme(nextTheme("system"))), "system");
});
test("fuzzy palette selects exact and abbreviated actions, excludes unrelated items, wraps keys", () => {
	const actions = [
		{ id: "theme", label: "Dark Theme" },
		{ id: "paper", label: "Power Management Integrated Circuit" },
		{ id: "prefs", label: "Settings", keywords: "preferences" },
	];
	assert.deepEqual(
		filterCommands(actions, "pmic").map((x) => x.id),
		["paper"],
	);
	assert.equal(filterCommands(actions, "dark")[0].id, "theme");
	assert.equal(filterCommands(actions, "prefs")[0].id, "prefs");
	assert.equal(filterCommands(actions, "宇宙").length, 0);
	assert.equal(moveSelection(0, -1, 3), 2);
	assert.equal(moveSelection(2, 1, 3), 0);
	assert.equal(moveSelection(22, 1, 0), 0);
});
test("advanced model reset clears all four task overrides and preserves all six labels", () => {
	assert.deepEqual(emptyModelOverrides(), {
		quickTranslation: "",
		normalTranslation: "",
		heavyTranslation: "",
		glossaryExtraction: "",
	});
	const settings = readFileSync(
		new URL("../src/routes/settings/AiGeneralSettings.tsx", import.meta.url),
		"utf8",
	);
	const research = readFileSync(
		new URL("../src/components/research/ResearchSettings.tsx", import.meta.url),
		"utf8",
	);
	const store = readFileSync(
		new URL("../src/stores/uiStore.ts", import.meta.url),
		"utf8",
	);
	assert.match(
		store,
		/advancedSettings:\s*loadSetting<boolean>\("zoro-advanced-settings",\s*false\)/,
	);
	assert.match(
		settings,
		/<AdvancedDetails[\s\S]+?taskModelOverrides[\s\S]+?resetModels[\s\S]+?<\/AdvancedDetails>/,
	);
	assert.match(
		research,
		/<AdvancedDetails[\s\S]+?review_model[\s\S]+?term_extraction_model[\s\S]+?<\/AdvancedDetails>/,
	);
	const dirs = new URL("../src/locales/", import.meta.url);
	const en = JSON.parse(readFileSync(new URL("en.json", dirs), "utf8")).desktop;
	for (const file of readdirSync(dirs).filter((f) => f.endsWith(".json"))) {
		const values = JSON.parse(
			readFileSync(new URL(file, dirs), "utf8"),
		).desktop;
		assert.deepEqual(Object.keys(values), Object.keys(en));
		for (const key of Object.keys(en)) assert.ok(values[key].trim());
		assert.ok(values.translating.includes("{{count}}"));
	}
});

test("theme cycling preserves the documented order and tied palette matches are stable", () => {
	assert.equal(nextTheme("system"), "light");
	assert.equal(nextTheme("light"), "dark");
	assert.equal(nextTheme("dark"), "system");
	const items = [
		{ id: "first", label: "same" },
		{ id: "second", label: "same" },
	];
	assert.deepEqual(
		filterCommands(items, "same").map((x) => x.id),
		["first", "second"],
	);
	assert.deepEqual(
		filterCommands(
			[{ id: "prefs", label: "Settings", keywords: "preferences" }],
			"preferences",
		).map((x) => x.id),
		["prefs"],
	);
});
