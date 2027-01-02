// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import {
	BilingualCardAbstract,
	ParagraphedCardText,
} from "@/components/BilingualText";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { KeyboardRowAction } from "@/components/ui/keyboard-row-action";
import { activateRowOnKey } from "@/lib/accessibility";
import type { FeedItemResponse } from "@/lib/commands";
import {
	useTranslatedText,
	useTranslationStore,
} from "@/stores/translationStore";
import {
	Building2,
	Check,
	ExternalLink,
	Github,
	Globe,
	MessageSquare,
	Plus,
	Star,
	ThumbsUp,
} from "lucide-react";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { FeedMedia, resolveMedia } from "./FeedMedia";

export function FeedCard({
	item,
	onAddToLibrary,
	onOpenPdf,
	onOpenWebview,
}: {
	item: FeedItemResponse;
	onAddToLibrary: (id: string) => void;
	onOpenPdf: (item: FeedItemResponse) => void;
	onOpenWebview: (item: FeedItemResponse) => void;
}) {
	const { t } = useTranslation();
	const arxivUrl = item.url ?? `https://arxiv.org/abs/${item.external_id}`;
	const authorText =
		item.authors.length > 0 ? item.authors.map((a) => a.name).join(", ") : null;

	const displayMode = useTranslationStore((s) => s.displayMode);
	const translatedTitle = useTranslatedText(
		"subscription_item",
		item.id,
		"title",
	);
	const translatedAiSummary = useTranslatedText(
		"subscription_item",
		item.id,
		"ai_summary",
	);
	const translatedAbstract = useTranslatedText(
		"subscription_item",
		item.id,
		"abstract_text",
	);

	const showTitle =
		displayMode === "original" || !translatedTitle
			? item.title
			: translatedTitle;

	const originalSummary = item.ai_summary ?? item.abstract_text;
	const translatedSummary = translatedAiSummary ?? translatedAbstract;
	const showAbstract =
		displayMode === "original" || !translatedSummary
			? originalSummary
			: translatedSummary;

	// Delay single-click so that double-click has time to register
	const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const handleClick = useCallback(() => {
		if (clickTimer.current) clearTimeout(clickTimer.current);
		clickTimer.current = setTimeout(() => {
			onOpenWebview(item);
			clickTimer.current = null;
		}, 300);
	}, [item, onOpenWebview]);
	const handleDoubleClick = useCallback(() => {
		if (clickTimer.current) {
			clearTimeout(clickTimer.current);
			clickTimer.current = null;
		}
		onOpenPdf(item);
	}, [item, onOpenPdf]);

	return (
		<div
			onKeyDown={(e) => activateRowOnKey(e, handleDoubleClick)}
			className="flex flex-col rounded-lg border bg-card overflow-hidden transition-all hover:shadow-md hover:border-primary/30 cursor-pointer select-none"
			onClick={handleClick}
			onDoubleClick={handleDoubleClick}
		>
			<KeyboardRowAction label={item.title} onActivate={handleDoubleClick} />
			{/* Media (image / video / gif) */}
			{(() => {
				const media = resolveMedia(item);
				return media ? (
					<div className="aspect-[2/1] overflow-hidden bg-muted shrink-0">
						<FeedMedia media={media} className="h-full w-full object-cover" />
					</div>
				) : null;
			})()}

			{/* Top content zone — grows to fill available space */}
			<div className="flex-1 p-4 pb-0">
				{/* Title */}
				<h3
					className="font-medium text-sm leading-snug line-clamp-2"
					title={item.title}
				>
					{showTitle}
				</h3>
				{displayMode === "bilingual" && translatedTitle && (
					<p className="text-[11px] text-muted-foreground/60 mt-0.5">
						{item.title}
					</p>
				)}

				{/* Authors */}
				{authorText && (
					<p className="mt-1 text-xs text-muted-foreground">{authorText}</p>
				)}

				{/* Abstract or AI Summary */}
				{displayMode === "bilingual" && translatedSummary && originalSummary ? (
					<BilingualCardAbstract
						original={originalSummary}
						translated={translatedSummary}
					/>
				) : (
					(showAbstract || originalSummary) && (
						<ParagraphedCardText text={showAbstract ?? originalSummary ?? ""} />
					)
				)}
			</div>

			{/* Bottom zone — pinned to card bottom */}
			<div className="px-4 pb-3 pt-2">
				{/* Organization badge */}
				{item.organization &&
					(item.organization.fullname || item.organization.name) && (
						<div className="mb-1.5">
							<Badge
								variant="secondary"
								className="text-[10px] px-1.5 py-0.5 gap-1 font-normal"
							>
								{item.organization.avatar ? (
									<img
										src={item.organization.avatar}
										alt=""
										className="h-3 w-3 rounded-sm"
									/>
								) : (
									<Building2 className="h-3 w-3" />
								)}
								{item.organization.fullname || item.organization.name}
							</Badge>
						</div>
					)}

				{/* Metadata row */}
				<div className="flex items-center gap-2 text-xs text-muted-foreground">
					<span className="truncate">{item.external_id}</span>
					{typeof item.upvotes === "number" && (
						<span className="inline-flex items-center gap-0.5 shrink-0">
							<ThumbsUp className="h-3 w-3" />
							{item.upvotes}
						</span>
					)}
					{typeof item.num_comments === "number" && item.num_comments > 0 && (
						<span className="inline-flex items-center gap-0.5 shrink-0">
							<MessageSquare className="h-3 w-3" />
							{item.num_comments}
						</span>
					)}
					{typeof item.github_stars === "number" && item.github_stars > 0 && (
						<span className="inline-flex items-center gap-0.5 shrink-0">
							<Star className="h-3 w-3" />
							{item.github_stars}
						</span>
					)}
				</div>

				{/* Action row */}
				{/* biome-ignore lint: click handler is for event interception only */}
				<div
					className="mt-2 flex items-center justify-between"
					onClick={(e) => e.stopPropagation()}
				>
					<div className="flex items-center gap-1">
						{item.github_repo && (
							<Button variant="ghost" size="icon" className="h-7 w-7" asChild>
								<a
									href={item.github_repo}
									target="_blank"
									rel="noopener noreferrer"
								>
									<Github className="h-3.5 w-3.5" />
								</a>
							</Button>
						)}
						{item.project_page && (
							<Button variant="ghost" size="icon" className="h-7 w-7" asChild>
								<a
									href={item.project_page}
									target="_blank"
									rel="noopener noreferrer"
								>
									<Globe className="h-3.5 w-3.5" />
								</a>
							</Button>
						)}
						<Button variant="ghost" size="icon" className="h-7 w-7" asChild>
							<a href={arxivUrl} target="_blank" rel="noopener noreferrer">
								<ExternalLink className="h-3.5 w-3.5" />
							</a>
						</Button>
					</div>
					{item.added_to_library ? (
						<Button variant="ghost" size="sm" disabled className="h-7 text-xs">
							<Check className="mr-1 h-3.5 w-3.5" /> {t("feed.added")}
						</Button>
					) : (
						<Button
							variant="outline"
							size="sm"
							className="h-7 text-xs"
							onClick={() => onAddToLibrary(item.id)}
						>
							<Plus className="mr-1 h-3.5 w-3.5" /> {t("feed.add")}
						</Button>
					)}
				</div>
			</div>
		</div>
	);
}
