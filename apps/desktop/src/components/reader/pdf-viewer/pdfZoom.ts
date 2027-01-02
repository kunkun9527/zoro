// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import {
	type ZoomAnchor,
	findZoomAnchor,
	restoreZoomAnchor,
} from "./pdfZoomGeometry.ts";

interface RefValue<T> {
	current: T;
}
interface ZoomState {
	zoomLevel: number;
	setZoomLevel(level: number): void;
}
interface ZoomStore {
	getState(): ZoomState;
	subscribe(
		listener: (state: ZoomState, previous: ZoomState) => void,
	): () => void;
}
/** Owns one pointer-centred, two-phase PDF zoom session. */
export function attachPdfZoom(
	el: HTMLElement,
	pdfHighlighterRef: RefValue<unknown>,
	baseScaleRef: RefValue<number>,
	isZoomingRef: RefValue<boolean>,
	isolated: boolean,
	zoomStore: ZoomStore,
): () => void {
	// New PDF loaded — reset baseScale so it's recaptured from pdf.js "auto"
	baseScaleRef.current = 0;

	// Isolated viewers (e.g. right pane in bilingual mode) use local zoom
	// state so zooming one side doesn't affect the other.
	let targetZoom = isolated ? 1 : zoomStore.getState().zoomLevel;
	let commitTimer: ReturnType<typeof setTimeout> | null = null;
	// Track the last zoomLevel we committed so visual phase computes
	// the correct relative transform.
	let committedZoom = targetZoom;
	// Guard: prevent subscribe callback from double-setting currentScale
	// when commitZoom updates the store internally.
	let isCommitting = false;
	// Handle for the delayed scale-reset suppression timer
	let scaleResetSuppressTimer = 0;
	// Handle for the deferred CSS-transform cleanup after commit
	let cleanupRafId = 0;
	let trackingResetTimer: ReturnType<typeof setTimeout> | null = null;
	const cancelDeferredCleanup = () => {
		if (cleanupRafId) cancelAnimationFrame(cleanupRafId);
		if (trackingResetTimer) clearTimeout(trackingResetTimer);
		cleanupRafId = 0;
		trackingResetTimer = null;
	};

	// Pointer position for anchor-based zoom (relative to scroll container viewport)
	let pointerClientX = 0;
	let pointerClientY = 0;

	const getPdfViewerEl = () =>
		el.querySelector(".pdfViewer") as HTMLElement | null;

	// The scroll container is the react-pdf-highlighter ._container_ div
	const getScrollContainer = () =>
		el.querySelector("[class*='_container_']") as HTMLElement | null;

	const getPdfJsViewer = () => {
		const hlRef = pdfHighlighterRef.current as unknown as Record<
			string,
			unknown
		> | null;
		return hlRef?.viewer as
			| {
					currentScale: number;
					currentScaleValue: string | number;
					_currentScale: number;
					_currentScaleValue: string | number;
					refresh: (
						noUpdate?: boolean,
						updateArgs?: { scale?: number; drawingDelay?: number },
					) => void;
			  }
			| undefined;
	};

	// Cancel any pending debounced handleScaleValue in react-pdf-highlighter.
	// Without this, its ResizeObserver / window-resize handler resets
	// currentScaleValue="auto" ~500ms after our commit, triggering
	// scrollPageIntoView and undoing the scroll anchor we just set.
	const cancelDebouncedScaleReset = () => {
		const hlRef = pdfHighlighterRef.current as unknown as Record<
			string,
			unknown
		> | null;
		const fn = hlRef?.debouncedScaleValue as
			| { cancel?: (reason?: unknown) => void }
			| undefined;
		fn?.cancel?.();
	};

	const clampZoom = (z: number) => Math.max(0.25, Math.min(5, z));

	// Capture baseScale once pdf.js has initialised with "auto".
	// We poll briefly because pagesinit may fire after this effect mounts.
	let baseScaleTimer: ReturnType<typeof setTimeout> | null = null;
	const captureBaseScale = () => {
		if (baseScaleRef.current > 0) return; // already captured
		const pdfViewer = getPdfJsViewer();
		if (pdfViewer && pdfViewer.currentScale > 0) {
			baseScaleRef.current = pdfViewer.currentScale;
		} else {
			baseScaleTimer = setTimeout(captureBaseScale, 150);
		}
	};
	captureBaseScale();

	const applyVisualZoom = (newTarget: number) => {
		targetZoom = clampZoom(newTarget);
		const viewerEl = getPdfViewerEl();
		const scrollContainer = getScrollContainer();
		if (!viewerEl || !scrollContainer) return;

		// Suppress page-number updates while zoom is in progress. A preceding gesture no longer owns cleanup.
		cancelDeferredCleanup();
		isZoomingRef.current = true;

		const scaleFactor = targetZoom / committedZoom;

		// Compute transform-origin so the pointer position stays fixed.
		// Origin must be in .pdfViewer coordinates (which is the transformed element).
		const containerRect = scrollContainer.getBoundingClientRect();
		const originX =
			pointerClientX - containerRect.left + scrollContainer.scrollLeft;
		const originY =
			pointerClientY - containerRect.top + scrollContainer.scrollTop;

		viewerEl.style.transformOrigin = `${originX}px ${originY}px`;
		viewerEl.style.transform = `scale(${scaleFactor})`;
	};

	const commitZoom = () => {
		if (commitTimer) clearTimeout(commitTimer);
		commitTimer = null;
		cancelDeferredCleanup();
		isCommitting = true;

		const viewerEl = getPdfViewerEl();
		const scrollContainer = getScrollContainer();
		const base = baseScaleRef.current || 1;
		const pdfViewer = getPdfJsViewer();

		// ── 1. Compute scroll anchor (page-relative) ──
		// Inter-page gaps (margins + borders) are fixed-pixel and don't scale,
		// so a naïve "contentPos / oldScale * newScale" drifts by
		// (N-1) * gapPerPage * (1 - ratio). Instead we anchor to a specific
		// page element: the page's offsetTop accounts for fixed gaps, and
		// the within-page offset scales proportionally.
		let vpX = 0;
		let vpY = 0;
		// Page-relative anchor (scale-independent fraction within the page)
		let anchor: ZoomAnchor<HTMLElement> | null = null;
		// Fallback for X which has no page structure concern
		let anchorContentX = 0;
		const oldAbsScale = base * committedZoom;

		if (scrollContainer) {
			const rect = scrollContainer.getBoundingClientRect();
			vpX = pointerClientX - rect.left;
			vpY = pointerClientY - rect.top;
			anchorContentX = vpX + scrollContainer.scrollLeft;
			const anchorContentY = vpY + scrollContainer.scrollTop;

			// Find the page element the anchor falls on
			const pages = viewerEl
				? viewerEl.querySelectorAll<HTMLElement>(".page[data-page-number]")
				: [];
			anchor = findZoomAnchor(pages, anchorContentX, anchorContentY);
		}

		// ── 1b. Disable content-visibility: auto ──
		// Prevents scrollHeight instability during async canvas re-renders.
		if (viewerEl) {
			viewerEl.classList.add("zoom-transitioning");
		}

		// ── 1c. Cancel react-pdf-highlighter's pending scale reset ──
		// Its ResizeObserver / window-resize handler debounces 500ms then
		// sets currentScaleValue="auto", which triggers scrollPageIntoView.
		cancelDebouncedScaleReset();
		// The ResizeObserver may fire again after we change --scale-factor,
		// re-queuing the debounce. Schedule another cancel after the 500ms
		// debounce window to catch any late re-queues.
		if (scaleResetSuppressTimer) clearTimeout(scaleResetSuppressTimer);
		scaleResetSuppressTimer = setTimeout(() => {
			scaleResetSuppressTimer = 0;
			cancelDebouncedScaleReset();
		}, 600) as unknown as number;

		// PDF.js 6 owns scale and canvas state. Restore the original pointer
		// anchor below rather than writing private viewer fields.
		const newAbsScale = base * targetZoom;
		if (pdfViewer && viewerEl) pdfViewer.currentScale = newAbsScale;

		// ── 3. Compensating CSS transform ──
		if (viewerEl) {
			viewerEl.style.transform = "scale(1)";
			viewerEl.style.transformOrigin = "";
		}

		// ── 4. Adjust scroll so pointer stays over the same content ──
		// After scale change, page elements have new sizes but their
		// offsetTop already incorporates the fixed inter-page gaps correctly.
		if (scrollContainer) {
			if (anchor) {
				const target = restoreZoomAnchor(anchor, vpX, vpY);
				scrollContainer.scrollTop = target.scrollTop;
				scrollContainer.scrollLeft = target.scrollLeft;
			} else {
				// Fallback: simple linear scaling (no page found)
				const anchorDocX = anchorContentX / oldAbsScale;
				scrollContainer.scrollLeft = anchorDocX * newAbsScale - vpX;
			}
		}

		// ── 5. Update store (for UI, e.g. ZoomControls percentage) ──
		// Isolated viewers skip the global store to avoid cross-pane zoom coupling.
		if (!isolated) {
			zoomStore.getState().setZoomLevel(targetZoom);
		}

		committedZoom = targetZoom;
		isCommitting = false;

		// ── 6. Deferred cleanup: remove the scale(1) transform ──
		// Wait three animation frames so pdf.js has enough time to paint
		// updated canvases for the visible pages.
		cleanupRafId = requestAnimationFrame(() => {
			cleanupRafId = requestAnimationFrame(() => {
				cleanupRafId = requestAnimationFrame(() => {
					cleanupRafId = 0;
					// Cancel again in case ResizeObserver re-queued during the 3 frames
					cancelDebouncedScaleReset();
					const v = getPdfViewerEl();
					if (v) {
						v.style.transform = "";
						v.style.transformOrigin = "";
						v.classList.remove("zoom-transitioning");
					}
					// Re-enable page-number tracking after a short delay so any
					// remaining scroll sync bounces from BilingualPdfViewer have
					// settled before we allow computeCurrentPage to fire again.
					trackingResetTimer = setTimeout(() => {
						trackingResetTimer = null;
						isZoomingRef.current = false;
					}, 300);
				});
			});
		});
	};

	const scheduleCommit = () => {
		if (commitTimer) clearTimeout(commitTimer);
		commitTimer = setTimeout(commitZoom, 100);
	};

	const handleWheel = (e: WheelEvent) => {
		if (!e.ctrlKey && !e.metaKey) return;
		e.preventDefault();
		pointerClientX = e.clientX;
		pointerClientY = e.clientY;
		applyVisualZoom(targetZoom * (1 - e.deltaY * 0.01));
		scheduleCommit();
	};

	let gestureBaseZoom = 1;

	const handleGestureStart = (e: Event) => {
		e.preventDefault();
		if (commitTimer) clearTimeout(commitTimer);
		gestureBaseZoom = targetZoom;
	};

	const handleGestureChange = (e: Event) => {
		e.preventDefault();
		const ge = e as unknown as {
			scale: number;
			clientX?: number;
			clientY?: number;
		};
		if (ge.clientX != null && ge.clientY != null) {
			pointerClientX = ge.clientX;
			pointerClientY = ge.clientY;
		}
		applyVisualZoom(gestureBaseZoom * ge.scale);
	};

	const handleGestureEnd = (e: Event) => {
		e.preventDefault();
		commitZoom();
	};

	// Track pointer position continuously so we always have a fresh anchor
	const handlePointerMove = (e: PointerEvent) => {
		pointerClientX = e.clientX;
		pointerClientY = e.clientY;
	};

	el.addEventListener("pointermove", handlePointerMove, { passive: true });
	el.addEventListener("wheel", handleWheel, { passive: false });
	el.addEventListener("gesturestart", handleGestureStart, { passive: false });
	el.addEventListener("gesturechange", handleGestureChange, {
		passive: false,
	});
	el.addEventListener("gestureend", handleGestureEnd, { passive: false });

	// Sync if zoomLevel changes externally (e.g. ZoomControls +/- buttons).
	// Isolated viewers have independent zoom, so skip global store sync.
	const unsubZoom = isolated
		? () => {}
		: zoomStore.subscribe((state, prevState) => {
				if (isCommitting) return; // skip internal updates from commitZoom
				if (state.zoomLevel !== prevState.zoomLevel) {
					const newZoom = state.zoomLevel;
					targetZoom = newZoom;
					committedZoom = newZoom;
					const base = baseScaleRef.current || 1;
					const pdfViewer = getPdfJsViewer();
					if (
						pdfViewer &&
						Math.abs(pdfViewer.currentScale - base * newZoom) > 0.001
					) {
						pdfViewer.currentScale = base * newZoom;
					}
				}
			});

	return () => {
		if (commitTimer) clearTimeout(commitTimer);
		if (baseScaleTimer) clearTimeout(baseScaleTimer);
		cancelDeferredCleanup();
		const viewer = getPdfViewerEl();
		if (viewer) {
			viewer.style.transform = "";
			viewer.style.transformOrigin = "";
			viewer.classList.remove("zoom-transitioning");
		}
		if (scaleResetSuppressTimer) clearTimeout(scaleResetSuppressTimer);
		isZoomingRef.current = false;
		unsubZoom();
		el.removeEventListener("pointermove", handlePointerMove);
		el.removeEventListener("wheel", handleWheel);
		el.removeEventListener("gesturestart", handleGestureStart);
		el.removeEventListener("gesturechange", handleGestureChange);
		el.removeEventListener("gestureend", handleGestureEnd);
	};
}
