// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { BilingualText } from "@/components/BilingualText";
import { DisplayModeToggle } from "@/components/DisplayModeToggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import type { FeedItemResponse } from "@/lib/commands";
import { useLibraryStore } from "@/stores/libraryStore";
import {
	useTranslatedText,
	useTranslationLoading,
	useTranslationStore,
} from "@/stores/translationStore";
import { BookOpen, Check, FileText, Globe, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export function FeedReaderMetadataPanel({ item }: { item: FeedItemResponse }) {
	const { t } = useTranslation();
	const addFeedItemToLibrary = useLibraryStore((s) => s.addFeedItemToLibrary);
	const [adding, setAdding] = useState(false);
	const [added, setAdded] = useState(false);

	const ensureTranslated = useTranslationStore((s) => s.ensureTranslated);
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
	const translationLoading = useTranslationLoading(
		"subscription_item",
		item.id,
	);

	useEffect(() => {
		const fields = ["title"];
		if (item.ai_summary) fields.push("ai_summary");
		if (item.abstract_text) fields.push("abstract_text");
		ensureTranslated("subscription_item", item.id, fields);
	}, [item.id, item.ai_summary, item.abstract_text, ensureTranslated]);

	const handleAdd = async () => {
		setAdding(true);
		try {
			await addFeedItemToLibrary(item.id);
			setAdded(true);
		} catch (e) {
			console.error("Failed to add to library:", e);
		}
		setAdding(false);
	};

	return (
		<div className="flex h-full flex-col">
			<div className="flex border-b px-4 py-2">
				<span className="text-xs font-medium">{t("reader.paperInfo")}</span>
			</div>
			<ScrollArea className="flex-1">
				<div className="p-4 space-y-3">
					{/* Title */}
					<BilingualText
						original={item.title}
						translated={translatedTitle}
						loading={translationLoading}
						variant="title"
						className="text-sm"
					/>

					{/* Authors */}
					{item.authors.length > 0 && (
						<p className="text-xs text-muted-foreground">
							{item.authors.map((a) => a.name).join(", ")}
						</p>
					)}

					{/* Display mode toggle (original / bilingual / translated) */}
					<div className="flex items-center gap-2">
						<DisplayModeToggle />
					</div>

					{/* Add to library button */}
					{!item.added_to_library && !added ? (
						<Button
							size="sm"
							variant="outline"
							className="w-full h-8 text-xs"
							onClick={handleAdd}
							disabled={adding}
						>
							{adding ? (
								<>
									<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
									{t("common.adding")}
								</>
							) : (
								<>
									<BookOpen className="mr-1.5 h-3.5 w-3.5" />
									{t("reader.addToLibrary")}
								</>
							)}
						</Button>
					) : (
						<Button
							size="sm"
							variant="outline"
							className="w-full h-8 text-xs text-green-600"
							disabled
						>
							<Check className="mr-1.5 h-3.5 w-3.5" />
							{t("common.success")}
						</Button>
					)}

					<Separator />

					{/* Metadata grid */}
					<div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
						<span className="font-medium text-muted-foreground">ArXiv</span>
						<span className="truncate">{item.external_id}</span>
						{item.published_at && (
							<>
								<span className="font-medium text-muted-foreground">
									{t("paper.published")}
								</span>
								<span>{new Date(item.published_at).toLocaleDateString()}</span>
							</>
						)}
						{typeof item.upvotes === "number" && (
							<>
								<span className="font-medium text-muted-foreground">
									{t("reader.upvotes")}
								</span>
								<span>{item.upvotes}</span>
							</>
						)}
						{typeof item.github_stars === "number" && item.github_stars > 0 && (
							<>
								<span className="font-medium text-muted-foreground">
									{t("reader.githubStars")}
								</span>
								<span>{item.github_stars}</span>
							</>
						)}
					</div>

					{/* AI Keywords */}
					{item.ai_keywords && item.ai_keywords.length > 0 && (
						<>
							<Separator />
							<div>
								<h4 className="mb-1.5 text-xs font-medium text-muted-foreground">
									{t("reader.keywords")}
								</h4>
								<div className="flex flex-wrap gap-1">
									{item.ai_keywords.map((kw) => (
										<Badge key={kw} variant="secondary" className="text-[10px]">
											{kw}
										</Badge>
									))}
								</div>
							</div>
						</>
					)}

					{/* AI Summary */}
					{item.ai_summary && (
						<>
							<Separator />
							<div>
								<h4 className="mb-1 text-xs font-medium text-muted-foreground">
									{t("reader.aiSummary")}
								</h4>
								<BilingualText
									original={item.ai_summary}
									translated={translatedAiSummary}
									loading={translationLoading}
									variant="abstract"
									className="text-xs"
								/>
							</div>
						</>
					)}

					{/* Abstract (show separately if ai_summary also exists, or as fallback) */}
					{item.abstract_text && (
						<>
							<Separator />
							<div>
								<h4 className="mb-1 text-xs font-medium text-muted-foreground">
									{t("paper.abstract")}
								</h4>
								<BilingualText
									original={item.abstract_text}
									translated={translatedAbstract}
									loading={translationLoading}
									variant="abstract"
									className="text-xs"
								/>
							</div>
						</>
					)}

					{/* Links */}
					<Separator />
					<div className="space-y-1.5">
						{item.url && (
							<a
								href={item.url}
								target="_blank"
								rel="noopener noreferrer"
								className="flex items-center gap-1.5 text-xs text-primary hover:underline"
							>
								<FileText className="h-3 w-3" /> ArXiv Page
							</a>
						)}
						{item.github_repo && (
							<a
								href={item.github_repo}
								target="_blank"
								rel="noopener noreferrer"
								className="flex items-center gap-1.5 text-xs text-primary hover:underline"
							>
								GitHub Repository
							</a>
						)}
						{item.project_page && (
							<a
								href={item.project_page}
								target="_blank"
								rel="noopener noreferrer"
								className="flex items-center gap-1.5 text-xs text-primary hover:underline"
							>
								<Globe className="h-3 w-3" /> Project Page
							</a>
						)}
					</div>
				</div>
			</ScrollArea>
		</div>
	);
}
