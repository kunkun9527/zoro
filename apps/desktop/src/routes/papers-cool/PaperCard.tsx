// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import {
	BilingualCardAbstract,
	ParagraphedCardText,
} from "@/components/BilingualText";
import { CollapsibleAuthors } from "@/components/CollapsibleAuthors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { KeyboardRowAction } from "@/components/ui/keyboard-row-action";
import { activateRowOnKey } from "@/lib/accessibility";
import type { PapersCoolPaperResponse } from "@/lib/commands";
import * as commands from "@/lib/commands";
import { cn } from "@/lib/utils";
import { useTabStore } from "@/stores/tabStore";
import {
	useTranslatedText,
	useTranslationStore,
} from "@/stores/translationStore";
import { BookOpen, ExternalLink, Eye, Plus } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export function PaperCard({ paper }: { paper: PapersCoolPaperResponse }) {
	const { t } = useTranslation();
	const openTab = useTabStore((s) => s.openTab);
	const [adding, setAdding] = useState(false);
	const [added, setAdded] = useState(false);

	const displayMode = useTranslationStore((s) => s.displayMode);
	const translatedTitle = useTranslatedText(
		"papers_cool_paper",
		paper.external_id,
		"title",
	);
	const translatedAbstract = useTranslatedText(
		"papers_cool_paper",
		paper.external_id,
		"abstract_text",
	);

	const showTitle =
		displayMode === "original" || !translatedTitle
			? paper.title
			: translatedTitle;

	const showAbstract =
		displayMode === "original" || !translatedAbstract
			? paper.abstract_text
			: translatedAbstract;

	const asFeedItem = useCallback(
		(): commands.FeedItemResponse => ({
			id: paper.external_id,
			external_id: paper.external_id,
			title: paper.title,
			authors: paper.authors.map((name) => ({ name, affiliation: null })),
			abstract_text: paper.abstract_text,
			url: paper.abs_url,
			pdf_url: paper.pdf_url,
			html_url: null,
			upvotes: null,
			published_at: paper.published_date,
			fetched_date: "",
			added_to_library: false,
			thumbnail_url: null,
			ai_summary: null,
			ai_keywords: paper.keywords.length > 0 ? paper.keywords : null,
			project_page: null,
			github_repo: null,
			github_stars: null,
			num_comments: null,
			media_urls: [],
			cached_thumbnail_path: null,
			organization: null,
		}),
		[paper],
	);

	const handleOpenWebview = useCallback(() => {
		openTab({
			type: "webview",
			url: paper.papers_cool_url,
			feedItem: asFeedItem(),
			title: paper.title,
		});
	}, [paper, openTab, asFeedItem]);

	const handleOpenPdf = useCallback(() => {
		if (paper.pdf_url) {
			openTab({
				type: "reader",
				feedItem: asFeedItem(),
				readerMode: "pdf",
				title: paper.title,
			});
		}
	}, [paper, openTab, asFeedItem]);

	// Delay single-click so that double-click has time to register
	const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const handleClick = useCallback(() => {
		if (clickTimer.current) clearTimeout(clickTimer.current);
		clickTimer.current = setTimeout(() => {
			handleOpenWebview();
			clickTimer.current = null;
		}, 300);
	}, [handleOpenWebview]);
	const handleDoubleClick = useCallback(() => {
		if (clickTimer.current) {
			clearTimeout(clickTimer.current);
			clickTimer.current = null;
		}
		handleOpenPdf();
	}, [handleOpenPdf]);

	const handleAddToLibrary = async () => {
		setAdding(true);
		try {
			const input: commands.AddPaperInput = {
				title: paper.title,
				authors: paper.authors.map((name) => ({ name })),
				abstract_text: paper.abstract_text ?? undefined,
				url: paper.abs_url ?? undefined,
				pdf_url: paper.pdf_url ?? undefined,
				arxiv_id: paper.external_id.includes("@")
					? undefined
					: paper.external_id,
			};
			await commands.addPaper(input);
			setAdded(true);
		} catch (e) {
			console.error("Failed to add paper:", e);
		}
		setAdding(false);
	};

	return (
		<div
			onKeyDown={(e) => activateRowOnKey(e, handleDoubleClick)}
			className="flex flex-col rounded-lg border bg-card overflow-hidden transition-all hover:shadow-md hover:border-primary/30 cursor-pointer select-none"
			onClick={handleClick}
			onDoubleClick={handleDoubleClick}
		>
			<KeyboardRowAction label={paper.title} onActivate={handleDoubleClick} />
			<div className="flex-1 p-4 pb-0">
				{/* Title */}
				<h3
					className={cn(
						"font-medium text-sm leading-snug",
						displayMode === "original" && "line-clamp-2",
					)}
					title={paper.title}
				>
					{showTitle}
				</h3>
				{displayMode === "bilingual" && translatedTitle && (
					<p className="text-[11px] text-muted-foreground/60 mt-0.5">
						{paper.title}
					</p>
				)}

				{/* Authors */}
				{paper.authors.length > 0 && (
					<CollapsibleAuthors authors={paper.authors} className="mt-1" />
				)}

				{/* Abstract */}
				{displayMode === "bilingual" &&
				translatedAbstract &&
				paper.abstract_text ? (
					<BilingualCardAbstract
						original={paper.abstract_text}
						translated={translatedAbstract}
					/>
				) : (
					(showAbstract || paper.abstract_text) && (
						<ParagraphedCardText
							text={showAbstract ?? paper.abstract_text ?? ""}
						/>
					)
				)}

				{/* Categories */}
				{paper.categories.length > 0 && (
					<div className="mt-1.5 flex flex-wrap gap-1">
						{paper.categories.slice(0, 4).map((cat) => (
							<Badge
								key={cat.code}
								variant="secondary"
								className="text-[10px] px-1.5 py-0"
							>
								{cat.code}
							</Badge>
						))}
						{paper.categories.length > 4 && (
							<span className="text-[10px] text-muted-foreground">
								+{paper.categories.length - 4}
							</span>
						)}
					</div>
				)}
			</div>

			{/* Bottom zone */}
			<div className="px-4 pb-3 pt-2">
				{/* Metrics */}
				<div className="flex items-center gap-2 text-xs text-muted-foreground">
					<span className="truncate font-mono">{paper.external_id}</span>
					{paper.pdf_opens > 0 && (
						<span
							className="inline-flex items-center gap-0.5 shrink-0"
							title={t("papersCool.pdfOpens")}
						>
							<Eye className="h-3 w-3" />
							{paper.pdf_opens}
						</span>
					)}
					{paper.kimi_opens > 0 && (
						<Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0">
							Kimi {paper.kimi_opens}
						</Badge>
					)}
					{paper.published_date && (
						<span className="shrink-0">
							{paper.published_date.slice(0, 10)}
						</span>
					)}
				</div>

				{/* Actions — stopPropagation so clicks here don't open webview */}
				{/* biome-ignore lint: click handler is for event interception only */}
				<div
					className="mt-2 flex items-center justify-between"
					onClick={(e) => e.stopPropagation()}
				>
					<div className="flex items-center gap-1">
						{paper.abs_url && (
							<Button variant="ghost" size="icon" className="h-7 w-7" asChild>
								<a
									href={paper.abs_url}
									target="_blank"
									rel="noopener noreferrer"
									title={t("papersCool.openArxiv")}
								>
									<ExternalLink className="h-3.5 w-3.5" />
								</a>
							</Button>
						)}
						<Button variant="ghost" size="icon" className="h-7 w-7" asChild>
							<a
								href={paper.papers_cool_url}
								target="_blank"
								rel="noopener noreferrer"
								title={t("papersCool.openPapersCool")}
							>
								<BookOpen className="h-3.5 w-3.5" />
							</a>
						</Button>
					</div>
					{added ? (
						<Button variant="ghost" size="sm" disabled className="h-7 text-xs">
							{t("feed.added")}
						</Button>
					) : (
						<Button
							variant="outline"
							size="sm"
							className="h-7 text-xs"
							onClick={handleAddToLibrary}
							disabled={adding}
						>
							<Plus className="mr-1 h-3.5 w-3.5" />
							{adding ? t("papersCool.adding") : t("feed.add")}
						</Button>
					)}
				</div>
			</div>
		</div>
	);
}
