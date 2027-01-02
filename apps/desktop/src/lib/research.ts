// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

export type TermStrategy = "translate" | "keep" | "first_gloss";
export interface Term {
	source: string;
	target: string;
	strategy: TermStrategy;
}
export type QualityMode = "quick" | "standard" | "refined";
export interface WorkflowPrefs {
	quality: QualityMode;
	review_model: string;
	refine_core_only: boolean;
	preflight_pdf: boolean;
	term_extraction_model: string;
	save_auto_extracted_glossary: boolean;
}
export interface ProfileBinding {
	kind: string;
	target_id: string;
}
export interface ResearchProfile {
	id: string;
	name: string;
	priority: number;
	bindings: ProfileBinding[];
}
export interface PendingTerm {
	paper_id: string;
	lang: string;
	source: string;
	target: string;
}
export interface SymbolDefinition {
	symbol: string;
	definition: string;
	unit?: string | null;
	excerpt?: string | null;
}
export interface ContextCard {
	topic: string;
	domain: string;
	register: string;
	terms: Term[];
	symbols: SymbolDefinition[];
}
export interface ResearchData {
	prefs: WorkflowPrefs;
	profiles: ResearchProfile[];
	scoped_terms: Term[];
	effective_terms: Term[];
	pending: PendingTerm[];
	card: ContextCard | null;
	bound_profiles: string[];
	lang: string;
}
export type RegionKind = "figure" | "equation" | "table" | "excerpt";
export type SourceType = "original_data" | "model_inference" | "user_note";
export type Bbox = [number, number, number, number];
export interface EvidenceAnchor {
	paper_id: string;
	attachment_id: string;
	source_hash: string;
	page: number;
	bbox: Bbox | null;
	kind: RegionKind;
	label: string;
	text_anchor: string | null;
	source_type: SourceType;
}
export interface AnchorInput {
	paper_id: string;
	filename: string | null;
	loaded_hash: string;
	page: number;
	bbox: Bbox | null;
	kind: RegionKind;
	label: string;
	text: string | null;
}
export interface ResolvedAnchor {
	anchor: EvidenceAnchor;
	filename: string;
	path: string;
	matched: boolean;
	reason: string | null;
}
export interface SavedAnchor {
	id: string;
	anchor: EvidenceAnchor;
	pinned: boolean;
	note_id: string | null;
}
export interface EvidenceHit {
	anchor: EvidenceAnchor;
	excerpt: string;
	citation_markdown: string;
}
export interface EvidenceSearch {
	hits: EvidenceHit[];
	unreadable_pages: number;
	evaluated_pages: number;
	limited: boolean;
}
export interface ComparisonRow {
	metric: string;
	value: string | null;
	unit: string | null;
	conditions: Record<string, string | null>;
	evidence: EvidenceAnchor;
}
export interface Comparison {
	id: string;
	title: string;
	rows: ComparisonRow[];
}
export interface ZoteroLibrary {
	id: number;
	identity: string;
	name: string;
	collections: { key: string; name: string }[];
}
export interface ZoteroSyncOptions {
	zotero_dir: string;
	library_id: number;
	collection_key: string | null;
	include_linked: boolean;
	linked_base_dir: string | null;
	bib_file: string | null;
}
export interface ZoteroSyncResult {
	created: number;
	updated: number;
	unchanged: number;
	attachments_copied: number;
	attachments_unchanged: number;
	skipped: number;
	doi_candidates: number;
	errors: string[];
}
export interface ZoteroLink {
	library_id: string;
	item_key: string;
	attachment_key: string;
	paper_id: string;
	attachment_id: string | null;
	source_hash: string;
	last_synced_version: number;
	citekey: string | null;
}

export function validBbox(box: unknown): box is Bbox {
	return (
		Array.isArray(box) &&
		box.length === 4 &&
		box.every(
			(n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1,
		) &&
		box[0] < box[2] &&
		box[1] < box[3]
	);
}
export function isEvidenceAnchor(value: unknown): value is EvidenceAnchor {
	if (!value || typeof value !== "object") return false;
	const a = value as Record<string, unknown>;
	return (
		typeof a.paper_id === "string" &&
		a.paper_id.length > 0 &&
		typeof a.attachment_id === "string" &&
		a.attachment_id.length > 0 &&
		typeof a.source_hash === "string" &&
		/^[a-f0-9]{64}$/i.test(a.source_hash) &&
		typeof a.page === "number" &&
		Number.isInteger(a.page) &&
		a.page >= 1 &&
		(a.bbox === null || validBbox(a.bbox)) &&
		typeof a.label === "string" &&
		typeof a.kind === "string" &&
		["figure", "equation", "table", "excerpt"].includes(a.kind) &&
		typeof a.source_type === "string" &&
		["original_data", "model_inference", "user_note"].includes(
			a.source_type,
		) &&
		(a.text_anchor === null || typeof a.text_anchor === "string")
	);
}
export function parseEvidenceLink(href: string): EvidenceAnchor | null {
	try {
		const url = new URL(href);
		if (
			url.protocol !== "zoro-evidence:" ||
			url.hostname !== "cite" ||
			url.username ||
			url.password ||
			url.port
		)
			return null;
		const value: unknown = JSON.parse(url.searchParams.get("anchor") ?? "null");
		return isEvidenceAnchor(value) ? value : null;
	} catch {
		return null;
	}
}
/** Transform normalized canonical top-left coordinates into a rotated page,
 * or reverse the rotation for user selection. */
export function rotateBbox(box: Bbox, rotation: number): Bbox | null {
	const angle = ((rotation % 360) + 360) % 360;
	if (!validBbox(box) || ![0, 90, 180, 270].includes(angle)) return null;
	const [x1, y1, x2, y2] = box;
	const round = (n: number) => Math.round(n * 1e12) / 1e12;
	const result: Bbox =
		angle === 90
			? [1 - y2, x1, 1 - y1, x2]
			: angle === 180
				? [1 - x2, 1 - y2, 1 - x1, 1 - y1]
				: angle === 270
					? [y1, 1 - x2, y2, 1 - x1]
					: box;
	return result.map(round) as Bbox;
}
export function normalizedSelection(
	rect: {
		x1: number;
		y1: number;
		x2: number;
		y2: number;
		width: number;
		height: number;
	},
	rotation: number,
): Bbox | null {
	if (
		!Number.isFinite(rect.width) ||
		!Number.isFinite(rect.height) ||
		rect.width <= 0 ||
		rect.height <= 0
	)
		return null;
	const box: Bbox = [
		Math.min(rect.x1, rect.x2) / rect.width,
		Math.min(rect.y1, rect.y2) / rect.height,
		Math.max(rect.x1, rect.x2) / rect.width,
		Math.max(rect.y1, rect.y2) / rect.height,
	];
	return rotateBbox(box, -rotation);
}
export function pdfCoordinateSelection(
	rect: { x1: number; y1: number; x2: number; y2: number },
	view: number[],
): Bbox | null {
	const [x0, y0, x1, y1] = view;
	const w = x1 - x0;
	const h = y1 - y0;
	if (w <= 0 || h <= 0) return null;
	const box: Bbox = [
		(Math.min(rect.x1, rect.x2) - x0) / w,
		(y1 - Math.max(rect.y1, rect.y2)) / h,
		(Math.max(rect.x1, rect.x2) - x0) / w,
		(y1 - Math.min(rect.y1, rect.y2)) / h,
	];
	return validBbox(box) ? box : null;
}
