// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { BilingualPdfViewer } from "@/components/reader/BilingualPdfViewer";
import { PdfAnnotationViewer } from "@/components/reader/PdfAnnotationViewer";
import { useAutoscroll } from "@/hooks/useAutoscroll";
import type { useLocalAnnotations } from "@/hooks/useLocalAnnotations";
import { emitParagraphHover, emitTextSelected } from "@/plugins/PluginManager";
import { PluginSlot } from "@/plugins/PluginSlot";
import type { ZoroHighlight } from "@/stores/annotationStore";
import { useEffect, useRef } from "react";
import { HtmlReader } from "./HtmlReader";

export function ReaderCenterPanel({
	readerMode,
	bilingualMode,
	bilingualTranslationFile,
	bilingualSyncScroll,
	paperId,
	pdfUrl,
	pdfFilename,
	isActive,
	translationAnns,
	translationScrollRef,
	htmlVersion,
	tabId,
}: {
	readerMode: "pdf" | "html";
	bilingualMode: boolean;
	bilingualTranslationFile?: string;
	bilingualSyncScroll: boolean;
	paperId: string | null;
	pdfUrl: string | null;
	pdfFilename?: string;
	isActive: boolean;
	translationAnns: ReturnType<typeof useLocalAnnotations>;
	translationScrollRef: React.MutableRefObject<
		((h: ZoroHighlight) => void) | null
	>;
	htmlVersion: number;
	tabId: string;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const lastHoveredRef = useRef<number | null>(null);
	const autoscroll = useAutoscroll({ containerRef });

	// Set up paragraph hover detection on mousemove
	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;

		let hoverTimer: ReturnType<typeof setTimeout> | null = null;

		const handleMouseMove = (e: MouseEvent) => {
			// Debounce hover detection
			if (hoverTimer) clearTimeout(hoverTimer);
			hoverTimer = setTimeout(() => {
				const target = e.target as HTMLElement;

				// HTML mode: check if hovering over a paragraph in the iframe
				const iframe = container.querySelector(
					"iframe[title]",
				) as HTMLIFrameElement | null;
				if (iframe?.contentDocument) {
					const iframeRect = iframe.getBoundingClientRect();
					const iframeX = e.clientX - iframeRect.left;
					const iframeY = e.clientY - iframeRect.top;
					const el = iframe.contentDocument.elementFromPoint(iframeX, iframeY);
					if (el) {
						const paraEl = el.closest(
							"p, h1, h2, h3, h4, h5, h6, li",
						) as HTMLElement | null;
						if (paraEl) {
							const allParas = iframe.contentDocument.querySelectorAll(
								"p, h1, h2, h3, h4, h5, h6, li",
							);
							const validParas = Array.from(allParas).filter(
								(p) => (p.textContent ?? "").trim().length > 10,
							);
							const idx = validParas.indexOf(paraEl);
							if (idx >= 0 && idx !== lastHoveredRef.current) {
								lastHoveredRef.current = idx;
								emitParagraphHover({
									index: idx,
									text: (paraEl.textContent ?? "").trim(),
									element: paraEl,
								});
							}
							return;
						}
					}
				}

				// PDF mode: check textLayer
				const textLayerSpan = target.closest(".textLayer span");
				if (textLayerSpan) {
					const textLayer = textLayerSpan.closest(".textLayer");
					if (textLayer) {
						const layers = container.querySelectorAll(".textLayer");
						const idx = Array.from(layers).indexOf(textLayer);
						if (idx >= 0 && idx !== lastHoveredRef.current) {
							lastHoveredRef.current = idx;
							emitParagraphHover({
								index: idx,
								text: (textLayer.textContent ?? "").trim(),
							});
						}
						return;
					}
				}

				// Not hovering over any paragraph
				if (lastHoveredRef.current !== null) {
					lastHoveredRef.current = null;
					emitParagraphHover(null);
				}
			}, 100);
		};

		const handleMouseLeave = () => {
			if (lastHoveredRef.current !== null) {
				lastHoveredRef.current = null;
				emitParagraphHover(null);
			}
		};

		container.addEventListener("mousemove", handleMouseMove);
		container.addEventListener("mouseleave", handleMouseLeave);
		return () => {
			container.removeEventListener("mousemove", handleMouseMove);
			container.removeEventListener("mouseleave", handleMouseLeave);
			if (hoverTimer) clearTimeout(hoverTimer);
		};
	}, []);

	// Set up text selection detection
	useEffect(() => {
		const handleMouseUp = () => {
			const selection = window.getSelection();
			if (!selection || selection.isCollapsed) return;

			const text = selection.toString().trim();
			if (text.length < 5) return;

			// Try to find the paragraph index
			const anchorNode = selection.anchorNode;
			if (!anchorNode) return;

			const paraEl = (
				anchorNode.nodeType === Node.ELEMENT_NODE
					? (anchorNode as HTMLElement)
					: anchorNode.parentElement
			)?.closest("p, h1, h2, h3, h4, h5, h6, li, .textLayer");

			emitTextSelected({
				text,
				paragraphIndex: paraEl ? 0 : -1, // Approximate; plugins can refine
				startOffset: selection.anchorOffset,
				endOffset: selection.focusOffset,
			});
		};

		document.addEventListener("mouseup", handleMouseUp);
		return () => document.removeEventListener("mouseup", handleMouseUp);
	}, []);

	return (
		<div ref={containerRef} className="relative h-full w-full">
			{/* Actual reader content */}
			{readerMode === "pdf" && !bilingualMode && (
				<PdfAnnotationViewer
					paperId={paperId}
					pdfUrl={pdfUrl}
					pdfFilename={pdfFilename}
					isActive={isActive}
				/>
			)}
			{readerMode === "pdf" && bilingualMode && bilingualTranslationFile && (
				<BilingualPdfViewer
					paperId={paperId}
					pdfFilename={pdfFilename}
					translationFile={bilingualTranslationFile}
					syncScroll={bilingualSyncScroll}
					translationAnns={translationAnns}
					translationScrollRef={translationScrollRef}
					isActive={isActive}
				/>
			)}
			{readerMode === "html" && (
				<HtmlReader
					paperId={paperId ?? undefined}
					version={htmlVersion}
					isActive={isActive}
				/>
			)}

			{/* Plugin overlays — positioned absolutely on top of reader content */}
			<PluginSlot
				location="reader_overlay"
				context={{ paperId, readerMode, tabId }}
				className="absolute inset-0 pointer-events-none z-40"
			/>

			{/* Autoscroll indicator */}
			{autoscroll.active && (
				<div
					className="absolute z-50 pointer-events-none"
					style={{
						left: autoscroll.anchorX,
						top: autoscroll.anchorY,
						transform: "translate(-50%, -50%)",
					}}
				>
					<svg
						aria-hidden="true"
						width="22"
						height="22"
						viewBox="0 0 22 22"
						fill="none"
						xmlns="http://www.w3.org/2000/svg"
					>
						<circle
							cx="11"
							cy="11"
							r="10"
							fill="rgba(0,0,0,0.6)"
							stroke="rgba(255,255,255,0.8)"
							strokeWidth="1"
						/>
						{/* Up arrow */}
						<path d="M11 4 L8 7.5 L14 7.5 Z" fill="white" />
						{/* Down arrow */}
						<path d="M11 18 L8 14.5 L14 14.5 Z" fill="white" />
						{/* Center dot */}
						<circle cx="11" cy="11" r="1.5" fill="white" />
					</svg>
				</div>
			)}
		</div>
	);
}
