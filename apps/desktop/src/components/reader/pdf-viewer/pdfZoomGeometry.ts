// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

interface PageBox {
	offsetTop: number;
	offsetLeft: number;
	offsetWidth: number;
	offsetHeight: number;
}
export interface ZoomAnchor<T extends PageBox> {
	page: T;
	fractionX: number;
	fractionY: number;
}
/** Fixed page gaps are independent of scale. Anchor by page identity and
 * local fraction instead of scaling the document-wide Y coordinate. */
export function findZoomAnchor<T extends PageBox>(
	pages: Iterable<T>,
	contentX: number,
	contentY: number,
): ZoomAnchor<T> | null {
	for (const page of pages) {
		if (page.offsetTop + page.offsetHeight <= contentY) continue;
		return {
			page,
			fractionX:
				page.offsetWidth > 0
					? (contentX - page.offsetLeft) / page.offsetWidth
					: 0,
			fractionY:
				page.offsetHeight > 0
					? (contentY - page.offsetTop) / page.offsetHeight
					: 0,
		};
	}
	return null;
}
export function restoreZoomAnchor<T extends PageBox>(
	anchor: ZoomAnchor<T>,
	viewportX: number,
	viewportY: number,
) {
	return {
		scrollTop:
			anchor.page.offsetTop +
			anchor.fractionY * anchor.page.offsetHeight -
			viewportY,
		scrollLeft:
			anchor.page.offsetLeft +
			anchor.fractionX * anchor.page.offsetWidth -
			viewportX,
	};
}
