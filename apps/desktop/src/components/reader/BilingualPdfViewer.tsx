// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { attachBilingualScrollSync } from "@/lib/pdfScrollSync";
import type {
	AnnotationType,
	InkAnnotationData,
	ZoroHighlight,
} from "@/stores/annotationStore";
import { useEffect, useMemo, useRef } from "react";
import type { Content, ScaledPosition } from "react-pdf-highlighter";
import { PdfAnnotationViewer } from "./PdfAnnotationViewer";

interface TranslationAnns {
	annotations: ZoroHighlight[];
	fetchAnnotations: () => Promise<void>;
	addAnnotation: (
		type: AnnotationType,
		color: string,
		position: ScaledPosition,
		content: Content,
	) => Promise<ZoroHighlight | null>;
	addInkAnnotation: (
		color: string,
		pageNumber: number,
		inkData: InkAnnotationData,
	) => Promise<ZoroHighlight | null>;
	updateAnnotation: (
		id: string,
		color?: string | null,
		comment?: string | null,
	) => Promise<void>;
	deleteAnnotation: (id: string) => Promise<void>;
}

interface BilingualPdfViewerProps {
	paperId: string | null;
	pdfFilename?: string;
	translationFile: string;
	syncScroll: boolean;
	translationAnns: TranslationAnns;
	/** Whether this viewer's tab is currently active */
	isActive?: boolean;
	/** Ref to receive the right-pane scroll-to-highlight function */
	translationScrollRef?: React.MutableRefObject<
		((h: ZoroHighlight) => void) | null
	>;
}

/**
 * Side-by-side bilingual PDF viewer.
 * Left pane: original PDF (paper.pdf) — uses the global annotationStore.
 * Right pane: translated PDF (e.g. paper.zh.pdf) — uses local annotation state.
 * Both panes support full annotation (highlight, underline, note, ink).
 */
export function BilingualPdfViewer({
	paperId,
	pdfFilename,
	translationFile,
	syncScroll,
	translationAnns,
	isActive = true,
	translationScrollRef,
}: BilingualPdfViewerProps) {
	const rootRef = useRef<HTMLDivElement>(null);
	const syncScrollRef = useRef(syncScroll);
	syncScrollRef.current = syncScroll;

	const annotationOverrides = useMemo(
		() => ({
			annotations: translationAnns.annotations,
			fetchAnnotations: translationAnns.fetchAnnotations,
			addAnnotation: translationAnns.addAnnotation,
			addInkAnnotation: translationAnns.addInkAnnotation,
			updateAnnotation: translationAnns.updateAnnotation,
			deleteAnnotation: translationAnns.deleteAnnotation,
		}),
		[
			translationAnns.annotations,
			translationAnns.fetchAnnotations,
			translationAnns.addAnnotation,
			translationAnns.addInkAnnotation,
			translationAnns.updateAnnotation,
			translationAnns.deleteAnnotation,
		],
	);

	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		let left: HTMLElement | null = null;
		let right: HTMLElement | null = null;
		let dispose: (() => void) | null = null;
		const connect = () => {
			if (left && right && root.contains(left) && root.contains(right)) return;
			dispose?.();
			dispose = null;
			const panes = root.querySelectorAll<HTMLElement>(":scope > div");
			left = panes[0]?.querySelector("[class*='_container_']") ?? null;
			right = panes[1]?.querySelector("[class*='_container_']") ?? null;
			if (left && right)
				dispose = attachBilingualScrollSync(
					left,
					right,
					() => syncScrollRef.current,
				);
		};
		// File/version swaps can replace either scrollport after async loading.
		// Keep the current connection while both nodes exist; reconnect only on
		// actual replacement instead of polling or touching the private viewer.
		const observer = new MutationObserver(connect);
		observer.observe(root, { childList: true, subtree: true });
		connect();
		return () => {
			observer.disconnect();
			dispose?.();
		};
	}, []);

	return (
		<div ref={rootRef} className="flex h-full w-full">
			{/* Original PDF */}
			<div className="flex-1 h-full min-w-0 border-r">
				<PdfAnnotationViewer
					paperId={paperId}
					pdfFilename={pdfFilename}
					isActive={isActive}
				/>
			</div>

			{/* Translated PDF */}
			<div className="flex-1 h-full min-w-0">
				<PdfAnnotationViewer
					paperId={paperId}
					pdfFilename={translationFile}
					isolated
					annotationOverrides={annotationOverrides}
					scrollToHighlightRef={translationScrollRef}
				/>
			</div>
		</div>
	);
}
