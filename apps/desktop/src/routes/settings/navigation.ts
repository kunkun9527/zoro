// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import {
	BookOpenText,
	Bot,
	Download,
	FileText,
	FlaskConical,
	Globe,
	HardDrive,
	Info,
	Keyboard,
	Languages,
	MessageCircle,
	Puzzle,
	Rss,
	Search,
	SlidersHorizontal,
	Star,
	Terminal,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type SettingsSection =
	| "ai-general"
	| "ai-chat"
	| "ai-translation"
	| "ai-pdf-translation"
	| "ai-cli"
	| "ai-lab"
	| "general"
	| "keybindings"
	| "connector-export"
	| "subscriptions"
	| "storage-sync"
	| "about"
	| "plugins-general"
	| "reader"
	| (string & {});

export type NavItem = {
	id: SettingsSection;
	labelKey: string;
	icon: LucideIcon;
};

export type NavGroup = { groupLabelKey: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
	{
		groupLabelKey: "settings.navAI",
		items: [
			{ id: "ai-general", labelKey: "settings.navGeneral", icon: Bot },
			{ id: "ai-chat", labelKey: "settings.navChat", icon: MessageCircle },
			{
				id: "ai-translation",
				labelKey: "settings.navTranslation",
				icon: Languages,
			},
			{
				id: "ai-pdf-translation",
				labelKey: "settings.navPdfTranslation",
				icon: FileText,
			},
			{ id: "ai-cli", labelKey: "settings.navCli", icon: Terminal },
			{ id: "ai-lab", labelKey: "settings.navLab", icon: FlaskConical },
		],
	},
	{
		groupLabelKey: "settings.navSettings",
		items: [
			{
				id: "general",
				labelKey: "settings.navGeneral",
				icon: SlidersHorizontal,
			},
			{
				id: "keybindings",
				labelKey: "settings.navKeyboardShortcuts",
				icon: Keyboard,
			},
			{
				id: "reader",
				labelKey: "settings.navReader",
				icon: BookOpenText,
			},
			{
				id: "connector-export",
				labelKey: "settings.navConnectorExport",
				icon: Globe,
			},
			{ id: "subscriptions", labelKey: "settings.navSubscriptions", icon: Rss },
			{
				id: "storage-sync",
				labelKey: "settings.navStorageSync",
				icon: HardDrive,
			},
			{ id: "about", labelKey: "settings.navAbout", icon: Info },
		],
	},
	{
		groupLabelKey: "settings.navPlugins",
		items: [
			{
				id: "plugins-general",
				labelKey: "settings.navPluginsGeneral",
				icon: Puzzle,
			},
		],
	},
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export const LUCIDE_ICON_MAP: Record<string, LucideIcon> = {
	Zap: Star,
	Star,
	Puzzle,
	Bot,
	Globe,
	Search,
	FileText,
	Info,
	Download,
};

export function resolveLucideIcon(name: string): LucideIcon {
	return LUCIDE_ICON_MAP[name] ?? Puzzle;
}
