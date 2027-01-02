// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import "./pdf-annotation.css";
import "pdfjs-dist/web/pdf_viewer.css";
import type { ZoroHighlight } from "@/stores/annotationStore";

export function createBlobUrl(data: Uint8Array): string {
	// Cast needed due to TS 5.6 ArrayBuffer/SharedArrayBuffer strictness
	const blob = new Blob([data as unknown as BlobPart], {
		type: "application/pdf",
	});
	const url = URL.createObjectURL(blob);
	return url;
}

export function flashHighlightParts(
	highlight: ZoroHighlight,
	scope: Element | Document = document,
) {
	const pageNumber = highlight.position.pageNumber;
	const pageDiv = scope.querySelector(
		`.page[data-page-number="${pageNumber}"]`,
	);
	if (!pageDiv) {
		console.warn("[flash] pageDiv not found for page", pageNumber);
		return;
	}

	// Find Highlight__part elements on this page
	const highlightLayer = pageDiv.querySelector(
		".PdfHighlighter__highlight-layer",
	);
	if (!highlightLayer) {
		console.warn("[flash] highlight layer not found on page", pageNumber);
		return;
	}

	// Match parts by checking proximity to the annotation's bounding rect.
	// Scaled coords: x1/y1 are viewport px at creation time, width/height are
	// the viewport dimensions at that time. Convert to current viewport px:
	//   currentPx = pageSize * scaled.coord / scaled.refSize
	const pageHeight = (pageDiv as HTMLElement).clientHeight;
	const pageWidth = (pageDiv as HTMLElement).clientWidth;
	const br = highlight.position.boundingRect;
	const expectedTop = (pageHeight * br.y1) / br.height;
	const expectedLeft = (pageWidth * br.x1) / br.width;
	const tolerance = 10; // px

	const allParts =
		highlightLayer.querySelectorAll<HTMLElement>(".Highlight__part");

	// Collect parts that belong to this annotation.
	// Strategy: find the first part near the expected position, then take all
	// consecutive parts that are part of the same Highlight container.
	let targetHighlightDiv: Element | null = null;
	for (const part of allParts) {
		const partTop = Number.parseFloat(part.style.top) || 0;
		const partLeft = Number.parseFloat(part.style.left) || 0;
		if (
			Math.abs(partTop - expectedTop) < tolerance &&
			Math.abs(partLeft - expectedLeft) < tolerance
		) {
			// Found a matching part — get its parent Highlight container
			targetHighlightDiv = part.closest(".Highlight");
			break;
		}
	}

	if (!targetHighlightDiv) {
		// Fallback: flash all parts near the expected top position
		const nearbyParts: HTMLElement[] = [];
		for (const part of allParts) {
			const partTop = Number.parseFloat(part.style.top) || 0;
			if (Math.abs(partTop - expectedTop) < tolerance * 5) {
				nearbyParts.push(part);
			}
		}
		if (nearbyParts.length > 0) {
			runFlashSequence(nearbyParts, highlight.type === "underline");
		}
		return;
	}

	const parts = Array.from(
		targetHighlightDiv.querySelectorAll<HTMLElement>(".Highlight__part"),
	);
	const isUnderline = targetHighlightDiv.closest(".pdf-underline") !== null;
	runFlashSequence(parts, isUnderline);
}

function runFlashSequence(parts: HTMLElement[], isUnderline: boolean) {
	const flashColor = "rgba(59, 130, 246, 0.5)";
	const flashColorDim = "rgba(59, 130, 246, 0.15)";

	// Save originals
	const originals = parts.map((p) => ({
		background: p.style.background,
		borderBottom: p.style.borderBottom,
		transition: p.style.transition,
	}));

	const applyFlash = (on: boolean) => {
		for (const p of parts) {
			p.dataset.zcFlashing = "true";
			p.style.setProperty("transition", "none", "important");
			if (isUnderline) {
				p.style.setProperty("background", "transparent", "important");
				p.style.setProperty(
					"border-bottom",
					on
						? "3px solid rgb(59, 130, 246)"
						: "2px solid rgba(59, 130, 246, 0.15)",
					"important",
				);
			} else {
				p.style.setProperty(
					"background",
					on ? flashColor : flashColorDim,
					"important",
				);
			}
		}
	};

	const restore = () => {
		parts.forEach((p, i) => {
			delete p.dataset.zcFlashing;
			p.style.setProperty("transition", "background 0.3s", "important");
			p.style.setProperty("background", originals[i].background, "important");
			p.style.setProperty(
				"border-bottom",
				originals[i].borderBottom,
				"important",
			);
			setTimeout(() => {
				p.style.setProperty("transition", originals[i].transition);
			}, 350);
		});
	};

	// Flash: on -> off -> on -> restore
	applyFlash(true);
	setTimeout(() => applyFlash(false), 200);
	setTimeout(() => applyFlash(true), 400);
	setTimeout(restore, 800);
}
