// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import type { Theme } from "@/stores/uiStore";
import { Monitor, Moon, Sun } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export const SORT_FIELD_OPTIONS = [
	{ value: "added_date", labelKey: "settings.sortDateAdded" },
	{ value: "title", labelKey: "settings.sortTitle" },
	{ value: "published_date", labelKey: "settings.sortYearPublished" },
	{ value: "modified_date", labelKey: "settings.sortDateModified" },
	{ value: "authors", labelKey: "settings.sortAuthors" },
];

export const THEME_OPTIONS: {
	value: Theme;
	labelKey: string;
	icon: LucideIcon;
}[] = [
	{ value: "light", labelKey: "settings.themeLight", icon: Sun },
	{ value: "dark", labelKey: "settings.themeDark", icon: Moon },
	{ value: "system", labelKey: "settings.themeSystem", icon: Monitor },
];
