// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { cn } from "@/lib/utils";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAnnotationStore } from "@/stores/annotationStore";

interface PdfViewerInstance {
	eventBus: {
		dispatch: (eventName: string, data: Record<string, unknown>) => void;
		on: (eventName: string, callback: (...args: unknown[]) => void) => void;
		off: (eventName: string, callback: (...args: unknown[]) => void) => void;
	};
}

/**
 * PDF text search bar using pdf.js built-in find controller.
 * Dispatches find events to the pdf.js EventBus.
 */
function SearchToggle({
	active,
	onClick,
	title,
	children,
}: {
	active: boolean;
	onClick: () => void;
	title: string;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			className={cn(
				"rounded px-1 py-0.5 text-[11px] font-medium transition-colors border",
				active
					? "bg-primary text-primary-foreground border-primary"
					: "text-muted-foreground hover:bg-muted hover:text-foreground border-transparent",
			)}
			onClick={onClick}
			title={title}
		>
			{children}
		</button>
	);
}

export function PdfSearchBar({
	onClose,
}: {
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const [query, setQuery] = useState("");
	const [matchCount, setMatchCount] = useState(0);
	const [currentMatch, setCurrentMatch] = useState(0);
	const activeViewer = useAnnotationStore((s) => s.pdfViewer);
	const viewer = activeViewer as unknown as PdfViewerInstance | null;
	const ready = Boolean(viewer);
	const [caseSensitive, setCaseSensitive] = useState(false);
	const [entireWord, setEntireWord] = useState(false);
	const [highlightAll, setHighlightAll] = useState(true);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);

	useEffect(() => {
		if (!viewer || !ready) return;

		const handleMatchesCount = (...args: unknown[]) => {
			const data = args[0] as
				| { matchesCount?: { current: number; total: number } }
				| undefined;
			if (data?.matchesCount) {
				setMatchCount(data.matchesCount.total);
				setCurrentMatch(data.matchesCount.current);
			}
		};

		const handleControlState = (...args: unknown[]) => {
			const data = args[0] as
				| { matchesCount?: { current: number; total: number } }
				| undefined;
			if (data?.matchesCount) {
				setMatchCount(data.matchesCount.total);
				setCurrentMatch(data.matchesCount.current);
			}
		};

		viewer.eventBus.on("updatefindmatchescount", handleMatchesCount);
		viewer.eventBus.on("updatefindcontrolstate", handleControlState);

		return () => {
			viewer.eventBus.off("updatefindmatchescount", handleMatchesCount);
			viewer.eventBus.off("updatefindcontrolstate", handleControlState);
		};
	}, [ready, viewer]);

	const dispatchFind = useCallback(
		(findPrevious = false, isAgain = false) => {
			if (!viewer) return;

			viewer.eventBus.dispatch("find", {
				source: "PdfSearchBar",
				type: isAgain ? "again" : "",
				query,
				caseSensitive,
				entireWord,
				highlightAll,
				findPrevious,
			});
		},
		[viewer, query, caseSensitive, entireWord, highlightAll],
	);

	useEffect(() => {
		if (!ready) return;

		if (query.trim()) {
			dispatchFind(false, false);
		} else {
			if (viewer) {
				viewer.eventBus.dispatch("find", {
					source: "PdfSearchBar",
					type: "",
					query: "",
					caseSensitive: false,
					entireWord: false,
					highlightAll: true,
					findPrevious: false,
				});
			}
			setMatchCount(0);
			setCurrentMatch(0);
		}
	}, [query, ready, dispatchFind, viewer]);

	const handleNext = () => dispatchFind(false, true);
	const handlePrev = () => dispatchFind(true, true);

	const handleClose = () => {
		if (viewer) {
			viewer.eventBus.dispatch("find", {
				source: "PdfSearchBar",
				type: "",
				query: "",
				caseSensitive: false,
				entireWord: false,
				highlightAll: true,
				findPrevious: false,
			});
		}
		onClose();
	};

	return (
		<div className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 shadow-sm">
			<Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
			<input
				ref={inputRef}
				type="text"
				value={query}
				onChange={(e) => setQuery(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						if (e.shiftKey) {
							handlePrev();
						} else {
							handleNext();
						}
					}
					if (e.key === "Escape") {
						handleClose();
					}
				}}
				placeholder={t("reader.searchInPdfPlaceholder")}
				className="w-32 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
			/>

			<div className="flex items-center gap-0.5">
				<SearchToggle
					active={caseSensitive}
					onClick={() => setCaseSensitive(!caseSensitive)}
					title={t("reader.matchCase")}
				>
					Aa
				</SearchToggle>
				<SearchToggle
					active={entireWord}
					onClick={() => setEntireWord(!entireWord)}
					title={t("reader.wholeWord")}
				>
					<span className="underline underline-offset-2">ab</span>
				</SearchToggle>
				<SearchToggle
					active={highlightAll}
					onClick={() => setHighlightAll(!highlightAll)}
					title={t("reader.highlightAll")}
				>
					<span className="bg-yellow-300/60 dark:bg-yellow-500/40 px-0.5 rounded-sm">
						H
					</span>
				</SearchToggle>
			</div>

			{query.trim() && (
				<span className="text-[10px] text-muted-foreground whitespace-nowrap">
					{matchCount > 0
						? `${currentMatch} / ${matchCount}`
						: t("reader.noResults")}
				</span>
			)}
			<div className="flex items-center gap-0.5">
				<button
					type="button"
					className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 transition-colors"
					onClick={handlePrev}
					disabled={matchCount === 0}
					title={t("reader.previousMatch")}
				>
					<ChevronUp className="h-3.5 w-3.5" />
				</button>
				<button
					type="button"
					className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 transition-colors"
					onClick={handleNext}
					disabled={matchCount === 0}
					title={t("reader.nextMatch")}
				>
					<ChevronDown className="h-3.5 w-3.5" />
				</button>
			</div>
			<button
				type="button"
				className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
				onClick={handleClose}
				title={t("reader.closeSearch")}
			>
				<X className="h-3.5 w-3.5" />
			</button>
		</div>
	);
}
