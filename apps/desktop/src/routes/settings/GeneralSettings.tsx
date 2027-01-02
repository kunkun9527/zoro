// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { AdvancedDetails, DesktopSelect, SegmentedControl, Switch } from "@/components/ui/desktop-controls";
import { Button } from "@/components/ui/button";
import * as commands from "@/lib/commands";
import { supportedLanguages } from "@/lib/i18n";
import type { SupportedLanguage } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/uiStore";
import { GraduationCap, Loader2, RotateCcw } from "lucide-react";
import { SORT_FIELD_OPTIONS, THEME_OPTIONS } from "./generalOptions";
import type { SettingsModel } from "./useSettingsModel";

export function GeneralSettings({ model }: { model: Pick<SettingsModel, "autoFetchArxivHtml" | "closeToTray" | "confirmBeforeDelete" | "debugMode" | "defaultListMode" | "defaultSortBy" | "defaultSortOrder" | "defaultView" | "disableNativeContextMenu" | "fetchAllMissingLoading" | "fetchAllMissingResult" | "handleAutoFetchToggle" | "handleDebugToggle" | "handleFetchAllMissing" | "handleHtmlFetchConcurrencySave" | "handleHtmlFetchDelaySave" | "handleLogRetentionSave" | "handleLogToFileToggle" | "handleNoProxyChange" | "handleProxyEnabledToggle" | "handleProxyUrlChange" | "handleTestProxyConnection" | "htmlFetchConcurrency" | "htmlFetchConfigLoaded" | "htmlFetchDelaySecs" | "language" | "logConfigLoaded" | "logRetentionDays" | "logToFile" | "proxyConfigLoaded" | "proxyEnabled" | "proxyNoProxy" | "proxyTestResult" | "proxyTestUrl" | "proxyTesting" | "proxyUrl" | "resetColumns" | "setCloseToTray" | "setConfirmBeforeDelete" | "setDefaultListMode" | "setDefaultSortBy" | "setDefaultSortOrder" | "setDefaultView" | "setDisableNativeContextMenu" | "setLanguage" | "setLogRetentionDays" | "setProxyTestUrl" | "setShowBackgroundTasks" | "setShowUncategorized" | "setTheme" | "setTrayError" | "setTraySaving" | "setUiScale" | "showBackgroundTasks" | "showUncategorized" | "t" | "theme" | "trayError" | "traySaving" | "uiScale"> }) {
 const { autoFetchArxivHtml, closeToTray, confirmBeforeDelete, debugMode, defaultListMode, defaultSortBy, defaultSortOrder, defaultView, disableNativeContextMenu, fetchAllMissingLoading, fetchAllMissingResult, handleAutoFetchToggle, handleDebugToggle, handleFetchAllMissing, handleHtmlFetchConcurrencySave, handleHtmlFetchDelaySave, handleLogRetentionSave, handleLogToFileToggle, handleNoProxyChange, handleProxyEnabledToggle, handleProxyUrlChange, handleTestProxyConnection, htmlFetchConcurrency, htmlFetchConfigLoaded, htmlFetchDelaySecs, language, logConfigLoaded, logRetentionDays, logToFile, proxyConfigLoaded, proxyEnabled, proxyNoProxy, proxyTestResult, proxyTestUrl, proxyTesting, proxyUrl, resetColumns, setCloseToTray, setConfirmBeforeDelete, setDefaultListMode, setDefaultSortBy, setDefaultSortOrder, setDefaultView, setDisableNativeContextMenu, setLanguage, setLogRetentionDays, setProxyTestUrl, setShowBackgroundTasks, setShowUncategorized, setTheme, setTrayError, setTraySaving, setUiScale, showBackgroundTasks, showUncategorized, t, theme, trayError, traySaving, uiScale } = model;
 return (
							<div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start">
								{/* Appearance */}
								<div className="zoro-settings-card p-4 space-y-1.5">
									<p className="text-xs font-medium">
										{t("settings.appearance")}
									</p>
									<SegmentedControl
										value={theme}
										onChange={setTheme}
										label={t("settings.appearance")}
										options={[...THEME_OPTIONS]
											.sort((a, b) =>
												a.value === "system"
													? -1
													: b.value === "system"
														? 1
														: 0,
											)
											.map((opt) => ({
												value: opt.value,
												label: (
													<>
														<opt.icon className="h-3.5 w-3.5 shrink-0" />
														<span>{t(opt.labelKey)}</span>
													</>
												),
											}))}
									/>
									{/* Language selector */}
									<div className="mt-3">
										<label
											className="text-xs text-muted-foreground"
											htmlFor="ui-language"
										>
											{t("settings.language")}
										</label>
										<DesktopSelect
											id="ui-language"
											value={language}
											onChange={(e) =>
												setLanguage(e.target.value as SupportedLanguage)
											}
											className="mt-1 h-8 w-full max-w-xs rounded-md border bg-transparent px-2 text-sm"
										>
											{supportedLanguages.map((lang) => (
												<option key={lang.code} value={lang.code}>
													{lang.label}
												</option>
											))}
										</DesktopSelect>
										<p className="text-[11px] text-muted-foreground mt-1">
											{t("settings.languageDescription")}
										</p>
									</div>
									{/* UI Scale */}
									<div className="mt-3">
										<label
											className="text-xs text-muted-foreground"
											htmlFor="ui-scale"
										>
											{t("settings.uiScale")}
										</label>
										<div className="flex items-center gap-2 mt-1">
											<button
												type="button"
												className="flex items-center justify-center size-7 rounded-md border text-sm hover:bg-accent transition-colors disabled:opacity-40"
												onClick={() =>
													setUiScale(
														Math.max(
															0.5,
															Math.round((uiScale - 0.05) * 20) / 20,
														),
													)
												}
												disabled={uiScale <= 0.5}
											>
												−
											</button>
											<button
												type="button"
												className="min-w-[3.5rem] rounded-md border px-2 py-0.5 text-xs text-center tabular-nums hover:bg-accent transition-colors"
												onClick={() => setUiScale(1)}
												title={t("settings.resetUiScale")}
											>
												{Math.round(uiScale * 100)}%
											</button>
											<button
												type="button"
												className="flex items-center justify-center size-7 rounded-md border text-sm hover:bg-accent transition-colors disabled:opacity-40"
												onClick={() =>
													setUiScale(
														Math.min(2, Math.round((uiScale + 0.05) * 20) / 20),
													)
												}
												disabled={uiScale >= 2}
											>
												+
											</button>
										</div>
										<p className="text-[11px] text-muted-foreground mt-1">
											{t("settings.uiScaleDescription")}
										</p>
									</div>
								</div>

								{/* Startup defaults */}
								<div className="zoro-settings-card p-4 space-y-3">
									<p className="text-xs font-medium">
										{t("settings.startupDefaults")}
									</p>
									<div className="grid grid-cols-2 gap-3">
										<div>
											<label
												className="text-xs text-muted-foreground"
												htmlFor="default-view"
											>
												{t("settings.defaultView")}
											</label>
											<DesktopSelect
												id="default-view"
												value={defaultView}
												onChange={(e) =>
													setDefaultView(e.target.value as "library" | "feed")
												}
												className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
											>
												<option value="library">{t("settings.library")}</option>
												<option value="feed">{t("settings.feedLabel")}</option>
											</DesktopSelect>
										</div>
										<div>
											<label
												className="text-xs text-muted-foreground"
												htmlFor="default-list-mode"
											>
												{t("settings.libraryListMode")}
											</label>
											<DesktopSelect
												id="default-list-mode"
												value={defaultListMode}
												onChange={(e) =>
													setDefaultListMode(e.target.value as "list" | "card")
												}
												className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
											>
												<option value="list">{t("settings.table")}</option>
												<option value="card">{t("settings.cards")}</option>
											</DesktopSelect>
										</div>
									</div>
									<div className="grid grid-cols-2 gap-3">
										<div>
											<label
												className="text-xs text-muted-foreground"
												htmlFor="default-sort-by"
											>
												{t("settings.defaultSortField")}
											</label>
											<DesktopSelect
												id="default-sort-by"
												value={defaultSortBy}
												onChange={(e) => setDefaultSortBy(e.target.value)}
												className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
											>
												{SORT_FIELD_OPTIONS.map((opt) => (
													<option key={opt.value} value={opt.value}>
														{t(opt.labelKey)}
													</option>
												))}
											</DesktopSelect>
										</div>
										<div>
											<label
												className="text-xs text-muted-foreground"
												htmlFor="default-sort-order"
											>
												{t("settings.sortOrder")}
											</label>
											<DesktopSelect
												id="default-sort-order"
												value={defaultSortOrder}
												onChange={(e) => setDefaultSortOrder(e.target.value)}
												className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
											>
												<option value="desc">
													{t("settings.newestFirst")}
												</option>
												<option value="asc">{t("settings.oldestFirst")}</option>
											</DesktopSelect>
										</div>
									</div>
									<p className="text-[11px] text-muted-foreground">
										{t("settings.startupDefaultsNote")}
									</p>
								</div>

								{/* Behavior */}
								<div className="zoro-settings-card p-4 space-y-2">
									<p className="text-xs font-medium">
										{t("settings.behavior")}
									</p>
									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-2"
									>
										<Switch
											id="zoro-settings-control-2"
											checked={confirmBeforeDelete}
											onChange={(e) => setConfirmBeforeDelete(e.target.checked)}
											className="rounded"
										/>
										{t("settings.confirmBeforeDeleting")}
									</label>
									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-3"
									>
										<Switch
											id="zoro-settings-control-3"
											checked={showUncategorized}
											onChange={(e) => setShowUncategorized(e.target.checked)}
											className="rounded"
										/>
										{t("settings.showUncategorized")}
									</label>
								</div>

								{/* Downloads */}
								<div className="zoro-settings-card p-4 space-y-2">
									<p className="text-xs font-medium">
										{t("settings.downloads")}
									</p>
									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-4"
									>
										<Switch
											id="zoro-settings-control-4"
											checked={autoFetchArxivHtml}
											onChange={(e) => handleAutoFetchToggle(e.target.checked)}
											disabled={!htmlFetchConfigLoaded}
											className="rounded"
										/>
										{t("settings.autoFetchArxivHtml")}
									</label>
									<p className="text-[11px] text-muted-foreground ml-5">
										{t("settings.autoFetchArxivHtmlDesc")}
									</p>
									{autoFetchArxivHtml && (
										<div className="ml-5 space-y-2">
											<div className="flex items-center gap-2">
												<label className="text-xs text-muted-foreground">
													{t("settings.htmlFetchConcurrency")}
												</label>
												<input
													type="number"
													min={1}
													max={8}
													value={htmlFetchConcurrency}
													onChange={(e) => {
														const v = Number.parseInt(e.target.value, 10);
														if (v >= 1 && v <= 8) {
															handleHtmlFetchConcurrencySave(v);
														}
													}}
													className="w-16 rounded border bg-background px-2 py-0.5 text-xs"
												/>
											</div>
											<div className="flex items-center gap-2">
												<label className="text-xs text-muted-foreground">
													{t("settings.htmlFetchDelay")}
												</label>
												<input
													type="number"
													min={0}
													max={30}
													value={htmlFetchDelaySecs}
													onChange={(e) => {
														const v = Number.parseInt(e.target.value, 10);
														if (v >= 0 && v <= 30) {
															handleHtmlFetchDelaySave(v);
														}
													}}
													className="w-16 rounded border bg-background px-2 py-0.5 text-xs"
												/>
											</div>
										</div>
									)}
									<div className="flex items-center gap-2 mt-2">
										<Button
											variant="outline"
											size="sm"
											className="text-xs h-7"
											disabled={fetchAllMissingLoading}
											onClick={handleFetchAllMissing}
										>
											{fetchAllMissingLoading && (
												<Loader2 className="w-3 h-3 mr-1 animate-spin" />
											)}
											{t("settings.fetchAllMissingHtml")}
										</Button>
										{fetchAllMissingResult !== null && (
											<span className="text-xs text-muted-foreground">
												{t("settings.fetchAllMissingHtmlEnqueued", {
													count: fetchAllMissingResult,
												})}
											</span>
										)}
									</div>
									<p className="text-[11px] text-muted-foreground">
										{t("settings.fetchAllMissingHtmlDesc")}
									</p>
								</div>

								{/* Column layout */}
								<div className="zoro-settings-card p-4 space-y-2">
									<p className="text-xs font-medium">
										{t("settings.columnLayout")}
									</p>
									<p className="text-[11px] text-muted-foreground">
										{t("settings.resetColumnLayoutNote")}
									</p>
									<Button variant="outline" size="sm" onClick={resetColumns}>
										<RotateCcw className="mr-1.5 h-3.5 w-3.5" />
										{t("settings.resetColumnLayout")}
									</Button>
								</div>

								{/* Network Proxy */}
								<div className="zoro-settings-card p-4 space-y-2">
									<p className="text-xs font-medium">
										{t("settings.networkProxy")}
									</p>
									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-5"
									>
										<Switch
											id="zoro-settings-control-5"
											checked={proxyEnabled}
											onChange={(e) =>
												handleProxyEnabledToggle(e.target.checked)
											}
											disabled={!proxyConfigLoaded}
											className="rounded"
										/>
										{t("settings.enableProxy")}
									</label>
									{proxyEnabled && (
										<>
											<div className="ml-5 space-y-1.5">
												<label className="text-xs text-muted-foreground">
													{t("settings.proxyUrl")}
												</label>
												<input
													type="text"
													value={proxyUrl}
													onChange={(e) => handleProxyUrlChange(e.target.value)}
													placeholder={t("settings.proxyUrlPlaceholder")}
													className="w-full rounded border bg-background px-2 py-1 text-xs"
												/>
												<p className="text-[11px] text-muted-foreground">
													{t("settings.proxyUrlDesc")}
												</p>
											</div>
											<div className="ml-5 space-y-1.5">
												<label className="text-xs text-muted-foreground">
													{t("settings.noProxy")}
												</label>
												<input
													type="text"
													value={proxyNoProxy}
													onChange={(e) => handleNoProxyChange(e.target.value)}
													placeholder={t("settings.noProxyPlaceholder")}
													className="w-full rounded border bg-background px-2 py-1 text-xs"
												/>
												<p className="text-[11px] text-muted-foreground">
													{t("settings.noProxyDesc")}
												</p>
											</div>
											<p className="ml-5 text-[11px] text-muted-foreground">
												{t("settings.proxyRestartHint")}
											</p>
											<div className="ml-5 space-y-1.5 pt-1">
												<label className="text-xs text-muted-foreground">
													{t("settings.testConnectionUrl")}
												</label>
												<div className="flex items-center gap-2">
													<input
														type="text"
														value={proxyTestUrl}
														onChange={(e) => setProxyTestUrl(e.target.value)}
														placeholder="https://www.google.com"
														className="flex-1 rounded border bg-background px-2 py-1 text-xs"
													/>
													<Button
														variant="outline"
														size="sm"
														className="h-7 text-xs"
														disabled={proxyTesting || !proxyUrl}
														onClick={handleTestProxyConnection}
													>
														{proxyTesting ? (
															<>
																<Loader2 className="mr-1 h-3 w-3 animate-spin" />
																{t("settings.testConnectionTesting")}
															</>
														) : (
															t("settings.testConnection")
														)}
													</Button>
												</div>
												{proxyTestResult && (
													<p
														className={cn(
															"text-[11px]",
															proxyTestResult.success
																? "text-green-600 dark:text-green-400"
																: "text-red-600 dark:text-red-400",
														)}
													>
														{proxyTestResult.success
															? t("settings.testConnectionSuccess", {
																	status: proxyTestResult.status,
																	latency: proxyTestResult.latencyMs,
																})
															: t("settings.testConnectionFailed", {
																	error:
																		proxyTestResult.error ?? "Unknown error",
																})}
													</p>
												)}
											</div>
										</>
									)}
								</div>

								<div className="zoro-settings-card p-4 space-y-2">
									<label
										className="flex items-center justify-between gap-3 text-sm font-medium"
										htmlFor="zoro-settings-control-6"
									>
										{t("desktop.closeToTray")}
										<Switch
											id="zoro-settings-control-6"
											checked={closeToTray === true}
											disabled={closeToTray === null || traySaving}
											onChange={async (e) => {
												const value = e.target.checked;
												setTraySaving(true);
												setTrayError("");
												try {
													await commands.setCloseToTray(value);
													setCloseToTray(value);
												} catch (error) {
													setTrayError(String(error));
												} finally {
													setTraySaving(false);
												}
											}}
										/>
									</label>
									<p className="text-xs text-muted-foreground">
										{t("desktop.closeToTrayDesc")}
									</p>
									{trayError && (
										<p role="alert" className="text-xs text-destructive">
											{trayError}
										</p>
									)}
								</div>

								{/* Developer */}
								<AdvancedDetails className="p-4 space-y-2">
									<p className="text-xs font-medium">
										{t("settings.developer")}
									</p>
									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-7"
									>
										<Switch
											id="zoro-settings-control-7"
											checked={showBackgroundTasks}
											onChange={(e) => setShowBackgroundTasks(e.target.checked)}
											className="rounded"
										/>
										{t("settings.showBackgroundTasks")}
									</label>
									<p className="text-[11px] text-muted-foreground ml-5">
										{t("settings.showBackgroundTasksDesc")}
									</p>
									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-8"
									>
										<Switch
											id="zoro-settings-control-8"
											checked={debugMode}
											onChange={(e) => handleDebugToggle(e.target.checked)}
											className="rounded"
										/>
										{t("settings.debugMode")}
									</label>
									{debugMode && (
										<p className="text-[11px] text-muted-foreground ml-5">
											{t("settings.debugModeDesc")}
										</p>
									)}
									{import.meta.env.DEV && (
										<>
											<label
												className="flex items-center gap-2 text-sm cursor-pointer"
												htmlFor="zoro-settings-control-9"
											>
												<Switch
													id="zoro-settings-control-9"
													checked={disableNativeContextMenu}
													onChange={(e) =>
														setDisableNativeContextMenu(e.target.checked)
													}
													className="rounded"
												/>
												{t("settings.disableContextMenu")}
											</label>
											<p className="text-[11px] text-muted-foreground ml-5">
												{t("settings.disableContextMenuDesc")}
											</p>
										</>
									)}

									{/* Log to file */}
									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-10"
									>
										<Switch
											id="zoro-settings-control-10"
											checked={logToFile}
											onChange={(e) => handleLogToFileToggle(e.target.checked)}
											disabled={!logConfigLoaded}
											className="rounded"
										/>
										{t("settings.logToFile")}
									</label>
									<p className="text-[11px] text-muted-foreground ml-5">
										{t("settings.logToFileDesc")}
									</p>
									{logToFile && (
										<div className="ml-5 flex items-center gap-2">
											<label className="text-xs text-muted-foreground">
												{t("settings.logRetentionDays")}
											</label>
											<input
												type="number"
												min={1}
												max={90}
												value={logRetentionDays}
												onChange={(e) => {
													const v = Number.parseInt(e.target.value, 10);
													if (v >= 1 && v <= 90) {
														setLogRetentionDays(v);
														handleLogRetentionSave(v);
													}
												}}
												className="w-16 rounded border bg-background px-2 py-0.5 text-xs"
											/>
										</div>
									)}
								</AdvancedDetails>

								{/* Restart Onboarding */}
								<div className="zoro-settings-card p-4 space-y-2">
									<p className="text-xs font-medium">
										{t("settings.restartOnboarding")}
									</p>
									<p className="text-[11px] text-muted-foreground">
										{t("settings.restartOnboardingDesc")}
									</p>
									<Button
										variant="outline"
										size="sm"
										onClick={() => useUiStore.getState().restartOnboarding()}
									>
										<GraduationCap className="mr-1.5 h-3.5 w-3.5" />
										{t("settings.restartOnboarding")}
									</Button>
								</div>
							</div>
						);
}

