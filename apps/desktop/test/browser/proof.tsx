import { LocalPdfLoader } from "@/components/reader/LocalPdfLoader";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { VirtualGrid, VirtualRows } from "@/components/ui/virtual-rows";
import "@/components/reader/pdf-annotation.css";
import "pdfjs-dist/web/pdf_viewer.css";
import { loadPdf, pdfAssetRoot, renderPdfRegion } from "@/lib/pdfEngine";
import { attachBilingualScrollSync } from "@/lib/pdfScrollSync";
import { OPS, version } from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Highlight, PdfHighlighter } from "react-pdf-highlighter";
import type { IHighlight } from "react-pdf-highlighter";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Fixture root unavailable");
const root = createRoot(rootElement);
function context2D(canvas: HTMLCanvasElement) {
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Fixture 2D canvas unavailable");
	return ctx;
}
const key = (i: number) => i;
let active: PdfHighlighter<IHighlight> | null = null;
const pairViewers: Record<string, PdfHighlighter<IHighlight> | null> = {};
let selections: unknown[] = [];
let current: PDFDocumentProxy | null = null;
const stableHighlight: IHighlight = {
	id: "saved-evidence",
	content: { text: "test" },
	comment: { text: "proof", emoji: "" },
	position: {
		pageNumber: 2,
		boundingRect: {
			x1: 10,
			y1: 15,
			x2: 140,
			y2: 38,
			width: 595,
			height: 842,
			pageNumber: 2,
		},
		rects: [
			{
				x1: 10,
				y1: 15,
				x2: 140,
				y2: 38,
				width: 595,
				height: 842,
				pageNumber: 2,
			},
		],
	},
};

