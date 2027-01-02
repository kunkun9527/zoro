// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Switch } from "@/components/ui/desktop-controls";
import { ResearchSettings } from "@/components/research/ResearchSettings";
import { Button } from "@/components/ui/button";
import { RotateCcw } from "lucide-react";
import { GlossarySection } from "./GlossarySection";
import type { SettingsModel } from "./useSettingsModel";

export function TranslationSettings({ model }: { model: Pick<SettingsModel, "aiAutoTranslate" | "aiConfig" | "glossaryEnabled" | "glossaryThreshold" | "handleGlossaryConfigSave" | "handleResetPrompts" | "htmlConcurrency" | "promptAbstractSystem" | "promptAbstractUser" | "promptTitleSystem" | "promptTitleUser" | "setAiAutoTranslate" | "setGlossaryEnabled" | "setGlossaryThreshold" | "setHtmlConcurrency" | "setPromptAbstractSystem" | "setPromptAbstractUser" | "setPromptTitleSystem" | "setPromptTitleUser" | "t"> }) {
 const { aiAutoTranslate, aiConfig, glossaryEnabled, glossaryThreshold, handleGlossaryConfigSave, handleResetPrompts, htmlConcurrency, promptAbstractSystem, promptAbstractUser, promptTitleSystem, promptTitleUser, setAiAutoTranslate, setGlossaryEnabled, setGlossaryThreshold, setHtmlConcurrency, setPromptAbstractSystem, setPromptAbstractUser, setPromptTitleSystem, setPromptTitleUser, t } = model;
 return (
							<div className="space-y-5">
								<label
									className="flex items-center gap-2 text-sm cursor-pointer"
									htmlFor="zoro-settings-control-11"
								>
									<Switch
										id="zoro-settings-control-11"
										checked={aiAutoTranslate}
										onChange={(e) => setAiAutoTranslate(e.target.checked)}
										className="rounded"
									/>
									{t("settings.autoTranslate")}
								</label>
								<p className="text-[11px] text-muted-foreground ml-5">
									{t("settings.autoTranslateDesc")}
								</p>
								<ResearchSettings
									advancedContent={
										<>
											<div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-6">
												{/* Left column: Translation config */}
												<div className="space-y-3">
													<div>
														<label
															className="text-xs font-medium"
															htmlFor="html-concurrency"
														>
															{t("settings.htmlConcurrency")}
														</label>
														<div className="flex items-center gap-2 mt-1">
															<input
																id="html-concurrency"
																type="number"
																min={1}
																value={htmlConcurrency}
																onChange={(e) =>
																	setHtmlConcurrency(
																		Math.max(
																			1,
																			Number.parseInt(e.target.value) || 8,
																		),
																	)
																}
																className="h-8 w-20 rounded-md border bg-transparent px-2 text-sm"
															/>
															<span className="text-xs text-muted-foreground">
																{t("settings.parallelRequests")}
															</span>
														</div>
														<p className="text-[11px] text-muted-foreground mt-1">
															{t("settings.htmlConcurrencyDesc")}
														</p>
													</div>
												</div>
												<div className="space-y-3">
													<div className="flex items-center justify-between">
														<p className="text-xs font-medium">
															{t("settings.customTranslationPrompts")}
														</p>
														<Button
															variant="ghost"
															size="sm"
															className="text-xs h-7"
															onClick={handleResetPrompts}
														>
															<RotateCcw className="mr-1 h-3 w-3" />
															{t("settings.resetToDefaults")}
														</Button>
													</div>
													<p className="text-[11px] text-muted-foreground">
														{t("settings.promptVariablesDesc")}
													</p>
													<div className="space-y-3">
														<div className="space-y-2">
															<p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
																{t("settings.promptTitle")}
															</p>
															<div>
																<label className="text-[11px] font-medium">
																	{t("settings.systemPrompt")}
																	<textarea
																		value={promptTitleSystem}
																		onChange={(e) =>
																			setPromptTitleSystem(e.target.value)
																		}
																		rows={4}
																		className="mt-0.5 w-full rounded-md border bg-transparent px-2 py-1 text-xs font-mono resize-y"
																	/>
																</label>
															</div>
															<div>
																<label className="text-[11px] font-medium">
																	{t("settings.userPrompt")}
																	<textarea
																		value={promptTitleUser}
																		onChange={(e) =>
																			setPromptTitleUser(e.target.value)
																		}
																		rows={3}
																		className="mt-0.5 w-full rounded-md border bg-transparent px-2 py-1 text-xs font-mono resize-y"
																	/>
																</label>
															</div>
														</div>
														<div className="space-y-2">
															<p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
																{t("settings.promptAbstract")}
															</p>
															<div>
																<label className="text-[11px] font-medium">
																	{t("settings.systemPrompt")}
																	<textarea
																		value={promptAbstractSystem}
																		onChange={(e) =>
																			setPromptAbstractSystem(e.target.value)
																		}
																		rows={4}
																		className="mt-0.5 w-full rounded-md border bg-transparent px-2 py-1 text-xs font-mono resize-y"
																	/>
																</label>
															</div>
															<div>
																<label className="text-[11px] font-medium">
																	{t("settings.userPrompt")}
																	<textarea
																		value={promptAbstractUser}
																		onChange={(e) =>
																			setPromptAbstractUser(e.target.value)
																		}
																		rows={3}
																		className="mt-0.5 w-full rounded-md border bg-transparent px-2 py-1 text-xs font-mono resize-y"
																	/>
																</label>
															</div>
														</div>
													</div>
												</div>
											</div>
											<GlossarySection
												aiConfig={aiConfig}
												glossaryEnabled={glossaryEnabled}
												setGlossaryEnabled={setGlossaryEnabled}
												glossaryThreshold={glossaryThreshold}
												setGlossaryThreshold={setGlossaryThreshold}
												onSaveGlossaryConfig={handleGlossaryConfigSave}
											/>
										</>
									}
								/>
							</div>
						);
}

