// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { DesktopSelect } from "@/components/ui/desktop-controls";
import { Button } from "@/components/ui/button";
import type { BilingualLayout, CitationPreviewMode, HtmlReaderFontFamily } from "@/stores/uiStore";
import { QuickPromptsSettings } from "./QuickPromptsSettings";
import { ReaderPanelsSettings } from "./ReaderPanelsSettings";
import type { SettingsModel } from "./useSettingsModel";

export function ReaderSettings({ model }: { model: Pick<SettingsModel, "bilingualLayout" | "citationPreviewMode" | "htmlReaderTypography" | "resetHtmlReaderTypography" | "setBilingualLayout" | "setCitationPreviewMode" | "setHtmlReaderTypography" | "setTerminalFontSize" | "t" | "terminalFontSize"> }) {
 const { bilingualLayout, citationPreviewMode, htmlReaderTypography, resetHtmlReaderTypography, setBilingualLayout, setCitationPreviewMode, setHtmlReaderTypography, setTerminalFontSize, t, terminalFontSize } = model;
 return (
							<div className="space-y-6">
								<div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start">
									{/* Reader */}
									<div className="zoro-settings-card p-4 space-y-2">
										<p className="text-xs font-medium">
											{t("settings.reader")}
										</p>
										<div>
											<label
												className="text-xs text-muted-foreground"
												htmlFor="citation-preview-mode"
											>
												{t("settings.citationHoverPreview")}
											</label>
											<DesktopSelect
												id="citation-preview-mode"
												value={citationPreviewMode}
												onChange={(e) =>
													setCitationPreviewMode(
														e.target.value as CitationPreviewMode,
													)
												}
												className="mt-1 h-8 w-full max-w-xs rounded-md border bg-transparent px-2 text-sm"
											>
												<option value="auto">{t("settings.autoMode")}</option>
												<option value="text">{t("settings.textMode")}</option>
												<option value="image">{t("settings.imageMode")}</option>
												<option value="off">{t("settings.offMode")}</option>
											</DesktopSelect>
											<p className="text-[11px] text-muted-foreground mt-1">
												{t("settings.citationHoverPreviewDesc")}
											</p>
										</div>
										<div>
											<label
												className="text-xs text-muted-foreground"
												htmlFor="terminal-font-size"
											>
												{t("settings.terminalFontSize")}: {terminalFontSize}px
											</label>
											<input
												id="terminal-font-size"
												type="range"
												min={10}
												max={24}
												step={1}
												value={terminalFontSize}
												onChange={(e) =>
													setTerminalFontSize(Number(e.target.value))
												}
												className="mt-1 w-full max-w-xs"
											/>
											<p className="text-[11px] text-muted-foreground mt-1">
												{t("settings.terminalFontSizeDesc")}
											</p>
										</div>
									</div>

									{/* Reader Panels */}
									<ReaderPanelsSettings />

									{/* HTML Reader Typography */}
									<div className="zoro-settings-card p-4 space-y-3 lg:col-span-2 2xl:col-span-2">
										<div>
											<p className="text-xs font-medium">
												{t("settings.htmlTypography")}
											</p>
											<p className="text-[11px] text-muted-foreground mt-0.5">
												{t("settings.htmlTypographyDesc")}
											</p>
										</div>

										{/* Font Family + Custom input row */}
										<div className="flex items-end gap-3 flex-wrap">
											<div className="flex-1 min-w-[140px]">
												<label
													className="text-xs text-muted-foreground"
													htmlFor="html-font-family"
												>
													{t("settings.fontFamily")}
												</label>
												<DesktopSelect
													id="html-font-family"
													value={htmlReaderTypography.fontFamily}
													onChange={(e) =>
														setHtmlReaderTypography({
															fontFamily: e.target
																.value as HtmlReaderFontFamily,
														})
													}
													className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
												>
													<option value="system">
														{t("settings.fontFamilySystem")}
													</option>
													<option value="serif">
														{t("settings.fontFamilySerif")}
													</option>
													<option value="sans-serif">
														{t("settings.fontFamilySansSerif")}
													</option>
													<option value="cjk">
														{t("settings.fontFamilyCjk")}
													</option>
													<option value="custom">
														{t("settings.fontFamilyCustom")}
													</option>
												</DesktopSelect>
											</div>
											{htmlReaderTypography.fontFamily === "custom" && (
												<div className="flex-1 min-w-[140px]">
													<label
														className="text-xs text-muted-foreground"
														htmlFor="html-custom-font"
													>
														{t("settings.customFontFamily")}
													</label>
													<input
														id="html-custom-font"
														type="text"
														value={htmlReaderTypography.customFontFamily}
														onChange={(e) =>
															setHtmlReaderTypography({
																customFontFamily: e.target.value,
															})
														}
														placeholder={t(
															"settings.customFontFamilyPlaceholder",
														)}
														className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
													/>
												</div>
											)}
										</div>

										{/* Sliders in 2-column grid */}
										<div className="grid grid-cols-2 gap-x-6 gap-y-3">
											{/* Font Size */}
											<div>
												<div className="flex items-center justify-between">
													<label
														className="text-xs text-muted-foreground"
														htmlFor="html-font-size"
													>
														{t("settings.fontSize")}
													</label>
													<span className="text-xs text-muted-foreground tabular-nums">
														{htmlReaderTypography.fontSize}px
													</span>
												</div>
												<input
													id="html-font-size"
													type="range"
													min="12"
													max="24"
													step="1"
													value={htmlReaderTypography.fontSize}
													onChange={(e) =>
														setHtmlReaderTypography({
															fontSize: Number(e.target.value),
														})
													}
													className="mt-1 w-full accent-primary"
												/>
											</div>

											{/* Line Height */}
											<div>
												<div className="flex items-center justify-between">
													<label
														className="text-xs text-muted-foreground"
														htmlFor="html-line-height"
													>
														{t("settings.lineHeight")}
													</label>
													<span className="text-xs text-muted-foreground tabular-nums">
														{htmlReaderTypography.lineHeight.toFixed(1)}
													</span>
												</div>
												<input
													id="html-line-height"
													type="range"
													min="1.2"
													max="2.4"
													step="0.1"
													value={htmlReaderTypography.lineHeight}
													onChange={(e) =>
														setHtmlReaderTypography({
															lineHeight: Number(e.target.value),
														})
													}
													className="mt-1 w-full accent-primary"
												/>
											</div>

											{/* Font Weight */}
											<div>
												<div className="flex items-center justify-between">
													<label
														className="text-xs text-muted-foreground"
														htmlFor="html-font-weight"
													>
														{t("settings.fontWeight")}
													</label>
													<span className="text-xs text-muted-foreground tabular-nums">
														{htmlReaderTypography.fontWeight <= 300
															? t("settings.fontWeightLight")
															: htmlReaderTypography.fontWeight >= 600
																? t("settings.fontWeightBold")
																: t("settings.fontWeightNormal")}
													</span>
												</div>
												<input
													id="html-font-weight"
													type="range"
													min="300"
													max="700"
													step="100"
													value={htmlReaderTypography.fontWeight}
													onChange={(e) =>
														setHtmlReaderTypography({
															fontWeight: Number(e.target.value),
														})
													}
													className="mt-1 w-full accent-primary"
												/>
											</div>

											{/* Max Content Width */}
											<div>
												<div className="flex items-center justify-between">
													<label
														className="text-xs text-muted-foreground"
														htmlFor="html-max-width"
													>
														{t("settings.maxContentWidth")}
													</label>
													<span className="text-xs text-muted-foreground tabular-nums">
														{htmlReaderTypography.maxWidth === 0
															? t("settings.maxContentWidthUnlimited")
															: `${htmlReaderTypography.maxWidth}px`}
													</span>
												</div>
												<input
													id="html-max-width"
													type="range"
													min="0"
													max="1200"
													step="50"
													value={htmlReaderTypography.maxWidth}
													onChange={(e) =>
														setHtmlReaderTypography({
															maxWidth: Number(e.target.value),
														})
													}
													className="mt-1 w-full accent-primary"
												/>
											</div>
										</div>

										{/* Bilingual Layout */}
										<div>
											<label
												className="text-xs text-muted-foreground"
												htmlFor="bilingual-layout"
											>
												{t("settings.bilingualLayout")}
											</label>
											<p className="text-[11px] text-muted-foreground mt-0.5 mb-1">
												{t("settings.bilingualLayoutDesc")}
											</p>
											<DesktopSelect
												id="bilingual-layout"
												value={bilingualLayout}
												onChange={(e) =>
													setBilingualLayout(e.target.value as BilingualLayout)
												}
												className="h-8 w-full max-w-[280px] rounded-md border bg-transparent px-2 text-sm"
											>
												<option value="interleaved">
													{t("settings.bilingualLayoutInterleaved")}
												</option>
												<option value="side-by-side">
													{t("settings.bilingualLayoutSideBySide")}
												</option>
											</DesktopSelect>
										</div>

										{/* Reset */}
										<Button
											variant="outline"
											size="sm"
											onClick={resetHtmlReaderTypography}
										>
											{t("settings.resetTypography")}
										</Button>
									</div>
								</div>
								<QuickPromptsSettings />
							</div>
						);
}

