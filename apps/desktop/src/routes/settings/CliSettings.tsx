// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { AlertCircle, Download, Loader2, Trash2 } from "lucide-react";
import type { SettingsModel } from "./useSettingsModel";

export function CliSettings({ model }: { model: Pick<SettingsModel, "cliLoading" | "cliStatus" | "handleInstallCli" | "handleUninstallCli" | "t"> }) {
 const { cliLoading, cliStatus, handleInstallCli, handleUninstallCli, t } = model;
 return (
									<div className="space-y-5">
										{/* Status */}
										<div className="space-y-3">
											<div className="flex items-center gap-3">
												<span className="text-sm">
													{t("settings.cliCommand")}:
												</span>
												<Badge
													variant={
														cliStatus?.installed ? "default" : "secondary"
													}
												>
													{cliStatus?.installed
														? t("settings.installed")
														: t("settings.notInstalled")}
												</Badge>
											</div>
											{cliStatus?.installed && cliStatus.path && (
												<div className="flex items-center gap-2 text-xs">
													<span className="text-muted-foreground">
														{t("settings.cliPath")}:
													</span>
													<code className="bg-muted px-1.5 py-0.5 rounded">
														{cliStatus.path}
													</code>
												</div>
											)}
											{cliStatus && !cliStatus.sidecar_found && (
												<div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-50 p-2 text-xs text-amber-700 dark:bg-amber-950 dark:text-amber-300">
													<AlertCircle className="h-3.5 w-3.5 shrink-0" />
													{t("settings.cliBinaryNotFound")}
												</div>
											)}
										</div>

										<Separator />

										{/* Install / Uninstall */}
										<div className="space-y-3">
											<div className="flex items-center gap-2">
												{cliStatus?.installed ? (
													<Button
														variant="outline"
														size="sm"
														onClick={handleUninstallCli}
														disabled={cliLoading}
													>
														{cliLoading ? (
															<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
														) : (
															<Trash2 className="mr-1.5 h-3.5 w-3.5" />
														)}
														{t("settings.uninstallCli")}
													</Button>
												) : (
													<Button
														variant="default"
														size="sm"
														onClick={handleInstallCli}
														disabled={cliLoading || !cliStatus?.sidecar_found}
													>
														{cliLoading ? (
															<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
														) : (
															<Download className="mr-1.5 h-3.5 w-3.5" />
														)}
														{t("settings.installCli")}
													</Button>
												)}
											</div>
										</div>

										<Separator />

										{/* About */}
										<div className="space-y-2">
											<p className="text-xs font-medium">
												{t("settings.aboutCli")}
											</p>
											<p className="text-[11px] text-muted-foreground leading-relaxed">
												{t("settings.aboutCliDesc")}
											</p>
										</div>
									</div>
								);
}

