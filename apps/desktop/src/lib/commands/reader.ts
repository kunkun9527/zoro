// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";
import type { PaperResponse } from "./types";

export interface NoteResponse {
	id: string;
	paper_id: string;
	content: string;
	created_date: string;
	modified_date: string;
}

export const addNote = (paperId: string, content: string) =>
	invoke<NoteResponse>("add_note", { paperId, content });

export const listNotes = (paperId: string) =>
	invoke<NoteResponse[]>("list_notes", { paperId });

export const updateNote = (id: string, content: string) =>
	invoke<NoteResponse>("update_note", { id, content });

export const deleteNote = (id: string) => invoke<void>("delete_note", { id });

export interface PaperLinkResponse {
	id: string;
	paper_id: string;
	url: string;
	title: string | null;
	favicon: string | null;
	created_date: string;
}

export const addPaperLink = (
	paperId: string,
	url: string,
	title?: string | null,
	favicon?: string | null,
) =>
	invoke<PaperLinkResponse>("add_paper_link", {
		paperId,
		url,
		title: title ?? null,
		favicon: favicon ?? null,
	});

export const listPaperLinks = (paperId: string) =>
	invoke<PaperLinkResponse[]>("list_paper_links", { paperId });

export const updatePaperLink = (
	id: string,
	url?: string | null,
	title?: string | null,
	favicon?: string | null,
) =>
	invoke<PaperLinkResponse>("update_paper_link", {
		id,
		url: url ?? null,
		title: title ?? null,
		favicon: favicon ?? null,
	});

export const deletePaperLink = (id: string) =>
	invoke<void>("delete_paper_link", { id });

export interface AnnotationResponse {
	id: string;
	paper_id: string;
	type: "highlight" | "underline" | "area" | "note" | "ink";
	color: string;
	comment: string | null;
	selected_text: string | null;
	image_data: string | null;
	position_json: string;
	page_number: number;
	created_date: string;
	modified_date: string;
}

export const addAnnotation = (
	paperId: string,
	annotationType: string,
	color: string,
	positionJson: string,
	pageNumber: number,
	comment?: string | null,
	selectedText?: string | null,
	imageData?: string | null,
	sourceFile?: string | null,
) =>
	invoke<AnnotationResponse>("add_annotation", {
		paperId,
		annotationType,
		color,
		comment: comment ?? null,
		selectedText: selectedText ?? null,
		imageData: imageData ?? null,
		positionJson,
		pageNumber,
		sourceFile: sourceFile ?? null,
	});

export const listAnnotations = (paperId: string, sourceFile?: string | null) =>
	invoke<AnnotationResponse[]>("list_annotations", {
		paperId,
		sourceFile: sourceFile ?? null,
	});

export const updateAnnotation = (
	id: string,
	color?: string | null,
	comment?: string | null,
) =>
	invoke<AnnotationResponse>("update_annotation", {
		id,
		color: color ?? null,
		comment: comment === undefined ? null : comment,
	});

export const deleteAnnotation = (id: string) =>
	invoke<void>("delete_annotation", { id });

export const updateAnnotationType = (id: string, annotationType: string) =>
	invoke<AnnotationResponse>("update_annotation_type", { id, annotationType });

export interface ReaderStateResponse {
	paper_id: string;
	scroll_position: number | null;
	scale: number | null;
	modified_date: string;
}

export const getReaderState = (paperId: string) =>
	invoke<ReaderStateResponse | null>("get_reader_state", { paperId });

export const saveReaderState = (
	paperId: string,
	scrollPosition?: number | null,
	scale?: number | null,
) =>
	invoke<ReaderStateResponse>("save_reader_state", {
		paperId,
		scrollPosition: scrollPosition ?? null,
		scale: scale ?? null,
	});

export const addAttachmentFiles = (paperId: string, filePaths: string[]) =>
	invoke<PaperResponse>("add_attachment_files", { paperId, filePaths });

export const deleteAttachment = (paperId: string, attachmentId: string) =>
	invoke<void>("delete_attachment", { paperId, attachmentId });

export const getPaperPdfPath = (paperId: string) =>
	invoke<string>("get_paper_pdf_path", { paperId });

export const copyPaperPdfToClipboard = (paperId: string) =>
	invoke<void>("copy_paper_pdf_to_clipboard", { paperId });

export const getPaperHtmlPath = (paperId: string) =>
	invoke<string>("get_paper_html_path", { paperId });

export const getPaperFilePath = (paperId: string, filename: string) =>
	invoke<string>("get_paper_file_path", { paperId, filename });

export interface ImportSkipped {
	path: string;
	reason: string;
}

export interface ImportResult {
	imported: PaperResponse[];
	skipped: ImportSkipped[];
}

export const importLocalFiles = (filePaths: string[]) =>
	invoke<ImportResult>("import_local_files", { filePaths });
