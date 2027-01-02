// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { KeyboardShortcutsSettings } from "@/components/KeyboardShortcutsSettings";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { createPluginSDK } from "@/plugins/PluginManager";
import { useUiStore } from "@/stores/uiStore";
import { SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AboutSection } from "./settings/AboutSection";
import { AiGeneralSettings } from "./settings/AiGeneralSettings";
import { ChatSettings } from "./settings/ChatSettings";
import { CliSettings } from "./settings/CliSettings";
import { ConnectorExportSettings } from "./settings/ConnectorExportSettings";
import { GeneralSettings } from "./settings/GeneralSettings";
import { LabSection } from "./settings/LabSection";
import { PdfTranslationSettings } from "./settings/PdfTranslationSettings";
import { PluginsGeneralSection } from "./settings/PluginsGeneralSection";
import { ReaderSettings } from "./settings/ReaderSettings";
import { StorageSyncSettings } from "./settings/StorageSyncSettings";
import { SubscriptionSettings } from "./settings/SubscriptionSettings";
import { TranslationSettings } from "./settings/TranslationSettings";
import { useSettingsModel } from "./settings/useSettingsModel";

function AdvancedModeButton() {
	const { t } = useTranslation();
	const enabled = useUiStore((s) => s.advancedSettings);
	const change = useUiStore((s) => s.setAdvancedSettings);
	return (
		<Button
			className="ml-auto"
			variant={enabled ? "secondary" : "ghost"}
			size="sm"
			aria-pressed={enabled}
			onClick={() => change(!enabled)}
		>
			<SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />
			{t("desktop.advancedMode")}
		</Button>
	);
}

export function Settings() {
	const model = useSettingsModel();
	const {
		activeGroup,
		activeNav,
		dynamicNavGroups,
		pluginSettingsContribs,
		plugins,
		section,
		setSection,
		t,
	} = model;
	return (
		<div className="zoro-settings-shell flex h-full w-full">
			{/* Left sidebar nav */}
			<nav className="w-52 shrink-0 border-r bg-sidebar p-3 space-y-3 select-none overflow-y-auto">
				{dynamicNavGroups.map((group) => (
					<div key={group.groupLabelKey} className="space-y-0.5">
						<p className="px-2 pb-1 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							{t(group.groupLabelKey)}
						</p>
						{group.items.map((item) => (
							<button
								key={item.id}
								type="button"
								onClick={() => setSection(item.id)}
								className={cn(
									"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
									section === item.id
										? "bg-accent text-primary font-medium"
										: "text-muted-foreground hover:bg-accent hover:text-foreground",
								)}
							>
								<item.icon className="h-4 w-4 shrink-0" />
								{t(item.labelKey)}
							</button>
						))}
					</div>
				))}
			</nav>

			{/* Right content area */}
			<div className="flex-1 min-w-0 flex flex-col">
				<header className="flex h-12 items-center border-b px-6 shrink-0 select-none">
					<activeNav.icon className="h-4 w-4 mr-2 text-muted-foreground" />
					<h2 className="text-sm font-semibold">
						{activeGroup && (
							<span className="text-muted-foreground">
								{t(activeGroup.groupLabelKey)}
								{" › "}
							</span>
						)}
						{t(activeNav.labelKey)}
					</h2>
					<AdvancedModeButton />
				</header>

				<ScrollArea className="flex-1">
					<div className="p-6">
						{section === "general" && <GeneralSettings model={model} />}

						{section === "keybindings" && <KeyboardShortcutsSettings />}

						{section === "ai-general" && <AiGeneralSettings model={model} />}

						{section === "ai-translation" && (
							<TranslationSettings model={model} />
						)}
						{section === "ai-pdf-translation" && (
							<PdfTranslationSettings model={model} />
						)}

						{section === "ai-chat" && <ChatSettings model={model} />}

						{section === "connector-export" && (
							<ConnectorExportSettings model={model} />
						)}
						{section === "ai-cli" && <CliSettings model={model} />}

						{section === "subscriptions" && (
							<SubscriptionSettings model={model} />
						)}

						{section === "storage-sync" && (
							<StorageSyncSettings model={model} />
						)}

						{section === "about" && <AboutSection />}

						{section === "ai-lab" && <LabSection />}

						{section === "plugins-general" && <PluginsGeneralSection />}

						{section === "reader" && <ReaderSettings model={model} />}

						{/* Dynamic plugin settings sections */}
						{pluginSettingsContribs.map((contrib) => {
							const sectionId = `plugin-settings-${contrib.pluginId}-${contrib.contribution.id}`;
							if (section !== sectionId) return null;
							const Component = contrib.component;
							const pluginInfo = plugins.find(
								(p) => p.manifest.id === contrib.pluginId,
							);
							if (!pluginInfo) return null;
							const sdk = createPluginSDK(pluginInfo);
							return (
								<Component
									key={sectionId}
									sdk={sdk}
									context={{ section: "settings" }}
								/>
							);
						})}
					</div>
				</ScrollArea>
			</div>
		</div>
	);
}
