// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Switch } from "@/components/ui/desktop-controls";
import { ResearchSettings } from "@/components/research/ResearchSettings";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Loader2 } from "lucide-react";
import type { SettingsModel } from "./useSettingsModel";

export function PdfTranslationSettings({ model }: { model: Pick<SettingsModel, "aiConfig" | "aiNativeLang" | "handlePdfTest" | "markPdfDirty" | "pdfArgsEdited" | "pdfBabeldocCmd" | "pdfCustomApiKey" | "pdfCustomBaseUrl" | "pdfCustomModel" | "pdfEnabled" | "pdfExtraArgs" | "pdfQps" | "pdfTestResult" | "pdfTesting" | "pdfUseAiConfig" | "setPdfBabeldocCmd" | "setPdfCustomApiKey" | "setPdfCustomBaseUrl" | "setPdfCustomModel" | "setPdfEnabled" | "setPdfExtraArgs" | "setPdfQps" | "setPdfUseAiConfig" | "t"> }) {
 const { aiConfig, aiNativeLang, handlePdfTest, markPdfDirty, pdfArgsEdited, pdfBabeldocCmd, pdfCustomApiKey, pdfCustomBaseUrl, pdfCustomModel, pdfEnabled, pdfExtraArgs, pdfQps, pdfTestResult, pdfTesting, pdfUseAiConfig, setPdfBabeldocCmd, setPdfCustomApiKey, setPdfCustomBaseUrl, setPdfCustomModel, setPdfEnabled, setPdfExtraArgs, setPdfQps, setPdfUseAiConfig, t } = model;
 return (
							<div className="space-y-5">
								{/* PDF Translation Service */}
								<div className="space-y-3">
									<p className="text-sm font-semibold">
										{t("settings.pdfTranslationService")}
									</p>
									<p className="text-[11px] text-muted-foreground">
										{t("settings.pdfTranslationDesc", {
											lang: aiNativeLang || "xx",
										})}
									</p>

									<label
										className="flex items-center gap-2 text-sm cursor-pointer"
										htmlFor="zoro-settings-control-12"
									>
										<Switch
											id="zoro-settings-control-12"
											checked={pdfEnabled}
											onChange={(e) => {
												markPdfDirty();
												setPdfEnabled(e.target.checked);
											}}
											className="rounded"
										/>
										{t("settings.enablePdfTranslation")}
									</label>

									<ResearchSettings
										advancedContent={
											<div className="space-y-3 pl-1">
												<div>
													<label
														className="text-xs font-medium"
														htmlFor="pdf-babeldoc-cmd"
													>
														{t("settings.pdfServerCommand")}
													</label>
													<input
														id="pdf-babeldoc-cmd"
														type="text"
														value={pdfBabeldocCmd}
														onChange={(e) => {
															markPdfDirty();
															setPdfBabeldocCmd(e.target.value);
														}}
														placeholder="babeldoc"
														className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm font-mono"
													/>
													<p className="text-[11px] text-muted-foreground mt-1">
														{t("settings.pdfServerCommandDesc")}
													</p>
												</div>

												<label
													className="flex items-center gap-2 text-sm cursor-pointer"
													htmlFor="zoro-settings-control-13"
												>
													<Switch
														id="zoro-settings-control-13"
														checked={pdfUseAiConfig}
														onChange={(e) => {
															markPdfDirty();
															setPdfUseAiConfig(e.target.checked);
														}}
														className="rounded"
													/>
													{t("settings.useMainAiConfig")}
												</label>

												{!pdfUseAiConfig && (
													<div className="space-y-2 rounded-md border p-3">
														<p className="text-[11px] font-medium text-muted-foreground">
															{t("settings.customApiConfigForPdf")}
														</p>
														<div>
															<label
																className="text-xs font-medium"
																htmlFor="pdf-base-url"
															>
																{t("settings.apiBaseUrl")}
															</label>
															<input
																id="pdf-base-url"
																type="url"
																value={pdfCustomBaseUrl}
																onChange={(e) => {
																	markPdfDirty();
																	setPdfCustomBaseUrl(e.target.value);
																}}
																placeholder="https://api.openai.com/v1"
																className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
															/>
														</div>
														<div className="grid grid-cols-2 gap-3">
															<div>
																<label
																	className="text-xs font-medium"
																	htmlFor="pdf-api-key"
																>
																	{t("settings.apiKey")}{" "}
																	{aiConfig?.pdfTranslation
																		?.customApiKeySet && (
																		<span className="text-green-600">
																			({t("settings.set")})
																		</span>
																	)}
																</label>
																<input
																	id="pdf-api-key"
																	type="password"
																	value={pdfCustomApiKey}
																	onChange={(e) => {
																		markPdfDirty();
																		setPdfCustomApiKey(e.target.value);
																	}}
																	placeholder={
																		aiConfig?.pdfTranslation?.customApiKeySet
																			? "••••••••"
																			: "sk-..."
																	}
																	className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
																/>
															</div>
															<div>
																<label
																	className="text-xs font-medium"
																	htmlFor="pdf-model"
																>
																	{t("settings.model")}
																</label>
																<input
																	id="pdf-model"
																	type="text"
																	value={pdfCustomModel}
																	onChange={(e) => {
																		markPdfDirty();
																		setPdfCustomModel(e.target.value);
																	}}
																	placeholder="gpt-4o-mini"
																	className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
																/>
															</div>
														</div>
													</div>
												)}

												<div>
													<label
														className="text-xs font-medium"
														htmlFor="pdf-qps"
													>
														{t("settings.qps")}
													</label>
													<div className="flex items-center gap-2 mt-1">
														<input
															id="pdf-qps"
															type="number"
															min={1}
															max={20}
															value={pdfQps}
															onChange={(e) => {
																markPdfDirty();
																setPdfQps(
																	Math.max(
																		1,
																		Math.min(
																			20,
																			Number.parseInt(e.target.value) || 4,
																		),
																	),
																);
															}}
															className="h-8 w-20 rounded-md border bg-transparent px-2 text-sm"
														/>
														<span className="text-xs text-muted-foreground">
															{t("settings.requestsPerSec")}
														</span>
													</div>
												</div>

												<div>
													<label
														className="text-xs font-medium"
														htmlFor="pdf-extra-args"
													>
														{t("settings.pdfExtraArgs")}
													</label>
													<input
														id="pdf-extra-args"
														type="text"
														value={pdfExtraArgs}
														onChange={(e) => {
															markPdfDirty();
															pdfArgsEdited.current = true;
															setPdfExtraArgs(e.target.value);
														}}
														placeholder="--no-dual"
														className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm font-mono"
													/>
													<p className="text-[11px] text-muted-foreground mt-1">
														{t("settings.pdfExtraArgsDesc")}
													</p>
												</div>

												<div className="flex items-center gap-2 flex-wrap">
													<Button
														variant="outline"
														size="sm"
														onClick={handlePdfTest}
														disabled={pdfTesting}
													>
														{pdfTesting ? (
															<>
																<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
																{t("settings.testing")}
															</>
														) : (
															t("common.test")
														)}
													</Button>
												</div>

												{pdfTestResult && (
													<div
														className={`mt-2 rounded-md p-3 text-xs whitespace-pre-wrap ${
															pdfTestResult.ok
																? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200"
																: "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200"
														}`}
													>
														{pdfTestResult.msg}
													</div>
												)}

												<Separator />

												<div className="space-y-2">
													<p className="text-xs font-medium">
														{t("settings.installPdfServer")}
													</p>
													<p className="text-[11px] text-muted-foreground">
														{t("settings.installPdfServerDesc")}
													</p>
													<div className="rounded-md bg-muted p-3 text-xs select-all whitespace-pre-wrap break-all">
														<code>uv tool install --python 3.12 BabelDOC</code>
														<br />
														<code>babeldoc --help</code>
													</div>
												</div>
											</div>
										}
									/>
								</div>
							</div>
						);
}

