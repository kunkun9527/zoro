// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

export interface PaletteItem {
	id: string;
	label: string;
	keywords?: string;
}

/** Substrings rank first, then ordered-character matches; non-matches omitted. */
export function fuzzyScore(query: string, label: string): number {
	const q = query.trim().toLocaleLowerCase();
	const text = label.toLocaleLowerCase();
	if (!q) return 0;
	const exact = text.indexOf(q);
	if (exact >= 0) return 1000 - exact;
	let from = 0;
	let score = 100;
	for (const char of q.replace(/\s/g, "")) {
		const next = text.indexOf(char, from);
		if (next < 0) return -1;
		score -= Math.min(4, next - from);
		from = next + 1;
	}
	return Math.max(0, score);
}

export function filterCommands<T extends PaletteItem>(
	items: readonly T[],
	query: string,
): T[] {
	return items
		.map((item, index) => ({
			item,
			index,
			score: fuzzyScore(query, `${item.label} ${item.keywords ?? ""}`),
		}))
		.filter((value) => value.score >= 0)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map(({ item }) => item);
}
export function moveSelection(
	index: number,
	offset: number,
	count: number,
): number {
	if (!count) return 0;
	return (Math.max(0, Math.min(index, count - 1)) + offset + count) % count;
}
