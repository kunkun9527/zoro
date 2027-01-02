// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import "./pdf-annotation.css";
import "pdfjs-dist/web/pdf_viewer.css";
import type { ZoroHighlight } from "@/stores/annotationStore";
import { useEffect } from "react";

export function AnnotationColorStyles({
	annotations,
	containerEl,
}: {
	annotations: ZoroHighlight[];
	containerEl?: HTMLElement | null;
}) {
	useEffect(() => {
		if (annotations.length === 0) return;

		const applyColors = () => {
			const root: ParentNode = containerEl ?? document;
			const allParts = root.querySelectorAll(".Highlight__part");
			if (allParts.length === 0) return;

			let currentIdx = 0;
			for (const ann of annotations) {
				const isUnderline = ann.type === "underline";
				const rects = ann.position.rects || [];
				const numRects = Math.max(rects.length, 1);

				for (let i = 0; i < numRects && currentIdx < allParts.length; i++) {
					const part = allParts[currentIdx] as HTMLElement;
					if (part) {
						// Skip parts currently being flashed by the scroll-to animation
						if (!part.dataset.zcFlashing) {
							if (isUnderline) {
								part.style.setProperty(
									"background",
									"transparent",
									"important",
								);
								part.style.setProperty(
									"border-bottom",
									`2px solid ${ann.color}`,
									"important",
								);
							} else {
								part.style.setProperty(
									"background",
									hexToRgba(ann.color, 0.5),
									"important",
								);
							}
						}
					}
					currentIdx++;
				}
			}
		};

		// Retry applyColors at increasing intervals to handle the case where
		// Highlight__part elements don't exist yet (PDF still rendering).
		const timers = [100, 300, 600, 1200, 2500].map((delay) =>
			setTimeout(applyColors, delay),
		);

		const observeTarget = containerEl ?? document.body;
		let debounceTimer: ReturnType<typeof setTimeout> | null = null;
		const observer = new MutationObserver(() => {
			// Debounce: coalesce rapid DOM mutations (e.g. fast scrolling) into
			// a single applyColors call instead of firing on every mutation.
			if (debounceTimer) clearTimeout(debounceTimer);
			debounceTimer = setTimeout(applyColors, 150);
		});
		observer.observe(observeTarget, { childList: true, subtree: true });

		return () => {
			if (debounceTimer) clearTimeout(debounceTimer);
			for (const t of timers) clearTimeout(t);
			observer.disconnect();
		};
	}, [annotations, containerEl]);
	return null;
}

function hexToRgba(hex: string, alpha: number): string {
	const r = Number.parseInt(hex.slice(1, 3), 16);
	const g = Number.parseInt(hex.slice(3, 5), 16);
	const b = Number.parseInt(hex.slice(5, 7), 16);
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
