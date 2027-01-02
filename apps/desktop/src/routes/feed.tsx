// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { DisplayModeToggle } from "@/components/DisplayModeToggle";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { VirtualGrid, VirtualRows } from "@/components/ui/virtual-rows";
import { useVisibleTranslations } from "@/hooks/useVisibleTranslations";
import type { FeedItemResponse } from "@/lib/commands";
import { logger } from "@/lib/logger";
import { useLibraryStore } from "@/stores/libraryStore";
import { useTabStore } from "@/stores/tabStore";
import { useUiStore } from "@/stores/uiStore";
import { listen } from "@tauri-apps/api/event";
import {
	Calendar,
	ChevronLeft,
	ChevronRight,
	LayoutGrid,
	List,
	RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FeedCard } from "./feed/FeedCard";
import { FeedListItem } from "./feed/FeedListItem";

function toDateString(d: Date): string {
	const y = d.getUTCFullYear();
	const m = String(d.getUTCMonth() + 1).padStart(2, "0");
	const day = String(d.getUTCDate()).padStart(2, "0");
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

function todayStr(): string {
	return toDateString(new Date());
}

function shiftDate(dateStr: string, delta: number): string {
	const step = delta > 0 ? 1 : -1;
	let remaining = Math.abs(delta);
	const d = new Date(`${dateStr}T00:00:00Z`);
	while (remaining > 0) {
		d.setUTCDate(d.getUTCDate() + step);
		const day = d.getUTCDay(); // 0=Sun, 6=Sat
		if (day !== 0 && day !== 6) {
			remaining--;
		}
	}
	return toDateString(d);
}

export function Feed() {
	const { t } = useTranslation();
	const subscriptions = useLibraryStore((s) => s.subscriptions);
	const feedItems = useLibraryStore((s) => s.feedItems);
	const feedLoading = useLibraryStore((s) => s.feedLoading);
	const feedDate = useLibraryStore((s) => s.feedDate);
	const latestFeedDate = useLibraryStore((s) => s.latestFeedDate);
	const error = useLibraryStore((s) => s.error);
	const fetchFeedByDate = useLibraryStore((s) => s.fetchFeedByDate);
	const setFeedDate = useLibraryStore((s) => s.setFeedDate);
	const fetchLatestFeedDate = useLibraryStore((s) => s.fetchLatestFeedDate);
	const fetchSubscriptions = useLibraryStore((s) => s.fetchSubscriptions);
	const refreshSubscription = useLibraryStore((s) => s.refreshSubscription);
	const addFeedItemToLibrary = useLibraryStore((s) => s.addFeedItemToLibrary);
	const feedListMode = useUiStore((s) => s.feedListMode);
	const setFeedListMode = useUiStore((s) => s.setFeedListMode);
	const openTab = useTabStore((s) => s.openTab);
	const [refreshing, setRefreshing] = useState(false);
	const viewportRef = useRef<HTMLDivElement>(null);
	const translateWindow = useVisibleTranslations("subscription_item", [
		"title",
		"ai_summary",
	]);
	const onWindowChange = useCallback(
		(indices: number[]) =>
			translateWindow(
				indices.flatMap((i) => (feedItems[i] ? [feedItems[i].id] : [])),
			),
		[feedItems, translateWindow],
	);
	const feedKey = useCallback((item: FeedItemResponse) => item.id, []);
	const rowKey = useCallback(
		(index: number) => feedItems[index].id,
		[feedItems],
	);

	// On first mount, always refresh the latest date in the background.
	// If we already have a cached value (from localStorage), it will be used
	// immediately so the user sees content right away; once the API responds
	// with a newer date the view will seamlessly switch over.
	const hasFetchedRef = useRef(false);
	useEffect(() => {
		if (!hasFetchedRef.current) {
			hasFetchedRef.current = true;
			fetchLatestFeedDate();
		}
	}, [fetchLatestFeedDate]);

	// Use cached/fetched date; fall back to todayStr() only when nothing is available
	const effectiveLatest = latestFeedDate ?? todayStr();
	const currentDate = feedDate ?? effectiveLatest;
	const isLatest = currentDate != null && currentDate === effectiveLatest;
	const isFuture =
		currentDate != null &&
		effectiveLatest != null &&
		currentDate > effectiveLatest;

	const activeSub = subscriptions.find(
		(s) => s.source_type === "huggingface-daily",
	);
	const activeSubId = activeSub?.id;

	// Fetch items whenever activeSubId or date changes
	// Wait until we have a resolved date (don't fetch with null)
	useEffect(() => {
		if (!activeSubId || !currentDate) return;
		fetchFeedByDate(activeSubId, currentDate);
	}, [activeSubId, currentDate, fetchFeedByDate]);

	useEffect(() => {
		const unlisten = listen<string>("subscription-updated", () => {
			if (activeSubId && currentDate) {
				fetchFeedByDate(activeSubId, currentDate);
			}
			fetchSubscriptions();
		});
		return () => {
			unlisten.then((f) => f());
		};
	}, [activeSubId, currentDate, fetchFeedByDate, fetchSubscriptions]);

	const handleRefresh = async () => {
		if (!activeSub) return;
		setRefreshing(true);
		logger.debug("feed", "handleRefresh start", {
			isLatest,
			feedDate,
			currentDate,
			effectiveLatest,
			latestFeedDate,
		});
		try {
			if (isLatest || !feedDate) {
				// refresh_subscription now internally uses fetch_by_date with the
				// latest date, so it stores exactly the same data that
				// fetch_feed_items_by_date would return.
				const count = await refreshSubscription(activeSub.id);
				logger.debug("feed", `refreshSubscription returned ${count} new items`);
				// Re-fetch the latest date and reload the view
				const freshDate = await fetchLatestFeedDate();
				logger.debug("feed", "fetchLatestFeedDate returned", freshDate);
				const dateToFetch = freshDate ?? effectiveLatest ?? todayStr();
				logger.debug("feed", "will fetchFeedByDate with date", dateToFetch);
				await fetchFeedByDate(activeSub.id, dateToFetch);
			} else if (currentDate) {
				// For historical dates, just re-fetch from the API
				logger.debug("feed", "re-fetching historical date", currentDate);
				await fetchFeedByDate(activeSub.id, currentDate, true);
			}
		} catch (err) {
			logger.error("feed", "Failed to refresh", err);
		}
		logger.debug("feed", "handleRefresh done");
		setRefreshing(false);
	};

	const handleAddToLibrary = async (itemId: string) => {
		try {
			await addFeedItemToLibrary(itemId);
			if (activeSub && currentDate) {
				await fetchFeedByDate(activeSub.id, currentDate);
			}
		} catch (err) {
			logger.error("feed", "Failed to add to library", err);
		}
	};

	const handleOpenPdf = useCallback(
		(item: FeedItemResponse) => {
			openTab({
				type: "reader",
				feedItem: item,
				readerMode: "pdf",
				title: item.title,
			});
		},
		[openTab],
	);

	const handleOpenWebview = useCallback(
		(item: FeedItemResponse) => {
			openTab({
				type: "webview",
				url: `https://huggingface.co/papers/${item.external_id}`,
				feedItem: item,
				title: item.title,
			});
		},
		[openTab],
	);

	const handlePrevDay = () => {
		setFeedDate(shiftDate(currentDate, -1));
	};

	const handleNextDay = () => {
		if (!isFuture) {
			setFeedDate(shiftDate(currentDate, 1));
		}
	};

	const handleLatest = () => {
		setFeedDate(null);
	};

	return (
		<div className="flex h-full flex-col">
			{/* Header */}
			<div className="flex items-center justify-between border-b px-6 py-3 select-none">
				<div>
					<h2 className="text-lg font-semibold">{t("feed.title")}</h2>
					<p className="text-sm text-muted-foreground">
						{activeSub?.last_polled
							? `${t("feed.lastUpdated")}: ${new Date(activeSub.last_polled).toLocaleString()}`
							: t("feed.neverRefreshed")}
					</p>
				</div>
				<div className="flex items-center gap-2">
					<DisplayModeToggle />
					<TooltipProvider delayDuration={300}>
						<ToggleGroup
							type="single"
							value={feedListMode}
							onValueChange={(v) => {
								if (v) setFeedListMode(v as "list" | "card");
							}}
							className="border rounded-md"
						>
							<Tooltip>
								<TooltipTrigger asChild>
									<ToggleGroupItem value="list" size="sm" className="px-2">
										<List className="h-4 w-4" />
									</ToggleGroupItem>
								</TooltipTrigger>
								<TooltipContent>{t("feed.listView")}</TooltipContent>
							</Tooltip>
							<Tooltip>
								<TooltipTrigger asChild>
									<ToggleGroupItem value="card" size="sm" className="px-2">
										<LayoutGrid className="h-4 w-4" />
									</ToggleGroupItem>
								</TooltipTrigger>
								<TooltipContent>{t("feed.cardView")}</TooltipContent>
							</Tooltip>
						</ToggleGroup>
					</TooltipProvider>
					<Button
						onClick={handleRefresh}
						disabled={refreshing}
						variant="outline"
					>
						<RefreshCw
							className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
						/>
						{refreshing ? t("feed.refreshing") : t("common.refresh")}
					</Button>
				</div>
			</div>

			{/* Date Navigation Bar */}
			<div className="flex items-center justify-center gap-2 border-b px-6 py-2 bg-muted/30 select-none">
				<Button
					variant="ghost"
					size="icon"
					className="h-8 w-8"
					onClick={handlePrevDay}
				>
					<ChevronLeft className="h-4 w-4" />
				</Button>

				<div className="flex items-center gap-2">
					<Calendar className="h-4 w-4 text-muted-foreground" />
					<span className="text-sm font-medium min-w-[180px] text-center">
						{currentDate ? formatDateLabel(currentDate) : t("common.loading")}
					</span>
				</div>

				<Button
					variant="ghost"
					size="icon"
					className="h-8 w-8"
					onClick={handleNextDay}
					disabled={isFuture || isLatest}
				>
					<ChevronRight className="h-4 w-4" />
				</Button>

				{!isLatest && (
					<Button
						variant="outline"
						size="sm"
						className="ml-2 h-7 text-xs"
						onClick={handleLatest}
					>
						{t("feed.latest")}
					</Button>
				)}

				<span className="ml-2 text-xs text-muted-foreground">
					{t("feed.papersCount", { count: feedItems.length })}
				</span>
			</div>

			{/* Content */}
			{feedLoading ? (
				<div className="flex flex-1 items-center justify-center text-muted-foreground">
					{t("feed.loadingFeed")}
				</div>
			) : feedItems.length === 0 ? (
				<div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
					{error ? (
						<p className="text-destructive text-sm">{error}</p>
					) : (
						<p>{t("feed.noPapers", { date: formatDateLabel(currentDate) })}</p>
					)}
					<Button onClick={handleRefresh} variant="outline" size="sm">
						<RefreshCw className="mr-2 h-4 w-4" />
						{t("feed.fetchPapers")}
					</Button>
				</div>
			) : feedListMode === "card" ? (
				<ScrollArea className="flex-1" viewportRef={viewportRef}>
					<VirtualGrid
						items={feedItems}
						getKey={feedKey}
						scrollRef={viewportRef}
						minimum={300}
						gap={16}
						estimate={390}
						onWindowChange={onWindowChange}
						renderItem={(item) => (
							<FeedCard
								item={item}
								onAddToLibrary={handleAddToLibrary}
								onOpenPdf={handleOpenPdf}
								onOpenWebview={handleOpenWebview}
							/>
						)}
					/>
				</ScrollArea>
			) : (
				<ScrollArea className="flex-1" viewportRef={viewportRef}>
					<VirtualRows
						count={feedItems.length}
						getKey={rowKey}
						scrollRef={viewportRef}
						estimate={160}
						onWindowChange={onWindowChange}
						renderRow={(index) => (
							<div className="border-b">
								<FeedListItem
									item={feedItems[index]}
									onAddToLibrary={handleAddToLibrary}
									onOpenPdf={handleOpenPdf}
									onOpenWebview={handleOpenWebview}
								/>
							</div>
						)}
					/>
				</ScrollArea>
			)}
		</div>
	);
}
