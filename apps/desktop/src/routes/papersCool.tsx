// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { DisplayModeToggle } from "@/components/DisplayModeToggle";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { VirtualGrid } from "@/components/ui/virtual-rows";
import { useVisibleTranslations } from "@/hooks/useVisibleTranslations";
import type { PapersCoolPaperResponse } from "@/lib/commands";
import { cn } from "@/lib/utils";
import { usePapersCoolStore } from "@/stores/papersCoolStore";
import {
	BookOpen,
	Calendar,
	ChevronLeft,
	ChevronRight,
	FileText,
	Loader2,
	RefreshCw,
	Search,
	Star,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PaperCard } from "./papers-cool/PaperCard";
import { CollapsibleGroup, SidebarItem } from "./papers-cool/SidebarControls";

function todayStr(): string {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

function shiftDate(dateStr: string, delta: number): string {
	const d = new Date(`${dateStr}T00:00:00`);
	d.setDate(d.getDate() + delta);
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

function formatDateLabel(dateStr: string): string {
	const d = new Date(`${dateStr}T00:00:00`);
	return d.toLocaleDateString(undefined, {
		weekday: "short",
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

export function PapersCool() {
	const { t } = useTranslation();
	const index = usePapersCoolStore((s) => s.index);
	const indexLoading = usePapersCoolStore((s) => s.indexLoading);
	const fetchIndex = usePapersCoolStore((s) => s.fetchIndex);
	const mode = usePapersCoolStore((s) => s.mode);
	const page = usePapersCoolStore((s) => s.page);
	const loading = usePapersCoolStore((s) => s.loading);
	const error = usePapersCoolStore((s) => s.error);
	const selectedCategory = usePapersCoolStore((s) => s.selectedCategory);
	const selectedVenue = usePapersCoolStore((s) => s.selectedVenue);
	const selectedGroup = usePapersCoolStore((s) => s.selectedGroup);
	const currentDate = usePapersCoolStore((s) => s.currentDate);
	const browseArxiv = usePapersCoolStore((s) => s.browseArxiv);
	const browseVenue = usePapersCoolStore((s) => s.browseVenue);
	const searchAction = usePapersCoolStore((s) => s.search);
	const setDate = usePapersCoolStore((s) => s.setDate);
	const bookmarks = usePapersCoolStore((s) => s.bookmarks);
	const addBookmark = usePapersCoolStore((s) => s.addBookmark);
	const removeBookmark = usePapersCoolStore((s) => s.removeBookmark);

	const [searchInput, setSearchInput] = useState("");
	const resultViewport = useRef<HTMLDivElement>(null);
	const translateWindow = useVisibleTranslations("papers_cool_paper", [
		"title",
		"abstract_text",
	]);
	const onWindowChange = useCallback(
		(indices: number[]) =>
			translateWindow(
				indices.flatMap((i) =>
					page?.papers[i] ? [page.papers[i].external_id] : [],
				),
			),
		[page, translateWindow],
	);
	const paperKey = useCallback(
		(paper: PapersCoolPaperResponse) => paper.external_id,
		[],
	);

	const sortedArxivGroups = useMemo(() => {
		if (!index) return [];
		const groups = [...index.arxiv_groups];
		groups.sort((a, b) => {
			if (a.name === "Computer Science") return -1;
			if (b.name === "Computer Science") return 1;
			return 0;
		});
		return groups;
	}, [index]);

	useEffect(() => {
		if (!index && !indexLoading) {
			fetchIndex();
		}
	}, [index, indexLoading, fetchIndex]);

	const date = currentDate ?? todayStr();
	const isToday = date === todayStr();

	const handleSearch = () => {
		if (searchInput.trim()) {
			searchAction(searchInput.trim());
		}
	};

	const handleRefresh = () => {
		if (mode === "arxiv" && selectedCategory) {
			browseArxiv(selectedCategory, date, true);
		} else if (mode === "venue" && selectedVenue) {
			browseVenue(selectedVenue, selectedGroup ?? undefined, true);
		} else if (mode === "search") {
			const q = usePapersCoolStore.getState().searchQuery;
			if (q) searchAction(q, true);
		}
	};

	const headerTitle = page?.title ?? "Papers.cool";
	const headerSubtitle =
		mode === "arxiv"
			? formatDateLabel(date)
			: mode === "venue" && selectedGroup
				? selectedGroup
				: null;

	return (
		<div className="flex h-full w-full">
			{/* Inner sidebar */}
			<nav className="w-56 shrink-0 border-r bg-muted/30 flex flex-col select-none">
				<div className="p-3 border-b">
					<div className="relative">
						<Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
						<input
							type="text"
							className="w-full rounded-md border bg-background px-8 py-1.5 text-xs placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
							placeholder={t("papersCool.searchPapers")}
							value={searchInput}
							onChange={(e) => setSearchInput(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") handleSearch();
							}}
						/>
					</div>
				</div>

				<ScrollArea className="flex-1">
					<div className="p-2 space-y-0.5">
						{indexLoading && !index && (
							<div className="flex items-center gap-2 px-2 py-4 text-xs text-muted-foreground">
								<Loader2 className="h-3.5 w-3.5 animate-spin" />
								{t("common.loading")}
							</div>
						)}

						{/* Bookmarks */}
						{bookmarks.length > 0 && (
							<>
								<div className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted-foreground/70 uppercase tracking-wider flex items-center gap-1">
									<Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />
									{t("papersCool.bookmarks")}
								</div>
								{bookmarks.map((bm) => {
									const isActive =
										(bm.type === "arxiv" &&
											mode === "arxiv" &&
											selectedCategory === bm.key) ||
										(bm.type === "venue" &&
											mode === "venue" &&
											selectedVenue === bm.key &&
											(selectedGroup ?? "") === (bm.venueGroup ?? ""));
									return (
										<div
											key={`bm-${bm.type}-${bm.key}-${bm.venueGroup ?? ""}`}
											className="group flex items-center"
										>
											<button
												type="button"
												className={cn(
													"flex flex-1 items-center gap-1.5 rounded px-2 py-1 text-xs hover:bg-accent/50 transition-colors text-left min-w-0",
													isActive &&
														"bg-accent text-accent-foreground font-medium",
												)}
												onClick={() => {
													if (bm.type === "arxiv") browseArxiv(bm.key);
													else browseVenue(bm.key, bm.venueGroup);
												}}
											>
												{bm.type === "arxiv" ? (
													<FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
												) : (
													<BookOpen className="h-3 w-3 shrink-0 text-muted-foreground" />
												)}
												<span className="truncate">{bm.label}</span>
											</button>
											<button
												type="button"
												className="p-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mr-1"
												onClick={() =>
													removeBookmark(bm.type, bm.key, bm.venueGroup)
												}
												title={t("papersCool.removeBookmark")}
											>
												<Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />
											</button>
										</div>
									);
								})}
								<div className="my-2 border-t" />
							</>
						)}

						{index && (
							<>
								{/* arXiv section heading */}
								<div className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted-foreground/70 uppercase tracking-wider">
									arXiv
								</div>

								{sortedArxivGroups.map((group) => (
									<CollapsibleGroup
										key={group.name}
										title={group.name}
										icon={<FileText className="h-3 w-3" />}
										defaultOpen={false}
									>
										{group.categories.map((cat) => (
											<SidebarItem
												key={cat.code}
												active={
													mode === "arxiv" && selectedCategory === cat.code
												}
												onClick={() => browseArxiv(cat.code)}
												title={cat.name}
												bookmarked={usePapersCoolStore
													.getState()
													.isBookmarked("arxiv", cat.code)}
												onToggleBookmark={() => {
													if (
														usePapersCoolStore
															.getState()
															.isBookmarked("arxiv", cat.code)
													) {
														removeBookmark("arxiv", cat.code);
													} else {
														addBookmark({
															type: "arxiv",
															key: cat.code,
															label: `${cat.code} ${cat.name}`,
														});
													}
												}}
											>
												<span className="text-muted-foreground font-mono text-[10px] shrink-0 w-14">
													{cat.code}
												</span>
												<span className="truncate">{cat.name}</span>
											</SidebarItem>
										))}
									</CollapsibleGroup>
								))}

								{/* Separator */}
								<div className="my-2 border-t" />

								{/* Venues section heading */}
								<div className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted-foreground/70 uppercase tracking-wider">
									{t("papersCool.venues")}
								</div>

								{index.venues.map((venue) => (
									<CollapsibleGroup
										key={venue.name}
										title={venue.name}
										icon={<BookOpen className="h-3 w-3" />}
									>
										{venue.editions.map((edition) =>
											edition.groups.length > 0 ? (
												<CollapsibleGroup
													key={edition.key}
													title={edition.year}
													depth={1}
												>
													<SidebarItem
														active={
															mode === "venue" &&
															selectedVenue === edition.key &&
															!selectedGroup
														}
														onClick={() => browseVenue(edition.key)}
														bookmarked={usePapersCoolStore
															.getState()
															.isBookmarked("venue", edition.key)}
														onToggleBookmark={() => {
															if (
																usePapersCoolStore
																	.getState()
																	.isBookmarked("venue", edition.key)
															) {
																removeBookmark("venue", edition.key);
															} else {
																addBookmark({
																	type: "venue",
																	key: edition.key,
																	label: `${edition.key} — All`,
																});
															}
														}}
													>
														<span className="truncate">
															{t("papersCool.allPapers")}
														</span>
													</SidebarItem>
													{edition.groups.map((g) => (
														<SidebarItem
															key={g.query}
															active={
																mode === "venue" &&
																selectedVenue === edition.key &&
																selectedGroup === g.name
															}
															onClick={() => browseVenue(edition.key, g.name)}
															bookmarked={usePapersCoolStore
																.getState()
																.isBookmarked("venue", edition.key, g.name)}
															onToggleBookmark={() => {
																if (
																	usePapersCoolStore
																		.getState()
																		.isBookmarked("venue", edition.key, g.name)
																) {
																	removeBookmark("venue", edition.key, g.name);
																} else {
																	addBookmark({
																		type: "venue",
																		key: edition.key,
																		label: `${edition.key} — ${g.name}`,
																		venueGroup: g.name,
																	});
																}
															}}
														>
															<span className="truncate">{g.name}</span>
														</SidebarItem>
													))}
												</CollapsibleGroup>
											) : (
												<SidebarItem
													key={edition.key}
													active={
														mode === "venue" && selectedVenue === edition.key
													}
													onClick={() => browseVenue(edition.key)}
													bookmarked={usePapersCoolStore
														.getState()
														.isBookmarked("venue", edition.key)}
													onToggleBookmark={() => {
														if (
															usePapersCoolStore
																.getState()
																.isBookmarked("venue", edition.key)
														) {
															removeBookmark("venue", edition.key);
														} else {
															addBookmark({
																type: "venue",
																key: edition.key,
																label: edition.key,
															});
														}
													}}
												>
													<span className="truncate">{edition.year}</span>
												</SidebarItem>
											),
										)}
									</CollapsibleGroup>
								))}
							</>
						)}
					</div>
				</ScrollArea>
			</nav>

			{/* Content area */}
			<div className="flex-1 min-w-0 flex flex-col">
				{/* Header */}
				<div className="flex items-center justify-between border-b px-6 py-3 select-none shrink-0">
					<div>
						<h2 className="text-lg font-semibold">{headerTitle}</h2>
						{headerSubtitle && (
							<p className="text-sm text-muted-foreground">{headerSubtitle}</p>
						)}
					</div>
					<div className="flex items-center gap-2">
						{page && (
							<span className="text-xs text-muted-foreground">
								{page.papers.length} of {page.total} papers
							</span>
						)}
						<DisplayModeToggle />
						<Button
							variant="outline"
							size="sm"
							onClick={handleRefresh}
							disabled={loading}
						>
							<RefreshCw
								className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")}
							/>
							Refresh
						</Button>
					</div>
				</div>

				{/* Date navigation (arXiv mode only) */}
				{mode === "arxiv" && selectedCategory && (
					<div className="flex items-center justify-center gap-2 border-b px-6 py-2 bg-muted/30 select-none shrink-0">
						<Button
							variant="ghost"
							size="icon"
							className="h-8 w-8"
							onClick={() => setDate(shiftDate(date, -1))}
						>
							<ChevronLeft className="h-4 w-4" />
						</Button>
						<div className="flex items-center gap-2">
							<Calendar className="h-4 w-4 text-muted-foreground" />
							<span className="text-sm font-medium min-w-[180px] text-center">
								{formatDateLabel(date)}
							</span>
						</div>
						<Button
							variant="ghost"
							size="icon"
							className="h-8 w-8"
							onClick={() => setDate(shiftDate(date, 1))}
							disabled={isToday}
						>
							<ChevronRight className="h-4 w-4" />
						</Button>
						{!isToday && (
							<Button
								variant="outline"
								size="sm"
								className="ml-2 h-7 text-xs"
								onClick={() => setDate(todayStr())}
							>
								{t("papersCool.today")}
							</Button>
						)}
					</div>
				)}

				{/* Paper list */}
				{loading ? (
					<div className="flex flex-1 items-center justify-center text-muted-foreground">
						<Loader2 className="mr-2 h-5 w-5 animate-spin" />
						{t("papersCool.loadingPapers")}
					</div>
				) : error ? (
					<div className="flex flex-1 items-center justify-center">
						<p className="text-sm text-destructive">{error}</p>
					</div>
				) : !page || page.papers.length === 0 ? (
					<div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
						<p className="text-sm">
							{selectedCategory || selectedVenue
								? t("papersCool.noPapersFound")
								: t("papersCool.selectCategoryOrVenue")}
						</p>
					</div>
				) : (
					<ScrollArea className="flex-1" viewportRef={resultViewport}>
						<VirtualGrid
							items={page.papers}
							getKey={paperKey}
							scrollRef={resultViewport}
							minimum={300}
							gap={16}
							estimate={300}
							onWindowChange={onWindowChange}
							renderItem={(paper) => <PaperCard paper={paper} />}
						/>
					</ScrollArea>
				)}
			</div>
		</div>
	);
}