function NativeViewer({
	url,
	slot = "main",
	width = 850,
}: { url: string; slot?: string; width?: number }) {
	const onLoaded = useCallback((doc: PDFDocumentProxy) => {
		current = doc;
	}, []);
	return (
		<div style={{ position: "relative", width, height: 650 }}>
			<LocalPdfLoader
				url={url}
				onLoaded={onLoaded}
				onError={(e) => {
					throw Error(e);
				}}
				beforeLoad={<p>loading</p>}
			>
				{(doc) => (
					<PdfHighlighter<IHighlight>
						ref={(ref) => {
							if (slot === "main") active = ref;
							else pairViewers[slot] = ref;
						}}
						pdfDocument={doc}
						pdfScaleValue="auto"
						highlights={[stableHighlight]}
						onScrollChange={() => {}}
						scrollRef={() => {}}
						imageResourcesPath={`${pdfAssetRoot}web/images/`}
						enableAreaSelection={(e) => e.altKey}
						onSelectionFinished={(position, content, hide) => {
							selections.push({ position, content });
							return (
								<button type="button" onClick={hide}>
									selected
								</button>
							);
						}}
						highlightTransform={(
							highlight,
							i,
							_set,
							_hide,
							_convert,
							_screenshot,
							scrolled,
						) => (
							<Highlight
								key={i}
								position={highlight.position}
								comment={highlight.comment}
								isScrolledTo={scrolled}
							/>
						)}
					/>
				)}
			</LocalPdfLoader>
		</div>
	);
}
function PairProof({ left, right }: { left: string; right: string }) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const root = ref.current;
		if (!root) return;
		let cleanup: (() => void) | null = null;
		const connect = () => {
			if (cleanup) return;
			const containers = root.querySelectorAll<HTMLElement>(
				"[class*='_container_']",
			);
			if (containers.length === 2)
				cleanup = attachBilingualScrollSync(
					containers[0],
					containers[1],
					() => true,
				);
		};
		const observer = new MutationObserver(connect);
		observer.observe(root, { childList: true, subtree: true });
		connect();
		return () => {
			observer.disconnect();
			cleanup?.();
		};
	}, []);
	return (
		<div ref={ref} id="proof-pair" style={{ display: "flex" }}>
			<NativeViewer url={left} slot="left" width={600} />
			<NativeViewer url={right} slot="right" width={600} />
		</div>
	);
}
function WindowProof({ grid = false }: { grid?: boolean }) {
	const viewport = useRef<HTMLDivElement>(null);
	const items = Array.from({ length: 3000 }, (_, i) => i);
	return (
		<div
			id="viewport"
			ref={viewport}
			style={{ height: 480, width: 850, overflow: "auto" }}
		>
			{grid ? (
				<VirtualGrid
					items={items}
					getKey={key}
					renderItem={(i) => (
						<div data-item={i} style={{ height: 96 }}>
							Card {i}
						</div>
					)}
					scrollRef={viewport}
					minimum={280}
					gap={12}
					estimate={96}
				/>
			) : (
				<VirtualRows
					count={items.length}
					getKey={key}
					renderRow={(i) => (
						<div data-item={i} style={{ height: 32 + (i % 3) * 7 }}>
							<input aria-label={`row ${i}`} defaultValue={String(i)} />
						</div>
					)}
					scrollRef={viewport}
					estimate={39}
				/>
			)}
		</div>
	);
}
function canvasStats(canvas: HTMLCanvasElement) {
	const ctx = context2D(canvas);
	const bytes = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	let ink = 0;
	let dark = 0;
	let color = 0;
	for (let i = 0; i < bytes.length; i += 4) {
		const r = bytes[i];
		const g = bytes[i + 1];
		const b = bytes[i + 2];
		const alpha = bytes[i + 3];
		if (alpha > 0 && Math.min(r, g, b) < 245) ink++;
		if (alpha > 0 && Math.max(r, g, b) < 100) dark++;
		if (alpha > 0 && Math.max(r, g, b) - Math.min(r, g, b) > 30) color++;
	}
	return { width: canvas.width, height: canvas.height, ink, dark, color };
}
function render(
	canvas: HTMLCanvasElement,
	page: import("pdfjs-dist").PDFPageProxy,
	scale: number,
) {
	const viewport = page.getViewport({ scale, rotation: 0 });
	canvas.width = Math.ceil(viewport.width);
	canvas.height = Math.ceil(viewport.height);
	return page.render({ canvas, viewport }).promise;
}
const proof = {
	version,
	mount: (url: string) => {
		selections = [];
		root.render(<NativeViewer key={url} url={url} />);
	},
	pair: (left: string, right: string) =>
		root.render(<PairProof left={left} right={right} />),
	pairViewers: () => ({
		left: pairViewers.left?.viewer,
		right: pairViewers.right?.viewer,
	}),
	window: (grid: boolean) =>
		root.render(<WindowProof key={String(grid)} grid={grid} />),
	viewer: () => active?.viewer,
	selections: () => selections,
	pageCount: () => current?.numPages,
	async capture(url: string, pageNumber: number, disableSystemFonts = false) {
		const task = loadPdf({
			url,
			...(disableSystemFonts ? { useSystemFonts: false } : {}),
		});
		try {
			const doc = await task.promise;
			const page = await doc.getPage(pageNumber);
			const canvas = document.createElement("canvas");
			await render(canvas, page, 1.5);
			const png = canvas.toDataURL("image/png");
			canvas.width = canvas.height = 0;
			return png;
		} finally {
			await task.destroy();
		}
	},
	async stats(url: string, pageNumber: number) {
		const task = loadPdf({ url });
		try {
			const doc = await task.promise;
			const page = await doc.getPage(pageNumber);
			const ops = await page.getOperatorList();
			const names = new Map(
				Object.entries(OPS).map(([name, value]) => [value, name]),
			);
			const counts: Record<string, number> = {};
			for (const fn of ops.fnArray) {
				const name = names.get(fn) ?? String(fn);
				counts[name] = (counts[name] ?? 0) + 1;
			}
			const content = await page.getTextContent();
			const text = content.items
				.flatMap((item) => ("str" in item ? [item.str] : []))
				.join("");
			const canvas = document.createElement("canvas");
			await render(canvas, page, 1.5);
			const bitmap = canvasStats(canvas);
			const bbox = [0.18, 0.22, 0.68, 0.7] as const;
			const cropped = document.createElement("canvas");
			await renderPdfRegion(page, cropped, bbox).promise;
			const unit = page.getViewport({ scale: 1, rotation: 0 });
			const scale = Math.min(
				3,
				1200 /
					Math.max(
						unit.width * (bbox[2] - bbox[0]),
						unit.height * (bbox[3] - bbox[1]),
					),
			);
			const full = document.createElement("canvas");
			await render(full, page, scale);
			const reference = context2D(full).getImageData(
				Math.floor(unit.width * scale * bbox[0]),
				Math.floor(unit.height * scale * bbox[1]),
				cropped.width,
				cropped.height,
			).data;
			const region = context2D(cropped).getImageData(
				0,
				0,
				cropped.width,
				cropped.height,
			).data;
			let abs = 0;
			for (let i = 0; i < region.length; i++)
				abs += Math.abs(region[i] - reference[i]);
			const result = {
				pages: doc.numPages,
				textLength: text.length,
				cjk: /[\u3400-\u9fff]/u.test(text),
				textIncludesFixture: text.includes("Zoro fixture"),
				counts,
				bitmap,
				crop: canvasStats(cropped),
				cropMeanAbs: abs / region.length,
			};
			canvas.width =
				canvas.height =
				full.width =
				full.height =
				cropped.width =
				cropped.height =
					0;
			return result;
		} finally {
			await task.destroy();
		}
	},
};
Object.assign(window, { zoroProof: proof });
