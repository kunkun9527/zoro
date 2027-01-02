// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { DocumentInitParameters } from "pdfjs-dist/types/src/display/api";

// Asset directories are emitted by the Vite pdfjs-assets plugin, retaining
// their original filenames. Worker and API are resolved from the same package.
export const pdfAssetRoot = new URL(
	`${import.meta.env.BASE_URL}pdfjs/`,
	document.baseURI,
).href;

GlobalWorkerOptions.workerSrc = workerUrl;

export function loadPdf(input: DocumentInitParameters) {
	return getDocument({
		...input,
		cMapUrl: `${pdfAssetRoot}cmaps/`,
		cMapPacked: true,
		standardFontDataUrl: `${pdfAssetRoot}standard_fonts/`,
		wasmUrl: `${pdfAssetRoot}wasm/`,
		iccUrl: `${pdfAssetRoot}iccs/`,
	});
}

/** Render directly into a bounded crop of the original zero-rotation viewport.
 * The full page transform remains in PDF.js, avoiding a full-size temp bitmap. */
export function renderPdfRegion(
	page: import("pdfjs-dist").PDFPageProxy,
	canvas: HTMLCanvasElement,
	bbox: readonly [number, number, number, number],
) {
	const [left, top, right, bottom] = bbox;
	const unit = page.getViewport({ scale: 1, rotation: 0 });
	const scale = Math.min(
		3,
		1200 / Math.max(unit.width * (right - left), unit.height * (bottom - top)),
	);
	const viewport = page.getViewport({ scale, rotation: 0 });
	canvas.width = Math.max(1, Math.ceil(viewport.width * (right - left)));
	canvas.height = Math.max(1, Math.ceil(viewport.height * (bottom - top)));
	return page.render({
		canvas,
		viewport,
		transform: [1, 0, 0, 1, -viewport.width * left, -viewport.height * top],
	});
}
