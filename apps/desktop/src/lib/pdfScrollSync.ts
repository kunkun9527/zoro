// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

/** Synchronize two real PDF.js scrollports by page identity and fractional
 * page offset. PDF.js handles each viewer's native render queue; no fiber
 * traversal or render pumps. Return a complete listener/observer disposer. */
export function attachBilingualScrollSync(
	l: HTMLElement,
	r: HTMLElement,
	isEnabled: () => boolean,
): () => void {
	// ── Active-side tracking ──
	// Only the side the user is physically interacting with drives sync.
	let activeSide: "left" | "right" | null = null;
	let leftMark: number | null = null;
	let rightMark: number | null = null;
	let activeSideTimer: ReturnType<typeof setTimeout> | null = null;

	const setActiveSide = (side: "left" | "right") => {
		activeSide = side;
		if (side === "left") leftMark = null;
		else rightMark = null;
		if (activeSideTimer) clearTimeout(activeSideTimer);
		activeSideTimer = setTimeout(() => {
			activeSide = null;
		}, 200);
	};

	const onLeftPointerEnter = () => setActiveSide("left");
	const onRightPointerEnter = () => setActiveSide("right");
	const onLeftWheel = () => setActiveSide("left");
	const onRightWheel = () => setActiveSide("right");
	const onLeftTouchStart = () => setActiveSide("left");
	const onRightTouchStart = () => setActiveSide("right");
	// gesturestart/gesturechange fire on macOS trackpad pinch — without
	// this, activeSide stays null during pinch-zoom and scroll sync
	// bounces between both sides causing page-number jumps.
	// gesturechange is included to keep refreshing activeSide throughout
	// a long pinch gesture (activeSideTimer expires after 200ms).
	const onLeftGesture = () => setActiveSide("left");
	const onRightGesture = () => setActiveSide("right");

	// ── Page layout cache ──
	// Cache page offsetTop/height to avoid DOM reads during scroll sync.
	// The cache is invalidated lazily via MutationObserver (new pages) and
	// ResizeObserver (zoom / resize). The rAF hot path never touches the DOM.
	interface PageEntry {
		offsetTop: number;
		height: number;
		pageNumber: string;
	}
	interface PageIndex {
		byNumber: Map<string, { offsetTop: number; height: number }>;
	}
	let leftCache: PageEntry[] = [];
	let rightCache: PageEntry[] = [];
	let leftIndex: PageIndex = { byNumber: new Map() };
	let rightIndex: PageIndex = { byNumber: new Map() };
	let leftDirty = true;
	let rightDirty = true;

	const buildCache = (
		container: HTMLElement,
	): { entries: PageEntry[]; index: PageIndex } => {
		const pages = container.querySelectorAll<HTMLElement>(
			".page[data-page-number]",
		);
		const entries: PageEntry[] = new Array(pages.length);
		const byNumber = new Map<string, { offsetTop: number; height: number }>();
		for (let i = 0; i < pages.length; i++) {
			const p = pages[i];
			const num = p.dataset.pageNumber || String(i + 1);
			const entry: PageEntry = {
				offsetTop: p.offsetTop,
				height: p.clientHeight,
				pageNumber: num,
			};
			entries[i] = entry;
			byNumber.set(num, {
				offsetTop: entry.offsetTop,
				height: entry.height,
			});
		}
		return { entries, index: { byNumber } };
	};

	/** Rebuild only the side(s) that have been marked dirty. */
	const ensureCaches = () => {
		if (leftDirty) {
			const c = buildCache(l);
			leftCache = c.entries;
			leftIndex = c.index;
			leftDirty = false;
		}
		if (rightDirty) {
			const c = buildCache(r);
			rightCache = c.entries;
			rightIndex = c.index;
			rightDirty = false;
		}
	};

	// Initial build
	ensureCaches();

	// ── Observers: mark cache dirty on DOM / layout changes ──
	// MutationObserver detects new/removed .page elements (lazy render).
	// Debounce so rapid page additions don't rebuild multiple times.
	let mutDebounce: ReturnType<typeof setTimeout> | null = null;
	const markBothDirty = () => {
		leftDirty = true;
		rightDirty = true;
	};
	const mutationObs = new MutationObserver(() => {
		if (mutDebounce) clearTimeout(mutDebounce);
		mutDebounce = setTimeout(markBothDirty, 100);
	});
	// Observe the .pdfViewer inside each container for page additions
	const lViewer = l.querySelector(".pdfViewer");
	const rViewer = r.querySelector(".pdfViewer");
	if (lViewer) mutationObs.observe(lViewer, { childList: true, subtree: true });
	if (rViewer) mutationObs.observe(rViewer, { childList: true, subtree: true });

	// ResizeObserver detects zoom / window-resize layout shifts that change
	// page offsetTop/height without adding/removing pages.
	const resizeObs = new ResizeObserver(() => {
		markBothDirty();
	});
	if (lViewer) resizeObs.observe(lViewer);
	if (rViewer) resizeObs.observe(rViewer);

	// ── Binary search for current page ──
	const findCurrentPage = (
		entries: PageEntry[],
		scrollTop: number,
	): PageEntry | null => {
		if (entries.length === 0) return null;
		let lo = 0;
		let hi = entries.length - 1;
		let result = 0;
		while (lo <= hi) {
			const mid = (lo + hi) >>> 1;
			if (entries[mid].offsetTop <= scrollTop + 1) {
				result = mid;
				lo = mid + 1;
			} else {
				hi = mid - 1;
			}
		}
		return entries[result];
	};

	// ── Core sync (hot path – pure memory when cache is clean) ──
	const writeScroll = (target: HTMLElement, next: number) => {
		if (Math.abs(target.scrollTop - next) <= 0.5) return;
		const previous = target.scrollTop;
		target.scrollTop = next;
		if (target.scrollTop !== previous) {
			if (target === l) leftMark = target.scrollTop;
			else rightMark = target.scrollTop;
		}
	};
	const syncByPage = (
		srcEntries: PageEntry[],
		tgtIndex: PageIndex,
		source: HTMLElement,
		target: HTMLElement,
	) => {
		const scrollTop = source.scrollTop;
		const page = findCurrentPage(srcEntries, scrollTop);
		if (!page) return;

		const intraPageOffset =
			(scrollTop - page.offsetTop) / Math.max(page.height, 1);

		const tgt = tgtIndex.byNumber.get(page.pageNumber);
		if (tgt) {
			const next = tgt.offsetTop + intraPageOffset * tgt.height;
			writeScroll(target, next);
		} else {
			// Fallback: ratio-based
			const ratio =
				scrollTop / Math.max(source.scrollHeight - source.clientHeight, 1);
			const next =
				ratio * Math.max(target.scrollHeight - target.clientHeight, 1);
			writeScroll(target, next);
		}
	};

	// ── rAF-throttled scroll handlers ──
	// At most one sync per animation frame per side.
	// ensureCaches() is called here but it's a no-op when dirty flags are
	// false, so 99% of frames do zero DOM work.
	let leftRaf = 0;
	let rightRaf = 0;

	const onLeftScroll = () => {
		const marked = leftMark;
		leftMark = null;
		if (marked !== null && Math.abs(l.scrollTop - marked) <= 0.5) return;
		if (!isEnabled()) return;
		if (activeSide === "right") return;
		if (leftRaf) return;
		leftRaf = requestAnimationFrame(() => {
			leftRaf = 0;
			ensureCaches();
			syncByPage(leftCache, rightIndex, l, r);
		});
	};

	const onRightScroll = () => {
		const marked = rightMark;
		rightMark = null;
		if (marked !== null && Math.abs(r.scrollTop - marked) <= 0.5) return;
		if (!isEnabled()) return;
		if (activeSide === "left") return;
		if (rightRaf) return;
		rightRaf = requestAnimationFrame(() => {
			rightRaf = 0;
			ensureCaches();
			syncByPage(rightCache, leftIndex, r, l);
		});
	};

	// ── Attach listeners ──
	l.addEventListener("mouseenter", onLeftPointerEnter);
	r.addEventListener("mouseenter", onRightPointerEnter);
	l.addEventListener("mousedown", onLeftPointerEnter);
	r.addEventListener("mousedown", onRightPointerEnter);
	l.addEventListener("wheel", onLeftWheel, { passive: true });
	r.addEventListener("wheel", onRightWheel, { passive: true });
	l.addEventListener("touchstart", onLeftTouchStart, { passive: true });
	r.addEventListener("touchstart", onRightTouchStart, { passive: true });
	l.addEventListener("gesturestart", onLeftGesture);
	r.addEventListener("gesturestart", onRightGesture);
	l.addEventListener("gesturechange", onLeftGesture, { passive: true });
	r.addEventListener("gesturechange", onRightGesture, { passive: true });
	l.addEventListener("scroll", onLeftScroll, { passive: true });
	r.addEventListener("scroll", onRightScroll, { passive: true });

	return () => {
		l.removeEventListener("mouseenter", onLeftPointerEnter);
		r.removeEventListener("mouseenter", onRightPointerEnter);
		l.removeEventListener("mousedown", onLeftPointerEnter);
		r.removeEventListener("mousedown", onRightPointerEnter);
		l.removeEventListener("wheel", onLeftWheel);
		r.removeEventListener("wheel", onRightWheel);
		l.removeEventListener("touchstart", onLeftTouchStart);
		r.removeEventListener("touchstart", onRightTouchStart);
		l.removeEventListener("gesturestart", onLeftGesture);
		r.removeEventListener("gesturestart", onRightGesture);
		l.removeEventListener("gesturechange", onLeftGesture);
		r.removeEventListener("gesturechange", onRightGesture);
		l.removeEventListener("scroll", onLeftScroll);
		r.removeEventListener("scroll", onRightScroll);
		if (activeSideTimer) clearTimeout(activeSideTimer);
		if (leftRaf) cancelAnimationFrame(leftRaf);
		if (rightRaf) cancelAnimationFrame(rightRaf);
		if (mutDebounce) clearTimeout(mutDebounce);
		mutationObs.disconnect();
		resizeObs.disconnect();
	};
}
