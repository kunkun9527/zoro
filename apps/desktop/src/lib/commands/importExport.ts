// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export const importBibtex = (content: string) =>
	invoke<number>("import_bibtex", { content });

export const exportBibtex = (paperIds?: string[]) =>
	invoke<string>("export_bibtex", { paperIds: paperIds ?? null });

export const importRis = (content: string) =>
	invoke<number>("import_ris", { content });

export const exportRis = (paperIds?: string[]) =>
	invoke<string>("export_ris", { paperIds: paperIds ?? null });

export const exportAnnotatedPdf = (
	paperId: string,
	sourceFile?: string | null,
) =>
	invoke<void>("export_annotated_pdf", {
		paperId,
		sourceFile: sourceFile ?? null,
	});

export const exportAnnotatedHtml = (paperId: string) =>
	invoke<void>("export_annotated_html", { paperId });

export const exportPdf = (paperId: string, sourceFile?: string | null) =>
	invoke<void>("export_pdf", {
		paperId,
		sourceFile: sourceFile ?? null,
	});

export const exportHtml = (paperId: string) =>
	invoke<void>("export_html", { paperId });

export const showPaperFolder = (paperId: string) =>
	invoke<void>("show_paper_folder", { paperId });

export const showAttachmentInFolder = (paperId: string, filename: string) =>
	invoke<void>("show_attachment_in_folder", { paperId, filename });

export interface ZoteroScanResult {
	valid: boolean;
	error: string | null;
	totalItems: number;
	totalCollections: number;
	totalTags: number;
	totalAttachments: number;
	totalNotes: number;
	totalAnnotations: number;
	cloudAttachments: number;
}

export interface ZoteroImportOptions {
	zoteroDir: string;
	importCollections: boolean;
	importNotes: boolean;
	importAttachments: boolean;
	importAnnotations: boolean;
}

export interface ZoteroImportProgress {
	phase: string;
	current: number;
	total: number;
	message: string;
}

export interface ZoteroImportResult {
	papersImported: number;
	papersSkipped: number;
	collectionsImported: number;
	notesImported: number;
	attachmentsCopied: number;
	attachmentsMissing: number;
	annotationsImported: number;
	errors: string[];
}

export const detectZoteroDir = () => invoke<string | null>("detect_zotero_dir");

export const validateZoteroDir = (path: string) =>
	invoke<boolean>("validate_zotero_dir", { path });

export const scanZoteroLibrary = (path: string) =>
	invoke<ZoteroScanResult>("scan_zotero_library", { path });

export const importZoteroLibrary = (options: ZoteroImportOptions) =>
	invoke<ZoteroImportResult>("import_zotero_library", { options });
