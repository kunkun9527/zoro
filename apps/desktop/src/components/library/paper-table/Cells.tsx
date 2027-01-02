// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { HighlightedText } from "@/components/HighlightedText";
import { Badge } from "@/components/ui/badge";
import type { PaperResponse } from "@/lib/commands";
import { cn } from "@/lib/utils";
import {
	useTranslatedText,
	useTranslationStore,
} from "@/stores/translationStore";
import { FileText, Star, StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";

export function CellRenderer({
	columnId,
	paper,
}: {
	columnId: string;
	paper: PaperResponse;
}) {
	switch (columnId) {
		case "title":
			return <TitleCell paper={paper} />;
		case "shortTitle":
			return <ShortTitleCell paper={paper} />;
		case "authors":
			return <AuthorsCell paper={paper} />;
		case "year":
			return <YearCell paper={paper} />;
		case "source":
			return <TextCell value={paper.source ?? ""} />;
		case "readStatus":
			return <StatusCell paper={paper} />;
		case "addedDate":
			return <DateCell date={paper.added_date} />;
		case "modifiedDate":
			return <DateCell date={paper.modified_date} />;
		case "doi":
			return <TextCell value={paper.doi ?? ""} />;
		case "arxivId":
			return <TextCell value={paper.arxiv_id ?? ""} />;
		case "journal":
			return <TextCell value={paper.journal ?? ""} />;
		case "volume":
			return <TextCell value={paper.volume ?? ""} />;
		case "issue":
			return <TextCell value={paper.issue ?? ""} />;
		case "pages":
			return <TextCell value={paper.pages ?? ""} />;
		case "publisher":
			return <TextCell value={paper.publisher ?? ""} />;
		case "entryType":
			return <TextCell value={paper.entry_type ?? ""} />;
		case "rating":
			return <RatingCell rating={paper.rating} />;
		case "tags":
			return <TagsCell paper={paper} />;
		case "attachments":
			return <AttachmentsCell paper={paper} />;
		case "pdfStatus":
			return <PdfStatusCell paper={paper} />;
		case "abstract":
			return <TextCell value={paper.abstract_text ?? ""} />;
		case "url":
			return <TextCell value={paper.url ?? ""} />;
		default:
			return null;
	}
}

function TitleCell({ paper }: { paper: PaperResponse }) {
	const displayMode = useTranslationStore((s) => s.displayMode);
	const rawTranslatedTitle = useTranslatedText("paper", paper.id, "title");
	const isNote = paper.entry_type === "note";
	const translatedTitle = isNote ? null : rawTranslatedTitle;
	const showTitle =
		displayMode === "original" || !translatedTitle
			? paper.title
			: translatedTitle;

	return (
		<div className="flex items-center gap-1.5 min-w-0">
			{isNote && <StickyNote className="h-3.5 w-3.5 shrink-0 text-primary" />}
			<div className="min-w-0 flex-1">
				<HighlightedText
					text={showTitle}
					className="truncate block font-medium text-[13px] leading-tight"
				/>
				{displayMode === "bilingual" && translatedTitle && (
					<span className="truncate block text-[11px] text-muted-foreground/60 leading-tight mt-0.5">
						{paper.title}
					</span>
				)}
			</div>
		</div>
	);
}

function ShortTitleCell({ paper }: { paper: PaperResponse }) {
	const shortTitle =
		paper.short_title ??
		(paper.title.includes(":") ? paper.title.split(":")[0].trim() : "");
	return (
		<span
			className="text-muted-foreground text-xs truncate block font-medium"
			title={shortTitle}
		>
			{shortTitle}
		</span>
	);
}

function AuthorsCell({ paper }: { paper: PaperResponse }) {
	const firstAuthor = paper.authors[0]?.name ?? "";
	const authorCount = paper.authors.length;
	const authorText = authorCount > 1 ? `${firstAuthor} et al.` : firstAuthor;

	return (
		<HighlightedText
			text={authorText}
			className="text-muted-foreground text-xs truncate block"
		/>
	);
}

function YearCell({ paper }: { paper: PaperResponse }) {
	const year = paper.published_date
		? new Date(paper.published_date).getFullYear()
		: "";
	return <span className="text-muted-foreground text-xs">{year}</span>;
}

function TextCell({ value }: { value: string }) {
	return (
		<span
			className="text-muted-foreground text-xs truncate block"
			title={value}
		>
			{value}
		</span>
	);
}

function StatusCell({ paper }: { paper: PaperResponse }) {
	const { t } = useTranslation();
	if (paper.read_status === "read") {
		return (
			<Badge variant="secondary" className="text-[10px] px-1.5 py-0">
				{t("paper.read")}
			</Badge>
		);
	}
	if (paper.read_status === "reading") {
		return (
			<Badge variant="outline" className="text-[10px] px-1.5 py-0">
				{t("paper.reading")}
			</Badge>
		);
	}
	return null;
}

function DateCell({ date }: { date: string }) {
	const formatted = new Date(date).toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	return <span className="text-muted-foreground text-xs">{formatted}</span>;
}

function RatingCell({ rating }: { rating: number | null }) {
	if (rating == null) return null;
	return (
		<div className="flex items-center gap-0.5">
			{[1, 2, 3, 4, 5].map((score) => (
				<Star
					key={score}
					className={cn(
						"h-3 w-3",
						score - 1 < rating
							? "fill-yellow-400 text-yellow-400"
							: "text-muted-foreground/30",
					)}
				/>
			))}
		</div>
	);
}

function TagsCell({ paper }: { paper: PaperResponse }) {
	if (paper.tags.length === 0) return null;
	return (
		<div className="flex items-center gap-1 overflow-hidden">
			{paper.tags.map((tag) => (
				<Badge
					key={tag.id}
					variant="outline"
					className="text-[10px] px-1 py-0 shrink-0"
					style={
						tag.color
							? {
									borderColor: tag.color,
									color: tag.color,
								}
							: undefined
					}
				>
					{tag.name}
				</Badge>
			))}
		</div>
	);
}

function AttachmentsCell({ paper }: { paper: PaperResponse }) {
	const count = paper.attachments.length;
	if (count === 0) return null;
	return <span className="text-muted-foreground text-xs">{count}</span>;
}

function PdfStatusCell({ paper }: { paper: PaperResponse }) {
	const pdfAttachment = paper.attachments.find((a) => a.file_type === "pdf");
	if (!pdfAttachment) return null;
	return (
		<FileText
			className={cn(
				"h-3.5 w-3.5",
				pdfAttachment.is_local
					? "text-orange-500"
					: "text-muted-foreground opacity-50",
			)}
		/>
	);
}
