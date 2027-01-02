// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { usePluginStore } from "@/plugins/pluginStore";
import { Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

export function PluginsGeneralSection() {
	const { t } = useTranslation();
	const plugins = usePluginStore((s) => s.plugins);
	const loading = usePluginStore((s) => s.loading);
	const fetchPlugins = usePluginStore((s) => s.fetchPlugins);
	const installFromFile = usePluginStore((s) => s.installFromFile);
	const uninstall = usePluginStore((s) => s.uninstall);
	const toggle = usePluginStore((s) => s.toggle);
	const loadDevPlugin = usePluginStore((s) => s.loadDevPlugin);
	const unloadDevPlugin = usePluginStore((s) => s.unloadDevPlugin);
	const reloadDevPlugin = usePluginStore((s) => s.reloadDevPlugin);

	useEffect(() => {
		fetchPlugins();
	}, [fetchPlugins]);

	const handleInstallZcx = async () => {
		const { open } = await import("@tauri-apps/plugin-dialog");
		const selected = await open({
			multiple: false,
			filters: [{ name: "Zoro Plugin", extensions: ["zcx"] }],
		});
		if (selected) {
			await installFromFile(selected as string);
		}
	};

	const handleLoadDevFolder = async () => {
		const { open } = await import("@tauri-apps/plugin-dialog");
		const selected = await open({
			directory: true,
			multiple: false,
		});
		if (selected) {
			await loadDevPlugin(selected as string);
		}
	};

	return (
		<div className="space-y-5">
			{/* Installed Plugins */}
			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<p className="text-xs font-medium">{t("plugins.installed")}</p>
					<Button
						variant="outline"
						size="sm"
						onClick={handleInstallZcx}
						className="h-7 text-xs"
					>
						<Plus className="h-3 w-3 mr-1" />
						{t("plugins.installZcx")}
					</Button>
				</div>

				{loading && (
					<div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
						<Loader2 className="h-4 w-4 animate-spin" />
						{t("common.loading")}
					</div>
				)}

				{!loading && plugins.length === 0 && (
					<p className="text-sm text-muted-foreground py-4">
						{t("plugins.noPlugins")}
					</p>
				)}

				{plugins.map((plugin) => (
					<div
						key={plugin.manifest.id}
						className="rounded-lg border p-3 space-y-2"
					>
						<div className="flex items-start justify-between">
							<div className="flex-1 min-w-0">
								<div className="flex items-center gap-2">
									<h4 className="text-sm font-medium">
										{plugin.manifest.name}
									</h4>
									<Badge variant="outline" className="text-[10px]">
										v{plugin.manifest.version}
									</Badge>
									<Badge
										variant={plugin.mode === "dev" ? "secondary" : "default"}
										className="text-[10px]"
									>
										{plugin.mode === "dev"
											? t("plugins.devMode")
											: t("plugins.installedMode")}
									</Badge>
								</div>
								<p className="text-xs text-muted-foreground mt-0.5">
									{plugin.manifest.description}
								</p>
								<p className="text-[10px] text-muted-foreground mt-1 font-mono truncate">
									{plugin.path}
								</p>
							</div>
							<button
								type="button"
								onClick={() => toggle(plugin.manifest.id, !plugin.enabled)}
								className={cn(
									"relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ml-3",
									plugin.enabled ? "bg-primary" : "bg-muted-foreground/30",
								)}
							>
								<span
									className={cn(
										"inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform",
										plugin.enabled ? "translate-x-[18px]" : "translate-x-[3px]",
									)}
								/>
							</button>
						</div>

						{/* Permissions */}
						{plugin.manifest.permissions.length > 0 && (
							<div className="flex flex-wrap gap-1">
								{plugin.manifest.permissions.slice(0, 4).map((perm) => (
									<Badge
										key={perm}
										variant="outline"
										className="text-[9px] font-mono"
									>
										{perm}
									</Badge>
								))}
								{plugin.manifest.permissions.length > 4 && (
									<Badge variant="outline" className="text-[9px]">
										+{plugin.manifest.permissions.length - 4}
									</Badge>
								)}
							</div>
						)}

						{/* Actions */}
						<div className="flex gap-1.5">
							{plugin.mode === "dev" && (
								<>
									<Button
										variant="outline"
										size="sm"
										className="h-6 text-[10px]"
										onClick={() => reloadDevPlugin(plugin.manifest.id)}
									>
										<RefreshCw className="h-3 w-3 mr-1" />
										{t("plugins.reload")}
									</Button>
									<Button
										variant="outline"
										size="sm"
										className="h-6 text-[10px] text-destructive hover:text-destructive"
										onClick={() => {
											if (confirm(t("plugins.confirmUnload"))) {
												unloadDevPlugin(plugin.manifest.id);
											}
										}}
									>
										<Trash2 className="h-3 w-3 mr-1" />
										{t("plugins.unload")}
									</Button>
								</>
							)}
							{plugin.mode === "installed" && (
								<Button
									variant="outline"
									size="sm"
									className="h-6 text-[10px] text-destructive hover:text-destructive"
									onClick={() => {
										if (confirm(t("plugins.confirmUninstall"))) {
											uninstall(plugin.manifest.id);
										}
									}}
								>
									<Trash2 className="h-3 w-3 mr-1" />
									{t("plugins.uninstall")}
								</Button>
							)}
						</div>
					</div>
				))}
			</div>

			<Separator />

			{/* Developer Mode */}
			<div className="space-y-2">
				<p className="text-xs font-medium">{t("plugins.developerMode")}</p>
				<p className="text-xs text-muted-foreground">
					{t("plugins.developerModeDesc")}
				</p>
				<Button
					variant="outline"
					size="sm"
					onClick={handleLoadDevFolder}
					className="h-7 text-xs"
				>
					<Plus className="h-3 w-3 mr-1" />
					{t("plugins.loadFolder")}
				</Button>
			</div>

			<Separator />

			<p className="text-xs text-muted-foreground">
				{t("plugins.securityNote")}
			</p>
		</div>
	);
}
