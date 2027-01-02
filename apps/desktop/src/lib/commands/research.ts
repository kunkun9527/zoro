// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";
import type {
	AnchorInput,
	Comparison,
	EvidenceAnchor,
	EvidenceSearch,
	PendingTerm,
	ResearchData,
	ResearchProfile,
	ResolvedAnchor,
	SavedAnchor,
	Term,
	TermStrategy,
	WorkflowPrefs,
	ZoteroLibrary,
	ZoteroLink,
	ZoteroSyncOptions,
	ZoteroSyncResult,
} from ".././research";

export const researchGet = (paperId: string | null, scope: string) =>
	invoke<ResearchData>("research_get", { paperId, scope });

export const researchSavePrefs = (prefs: WorkflowPrefs) =>
	invoke<void>("research_save_prefs", { prefs });

export const researchSaveProfile = (profile: ResearchProfile) =>
	invoke<void>("research_save_profile", { profile });

export const researchDeleteProfile = (id: string) =>
	invoke<void>("research_delete_profile", { id });

export const researchSaveTerms = (scope: string, lang: string, terms: Term[]) =>
	invoke<void>("research_save_terms", { scope, lang, terms });

export const researchDeleteTerm = (
	scope: string,
	lang: string,
	source: string,
) => invoke<void>("research_delete_term", { scope, lang, source });

export const researchImportTerms = (
	scope: string,
	lang: string,
	format: string,
	content: string,
) => invoke<number>("research_import_terms", { scope, lang, format, content });

export const researchExportTerms = (
	scope: string,
	lang: string,
	format: string,
) => invoke<string>("research_export_terms", { scope, lang, format });

export const researchReviewTerm = (
	item: PendingTerm,
	scope: string | null,
	strategy: TermStrategy,
) => invoke<void>("research_review_term", { item, scope, strategy });

export const researchRetranslate = (
	paperId: string,
	term: string,
	forceRefined: boolean,
) => invoke<void>("translate_paper_html", { paperId, term, forceRefined });

export const evidenceMake = (input: AnchorInput) =>
	invoke<ResolvedAnchor>("evidence_make", { input });

export const evidenceResolve = (anchor: EvidenceAnchor) =>
	invoke<ResolvedAnchor>("evidence_resolve", { anchor });

export const evidenceSave = (
	anchor: EvidenceAnchor,
	pinned: boolean,
	excerptNote: string | null,
) => invoke<SavedAnchor>("evidence_save", { anchor, pinned, excerptNote });

export const evidenceList = (paperId: string) =>
	invoke<SavedAnchor[]>("evidence_list", { paperId });

export const evidenceRemove = (id: string) =>
	invoke<void>("evidence_remove", { id });

export const evidenceSearch = (
	paperId: string,
	query: string,
	page: number | null = null,
	attachment: string | null = null,
	limit = 10,
) =>
	invoke<EvidenceSearch>("evidence_search", {
		paperId,
		query,
		page,
		attachment,
		limit,
	});

export const evidenceComparisons = () =>
	invoke<Comparison[]>("evidence_comparisons");

export const evidenceSaveComparison = (comparison: Comparison) =>
	invoke<void>("evidence_save_comparison", { comparison });

export const zoteroSyncLibraries = (path: string) =>
	invoke<ZoteroLibrary[]>("zotero_sync_libraries", { path });

export const zoteroIncrementalSync = (options: ZoteroSyncOptions) =>
	invoke<ZoteroSyncResult>("zotero_incremental_sync", { options });

export const zoteroLinks = (paperId: string) =>
	invoke<ZoteroLink[]>("zotero_links", { paperId });

export const zoteroOpenItem = (
	paperId: string,
	libraryId: string,
	itemKey: string,
) => invoke<void>("zotero_open_item", { paperId, libraryId, itemKey });

export const researchRefineSelection = (paperId: string, text: string) =>
	invoke<string>("research_refine_selection", { paperId, text });

export const getCloseToTray = () => invoke<boolean>("get_close_to_tray");

export const setCloseToTray = (enabled: boolean) =>
	invoke<void>("set_close_to_tray", { enabled });

export const clearModelOverrides = () => invoke<void>("clear_model_overrides");

export interface PalettePaper {
	id: string;
	title: string;
	pdf_downloaded: boolean;
	html_downloaded: boolean;
}

export const palettePapers = (query: string) =>
	invoke<PalettePaper[]>("palette_papers", { query });
