// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";
import { type AddPaperInput, type CollectionResponse, type PaperResponse, type TagResponse } from "./types";

export const addPaper = (input: AddPaperInput) =>
	invoke<PaperResponse>("add_paper", { input });

export const getPaper = (id: string) =>
	invoke<PaperResponse>("get_paper", { id });

export const listPapers = (params?: {
	collectionId?: string;
	tagName?: string;
	readStatus?: string;
	uncategorized?: boolean;
	sortBy?: string;
	sortOrder?: string;
	limit?: number;
	offset?: number;
}) =>
	invoke<PaperResponse[]>("list_papers", {
		collectionId: params?.collectionId ?? null,
		tagName: params?.tagName ?? null,
		readStatus: params?.readStatus ?? null,
		uncategorized: params?.uncategorized ?? null,
		sortBy: params?.sortBy ?? null,
		sortOrder: params?.sortOrder ?? null,
		limit: params?.limit ?? null,
		offset: params?.offset ?? null,
	});

export const deletePaper = (id: string) => invoke<void>("delete_paper", { id });

export const updatePaperStatus = (id: string, readStatus: string) =>
	invoke<void>("update_paper_status", { id, readStatus });

export const updatePaperRating = (id: string, rating: number | null) =>
	invoke<void>("update_paper_rating", { id, rating });

export const searchPapers = (
	query: string,
	limit?: number,
	wholeWord?: boolean,
) =>
	invoke<PaperResponse[]>("search_papers", {
		query,
		limit: limit ?? null,
		wholeWord: wholeWord ?? null,
	});

export const createCollection = (
	name: string,
	parentId?: string,
	description?: string,
) =>
	invoke<CollectionResponse>("create_collection", {
		name,
		parentId: parentId ?? null,
		description: description ?? null,
	});

export const listCollections = () =>
	invoke<CollectionResponse[]>("list_collections");

export const deleteCollection = (id: string) =>
	invoke<void>("delete_collection", { id });

export const addPaperToCollection = (paperId: string, collectionId: string) =>
	invoke<void>("add_paper_to_collection", { paperId, collectionId });

export const removePaperFromCollection = (
	paperId: string,
	collectionId: string,
) => invoke<void>("remove_paper_from_collection", { paperId, collectionId });

export const listTags = () => invoke<TagResponse[]>("list_tags");

export const addTagToPaper = (paperId: string, tagName: string) =>
	invoke<void>("add_tag_to_paper", { paperId, tagName });

export const removeTagFromPaper = (paperId: string, tagName: string) =>
	invoke<void>("remove_tag_from_paper", { paperId, tagName });

export interface UpdatePaperInput {
	title?: string;
	short_title?: string | null;
	abstract_text?: string | null;
	doi?: string | null;
	arxiv_id?: string | null;
	url?: string | null;
	pdf_url?: string | null;
	html_url?: string | null;
	published_date?: string | null;
	source?: string | null;
	entry_type?: string | null;
	journal?: string | null;
	volume?: string | null;
	issue?: string | null;
	pages?: string | null;
	publisher?: string | null;
	issn?: string | null;
	isbn?: string | null;
}

export const updatePaper = (id: string, input: UpdatePaperInput) =>
	invoke<PaperResponse>("update_paper", { id, input });

export const updatePaperAuthors = (paperId: string, authorNames: string[]) =>
	invoke<PaperResponse>("update_paper_authors", { paperId, authorNames });

export interface UpdateCollectionInput {
	name?: string;
	parent_id?: string | null;
	description?: string | null;
	position?: number;
}

export const updateCollection = (id: string, input: UpdateCollectionInput) =>
	invoke<void>("update_collection", { id, input });

export const getCollectionsForPaper = (paperId: string) =>
	invoke<CollectionResponse[]>("get_collections_for_paper", { paperId });

export const countUncategorizedPapers = () =>
	invoke<number>("count_uncategorized_papers");

export const reorderCollections = (items: { id: string; position: number }[]) =>
	invoke<void>("reorder_collections", { items });

export const deleteTag = (id: string) => invoke<void>("delete_tag", { id });

export interface UpdateTagInput {
	name?: string;
	color?: string | null;
}

export const updateTag = (id: string, input: UpdateTagInput) =>
	invoke<void>("update_tag", { id, input });

export const searchTags = (prefix: string, limit?: number) =>
	invoke<TagResponse[]>("search_tags", { prefix, limit: limit ?? null });
