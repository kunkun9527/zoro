// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { PageNavigation } from "@/components/reader/PageNavigation";
import { PdfSearchBar } from "@/components/reader/PdfSearchBar";
import { ZoomControls } from "@/components/reader/ZoomControls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useKeybindings } from "@/hooks/useKeybindings";
import type { PaperResponse } from "@/lib/commands";
import { originalPdfFor } from "@/lib/translationFiles";
import { cn } from "@/lib/utils";
import { useAnnotationStore } from "@/stores/annotationStore";
import type { ReaderTool } from "@/stores/annotationStore";
import { ANNOTATION_COLORS } from "@/stores/annotationStore";
import { useUiStore } from "@/stores/uiStore";
import type { HtmlReaderFontFamily } from "@/stores/uiStore";
import { IconFileTypePdf } from "@tabler/icons-react";
import {
	ArrowLeft,
	ArrowRight,
	BookOpen,
	Check,
	Globe,
	Highlighter,
	Link2,
	MousePointer2,
	PanelLeft,
	PanelRight,
	Pen,
	RotateCcw,
	Search,
	StickyNote,
	Type,
	Underline,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuickPromptsDropdown } from "./QuickPromptsDropdown";
import { TranslateToolbar } from "./TranslateToolbar";

export function ReaderToolbar({
	title,
	paper,
	isFeedReaderMode,
	readerMode,
	pdfFilename,
	isActive,
	isOpeningTranslation,
	onToggleMode,
	onHtmlChanged,
	onToggleLeftPanel,
	onToggleRightPanel,
	bilingualMode,
	bilingualSyncScroll,
	bilingualTranslationFile,
	translationPdfs,
	onToggleBilingual,
	onToggleSyncScroll,
	onSelectTranslationFile,
	researchOpen,
	onToggleResearch,
}: {
	title: string;
	paper: PaperResponse | null;
	isFeedReaderMode: boolean;
	readerMode: "pdf" | "html";
	pdfFilename?: string;
	isActive: boolean;
	isOpeningTranslation: boolean;
	onToggleMode: (mode: "pdf" | "html") => void;
	onHtmlChanged: () => void;
	onToggleLeftPanel: () => void;
	onToggleRightPanel: () => void;
	bilingualMode: boolean;
	bilingualSyncScroll: boolean;
	bilingualTranslationFile?: string;
	translationPdfs: Array<{ filename: string; is_local: boolean }>;
	onToggleBilingual: () => void;
	onToggleSyncScroll: () => void;
	onSelectTranslationFile: (file: string) => void;
	researchOpen: boolean;
	onToggleResearch: () => void;
}) {
	const [showSearch, setShowSearch] = useState(false);
	const [showInkOptions, setShowInkOptions] = useState(false);
	const activeTool = useAnnotationStore((s) => s.activeTool);
	const setActiveTool = useAnnotationStore((s) => s.setActiveTool);
	const activeColor = useAnnotationStore((s) => s.activeColor);
	const { t } = useTranslation();
	const setActiveColor = useAnnotationStore((s) => s.setActiveColor);
	const inkStrokeWidth = useAnnotationStore((s) => s.inkStrokeWidth);
	const setInkStrokeWidth = useAnnotationStore((s) => s.setInkStrokeWidth);
	const inkEraserActive = useAnnotationStore((s) => s.inkEraserActive);
	const setInkEraserActive = useAnnotationStore((s) => s.setInkEraserActive);
	const navigateBack = useAnnotationStore((s) => s.navigateBack);
	const navigateForward = useAnnotationStore((s) => s.navigateForward);
	const historyIndex = useAnnotationStore((s) => s.historyIndex);
	const historyLength = useAnnotationStore((s) => s.navigationHistory.length);
	const canGoBack = historyIndex > 0;
	const canGoForward = historyIndex < historyLength - 1;
	const [showTypography, setShowTypography] = useState(false);
	const htmlReaderTypography = useUiStore((s) => s.htmlReaderTypography);
	const setHtmlReaderTypography = useUiStore((s) => s.setHtmlReaderTypography);
	const resetHtmlReaderTypography = useUiStore(
		(s) => s.resetHtmlReaderTypography,
	);

	// Ctrl+F / Cmd+F to open search (scope-aware, only fires in active tab)
	const readerSearchHandlers = useMemo(
		() => ({
			"reader.openSearch": () => {
				setShowSearch(true);
			},
		}),
		[],
	);
	useKeybindings("reader", readerSearchHandlers, { enabled: isActive });

	const toolButtons: {
		tool: ReaderTool;
		icon: typeof MousePointer2;
		label: string;
	}[] = [
		{ tool: "cursor", icon: MousePointer2, label: t("reader.select") },
		{ tool: "highlight", icon: Highlighter, label: t("reader.highlight") },
		{ tool: "underline", icon: Underline, label: t("reader.underline") },
		{ tool: "note", icon: StickyNote, label: t("reader.stickyNote") },
		{ tool: "ink", icon: Pen, label: t("reader.freehandDraw") },
	];

	return (
		<header className="zoro-reader-toolbar flex h-12 items-center gap-2 border-b px-3 shrink-0">
			{/* Toggle left sidebar */}
			<button
				type="button"
				className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
				onClick={onToggleLeftPanel}
				title={t("reader.toggleLeftPanel")}
			>
				<PanelLeft className="h-4 w-4" />
			</button>

			<div className="h-5 w-px bg-border" />

			{/* Back / Forward navigation */}
			<div className="flex items-center gap-0.5">
				<button
					type="button"
					className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
					onClick={navigateBack}
					disabled={!canGoBack}
					title={t("reader.goBack")}
				>
					<ArrowLeft className="h-4 w-4" />
				</button>
				<button
					type="button"
					className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
					onClick={navigateForward}
					disabled={!canGoForward}
					title={t("reader.goForward")}
				>
					<ArrowRight className="h-4 w-4" />
				</button>
			</div>

			{/* Page navigation */}
			{readerMode === "pdf" && (
				<>
					<div className="h-5 w-px bg-border" />
					<PageNavigation />
				</>
			)}

			<div className="h-5 w-px bg-border" />

			{/* Zoom controls */}
			<ZoomControls />

			<div className="h-5 w-px bg-border" />

			{/* Annotation tools */}
			{(readerMode === "pdf" || readerMode === "html") && !isFeedReaderMode && (
				<>
					<div className="flex items-center gap-0.5 rounded-md border p-0.5">
						{toolButtons.map(({ tool, icon: Icon, label }) => (
							<button
								key={tool}
								type="button"
								className={cn(
									"rounded px-1.5 py-1 transition-colors",
									activeTool === tool
										? "bg-primary text-primary-foreground"
										: "text-muted-foreground hover:bg-muted hover:text-foreground",
								)}
								onClick={() => {
									setActiveTool(tool);
									if (tool === "ink") setShowInkOptions(true);
									else setShowInkOptions(false);
								}}
								title={label}
							>
								<Icon className="h-3.5 w-3.5" />
							</button>
						))}
					</div>

					{/* Ink tool options: color swatch + dropdown toggle */}
					{activeTool === "ink" && (
						<div className="relative">
							<button
								type="button"
								className="flex items-center gap-1 rounded-md border px-1.5 py-1 text-xs hover:bg-muted transition-colors"
								onClick={() => setShowInkOptions(!showInkOptions)}
							>
								<span
									className="h-3 w-3 rounded-sm border"
									style={{ backgroundColor: activeColor }}
								/>
								<svg
									aria-hidden="true"
									className="h-2.5 w-2.5 text-muted-foreground"
									viewBox="0 0 10 6"
									fill="none"
								>
									<path
										d="M1 1L5 5L9 1"
										stroke="currentColor"
										strokeWidth="1.5"
										strokeLinecap="round"
									/>
								</svg>
							</button>

							{/* Ink options dropdown */}
							{showInkOptions && (
								<>
									{/* Backdrop to close dropdown */}
									<button
										type="button"
										aria-label={t("common.close")}
										className="fixed inset-0 z-40"
										onClick={() => setShowInkOptions(false)}
									/>
									<div className="absolute top-full left-0 mt-1 z-50 rounded-lg border bg-background shadow-lg p-2 w-44">
										{/* Colors */}
										<div className="space-y-0.5">
											{[
												...ANNOTATION_COLORS,
												{ name: "Black", value: "#000000" } as const,
											].map((c) => (
												<button
													key={c.value}
													type="button"
													className={cn(
														"flex items-center gap-2 w-full rounded px-2 py-1 text-xs hover:bg-muted transition-colors",
													)}
													onClick={() => {
														setActiveColor(c.value);
													}}
												>
													{activeColor === c.value && (
														<Check className="h-3 w-3 text-foreground shrink-0" />
													)}
													{activeColor !== c.value && (
														<span className="h-3 w-3 shrink-0" />
													)}
													<span
														className="h-3.5 w-3.5 rounded-sm border shrink-0"
														style={{ backgroundColor: c.value }}
													/>
													<span>{c.name}</span>
												</button>
											))}
										</div>

										<Separator className="my-1.5" />

										{/* Eraser */}
										<button
											type="button"
											className={cn(
												"flex items-center gap-2 w-full rounded px-2 py-1 text-xs hover:bg-muted transition-colors",
												inkEraserActive && "bg-muted",
											)}
											onClick={() => setInkEraserActive(!inkEraserActive)}
										>
											<svg
												aria-hidden="true"
												className="h-3.5 w-3.5 shrink-0"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												strokeWidth="2"
												strokeLinecap="round"
												strokeLinejoin="round"
											>
												<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
												<path d="M22 21H7" />
												<path d="m5 11 9 9" />
											</svg>
											<span>{t("reader.eraser")}</span>
										</button>

										<Separator className="my-1.5" />

										{/* Stroke size */}
										<div className="flex items-center gap-2 px-2 py-1">
											<span className="text-[10px] text-muted-foreground whitespace-nowrap">
												{t("reader.inkSize")}:
											</span>
											<input
												type="range"
												min="1"
												max="8"
												step="0.5"
												value={inkStrokeWidth}
												onChange={(e) =>
													setInkStrokeWidth(Number.parseFloat(e.target.value))
												}
												className="flex-1 min-w-0 h-1 accent-primary"
											/>
											<span className="text-[10px] text-muted-foreground w-6 text-right shrink-0">
												{inkStrokeWidth.toFixed(1)}
											</span>
										</div>
									</div>
								</>
							)}
						</div>
					)}
				</>
			)}

			{/* Title (flexible space) */}
			<span className="flex-1 truncate text-sm font-medium text-center">
				{title}
			</span>

			{/* PDF/HTML toggle */}
			{!isFeedReaderMode && (
				<div className="flex items-center gap-1">
					{paper?.has_pdf && (
						<Button
							variant={readerMode === "pdf" ? "secondary" : "ghost"}
							size="icon"
							className="h-7 w-7"
							onClick={() => onToggleMode("pdf")}
							title="PDF"
						>
							<IconFileTypePdf className="h-4 w-4" stroke={1.5} />
						</Button>
					)}
					{paper?.has_html && (
						<Button
							variant={readerMode === "html" ? "secondary" : "ghost"}
							size="icon"
							className="h-7 w-7"
							onClick={() => onToggleMode("html")}
							title="HTML"
						>
							<Globe className="h-3.5 w-3.5" />
						</Button>
					)}
				</div>
			)}

			{paper && (
				<Button
					size="sm"
					variant={researchOpen ? "secondary" : "ghost"}
					className="h-7 text-xs"
					onClick={onToggleResearch}
					title={t("research.reader")}
				>
					{t("research.reader")}
				</Button>
			)}
			{/* Bilingual PDF toggle */}
			{readerMode === "pdf" &&
				!isFeedReaderMode &&
				(translationPdfs.length > 0 || isOpeningTranslation) && (
					<>
						<div className="h-5 w-px bg-border" />
						<div className="flex items-center gap-1">
							<Button
								variant={bilingualMode ? "secondary" : "ghost"}
								size="icon"
								className="h-7 w-7"
								onClick={onToggleBilingual}
								title={t("reader.bilingualPdf")}
							>
								<BookOpen className="h-3.5 w-3.5" />
							</Button>
							{bilingualMode && (
								<>
									<Button
										variant={bilingualSyncScroll ? "secondary" : "ghost"}
										size="sm"
										className="h-7 text-xs px-2"
										onClick={onToggleSyncScroll}
										title={
											bilingualSyncScroll
												? t("reader.syncScrollOn")
												: t("reader.syncScrollOff")
										}
									>
										<Link2
											className={cn(
												"h-3.5 w-3.5",
												!bilingualSyncScroll && "opacity-50",
											)}
										/>
									</Button>
									{translationPdfs.length > 1 && (
										<select
											className="h-7 rounded-md border bg-background px-1.5 text-xs outline-none"
											value={bilingualTranslationFile ?? ""}
											onChange={(e) => onSelectTranslationFile(e.target.value)}
										>
											{translationPdfs.map((a) => {
												// Extract the language part: "{stem}.{lang}.pdf" -> "{lang}"
												const match = a.filename.match(/\.(\w+)\.pdf$/i);
												const label = match ? match[1] : a.filename;
												return (
													<option key={a.filename} value={a.filename}>
														{label}
													</option>
												);
											})}
										</select>
									)}
								</>
							)}
						</div>
					</>
				)}

			{paper?.attachments.find(
				(a) =>
					a.filename ===
					(bilingualMode ? bilingualTranslationFile : pdfFilename),
			)?.quality_warnings?.length ? (
				<span
					className="max-w-72 truncate text-xs text-amber-700 dark:text-amber-400"
					title={paper.attachments
						.find(
							(a) =>
								a.filename ===
								(bilingualMode ? bilingualTranslationFile : pdfFilename),
						)
						?.quality_warnings?.join("\n")}
				>
					{t("reader.translationNeedsReview")}
				</span>
			) : null}
			{/* Translate (PDF & HTML) */}
			{!isFeedReaderMode && paper && (
				<TranslateToolbar
					paperId={paper.id}
					readerMode={readerMode}
					isRetranslation={translationPdfs.length > 0 || isOpeningTranslation}
					pdfFilename={
						originalPdfFor(paper.attachments, pdfFilename) ?? pdfFilename
					}
					onHtmlChanged={onHtmlChanged}
				/>
			)}

			{/* Quick Prompts */}
			{!isFeedReaderMode && <QuickPromptsDropdown />}

			{isFeedReaderMode && (
				<Badge variant="outline" className="text-xs">
					{t("reader.streamingFromArxiv")}
				</Badge>
			)}

			{/* Search toggle */}
			{readerMode === "pdf" && (
				<>
					<div className="h-5 w-px bg-border" />
					{showSearch ? (
						<PdfSearchBar onClose={() => setShowSearch(false)} />
					) : (
						<button
							type="button"
							className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
							onClick={() => setShowSearch(true)}
							title={t("reader.searchInPdf")}
						>
							<Search className="h-4 w-4" />
						</button>
					)}
				</>
			)}

			{/* HTML typography settings popover */}
			{readerMode === "html" && (
				<>
					<div className="h-5 w-px bg-border" />
					<div className="relative">
						<button
							type="button"
							className={cn(
								"rounded p-1.5 transition-colors",
								showTypography
									? "bg-muted text-foreground"
									: "text-muted-foreground hover:bg-muted hover:text-foreground",
							)}
							onClick={() => setShowTypography(!showTypography)}
							title={t("reader.typographySettings")}
						>
							<Type className="h-4 w-4" />
						</button>

						{showTypography && (
							<>
								{/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop overlay dismiss */}
								<div
									className="fixed inset-0 z-40"
									onClick={() => setShowTypography(false)}
								/>
								<div className="absolute top-full right-0 mt-1 z-50 rounded-lg border bg-background shadow-lg p-3 w-64 space-y-3">
									{/* Font Family */}
									<div>
										<label
											className="text-[11px] text-muted-foreground"
											htmlFor="tb-font-family"
										>
											{t("settings.fontFamily")}
										</label>
										<select
											id="tb-font-family"
											value={htmlReaderTypography.fontFamily}
											onChange={(e) =>
												setHtmlReaderTypography({
													fontFamily: e.target.value as HtmlReaderFontFamily,
												})
											}
											className="mt-0.5 h-7 w-full rounded-md border bg-transparent px-1.5 text-xs"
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
											<option value="cjk">{t("settings.fontFamilyCjk")}</option>
											<option value="custom">
												{t("settings.fontFamilyCustom")}
											</option>
										</select>
									</div>

									{/* Custom font input */}
									{htmlReaderTypography.fontFamily === "custom" && (
										<div>
											<input
												type="text"
												value={htmlReaderTypography.customFontFamily}
												onChange={(e) =>
													setHtmlReaderTypography({
														customFontFamily: e.target.value,
													})
												}
												placeholder={t("settings.customFontFamilyPlaceholder")}
												className="h-7 w-full rounded-md border bg-transparent px-1.5 text-xs"
											/>
										</div>
									)}

									{/* Font Size */}
									<div>
										<div className="flex items-center justify-between">
											<label
												className="text-[11px] text-muted-foreground"
												htmlFor="tb-font-size"
											>
												{t("settings.fontSize")}
											</label>
											<span className="text-[11px] text-muted-foreground tabular-nums">
												{htmlReaderTypography.fontSize}px
											</span>
										</div>
										<input
											id="tb-font-size"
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
											className="w-full accent-primary mt-0.5"
										/>
									</div>

									{/* Line Height */}
									<div>
										<div className="flex items-center justify-between">
											<label
												className="text-[11px] text-muted-foreground"
												htmlFor="tb-line-height"
											>
												{t("settings.lineHeight")}
											</label>
											<span className="text-[11px] text-muted-foreground tabular-nums">
												{htmlReaderTypography.lineHeight.toFixed(1)}
											</span>
										</div>
										<input
											id="tb-line-height"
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
											className="w-full accent-primary mt-0.5"
										/>
									</div>

									{/* Font Weight */}
									<div>
										<div className="flex items-center justify-between">
											<label
												className="text-[11px] text-muted-foreground"
												htmlFor="tb-font-weight"
											>
												{t("settings.fontWeight")}
											</label>
											<span className="text-[11px] text-muted-foreground tabular-nums">
												{htmlReaderTypography.fontWeight <= 300
													? t("settings.fontWeightLight")
													: htmlReaderTypography.fontWeight >= 600
														? t("settings.fontWeightBold")
														: t("settings.fontWeightNormal")}
											</span>
										</div>
										<input
											id="tb-font-weight"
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
											className="w-full accent-primary mt-0.5"
										/>
									</div>

									{/* Max Content Width */}
									<div>
										<div className="flex items-center justify-between">
											<label
												className="text-[11px] text-muted-foreground"
												htmlFor="tb-max-width"
											>
												{t("settings.maxContentWidth")}
											</label>
											<span className="text-[11px] text-muted-foreground tabular-nums">
												{htmlReaderTypography.maxWidth === 0
													? t("settings.maxContentWidthUnlimited")
													: `${htmlReaderTypography.maxWidth}px`}
											</span>
										</div>
										<input
											id="tb-max-width"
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
											className="w-full accent-primary mt-0.5"
										/>
									</div>

									{/* Reset */}
									<button
										type="button"
										className="flex items-center gap-1.5 w-full rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
										onClick={() => {
											resetHtmlReaderTypography();
										}}
									>
										<RotateCcw className="h-3 w-3" />
										{t("reader.resetToDefault")}
									</button>
								</div>
							</>
						)}
					</div>
				</>
			)}

			<div className="h-5 w-px bg-border" />

			{/* Toggle right sidebar */}
			<button
				type="button"
				className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
				onClick={onToggleRightPanel}
				title={t("reader.toggleRightPanel")}
			>
				<PanelRight className="h-4 w-4" />
			</button>
		</header>
	);
}
