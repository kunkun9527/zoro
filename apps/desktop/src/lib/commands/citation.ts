// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";
import { type PaperResponse } from "./types";

export const enrichPaperMetadata = (paperId: string) =>
	invoke<PaperResponse>("enrich_paper_metadata", { paperId });

export interface MetadataCandidate {
	source: string;
	title: string | null;
	authors: string[] | null;
	year: number | null;
	venue: string | null;
	doi: string | null;
	arxiv_id: string | null;
	abstract_text: string | null;
}

export interface MetadataSearchParams {
	title?: string | null;
	author?: string | null;
	doi?: string | null;
	arxiv_id?: string | null;
	year?: string | null;
	journal?: string | null;
	isbn?: string | null;
}

export const searchMetadataCandidates = (params: MetadataSearchParams) =>
	invoke<MetadataCandidate[]>("search_metadata_candidates", { params });

export const applyMetadataCandidate = (
	paperId: string,
	doi: string | null,
	arxivId: string | null,
) =>
	invoke<PaperResponse>("apply_metadata_candidate", {
		paperId,
		doi,
		arxivId,
	});

export interface CitationSource {
	provider: string;
	doi: string | null;
	request_url: string | null;
	accept_header: string | null;
	style: string;
}

export interface HttpDebugInfo {
	method: string;
	request_url: string;
	request_headers: Record<string, string>;
	status_code: number;
	final_url: string;
	response_headers: Record<string, string>;
	body: string;
}

export interface CitationResponse {
	text: string;
	source: CitationSource;
	cached: boolean;
	fetched_date: string | null;
	http_debug: HttpDebugInfo | null;
}

export const getFormattedCitation = (paperId: string, style: string) =>
	invoke<CitationResponse>("get_formatted_citation", { paperId, style });

export const getPaperBibtex = (paperId: string) =>
	invoke<CitationResponse>("get_paper_bibtex", { paperId });
