// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

export interface PageLayout {
	offsetTop: number;
	height: number;
	pageNumber: string;
}
/** Page offsets are in the scrollport's document order. */
function findCurrentPage(
	entries: PageLayout[],
	scrollTop: number,
): PageLayout | null {
	if (!entries.length) return null;
	let lo = 0;
	let hi = entries.length - 1;
	let result = 0;
	while (lo <= hi) {
		const mid = (lo + hi) >>> 1;
		if (entries[mid].offsetTop <= scrollTop + 1) {
			result = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return entries[result];
}
export function pageScrollTarget(
	entries: PageLayout[],
	target: ReadonlyMap<string, PageLayout>,
	scrollTop: number,
	sourceRange: number,
	targetRange: number,
): number | null {
	const page = findCurrentPage(entries, scrollTop);
	if (!page) return null;
	const destination = target.get(page.pageNumber);
	if (!destination)
		return (scrollTop / Math.max(sourceRange, 1)) * Math.max(targetRange, 1);
	const fraction = (scrollTop - page.offsetTop) / Math.max(page.height, 1);
	return destination.offsetTop + fraction * destination.height;
}
