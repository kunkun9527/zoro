// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Switch } from "@/components/ui/desktop-controls";
import { ZoteroImportDialog } from "@/components/library/ZoteroImportDialog";
import { ZoteroSyncSettings } from "@/components/research/ZoteroSyncSettings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { AlertCircle, FolderOpen, Trash2 } from "lucide-react";
import type { SettingsModel } from "./useSettingsModel";

export function ConnectorExportSettings({ model }: { model: Pick<SettingsModel, "changingDataDir" | "clearingTranslations" | "collections" | "connectorStatus" | "exportResult" | "exportRisResult" | "handleChangeDataDir" | "handleClearTranslations" | "handleExportAll" | "handleExportRis" | "handleZoteroCompatToggle" | "setZoteroImportOpen" | "storageInfo" | "t" | "tags" | "zoteroCompatSaving" | "zoteroImportOpen"> }) {
 const { changingDataDir, clearingTranslations, collections, connectorStatus, exportResult, exportRisResult, handleChangeDataDir, handleClearTranslations, handleExportAll, handleExportRis, handleZoteroCompatToggle, setZoteroImportOpen, storageInfo, t, tags, zoteroCompatSaving, zoteroImportOpen } = model;
 return (
							<div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start">
								{connectorStatus && (
									<div className="zoro-settings-card p-4 space-y-3 text-sm">
										<div className="flex items-center gap-2">
											<span>{t("settings.zoroConnector")}</span>
											<Badge
												variant={
													connectorStatus.running ? "default" : "secondary"
												}
											>
												{connectorStatus.running
													? t("settings.running")
													: t("settings.stopped")}
											</Badge>
											<code className="bg-muted px-1 rounded text-xs">
												:{connectorStatus.port}
											</code>
										</div>

										<Separator />

										<div className="space-y-2">
											<label
												className="flex items-center gap-2 cursor-pointer"
												htmlFor="zoro-settings-control-14"
											>
												<Switch
													id="zoro-settings-control-14"
													checked={connectorStatus.zotero_compat_enabled}
													disabled={zoteroCompatSaving}
													onChange={(e) =>
														handleZoteroCompatToggle(e.target.checked)
													}
													className="rounded"
												/>
												<span>{t("settings.enableZoteroCompat")}</span>
											</label>
											<p className="text-[11px] text-muted-foreground ml-5">
												{t("settings.zoteroCompatDesc", {
													port: connectorStatus.zotero_compat_port,
												})}
											</p>
											{connectorStatus.zotero_compat_enabled && (
												<div className="flex items-center gap-2 ml-5">
													<span className="text-xs">
														{t("settings.status")}:
													</span>
													<Badge
														variant={
															connectorStatus.zotero_compat_running
																? "default"
																: "secondary"
														}
													>
														{connectorStatus.zotero_compat_running
															? t("settings.running")
															: t("settings.stopped")}
													</Badge>
													<code className="bg-muted px-1 rounded text-xs">
														:{connectorStatus.zotero_compat_port}
													</code>
												</div>
											)}
											{connectorStatus.zotero_compat_error && (
												<div className="flex items-start gap-2 ml-5 rounded-md border border-amber-500/30 bg-amber-50 p-2 text-xs text-amber-700 dark:bg-amber-950 dark:text-amber-300">
													<AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
													<span>{connectorStatus.zotero_compat_error}</span>
												</div>
											)}
										</div>
									</div>
								)}

								
								<div className="zoro-settings-card p-4 space-y-5">
									<div className="space-y-2">
										<h3 className="text-sm font-semibold">
											{t("settings.export")}
										</h3>
										<div className="flex items-center gap-2">
											<Button
												variant="outline"
												size="sm"
												onClick={handleExportAll}
											>
												{t("settings.exportAllBibtex")}
											</Button>
											<Button
												variant="outline"
												size="sm"
												onClick={handleExportRis}
											>
												{t("settings.exportAllRis")}
											</Button>
										</div>
										{exportResult && (
											<div className="space-y-1">
												<p className="text-[11px] font-medium text-muted-foreground">
													{t("settings.bibtexOutput")}:
												</p>
												<pre className="max-h-32 overflow-auto rounded-md bg-muted p-2 text-[11px] font-mono">
													{exportResult}
												</pre>
											</div>
										)}
										{exportRisResult && (
											<div className="space-y-1">
												<p className="text-[11px] font-medium text-muted-foreground">
													{t("settings.risOutput")}:
												</p>
												<pre className="max-h-32 overflow-auto rounded-md bg-muted p-2 text-[11px] font-mono">
													{exportRisResult}
												</pre>
											</div>
										)}
									</div>

									<Separator />

									<div className="space-y-2">
										<h3 className="text-sm font-semibold">
											{t("zoteroImport.sectionTitle")}
										</h3>
										<p className="text-[11px] text-muted-foreground">
											{t("zoteroImport.sectionDesc")}
										</p>
										<Button
											variant="outline"
											size="sm"
											onClick={() => setZoteroImportOpen(true)}
										>
											{t("zoteroImport.importFromZotero")}
										</Button>
										<ZoteroSyncSettings />
										<ZoteroImportDialog
											open={zoteroImportOpen}
											onClose={() => setZoteroImportOpen(false)}
										/>
									</div>

									<Separator />

									<div className="space-y-2">
										<h3 className="text-sm font-semibold">
											{t("settings.libraryStatistics")}
										</h3>
										<div className="grid grid-cols-3 gap-2 text-xs">
											<div className="rounded-md border p-2.5">
												<p className="text-muted-foreground">
													{t("settings.papers")}
												</p>
												<p className="text-lg font-semibold">
													{storageInfo?.total_papers ?? 0}
												</p>
											</div>
											<div className="rounded-md border p-2.5">
												<p className="text-muted-foreground">
													{t("settings.collections")}
												</p>
												<p className="text-lg font-semibold">
													{collections.length}
												</p>
											</div>
											<div className="rounded-md border p-2.5">
												<p className="text-muted-foreground">
													{t("paper.tags")}
												</p>
												<p className="text-lg font-semibold">{tags.length}</p>
											</div>
										</div>
									</div>

									<Separator />

									<div className="space-y-2">
										<h3 className="text-sm font-semibold">
											{t("settings.cache")}
										</h3>
										<Button
											variant="outline"
											size="sm"
											className="text-destructive hover:text-destructive"
											onClick={handleClearTranslations}
											disabled={clearingTranslations}
										>
											<Trash2 className="mr-1.5 h-3.5 w-3.5" />
											{clearingTranslations
												? t("settings.clearing")
												: t("settings.clearTranslationCache")}
										</Button>
										<p className="text-[11px] text-muted-foreground">
											{t("settings.clearTranslationCacheDesc")}
										</p>
									</div>

									<Separator />

									<div className="space-y-2">
										<h3 className="text-sm font-semibold">
											{t("settings.dataDirectory")}
										</h3>
										<div className="flex items-center gap-2">
											<code className="bg-muted px-2 py-0.5 rounded text-xs">
												{storageInfo?.data_dir ?? "~/.zoro/"}
											</code>
											<Button
												variant="outline"
												size="sm"
												onClick={handleChangeDataDir}
												disabled={changingDataDir}
											>
												<FolderOpen className="mr-1.5 h-3.5 w-3.5" />
												{changingDataDir
													? t("settings.changingDataDir")
													: t("settings.changeDataDir")}
											</Button>
										</div>
									</div>
								</div>
							</div>
						);
}

