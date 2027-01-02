// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { DesktopSelect, Switch } from "@/components/ui/desktop-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertCircle, CheckCircle, FolderOpen, Loader2, RefreshCw, Trash2 } from "lucide-react";
import type { SettingsModel } from "./useSettingsModel";

export function StorageSyncSettings({ model }: { model: Pick<SettingsModel, "changingDataDir" | "clearingCache" | "conflictStrategy" | "handleChangeDataDir" | "handleClearCache" | "handleSyncDisable" | "handleSyncSave" | "handleSyncTest" | "handleTriggerSync" | "maxFileSizeMb" | "pdfDownloadMode" | "retentionDays" | "setConflictStrategy" | "setMaxFileSizeMb" | "setPdfDownloadMode" | "setRetentionDays" | "setSyncAnnotations" | "setSyncAttachments" | "setSyncCollections" | "setSyncInterval" | "setSyncNotes" | "setSyncPassword" | "setSyncReaderState" | "setSyncRemotePath" | "setSyncTags" | "setSyncUrl" | "setSyncUsername" | "storageInfo" | "syncAnnotations" | "syncAttachments" | "syncCollections" | "syncEnabled" | "syncInterval" | "syncNotes" | "syncPassword" | "syncPasswordSet" | "syncReaderState" | "syncRemotePath" | "syncSaving" | "syncStatus" | "syncTags" | "syncTestResult" | "syncTesting" | "syncTriggering" | "syncUrl" | "syncUsername" | "t"> }) {
 const { changingDataDir, clearingCache, conflictStrategy, handleChangeDataDir, handleClearCache, handleSyncDisable, handleSyncSave, handleSyncTest, handleTriggerSync, maxFileSizeMb, pdfDownloadMode, retentionDays, setConflictStrategy, setMaxFileSizeMb, setPdfDownloadMode, setRetentionDays, setSyncAnnotations, setSyncAttachments, setSyncCollections, setSyncInterval, setSyncNotes, setSyncPassword, setSyncReaderState, setSyncRemotePath, setSyncTags, setSyncUrl, setSyncUsername, storageInfo, syncAnnotations, syncAttachments, syncCollections, syncEnabled, syncInterval, syncNotes, syncPassword, syncPasswordSet, syncReaderState, syncRemotePath, syncSaving, syncStatus, syncTags, syncTestResult, syncTesting, syncTriggering, syncUrl, syncUsername, t } = model;
 return (
							<div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start">
								{storageInfo && (
									<div className="zoro-settings-card p-4 space-y-3">
										<div className="text-sm">
											<span className="text-xs text-muted-foreground">
												{t("settings.dataDirectory")}:
											</span>
											<code className="ml-2 bg-muted px-1.5 py-0.5 rounded text-xs">
												{storageInfo.data_dir}
											</code>
											<Button
												variant="outline"
												size="sm"
												className="ml-2 h-6 px-2 text-xs"
												onClick={handleChangeDataDir}
												disabled={changingDataDir}
											>
												<FolderOpen className="mr-1 h-3 w-3" />
												{changingDataDir
													? t("settings.changingDataDir")
													: t("settings.changeDataDir")}
											</Button>
										</div>

										<div className="grid grid-cols-2 gap-2 text-xs">
											<div className="rounded-md border p-2">
												<p className="text-muted-foreground">
													{t("settings.papersInLibrary")}
												</p>
												<p className="text-lg font-semibold">
													{storageInfo.total_papers}
												</p>
											</div>
											<div className="rounded-md border p-2">
												<p className="text-muted-foreground">
													{t("settings.feedCacheItems")}
												</p>
												<p className="text-lg font-semibold">
													{storageInfo.feed_cache_items}
												</p>
												<p className="text-[10px] text-muted-foreground">
													{t("settings.ofTotal", {
														count: storageInfo.feed_total_items,
													})}
												</p>
											</div>
										</div>

										<div className="space-y-1.5">
											<label
												className="text-xs font-medium"
												htmlFor="retention-days"
											>
												{t("settings.autoDeleteCachedFeedItems")}
											</label>
											<div className="flex items-center gap-2">
												<input
													id="retention-days"
													type="number"
													min={1}
													max={365}
													value={retentionDays}
													onChange={(e) =>
														setRetentionDays(
															Math.max(1, Number.parseInt(e.target.value) || 7),
														)
													}
													className="h-8 w-20 rounded-md border bg-transparent px-2 text-sm"
												/>
												<span className="text-xs text-muted-foreground">
													{t("settings.days")}
												</span>
											</div>
											<p className="text-[11px] text-muted-foreground">
												{t("settings.itemsNeverDeleted")}
											</p>
										</div>

										<Button
											variant="outline"
											size="sm"
											className="text-destructive hover:text-destructive"
											onClick={handleClearCache}
											disabled={
												clearingCache || storageInfo.feed_cache_items === 0
											}
										>
											<Trash2 className="mr-1.5 h-3.5 w-3.5" />
											{clearingCache
												? t("settings.clearing")
												: t("settings.clearFeedCache", {
														count: storageInfo.feed_cache_items,
													})}
										</Button>
									</div>
								)}
								<div className="zoro-settings-card p-4 space-y-3 lg:col-span-1 2xl:col-span-2">
									{syncStatus && (
										<div className="flex items-center gap-2 text-sm flex-wrap">
											<span>{t("settings.status")}:</span>
											<Badge
												variant={syncStatus.enabled ? "default" : "secondary"}
											>
												{syncStatus.syncing
													? t("settings.syncing")
													: syncStatus.enabled
														? t("settings.enabled")
														: t("settings.disabled")}
											</Badge>
											{syncStatus.last_sync_time && (
												<span className="text-xs text-muted-foreground">
													{t("settings.lastSync")}:{" "}
													{new Date(syncStatus.last_sync_time).toLocaleString()}
												</span>
											)}
											{syncStatus.last_error && (
												<span className="text-xs text-destructive flex items-center gap-1">
													<AlertCircle className="h-3 w-3" />
													{syncStatus.last_error.slice(0, 60)}
												</span>
											)}
										</div>
									)}

									<div className="space-y-2">
										<div>
											<label className="text-xs font-medium" htmlFor="sync-url">
												{t("settings.webdavServerUrl")}
											</label>
											<input
												id="sync-url"
												type="url"
												placeholder="https://dav.jianguoyun.com/dav/"
												value={syncUrl}
												onChange={(e) => setSyncUrl(e.target.value)}
												className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
											/>
										</div>
										<div className="grid grid-cols-2 gap-2">
											<div>
												<label
													className="text-xs font-medium"
													htmlFor="sync-user"
												>
													{t("settings.username")}
												</label>
												<input
													id="sync-user"
													type="text"
													value={syncUsername}
													onChange={(e) => setSyncUsername(e.target.value)}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												/>
											</div>
											<div>
												<label
													className="text-xs font-medium"
													htmlFor="sync-pass"
												>
													{t("settings.password")}
												</label>
												<input
													id="sync-pass"
													type="password"
													placeholder={
														syncPasswordSet
															? t("settings.passwordKeepPlaceholder")
															: ""
													}
													value={syncPassword}
													onChange={(e) => setSyncPassword(e.target.value)}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												/>
											</div>
										</div>
										<div className="grid grid-cols-2 gap-2">
											<div>
												<label
													className="text-xs font-medium"
													htmlFor="sync-path"
												>
													{t("settings.remotePath")}
												</label>
												<input
													id="sync-path"
													type="text"
													placeholder="/"
													value={syncRemotePath}
													onChange={(e) => setSyncRemotePath(e.target.value)}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												/>
											</div>
											<div>
												<label
													className="text-xs font-medium"
													htmlFor="sync-interval"
												>
													{t("settings.syncInterval")}
												</label>
												<input
													id="sync-interval"
													type="number"
													min={1}
													max={60}
													value={syncInterval}
													onChange={(e) =>
														setSyncInterval(
															Math.max(1, Number.parseInt(e.target.value) || 5),
														)
													}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												/>
											</div>
										</div>
									</div>

									{/* Sync content options */}
									<div className="space-y-3">
										<h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
											{t("settings.syncContentOptions")}
										</h4>
										<div className="grid grid-cols-2 gap-2">
											<label
												className="flex items-center gap-2 text-xs cursor-pointer"
												htmlFor="zoro-settings-control-15"
											>
												<Switch
													id="zoro-settings-control-15"
													checked={syncCollections}
													onChange={(e) => setSyncCollections(e.target.checked)}
													className="h-3.5 w-3.5 rounded border"
												/>
												{t("settings.syncCollectionsLabel")}
											</label>
											<label
												className="flex items-center gap-2 text-xs cursor-pointer"
												htmlFor="zoro-settings-control-16"
											>
												<Switch
													id="zoro-settings-control-16"
													checked={syncTags}
													onChange={(e) => setSyncTags(e.target.checked)}
													className="h-3.5 w-3.5 rounded border"
												/>
												{t("settings.syncTagsLabel")}
											</label>
											<label
												className="flex items-center gap-2 text-xs cursor-pointer"
												htmlFor="zoro-settings-control-17"
											>
												<Switch
													id="zoro-settings-control-17"
													checked={syncAnnotations}
													onChange={(e) => setSyncAnnotations(e.target.checked)}
													className="h-3.5 w-3.5 rounded border"
												/>
												{t("settings.syncAnnotationsLabel")}
											</label>
											<label
												className="flex items-center gap-2 text-xs cursor-pointer"
												htmlFor="zoro-settings-control-18"
											>
												<Switch
													id="zoro-settings-control-18"
													checked={syncReaderState}
													onChange={(e) => setSyncReaderState(e.target.checked)}
													className="h-3.5 w-3.5 rounded border"
												/>
												{t("settings.syncReaderStateLabel")}
											</label>
											<label
												className="flex items-center gap-2 text-xs cursor-pointer"
												htmlFor="zoro-settings-control-19"
											>
												<Switch
													id="zoro-settings-control-19"
													checked={syncNotes}
													onChange={(e) => setSyncNotes(e.target.checked)}
													className="h-3.5 w-3.5 rounded border"
												/>
												{t("settings.syncNotesLabel")}
											</label>
											<label
												className="flex items-center gap-2 text-xs cursor-pointer"
												htmlFor="zoro-settings-control-20"
											>
												<Switch
													id="zoro-settings-control-20"
													checked={syncAttachments}
													onChange={(e) => setSyncAttachments(e.target.checked)}
													className="h-3.5 w-3.5 rounded border"
												/>
												{t("settings.syncAttachmentsLabel")}
											</label>
										</div>

										{/* Max file size limit */}
										<div className="flex items-center gap-2">
											<label
												className="text-xs font-medium whitespace-nowrap"
												htmlFor="max-file-size"
											>
												{t("settings.maxFileSizeLabel")}
											</label>
											<input
												id="max-file-size"
												type="number"
												min={0}
												value={maxFileSizeMb}
												onChange={(e) =>
													setMaxFileSizeMb(
														Math.max(0, Number.parseInt(e.target.value) || 0),
													)
												}
												className="h-8 w-24 rounded-md border bg-transparent px-2 text-sm"
											/>
											<span className="text-xs text-muted-foreground">
												{t("settings.maxFileSizeHint")}
											</span>
										</div>

										<div className="grid grid-cols-2 gap-2">
											<div>
												<label
													className="text-xs font-medium"
													htmlFor="pdf-download-mode"
												>
													{t("settings.pdfDownloadMode")}
												</label>
												<DesktopSelect
													id="pdf-download-mode"
													value={pdfDownloadMode}
													onChange={(e) => {
														setPdfDownloadMode(e.target.value);
													}}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												>
													<option value="on_demand">
														{t("settings.pdfOnDemand")}
													</option>
													<option value="full">{t("settings.pdfFull")}</option>
												</DesktopSelect>
											</div>
											<div>
												<label
													className="text-xs font-medium"
													htmlFor="conflict-strategy"
												>
													{t("settings.conflictStrategy")}
												</label>
												<DesktopSelect
													id="conflict-strategy"
													value={conflictStrategy}
													onChange={(e) => setConflictStrategy(e.target.value)}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												>
													<option value="auto_merge">
														{t("settings.conflictAutoMerge")}
													</option>
													<option value="prefer_local">
														{t("settings.conflictPreferLocal")}
													</option>
													<option value="prefer_remote">
														{t("settings.conflictPreferRemote")}
													</option>
												</DesktopSelect>
											</div>
										</div>
									</div>

									{syncTestResult && (
										<div
											className={`flex items-center gap-2 rounded-md border p-2 text-xs ${
												syncTestResult.ok
													? "border-green-500/30 bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300"
													: "border-red-500/30 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300"
											}`}
										>
											{syncTestResult.ok ? (
												<CheckCircle className="h-3.5 w-3.5 shrink-0" />
											) : (
												<AlertCircle className="h-3.5 w-3.5 shrink-0" />
											)}
											{syncTestResult.msg}
										</div>
									)}

									<div className="flex items-center gap-2 flex-wrap">
										<Button
											variant="outline"
											size="sm"
											onClick={handleSyncTest}
											disabled={
												syncTesting ||
												!syncUrl ||
												!syncUsername ||
												(!syncPassword && !syncPasswordSet)
											}
										>
											{syncTesting ? (
												<>
													<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
													{t("settings.testing")}
												</>
											) : (
												t("settings.testConnection")
											)}
										</Button>
										<Button
											variant="default"
											size="sm"
											onClick={handleSyncSave}
											disabled={
												syncSaving ||
												!syncUrl ||
												!syncUsername ||
												(!syncPassword && !syncPasswordSet) ||
												(!syncTestResult?.ok && !syncEnabled)
											}
										>
											{syncSaving ? (
												<>
													<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
													{t("common.saving")}
												</>
											) : syncEnabled ? (
												t("settings.updateConfig")
											) : (
												t("settings.enableSync")
											)}
										</Button>
										{syncEnabled && (
											<>
												<Button
													variant="outline"
													size="sm"
													onClick={handleTriggerSync}
													disabled={syncTriggering || syncStatus?.syncing}
												>
													{syncTriggering || syncStatus?.syncing ? (
														<>
															<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
															{t("settings.syncing")}
														</>
													) : (
														<>
															<RefreshCw className="mr-1.5 h-3.5 w-3.5" />
															{t("settings.syncNow")}
														</>
													)}
												</Button>
												<Button
													variant="outline"
													size="sm"
													className="text-destructive hover:text-destructive"
													onClick={handleSyncDisable}
													disabled={syncSaving}
												>
													{t("settings.disable")}
												</Button>
											</>
										)}
									</div>

									{syncStatus && syncStatus.devices.length > 0 && (
										<div className="space-y-1">
											<p className="text-xs font-medium">
												{t("settings.connectedDevices")}
											</p>
											{syncStatus.devices.map((dev) => (
												<div
													key={dev.device_id}
													className="flex items-center justify-between rounded-md border p-2 text-xs"
												>
													<span className="font-medium">{dev.device_name}</span>
													<span className="text-muted-foreground">
														{dev.last_sync_time
															? new Date(dev.last_sync_time).toLocaleString()
															: t("settings.neverSynced")}
													</span>
												</div>
											))}
										</div>
									)}
								</div>
							</div>
						);
}

