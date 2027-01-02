// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { AdvancedDetails, DesktopSelect } from "@/components/ui/desktop-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import * as commands from "@/lib/commands";
import { logger } from "@/lib/logger";
import { AlertCircle, CheckCircle, Loader2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import type { SettingsModel } from "./useSettingsModel";

export function AiGeneralSettings({ model }: { model: Pick<SettingsModel, "aiNativeLang" | "aiProviders" | "aiTestResult" | "aiTesting" | "customNativeLang" | "editingProvider" | "fetchingProviderModels" | "globalDefaultModel" | "handleAiTest" | "modelDisplayName" | "pendingProviderKeys" | "resetModelStatus" | "resetModels" | "resettingModels" | "setAiNativeLang" | "setAiProviders" | "setCustomNativeLang" | "setEditingProvider" | "setFetchingProviderModels" | "setGlobalDefaultModel" | "setPendingProviderKeys" | "setTaskGlossaryModel" | "setTaskHeavyModel" | "setTaskNormalModel" | "setTaskQuickModel" | "t" | "taskGlossaryModel" | "taskHeavyModel" | "taskNormalModel" | "taskQuickModel"> }) {
 const { aiNativeLang, aiProviders, aiTestResult, aiTesting, customNativeLang, editingProvider, fetchingProviderModels, globalDefaultModel, handleAiTest, modelDisplayName, pendingProviderKeys, resetModelStatus, resetModels, resettingModels, setAiNativeLang, setAiProviders, setCustomNativeLang, setEditingProvider, setFetchingProviderModels, setGlobalDefaultModel, setPendingProviderKeys, setTaskGlossaryModel, setTaskHeavyModel, setTaskNormalModel, setTaskQuickModel, t, taskGlossaryModel, taskHeavyModel, taskNormalModel, taskQuickModel } = model;
 return (
							<div className="space-y-5">
								{/* Native Language */}
								<div>
									<label className="text-xs font-medium" htmlFor="native-lang">
										{t("settings.nativeLang")}
									</label>
									<div className="flex gap-2 mt-1">
										<DesktopSelect
											id="native-lang"
											value={
												[
													"zh",
													"ja",
													"ko",
													"es",
													"fr",
													"de",
													"pt",
													"ru",
													"ar",
													"it",
													"vi",
													"th",
													"id",
													"hi",
													"en",
													"",
												].includes(aiNativeLang)
													? aiNativeLang
													: "__custom__"
											}
											onChange={(e) => {
												const v = e.target.value;
												if (v === "__custom__") {
													setAiNativeLang("__custom__");
												} else {
													setAiNativeLang(v);
													setCustomNativeLang("");
												}
											}}
											className="h-8 flex-1 rounded-md border bg-transparent px-2 text-sm"
										>
											<option value="">{t("settings.disabled")}</option>
											<option value="zh">简体中文</option>
											<option value="ja">日本語</option>
											<option value="ko">한국어</option>
											<option value="es">Español</option>
											<option value="fr">Français</option>
											<option value="de">Deutsch</option>
											<option value="pt">Português</option>
											<option value="ru">Русский</option>
											<option value="ar">العربية</option>
											<option value="it">Italiano</option>
											<option value="vi">Tiếng Việt</option>
											<option value="th">ไทย</option>
											<option value="id">Bahasa Indonesia</option>
											<option value="hi">हिन्दी</option>
											<option value="en">English</option>
											<option value="__custom__">
												{t("settings.customLang")}
											</option>
										</DesktopSelect>
										{aiNativeLang === "__custom__" && (
											<input
												type="text"
												placeholder={t("settings.customLangPlaceholder")}
												value={customNativeLang}
												onChange={(e) => {
													setCustomNativeLang(e.target.value);
												}}
												className="h-8 w-32 rounded-md border bg-transparent px-2 text-sm"
											/>
										)}
									</div>
									<p className="text-[11px] text-muted-foreground mt-1">
										{t("settings.nativeLangDesc")}
									</p>
								</div>

								<Separator />

								{/* Unified Providers */}
								<div>
									<div className="flex items-center justify-between mb-2">
										<h4 className="text-sm font-semibold">
											{t("settings.providers")}
										</h4>
										<Button
											variant="outline"
											size="sm"
											onClick={() =>
												setEditingProvider({
													id: crypto.randomUUID(),
													name: "",
													baseUrl: "",
													apiKey: "",
													models: "",
													format: "openai",
													headers: {},
												})
											}
										>
											<Plus className="mr-1.5 h-3.5 w-3.5" />
											{t("settings.addProvider")}
										</Button>
									</div>
									<p className="text-[11px] text-muted-foreground mb-3">
										{t("settings.providersDesc")}
									</p>

									{/* Provider list */}
									{aiProviders.length > 0 && (
										<div className="space-y-2 mb-3">
											{aiProviders.map((p) => (
												<div
													key={p.id}
													className="flex items-center justify-between rounded-md border p-2.5"
												>
													<div className="min-w-0 flex-1">
														<div className="flex items-center gap-1.5">
															<span className="text-sm font-medium truncate">
																{p.name || t("settings.unnamed")}
															</span>
															{p.format && p.format !== "openai" && (
																<span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-muted text-muted-foreground">
																	{p.format === "anthropic"
																		? "Anthropic"
																		: "Gemini"}
																</span>
															)}
														</div>
														<div className="text-[11px] text-muted-foreground truncate">
															<>
																{p.baseUrl || t("settings.noUrlSet")}
																{p.models.length > 0 && (
																	<span className="ml-2">
																		· {(() => {
																			const maxShow = 3;
																			const shown = p.models
																				.slice(0, maxShow)
																				.map(modelDisplayName);
																			const rest = p.models.length - maxShow;
																			return rest > 0
																				? `${shown.join(", ")} … +${rest}`
																				: shown.join(", ");
																		})()}
																	</span>
																)}
																{(p.apiKeySet || pendingProviderKeys[p.id]) && (
																	<span className="ml-2 text-green-600">
																		· {t("settings.keySet")}
																	</span>
																)}
															</>
														</div>
													</div>
													<div className="flex items-center gap-1 ml-2 shrink-0">
														<>
															<Button
																variant="ghost"
																size="sm"
																className="h-7 w-7 p-0"
																onClick={() =>
																	setEditingProvider({
																		id: p.id,
																		name: p.name,
																		baseUrl: p.baseUrl,
																		apiKey: "",
																		models: p.models.join(", "),
																		format: p.format || "openai",
																		headers: p.headers || {},
																	})
																}
															>
																<Pencil className="h-3.5 w-3.5" />
															</Button>
															{aiProviders.length > 1 && (
																<Button
																	variant="ghost"
																	size="sm"
																	className="h-7 w-7 p-0 text-destructive"
																	onClick={() => {
																		const remaining = aiProviders.filter(
																			(x) => x.id !== p.id,
																		);
																		setAiProviders(remaining);
																	}}
																>
																	<Trash2 className="h-3.5 w-3.5" />
																</Button>
															)}
														</>
													</div>
												</div>
											))}
										</div>
									)}

									{/* Editing / Adding a provider */}
									{editingProvider && (
										<div className="rounded-md border p-3 space-y-2 bg-muted/30">
											<div>
												<label className="text-xs font-medium">
													{t("settings.nickname")}
												</label>
												<input
													type="text"
													placeholder="e.g. My Anthropic, Work OpenAI..."
													value={editingProvider.name}
													onChange={(e) =>
														setEditingProvider({
															...editingProvider,
															name: e.target.value,
														})
													}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												/>
											</div>
											<div>
												<label className="text-xs font-medium">
													{t("settings.apiBaseUrl")}
												</label>
												<input
													type="url"
													placeholder="https://api.openai.com/v1"
													value={editingProvider.baseUrl}
													onChange={(e) =>
														setEditingProvider({
															...editingProvider,
															baseUrl: e.target.value,
														})
													}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												/>
											</div>
											<div>
												<label className="text-xs font-medium">
													{t("settings.apiFormat")}
												</label>
												<DesktopSelect
													value={editingProvider.format}
													onChange={(e) =>
														setEditingProvider({
															...editingProvider,
															format: e.target.value as
																| "openai"
																| "gemini"
																| "anthropic",
														})
													}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												>
													<option value="openai">OpenAI</option>
													<option value="gemini">Gemini</option>
													<option value="anthropic">Anthropic</option>
												</DesktopSelect>
												<p className="mt-0.5 text-[11px] text-muted-foreground">
													{t("settings.apiFormatDesc")}
												</p>
											</div>
											<div>
												<label className="text-xs font-medium">
													{t("settings.apiKey")}
												</label>
												<input
													type="password"
													placeholder={
														aiProviders.find((x) => x.id === editingProvider.id)
															?.apiKeySet
															? t("settings.apiKeyKeepPlaceholder")
															: "sk-..."
													}
													value={editingProvider.apiKey}
													onChange={(e) =>
														setEditingProvider({
															...editingProvider,
															apiKey: e.target.value,
														})
													}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												/>
											</div>
											<div>
												<label className="text-xs font-medium">
													{t("settings.models")}
												</label>
												<div className="mt-1 flex flex-wrap items-center gap-1.5 rounded-md border bg-transparent p-2 min-h-[2rem]">
													{editingProvider.models
														.split(",")
														.map((m) => m.trim())
														.filter(Boolean)
														.map((model) => (
															<Badge
																key={model}
																variant="secondary"
																className="text-xs gap-1 pr-1"
															>
																{modelDisplayName(model)}
																<button
																	type="button"
																	className="ml-0.5 rounded-full p-0.5 hover:bg-muted-foreground/20"
																	onClick={() => {
																		const models = editingProvider.models
																			.split(",")
																			.map((m) => m.trim())
																			.filter((m) => m && m !== model);
																		setEditingProvider({
																			...editingProvider,
																			models: models.join(", "),
																		});
																	}}
																>
																	<Trash2 className="h-2.5 w-2.5" />
																</button>
															</Badge>
														))}
													<input
														type="text"
														placeholder={t("settings.modelNamePlaceholder")}
														className="flex-1 min-w-[120px] bg-transparent text-sm outline-none border-none h-6 px-1"
														onKeyDown={(e) => {
															if (
																e.key === "Enter" &&
																(e.target as HTMLInputElement).value.trim()
															) {
																e.preventDefault();
																const newModel = (
																	e.target as HTMLInputElement
																).value.trim();
																const existing = editingProvider.models
																	.split(",")
																	.map((m) => m.trim())
																	.filter(Boolean);
																if (!existing.includes(newModel)) {
																	setEditingProvider({
																		...editingProvider,
																		models: [...existing, newModel].join(", "),
																	});
																}
																(e.target as HTMLInputElement).value = "";
															}
														}}
													/>
												</div>
												<p className="text-[11px] text-muted-foreground mt-0.5">
													{t("settings.modelsDesc")}
												</p>
												<div className="flex items-center gap-1.5 mt-1.5">
													<Button
														variant="outline"
														size="sm"
														className="h-7 text-xs"
														disabled={
															!editingProvider.baseUrl || fetchingProviderModels
														}
														onClick={async () => {
															setFetchingProviderModels(true);
															try {
																const baseUrl = editingProvider.baseUrl.replace(
																	/\/$/,
																	"",
																);
																// Try local sources first, then fall back to saved key from backend
																let apiKey =
																	editingProvider.apiKey ||
																	pendingProviderKeys[editingProvider.id] ||
																	"";
																if (!apiKey) {
																	try {
																		apiKey = await commands.getProviderApiKey(
																			editingProvider.id,
																		);
																	} catch (e) {
																		logger.warn(
																			"settings",
																			"Failed to retrieve saved API key for fetchModels",
																			e,
																		);
																	}
																}
																const headers: Record<string, string> = {
																	"Content-Type": "application/json",
																};
																if (editingProvider.format === "anthropic") {
																	if (apiKey) {
																		headers["x-api-key"] = apiKey;
																	}
																	headers["anthropic-version"] = "2023-06-01";
																} else if (apiKey) {
																	headers.Authorization = `Bearer ${apiKey}`;
																}
																// Merge custom headers (override system defaults)
																if (editingProvider.headers) {
																	for (const [k, v] of Object.entries(
																		editingProvider.headers,
																	)) {
																		if (k.trim()) headers[k.trim()] = v;
																	}
																}
																const fetchUrl = `${baseUrl}/models`;
																logger.info(
																	"settings",
																	`fetchModels requesting: ${fetchUrl} (apiKey: ${apiKey ? "yes" : "none"})`,
																);
																const resp = await commands.httpProxyGet(
																	fetchUrl,
																	headers,
																);
																logger.info(
																	"settings",
																	`fetchModels response status: ${resp.status}, body length: ${resp.body?.length ?? 0}`,
																);
																if (resp.status >= 200 && resp.status < 300) {
																	let json: Record<string, unknown>;
																	try {
																		json = JSON.parse(resp.body);
																	} catch (parseErr) {
																		logger.error(
																			"settings",
																			"fetchModels JSON parse error",
																			parseErr,
																			resp.body?.slice(0, 500),
																		);
																		alert(
																			`Failed to parse response as JSON.\n\n${resp.body?.slice(0, 300)}`,
																		);
																		return;
																	}
																	let modelIds: string[] = [];
																	if (Array.isArray(json.data)) {
																		modelIds = json.data
																			.map((m: { id?: string }) => m.id ?? "")
																			.filter(Boolean);
																	} else if (Array.isArray(json.models)) {
																		modelIds = json.models
																			.map(
																				(m: { name?: string; id?: string }) =>
																					m.id ||
																					m.name?.replace("models/", "") ||
																					"",
																			)
																			.filter(Boolean);
																	}
																	logger.info(
																		"settings",
																		`fetchModels parsed ${modelIds.length} model(s)`,
																		modelIds.slice(0, 10),
																	);
																	if (modelIds.length > 0) {
																		const existing = editingProvider.models
																			.split(",")
																			.map((m) => m.trim())
																			.filter(Boolean);
																		const merged = Array.from(
																			new Set([...existing, ...modelIds]),
																		);
																		setEditingProvider({
																			...editingProvider,
																			models: merged.join(", "),
																		});
																	} else {
																		logger.warn(
																			"settings",
																			"fetchModels no models found in response",
																			Object.keys(json),
																		);
																		alert(
																			`No models found in response.\nResponse keys: ${Object.keys(json).join(", ")}\n\nBody preview:\n${resp.body?.slice(0, 300)}`,
																		);
																	}
																} else {
																	logger.error(
																		"settings",
																		`fetchModels HTTP ${resp.status} from ${fetchUrl}`,
																		resp.body?.slice(0, 500),
																	);
																	alert(
																		`Failed to fetch models: HTTP ${resp.status}\n\n${resp.body?.slice(0, 300)}`,
																	);
																}
															} catch (err) {
																logger.error(
																	"settings",
																	"fetchModels exception",
																	err,
																);
																alert(
																	`Failed to fetch models:\n${err instanceof Error ? err.message : String(err)}`,
																);
															} finally {
																setFetchingProviderModels(false);
															}
														}}
													>
														{fetchingProviderModels ? (
															<Loader2 className="mr-1 h-3 w-3 animate-spin" />
														) : (
															<RefreshCw className="mr-1 h-3 w-3" />
														)}
														{t("settings.fetchModels")}
													</Button>
													{editingProvider.models
														.split(",")
														.filter((m) => m.trim()).length > 0 && (
														<Button
															variant="outline"
															size="sm"
															className="h-7 text-xs text-destructive hover:text-destructive"
															onClick={() => {
																setEditingProvider({
																	...editingProvider,
																	models: "",
																});
															}}
														>
															<Trash2 className="mr-1 h-3 w-3" />
															{t("settings.clearModels")}
														</Button>
													)}
												</div>
											</div>
											{/* Custom Headers */}
											<div>
												<label className="text-xs font-medium">
													Custom Headers
												</label>
												<p className="text-[11px] text-muted-foreground mb-1">
													Custom HTTP headers sent with every API request. Can
													override defaults like Authorization.
												</p>
												<div className="space-y-1.5">
													{Object.entries(editingProvider.headers).map(
														([key, value]) => (
															<div
																key={key}
																className="flex items-center gap-1.5"
															>
																<input
																	type="text"
																	placeholder="Header name"
																	value={key}
																	onChange={(e) => {
																		const newHeaders = {
																			...editingProvider.headers,
																		};
																		const val = newHeaders[key];
																		delete newHeaders[key];
																		newHeaders[e.target.value] = val;
																		setEditingProvider({
																			...editingProvider,
																			headers: newHeaders,
																		});
																	}}
																	className="h-7 w-[40%] rounded-md border bg-transparent px-2 text-xs font-mono"
																/>
																<input
																	type="text"
																	placeholder="Value"
																	value={value}
																	onChange={(e) => {
																		setEditingProvider({
																			...editingProvider,
																			headers: {
																				...editingProvider.headers,
																				[key]: e.target.value,
																			},
																		});
																	}}
																	className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs font-mono"
																/>
																<Button
																	variant="ghost"
																	size="sm"
																	className="h-7 w-7 p-0 text-destructive"
																	onClick={() => {
																		const newHeaders = {
																			...editingProvider.headers,
																		};
																		delete newHeaders[key];
																		setEditingProvider({
																			...editingProvider,
																			headers: newHeaders,
																		});
																	}}
																>
																	<Trash2 className="h-3 w-3" />
																</Button>
															</div>
														),
													)}
													<Button
														variant="outline"
														size="sm"
														className="h-7 text-xs"
														onClick={() => {
															setEditingProvider({
																...editingProvider,
																headers: {
																	...editingProvider.headers,
																	"": "",
																},
															});
														}}
													>
														<Plus className="mr-1 h-3 w-3" />
														Add Header
													</Button>
												</div>
											</div>
											<div className="flex items-center gap-2 pt-1">
												<Button
													variant="default"
													size="sm"
													disabled={
														!editingProvider.name || !editingProvider.baseUrl
													}
													onClick={() => {
														const models = editingProvider.models
															.split(",")
															.map((m) => m.trim())
															.filter(Boolean);
														// Clean headers: remove entries with empty keys
														const cleanHeaders: Record<string, string> = {};
														for (const [k, v] of Object.entries(
															editingProvider.headers,
														)) {
															if (k.trim()) cleanHeaders[k.trim()] = v;
														}
														// Store pending API key if provided
														if (editingProvider.apiKey) {
															setPendingProviderKeys((prev) => ({
																...prev,
																[editingProvider.id]: editingProvider.apiKey,
															}));
														}
														const existing = aiProviders.find(
															(p) => p.id === editingProvider.id,
														);
														if (existing) {
															// Update existing
															setAiProviders((prev) =>
																prev.map((p) =>
																	p.id === editingProvider.id
																		? {
																				...p,
																				name: editingProvider.name,
																				baseUrl: editingProvider.baseUrl,
																				apiKeySet: editingProvider.apiKey
																					? true
																					: p.apiKeySet,
																				models,
																				format: editingProvider.format,
																				headers: cleanHeaders,
																			}
																		: p,
																),
															);
														} else {
															// Add new
															setAiProviders((prev) => [
																...prev,
																{
																	id: editingProvider.id,
																	name: editingProvider.name,
																	baseUrl: editingProvider.baseUrl,
																	apiKeySet: !!editingProvider.apiKey,
																	models,
																	format: editingProvider.format,
																	headers: cleanHeaders,
																},
															]);
														}
														setEditingProvider(null);
													}}
												>
													{aiProviders.find((p) => p.id === editingProvider.id)
														? t("common.update")
														: t("common.add")}
												</Button>
												<Button
													variant="outline"
													size="sm"
													onClick={() => setEditingProvider(null)}
												>
													{t("common.cancel")}
												</Button>
											</div>
										</div>
									)}
								</div>

								{/* --- Global Default Model --- */}
								<div className="space-y-2 border rounded-lg p-3">
									<div>
										<h4 className="text-sm font-medium">
											{t("settings.globalDefaultModel")}
										</h4>
										<p className="text-[11px] text-muted-foreground mt-0.5">
											{t("settings.globalDefaultModelDesc")}
										</p>
									</div>
									{(() => {
										const providerModels = Array.from(
											new Set(aiProviders.flatMap((p) => p.models)),
										).sort();
										return (
											<DesktopSelect
												value={globalDefaultModel}
												onChange={(e) => setGlobalDefaultModel(e.target.value)}
												className="h-8 w-full rounded-md border bg-transparent px-2 text-sm"
											>
												{providerModels.length === 0 && (
													<option value="">
														{t("settings.noModelsConfigured")}
													</option>
												)}
												{providerModels.map((m) => (
													<option key={m} value={m}>
														{modelDisplayName(m)}
													</option>
												))}
											</DesktopSelect>
										);
									})()}
								</div>

								{/* --- Task Model Defaults --- */}
								<AdvancedDetails className="p-3">
									<div>
										<h4 className="text-sm font-medium">
											{t("settings.taskModelOverrides")}
										</h4>
										<p className="text-[11px] text-muted-foreground mt-0.5">
											{t("settings.taskModelOverridesDesc")}
										</p>
									</div>
									{(() => {
										// Collect all unique model names across all providers
										const providerModels = Array.from(
											new Set(aiProviders.flatMap((p) => p.models)),
										).sort();
										const modelOptions = [
											{ value: "", label: t("settings.useGlobalDefault") },
											...providerModels.map((m) => ({
												value: m,
												label: modelDisplayName(m),
											})),
										];
										return (
											<div className="grid gap-2.5">
												<div className="flex items-center gap-3">
													<label
														className="text-xs font-medium w-[140px] shrink-0 flex items-center gap-1.5"
														htmlFor="zoro-taskQuickModel"
													>
														⚡ {t("settings.quickTranslation")}
													</label>
													<DesktopSelect
														id="zoro-taskQuickModel"
														value={taskQuickModel}
														disabled={resettingModels}
														onChange={(e) => setTaskQuickModel(e.target.value)}
														className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
													>
														{modelOptions.map((o) => (
															<option key={o.value} value={o.value}>
																{o.label}
															</option>
														))}
													</DesktopSelect>
												</div>
												<p className="text-[10px] text-muted-foreground ml-[152px] -mt-1.5">
													{t("settings.quickTranslationDesc")}
												</p>

												<div className="flex items-center gap-3">
													<label
														className="text-xs font-medium w-[140px] shrink-0 flex items-center gap-1.5"
														htmlFor="zoro-taskNormalModel"
													>
														🔄 {t("settings.normalTranslation")}
													</label>
													<DesktopSelect
														id="zoro-taskNormalModel"
														value={taskNormalModel}
														disabled={resettingModels}
														onChange={(e) => setTaskNormalModel(e.target.value)}
														className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
													>
														{modelOptions.map((o) => (
															<option key={o.value} value={o.value}>
																{o.label}
															</option>
														))}
													</DesktopSelect>
												</div>
												<p className="text-[10px] text-muted-foreground ml-[152px] -mt-1.5">
													{t("settings.normalTranslationDesc")}
												</p>

												<div className="flex items-center gap-3">
													<label
														className="text-xs font-medium w-[140px] shrink-0 flex items-center gap-1.5"
														htmlFor="zoro-taskHeavyModel"
													>
														🐢 {t("settings.heavyTranslation")}
													</label>
													<DesktopSelect
														id="zoro-taskHeavyModel"
														value={taskHeavyModel}
														disabled={resettingModels}
														onChange={(e) => setTaskHeavyModel(e.target.value)}
														className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
													>
														{modelOptions.map((o) => (
															<option key={o.value} value={o.value}>
																{o.label}
															</option>
														))}
													</DesktopSelect>
												</div>
												<p className="text-[10px] text-muted-foreground ml-[152px] -mt-1.5">
													{t("settings.heavyTranslationDesc")}
												</p>

												<div className="flex items-center gap-3">
													<label
														className="text-xs font-medium w-[140px] shrink-0 flex items-center gap-1.5"
														htmlFor="zoro-taskGlossaryModel"
													>
														📖 {t("settings.glossaryExtraction")}
													</label>
													<DesktopSelect
														id="zoro-taskGlossaryModel"
														value={taskGlossaryModel}
														disabled={resettingModels}
														onChange={(e) =>
															setTaskGlossaryModel(e.target.value)
														}
														className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
													>
														{modelOptions.map((o) => (
															<option key={o.value} value={o.value}>
																{o.label}
															</option>
														))}
													</DesktopSelect>
												</div>
												<p className="text-[10px] text-muted-foreground ml-[152px] -mt-1.5">
													{t("settings.glossaryExtractionDesc")}
												</p>
											</div>
										);
									})()}
									<p className="text-xs text-muted-foreground">
										{t("desktop.resetModelsDesc")}
									</p>
									<Button
										variant="outline"
										size="sm"
										disabled={resettingModels}
										onClick={() => void resetModels()}
									>
										{t("desktop.resetModels")}
									</Button>
									{resetModelStatus && (
										<p
											aria-live="polite"
											className="text-xs text-muted-foreground"
										>
											{resetModelStatus}
										</p>
									)}
								</AdvancedDetails>

								{aiTestResult && (
									<div
										className={`flex items-center gap-2 rounded-md border p-2 text-xs ${
											aiTestResult.ok
												? "border-green-500/30 bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300"
												: "border-red-500/30 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300"
										}`}
									>
										{aiTestResult.ok ? (
											<CheckCircle className="h-3.5 w-3.5 shrink-0" />
										) : (
											<AlertCircle className="h-3.5 w-3.5 shrink-0" />
										)}
										{aiTestResult.msg}
									</div>
								)}

								<div className="flex items-center gap-2 flex-wrap">
									<Button
										variant="outline"
										size="sm"
										onClick={handleAiTest}
										disabled={aiTesting || !globalDefaultModel}
									>
										{aiTesting ? (
											<>
												<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
												{t("settings.testing")}
											</>
										) : (
											t("settings.testConnection")
										)}
									</Button>
								</div>
							</div>
						);
}

