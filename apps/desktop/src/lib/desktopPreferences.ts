// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

export type Theme = "light" | "dark" | "system";
export const THEME_CHOICES = ["system", "light", "dark"] as const;

export function safeTheme(value: unknown): Theme {
	return value === "dark" || value === "light" ? value : "system";
}

export function readTheme(storage: Pick<Storage, "getItem">): Theme {
	try {
		return safeTheme(JSON.parse(storage.getItem("zoro-theme") ?? "null"));
	} catch {
		return "system";
	}
}

export function resolveTheme(
	theme: Theme,
	systemDark: boolean,
): "light" | "dark" {
	return theme === "dark" || (theme === "system" && systemDark)
		? "dark"
		: "light";
}

export function nextTheme(theme: Theme): Theme {
	return THEME_CHOICES[
		(THEME_CHOICES.indexOf(theme) + 1) % THEME_CHOICES.length
	];
}

export function emptyModelOverrides() {
	return {
		quickTranslation: "",
		normalTranslation: "",
		heavyTranslation: "",
		glossaryExtraction: "",
	};
}
