// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.



export interface PaperResponse {
	id: string;
	slug: string;
	title: string;
	short_title: string | null;
	authors: AuthorResponse[];
	abstract_text: string | null;
	doi: string | null;
	arxiv_id: string | null;
	url: string | null;
	pdf_url: string | null;
	html_url: string | null;
	thumbnail_url: string | null;
	published_date: string | null;
	added_date: string;
	modified_date: string;
	source: string | null;
	read_status: string;
	rating: number | null;
	tags: TagResponse[];
	attachments: AttachmentResponse[];
	has_pdf: boolean;
	has_html: boolean;
	notes: string[];
	extra_json: string | null;
	entry_type: string | null;
	journal: string | null;
	volume: string | null;
	issue: string | null;
	pages: string | null;
	publisher: string | null;
	issn: string | null;
	isbn: string | null;
	pdf_downloaded: boolean;
	html_downloaded: boolean;
}

export interface AuthorResponse {
	name: string;
	affiliation: string | null;
}

export interface TagResponse {
	id: string;
	name: string;
	color: string | null;
}

export interface AttachmentResponse {
	id: string;
	filename: string;
	file_type: string;
	file_size: number | null;
	source: string;
	is_local: boolean;
	created_date: string;
	quality_warnings?: string[];
	translation_source?: string | null;
	relative_path?: string;
}

export interface CollectionResponse {
	id: string;
	name: string;
	slug: string;
	parent_id: string | null;
	paper_count: number;
	description: string | null;
}

export interface SubscriptionResponse {
	id: string;
	source_type: string;
	name: string;
	enabled: boolean;
	poll_interval_minutes: number;
	last_polled: string | null;
}

export interface FeedItemResponse {
	id: string;
	external_id: string;
	title: string;
	authors: { name: string; affiliation: string | null }[];
	abstract_text: string | null;
	url: string | null;
	pdf_url: string | null;
	html_url: string | null;
	upvotes: number | null;
	published_at: string | null;
	fetched_date: string;
	added_to_library: boolean;
	// New metadata fields from HF API
	thumbnail_url: string | null;
	ai_summary: string | null;
	ai_keywords: string[] | null;
	project_page: string | null;
	github_repo: string | null;
	github_stars: number | null;
	num_comments: number | null;
	/** Author-uploaded media (images, videos, gifs) */
	media_urls: string[];
	/** Local path to a cached thumbnail image (if available) */
	cached_thumbnail_path: string | null;
	/** Organization that claimed this paper on HuggingFace */
	organization: {
		name: string | null;
		fullname: string | null;
		avatar: string | null;
	} | null;
}

export interface AddPaperInput {
	title: string;
	short_title?: string;
	authors: { name: string; affiliation?: string }[];
	abstract_text?: string;
	doi?: string;
	arxiv_id?: string;
	url?: string;
	pdf_url?: string;
	html_url?: string;
	published_date?: string;
	source?: string;
	tags?: string[];
	entry_type?: string;
	journal?: string;
	volume?: string;
	issue?: string;
	pages?: string;
	publisher?: string;
	issn?: string;
	isbn?: string;
}
