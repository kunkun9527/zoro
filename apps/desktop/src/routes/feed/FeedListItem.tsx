// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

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
	Plus,
	Star,
} from "lucide-react";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { FeedMedia, resolveMedia } from "./FeedMedia";

export function FeedListItem({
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
			className="px-6 py-4 hover:bg-accent/30 transition-colors cursor-pointer select-none"
			onClick={handleClick}
			onDoubleClick={handleDoubleClick}
		>
			<KeyboardRowAction label={item.title} onActivate={handleDoubleClick} />
			<div className="flex items-start gap-3">
				{/* Media (small) */}
				{(() => {
					const media = resolveMedia(item);
					return media ? (
						<div className="hidden sm:block w-24 h-14 rounded overflow-hidden bg-muted shrink-0">
							<FeedMedia media={media} className="h-full w-full object-cover" />
						</div>
					) : null;
				})()}

				<div className="flex-1 min-w-0">
					<h3 className="font-medium text-sm leading-snug" title={item.title}>
						{showTitle}
					</h3>
					{displayMode === "bilingual" && translatedTitle && (
						<p className="text-[11px] text-muted-foreground/60 mt-0.5">
							{item.title}
						</p>
					)}
					{authorText && (
						<p className="mt-1 text-xs text-muted-foreground">{authorText}</p>
					)}
					{(showAbstract || originalSummary) && (
						<p className="mt-1 text-xs text-muted-foreground line-clamp-3">
							{showAbstract ?? originalSummary}
						</p>
					)}

					{/* Organization badge */}
					{item.organization &&
						(item.organization.fullname || item.organization.name) && (
							<div className="mt-1.5">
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

					{/* Keywords */}
					{item.ai_keywords && item.ai_keywords.length > 0 && (
						<div className="mt-1.5 flex flex-wrap gap-1">
							{item.ai_keywords.slice(0, 5).map((kw) => (
								<Badge
									key={kw}
									variant="secondary"
									className="text-[10px] px-1.5 py-0"
								>
									{kw}
								</Badge>
							))}
							{item.ai_keywords.length > 5 && (
								<span className="text-[10px] text-muted-foreground">
									+{item.ai_keywords.length - 5}
								</span>
							)}
						</div>
					)}

					<div className="mt-1.5 flex items-center gap-2">
						<span className="text-xs text-muted-foreground">
							{item.external_id}
						</span>
						{typeof item.upvotes === "number" && (
							<Badge variant="outline" className="text-[10px]">
								{item.upvotes} {t("feed.upvotes")}
							</Badge>
						)}
						{typeof item.github_stars === "number" && item.github_stars > 0 && (
							<Badge variant="outline" className="text-[10px]">
								<Star className="mr-0.5 h-2.5 w-2.5" />
								{item.github_stars}
							</Badge>
						)}
						{item.published_at && (
							<span className="text-xs text-muted-foreground">
								{new Date(item.published_at).toLocaleDateString()}
							</span>
						)}
					</div>
				</div>

				{/* biome-ignore lint: click handler is for event interception only */}
				<div
					className="flex items-center gap-1 shrink-0"
					onClick={(e) => e.stopPropagation()}
				>
					{item.github_repo && (
						<Button variant="ghost" size="icon" asChild>
							<a
								href={item.github_repo}
								target="_blank"
								rel="noopener noreferrer"
							>
								<Github className="h-4 w-4" />
							</a>
						</Button>
					)}
					<Button variant="ghost" size="icon" asChild>
						<a href={arxivUrl} target="_blank" rel="noopener noreferrer">
							<ExternalLink className="h-4 w-4" />
						</a>
					</Button>
					{item.added_to_library ? (
						<Button variant="ghost" size="sm" disabled>
							<Check className="mr-1 h-4 w-4" /> {t("feed.added")}
						</Button>
					) : (
						<Button
							variant="outline"
							size="sm"
							onClick={() => onAddToLibrary(item.id)}
						>
							<Plus className="mr-1 h-4 w-4" /> {t("feed.add")}
						</Button>
					)}
				</div>
			</div>
		</div>
	);
}
