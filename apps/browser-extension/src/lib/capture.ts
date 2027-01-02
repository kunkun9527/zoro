// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import type { PaperMetadata, SaveItemResponse } from "./types";
export interface DetectedPaper {
	metadata: PaperMetadata;
	tabId: number;
	pageUrl: string;
}
export interface CaptureIO {
	saveItem(metadata: PaperMetadata): Promise<SaveItemResponse>;
	readHtml(tabId: number): Promise<{ html: string; pageUrl: string } | null>;
	saveHtml(paperId: string, html: string): Promise<SaveItemResponse>;
}
export type HtmlCaptureStatus = "not-requested" | "saved" | "skipped";

export async function saveDetectedPaper(
	selection: DetectedPaper,
	includeHtml: boolean,
	io: CaptureIO,
): Promise<{ result: SaveItemResponse; html: HtmlCaptureStatus }> {
	const result = await io.saveItem(selection.metadata);
	if (!result.success || !includeHtml) return { result, html: "not-requested" };
	if (!result.paper_id) return { result, html: "skipped" };
	try {
		// The popup can remain alive while its originating tab navigates or
		// selection changes. Never read the newly active tab after saving.
		const page = await io.readHtml(selection.tabId);
		if (!page || page.pageUrl !== selection.pageUrl || !page.html)
			return { result, html: "skipped" };
		const saved = await io.saveHtml(result.paper_id, page.html);
		return { result, html: saved.success ? "saved" : "skipped" };
	} catch {
		// Optional content capture failed, but the primary paper remains saved.
		return { result, html: "skipped" };
	}
}

export function readRecord(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}
export function messageType(value: unknown): string | undefined {
	const record = readRecord(value);
	return typeof record?.type === "string" ? record.type : undefined;
}
export function parsePaperMetadata(value: unknown): PaperMetadata | null {
	const record = readRecord(value);
	if (
		!record ||
		typeof record.title !== "string" ||
		!record.title.trim() ||
		typeof record.url !== "string" ||
		!Array.isArray(record.authors) ||
		!record.authors.every((author) => typeof author === "string")
	)
		return null;
	const result: PaperMetadata = {
		title: record.title,
		url: record.url,
		authors: record.authors,
	};
	for (const key of [
		"doi",
		"arxiv_id",
		"pdf_url",
		"html_url",
		"abstract_text",
	] as const) {
		const field = record[key];
		if (typeof field === "string") result[key] = field;
	}
	if (Array.isArray(record.tags))
		result.tags = record.tags.filter(
			(tag): tag is string => typeof tag === "string",
		);
	return result;
}
export function parseDetectedPaper(
	value: unknown,
	tabId: number,
	fallbackUrl?: string,
): DetectedPaper | null {
	const record = readRecord(value);
	if (record?.detected !== true) return null;
	const metadata = parsePaperMetadata(record.metadata);
	const pageUrl =
		typeof record.pageUrl === "string" ? record.pageUrl : fallbackUrl;
	return metadata && pageUrl ? { metadata, tabId, pageUrl } : null;
}
export function parsePageHtml(
	value: unknown,
): { html: string; pageUrl: string } | null {
	const record = readRecord(value);
	return typeof record?.html === "string" && typeof record.pageUrl === "string"
		? { html: record.html, pageUrl: record.pageUrl }
		: null;
}
