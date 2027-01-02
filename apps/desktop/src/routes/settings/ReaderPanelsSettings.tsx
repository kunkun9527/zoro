// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Button } from "@/components/ui/button";
import { DesktopSelect } from "@/components/ui/desktop-controls";
import { getAllAvailableTabs, getTabLabel } from "@/lib/readerTabs";
import { usePluginStore } from "@/plugins/pluginStore";
import { useUiStore } from "@/stores/uiStore";
import { ArrowDown, ArrowUp, RotateCcw, X } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

export function ReaderPanelsSettings() {
	const { t } = useTranslation();
	const config = useUiStore((s) => s.readerSidebarConfig);
	const addTabToSide = useUiStore((s) => s.addTabToSide);
	const removeTabFromSide = useUiStore((s) => s.removeTabFromSide);
	const reorderTabOnSide = useUiStore((s) => s.reorderTabOnSide);
	const resetReaderSidebarConfig = useUiStore(
		(s) => s.resetReaderSidebarConfig,
	);

	const pluginsList = usePluginStore((s) => s.plugins);
	const loadedModules = usePluginStore((s) => s.loadedModules);
	const getContributions = usePluginStore((s) => s.getContributionsForSlot);
	const pluginSidebarTabs = useMemo(() => {
		void pluginsList;
		void loadedModules;
		return getContributions("reader_sidebar");
	}, [pluginsList, loadedModules, getContributions]);

	const allTabs = useMemo(
		() => getAllAvailableTabs(pluginSidebarTabs),
		[pluginSidebarTabs],
	);

	const renderSideList = (side: "left" | "right") => {
		const tabIds = config[side];
		const availableToAdd = allTabs.filter((tab) => !tabIds.includes(tab.id));

		return (
			<div className="flex-1 min-w-[180px]">
				<p className="text-xs font-medium text-muted-foreground mb-2">
					{t(`settings.${side}Sidebar`)}
				</p>
				<div className="space-y-1">
					{tabIds.map((tabId, index) => (
						<div
							key={tabId}
							className="flex items-center gap-1 rounded-md border bg-background px-2 py-1.5 text-xs"
						>
							<span className="flex-1 truncate">{getTabLabel(tabId, t)}</span>
							<button
								type="button"
								className="p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
								disabled={index === 0}
								onClick={() => reorderTabOnSide(side, index, index - 1)}
								title={t("settings.moveUp")}
							>
								<ArrowUp className="h-3 w-3" />
							</button>
							<button
								type="button"
								className="p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
								disabled={index === tabIds.length - 1}
								onClick={() => reorderTabOnSide(side, index, index + 1)}
								title={t("settings.moveDown")}
							>
								<ArrowDown className="h-3 w-3" />
							</button>
							<button
								type="button"
								className="p-0.5 text-muted-foreground hover:text-destructive disabled:opacity-30"
								disabled={tabIds.length <= 1}
								onClick={() => removeTabFromSide(side, tabId)}
								title={t("settings.removeTab")}
							>
								<X className="h-3 w-3" />
							</button>
						</div>
					))}
				</div>
				{availableToAdd.length > 0 && (
					<DesktopSelect
						className="mt-2 h-7 w-full rounded-md border bg-transparent px-2 text-xs"
						value=""
						onChange={(e) => {
							if (e.target.value) {
								addTabToSide(side, e.target.value);
							}
						}}
					>
						<option value="">{t("settings.addTab")}</option>
						{availableToAdd.map((tab) => (
							<option key={tab.id} value={tab.id}>
								{getTabLabel(tab.id, t)}
							</option>
						))}
					</DesktopSelect>
				)}
			</div>
		);
	};

	return (
		<div className="zoro-settings-card p-4 space-y-3">
			<div className="flex items-center justify-between">
				<div>
					<p className="text-xs font-medium">{t("settings.readerPanels")}</p>
					<p className="text-[11px] text-muted-foreground mt-0.5">
						{t("settings.readerPanelsDesc")}
					</p>
				</div>
				<Button
					variant="ghost"
					size="sm"
					className="h-7 text-xs"
					onClick={resetReaderSidebarConfig}
				>
					<RotateCcw className="h-3 w-3 mr-1" />
					{t("common.reset")}
				</Button>
			</div>
			<div className="flex gap-4 flex-wrap">
				{renderSideList("left")}
				{renderSideList("right")}
			</div>
		</div>
	);
}
