// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export interface TranslationResponse {
	qualityWarnings?: string[];
	field: string;
	originalText: string;
	translatedText: string;
	model: string | null;
	createdDate: string;
}

export interface BatchTranslationResponse {
	qualityWarnings?: string[];
	entityId: string;
	field: string;
	translatedText: string;
}

export interface PdfTranslationConfigResponse {
	enabled: boolean;
	babeldocCommand: string;
	useAiConfig: boolean;
	customApiKeySet: boolean;
	customBaseUrl: string;
	customModel: string;
	qps: number;
	extraArgs: string;
	extraArgv?: string[] | null;
}

export interface AiProviderResponse {
	id: string;
	name: string;
	baseUrl: string;
	apiKeySet: boolean;
	models: string[];
	format: "openai" | "gemini" | "anthropic";
	headers: Record<string, string>;
}

export interface AiConfigResponse {
	provider: string;
	baseUrl: string;
	apiKeySet: boolean;
	model: string;
	autoTranslate: boolean;
	nativeLang: string;
	translationPrompts: TranslationPromptsResponse;
	htmlConcurrency: number;
	pdfTranslation: PdfTranslationConfigResponse;
	glossaryEnabled: boolean;
	glossaryThreshold: number;
	providers: AiProviderResponse[];
	taskModelDefaults: TaskModelDefaultsResponse;
}

export interface TaskModelDefaultsResponse {
	quickTranslation: string;
	normalTranslation: string;
	heavyTranslation: string;
	glossaryExtraction: string;
}

export interface TranslationPromptsResponse {
	titleSystem: string;
	titleUser: string;
	abstractSystem: string;
	abstractUser: string;
	htmlSystem: string;
	htmlUser: string;
}

export interface HtmlTranslateResult {
	totalParagraphs: number;
	translated: number;
	skipped: number;
	failed: number;
	error: string | null;
}

export interface HtmlTranslationProgress {
	paperId: string;
	total: number;
	done: number;
	failed: number;
	status: string;
	currentParagraph: string | null;
}

export interface UpdatePdfTranslationInput {
	enabled?: boolean;
	babeldocCommand?: string;
	useAiConfig?: boolean;
	customApiKey?: string;
	customBaseUrl?: string;
	customModel?: string;
	qps?: number;
	extraArgs?: string;
	extraArgv?: string[];
}

export interface UpdateAiConfigInput {
	provider?: string;
	baseUrl?: string;
	apiKey?: string;
	model?: string;
	autoTranslate?: boolean;
	nativeLang?: string;
	htmlConcurrency?: number;
	translationPrompts?: {
		titleSystem?: string;
		titleUser?: string;
		abstractSystem?: string;
		abstractUser?: string;
		htmlSystem?: string;
		htmlUser?: string;
	};
	pdfTranslation?: UpdatePdfTranslationInput;
	glossaryEnabled?: boolean;
	glossaryThreshold?: number;
	providers?: UpdateAiProviderInput[];
	taskModelDefaults?: {
		quickTranslation?: string;
		normalTranslation?: string;
		heavyTranslation?: string;
		glossaryExtraction?: string;
	};
}

export interface UpdateAiProviderInput {
	id: string;
	name: string;
	baseUrl: string;
	apiKey?: string;
	models: string[];
	format?: "openai" | "gemini" | "anthropic";
	headers?: Record<string, string>;
}

export const getTranslations = (entityType: string, entityId: string) =>
	invoke<TranslationResponse[]>("get_translations", { entityType, entityId });

export const getTranslationsBatch = (entityType: string, entityIds: string[]) =>
	invoke<BatchTranslationResponse[]>("get_translations_batch", {
		entityType,
		entityIds,
	});

export const translateFields = (
	entityType: string,
	entityId: string,
	fields: string[],
) =>
	invoke<TranslationResponse[]>("translate_fields", {
		entityType,
		entityId,
		fields,
	});

export const deleteTranslations = (entityType: string, entityId: string) =>
	invoke<number>("delete_translations", { entityType, entityId });

export const getAiConfig = () => invoke<AiConfigResponse>("get_ai_config");

export const updateAiConfig = (input: UpdateAiConfigInput) =>
	invoke<void>("update_ai_config", { input });

export const getProviderApiKey = (providerId: string) =>
	invoke<string>("get_provider_api_key", { providerId });

export const testAiConnection = () => invoke<string>("test_ai_connection");

export const resetTranslationPrompts = () =>
	invoke<void>("reset_translation_prompts");

export const translateSelection = (text: string) =>
	invoke<string>("translate_selection", { text });

export const translatePdf = (paperId: string, pdfFilename?: string) =>
	invoke<void>("translate_pdf", { paperId, pdfFilename: pdfFilename ?? null });

export const testBabeldoc = () => invoke<string>("test_babeldoc");

export const fetchArxivHtml = (paperId: string) =>
	invoke<void>("fetch_arxiv_html", { paperId });

export const cleanPaperHtml = (paperId: string, extraSelectors?: string[]) =>
	invoke<number>("clean_paper_html", {
		paperId,
		extraSelectors: extraSelectors ?? null,
	});

export const fixPaperHtmlStyle = (paperId: string) =>
	invoke<void>("fix_paper_html_style", { paperId });

export const translatePaperHtml = (paperId: string) =>
	invoke<void>("translate_paper_html", { paperId });

export interface GlossaryTermResponse {
	id: string;
	sourceTerm: string;
	translatedTerm: string;
	targetLang: string;
	source: string;
	occurrenceCount: number;
	createdDate: string;
	updatedDate: string;
}

export const getGlossary = () => invoke<GlossaryTermResponse[]>("get_glossary");

export const addGlossaryTerm = (input: {
	sourceTerm: string;
	translatedTerm: string;
}) => invoke<GlossaryTermResponse>("add_glossary_term", { input });

export const updateGlossaryTerm = (input: {
	id: string;
	translatedTerm: string;
}) => invoke<void>("update_glossary_term", { input });

export const promoteGlossaryTerm = (id: string) =>
	invoke<void>("promote_glossary_term", { id });

export const deleteGlossaryTerm = (id: string) =>
	invoke<void>("delete_glossary_term", { id });

export const clearGlossary = () => invoke<number>("clear_glossary");

export const getActiveHtmlTranslations = () =>
	invoke<string[]>("get_active_html_translations");

export const saveHtmlTranslationEdit = (
	paperId: string,
	blockIndex: number,
	newText: string,
) =>
	invoke<void>("save_html_translation_edit", {
		paperId,
		blockIndex,
		newText,
	});

export const countHtmlUntranslated = (paperId: string) =>
	invoke<number>("count_html_untranslated", { paperId });
