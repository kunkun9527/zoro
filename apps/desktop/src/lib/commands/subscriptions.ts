// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";
import { type FeedItemResponse, type SubscriptionResponse } from "./types";

export const listSubscriptions = () =>
	invoke<SubscriptionResponse[]>("list_subscriptions");

export const listFeedItems = (
	subscriptionId: string,
	limit?: number,
	offset?: number,
) =>
	invoke<FeedItemResponse[]>("list_feed_items", {
		subscriptionId,
		limit: limit ?? null,
		offset: offset ?? null,
	});

export const addFeedItemToLibrary = (itemId: string) =>
	invoke<string>("add_feed_item_to_library", { itemId });

export const refreshSubscription = (subscriptionId: string) =>
	invoke<number>("refresh_subscription", { subscriptionId });

export const toggleSubscription = (id: string, enabled: boolean) =>
	invoke<void>("toggle_subscription", { id, enabled });

export const fetchFeedItemsByDate = (
	subscriptionId: string,
	date: string,
	forceRefresh?: boolean,
) =>
	invoke<FeedItemResponse[]>("fetch_feed_items_by_date", {
		subscriptionId,
		date,
		forceRefresh: forceRefresh ?? null,
	});

export const getLatestFeedDate = () =>
	invoke<string | null>("get_latest_feed_date", {});

export interface StorageInfoResponse {
	data_dir: string;
	total_papers: number;
	feed_cache_items: number;
	feed_total_items: number;
	feed_cache_retention_days: number;
}

export const getStorageInfo = () =>
	invoke<StorageInfoResponse>("get_storage_info");

export const clearFeedCache = (subscriptionId?: string) =>
	invoke<number>("clear_feed_cache", {
		subscriptionId: subscriptionId ?? null,
	});

export const changeDataDir = (newPath: string, moveData: boolean) =>
	invoke<void>("change_data_dir", { newPath, moveData });

export interface SubscriptionsConfigResponse {
	feed_cache_retention_days: number;
	poll_interval_minutes: number;
}

export const getSubscriptionsConfig = () =>
	invoke<SubscriptionsConfigResponse>("get_subscriptions_config");

export const updateSubscriptionsConfig = (feedCacheRetentionDays?: number) =>
	invoke<void>("update_subscriptions_config", {
		feedCacheRetentionDays: feedCacheRetentionDays ?? null,
	});

export const fetchRemotePdf = (url: string) =>
	invoke<string>("fetch_remote_pdf", { url });

export interface PapersCoolPaperResponse {
	external_id: string;
	title: string;
	authors: string[];
	abstract_text: string | null;
	categories: PapersCoolCategoryResponse[];
	published_date: string | null;
	pdf_url: string | null;
	abs_url: string | null;
	papers_cool_url: string;
	pdf_opens: number;
	kimi_opens: number;
	keywords: string[];
}

export interface PapersCoolCategoryResponse {
	code: string;
	name: string;
}

export interface PapersCoolPageResponse {
	title: string;
	total: number;
	papers: PapersCoolPaperResponse[];
}

export interface ArxivCategoryResponse {
	code: string;
	name: string;
}

export interface ArxivGroupResponse {
	name: string;
	categories: ArxivCategoryResponse[];
}

export interface VenueGroupResponse {
	name: string;
	query: string;
}

export interface VenueEditionResponse {
	key: string;
	year: string;
	groups: VenueGroupResponse[];
}

export interface VenueConferenceResponse {
	name: string;
	editions: VenueEditionResponse[];
}

export interface PapersCoolIndexResponse {
	arxiv_groups: ArxivGroupResponse[];
	venues: VenueConferenceResponse[];
}

export const papersCoolIndex = (forceRefresh?: boolean) =>
	invoke<PapersCoolIndexResponse>("papers_cool_index", {
		forceRefresh: forceRefresh ?? null,
	});

export const papersCoolBrowseArxiv = (
	category: string,
	date?: string,
	forceRefresh?: boolean,
) =>
	invoke<PapersCoolPageResponse>("papers_cool_browse_arxiv", {
		category,
		date: date ?? null,
		forceRefresh: forceRefresh ?? null,
	});

export const papersCoolBrowseVenue = (
	venueKey: string,
	group?: string,
	forceRefresh?: boolean,
) =>
	invoke<PapersCoolPageResponse>("papers_cool_browse_venue", {
		venueKey,
		group: group ?? null,
		forceRefresh: forceRefresh ?? null,
	});

export const papersCoolSearch = (query: string, forceRefresh?: boolean) =>
	invoke<PapersCoolPageResponse>("papers_cool_search", {
		query,
		forceRefresh: forceRefresh ?? null,
	});
