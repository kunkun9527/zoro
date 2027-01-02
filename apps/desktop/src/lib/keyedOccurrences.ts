// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

/** Stable content keys for lists without database IDs. Only indistinguishable
 * duplicate values need an occurrence number; unrelated insertions do not
 * shift the identity of all following elements. */
export function keyedOccurrences<T>(
	items: readonly T[],
	identity: (item: T) => string,
) {
	const seen = new Map<string, number>();
	return items.map((value) => {
		const base = identity(value);
		const count = seen.get(base) ?? 0;
		seen.set(base, count + 1);
		return { value, key: JSON.stringify([base, count]) };
	});
}
