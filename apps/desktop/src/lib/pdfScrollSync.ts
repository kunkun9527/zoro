// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { type PageLayout, pageScrollTarget } from "./pageScrollGeometry.ts";

/** Cached PDF.js page layout, invalidated only on DOM/layout changes. */
interface ScrollSide {
	port: HTMLElement;
	entries: PageLayout[];
	byNumber: Map<string, PageLayout>;
	dirty: boolean;
	mark: number | null;
	raf: number;
}
function makeSide(port: HTMLElement): ScrollSide {
	return {
		port,
		entries: [],
		byNumber: new Map(),
		dirty: true,
		mark: null,
		raf: 0,
	};
}
function refreshLayout(side: ScrollSide) {
	if (!side.dirty) return;
	const pages = side.port.querySelectorAll<HTMLElement>(
		".page[data-page-number]",
	);
	const entries = Array.from(pages, (p, i) => ({
		offsetTop: p.offsetTop,
		height: p.clientHeight,
		pageNumber: p.dataset.pageNumber || String(i + 1),
	}));
	side.entries = entries;
	side.byNumber = new Map(entries.map((entry) => [entry.pageNumber, entry]));
	side.dirty = false;
}
function writeScroll(side: ScrollSide, next: number) {
	const previous = side.port.scrollTop;
	if (Math.abs(previous - next) <= 0.5) return;
	side.port.scrollTop = next;
	if (side.port.scrollTop !== previous) side.mark = side.port.scrollTop;
}
function syncSides(source: ScrollSide, target: ScrollSide) {
	refreshLayout(source);
	refreshLayout(target);
	const next = pageScrollTarget(
		source.entries,
		target.byNumber,
		source.port.scrollTop,
		Math.max(source.port.scrollHeight - source.port.clientHeight, 1),
		Math.max(target.port.scrollHeight - target.port.clientHeight, 1),
	);
	if (next !== null) writeScroll(target, next);
}
/** Synchronize two real PDF.js scrollports by page identity and fractional
 * page offset. PDF.js handles each viewer's native render queue; no fiber
 * traversal or render pumps. Return a complete listener/observer disposer. */
export function attachBilingualScrollSync(
	l: HTMLElement,
	r: HTMLElement,
	isEnabled: () => boolean,
): () => void {
	const left = makeSide(l);
	const right = makeSide(r);
	const sides = [left, right];
	let active: ScrollSide | null = null;
	let activeTimer: ReturnType<typeof setTimeout> | null = null;
	let mutationTimer: ReturnType<typeof setTimeout> | null = null;
	const activate = (side: ScrollSide) => {
		active = side;
		side.mark = null;
		if (activeTimer) clearTimeout(activeTimer);
		activeTimer = setTimeout(() => {
			active = null;
		}, 200);
	};
	const markDirty = () => {
		for (const side of sides) side.dirty = true;
	};
	const mutationObs = new MutationObserver(() => {
		if (mutationTimer) clearTimeout(mutationTimer);
		mutationTimer = setTimeout(markDirty, 100);
	});
	const resizeObs = new ResizeObserver(markDirty);
	const ownsSync = (side: ScrollSide) =>
		isEnabled() && (active === null || active === side);
	function connect(source: ScrollSide, target: ScrollSide) {
		refreshLayout(source);
		const viewer = source.port.querySelector(".pdfViewer");
		if (viewer) {
			mutationObs.observe(viewer, { childList: true, subtree: true });
			resizeObs.observe(viewer);
		}
		const onIntent = () => activate(source);
		const onScroll = () => {
			const marked = source.mark;
			source.mark = null;
			if (marked !== null && Math.abs(source.port.scrollTop - marked) <= 0.5)
				return;
			if (!ownsSync(source) || source.raf) return;
			source.raf = requestAnimationFrame(() => {
				source.raf = 0;
				// Input or the sync preference may change AFTER scheduling the frame.
				if (ownsSync(source)) syncSides(source, target);
			});
		};
		// gesturechange keeps macOS pinch ownership alive during long gestures.
		const events = [
			"mouseenter",
			"mousedown",
			"wheel",
			"touchstart",
			"gesturestart",
			"gesturechange",
		] as const;
		for (const event of events)
			source.port.addEventListener(event, onIntent, { passive: true });
		source.port.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			for (const event of events)
				source.port.removeEventListener(event, onIntent);
			source.port.removeEventListener("scroll", onScroll);
			if (source.raf) cancelAnimationFrame(source.raf);
			source.raf = 0;
		};
	}
	const disconnectLeft = connect(left, right);
	const disconnectRight = connect(right, left);
	return () => {
		disconnectLeft();
		disconnectRight();
		if (activeTimer) clearTimeout(activeTimer);
		if (mutationTimer) clearTimeout(mutationTimer);
		mutationObs.disconnect();
		resizeObs.disconnect();
	};
}
