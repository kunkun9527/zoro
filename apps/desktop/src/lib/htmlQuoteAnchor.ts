// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

/** Self-contained so the exact tested algorithm can be injected into the
 * sandboxed HTML reader's script, without importing the host application.
 */
export function findQuoteOffset(
	text: string,
	quote: string,
	prefix: string,
	suffix: string,
	from = 0,
): number {
	if (!quote) return -1;
	let index = text.indexOf(quote, from);
	while (index !== -1) {
		const before = text.slice(Math.max(0, index - prefix.length), index);
		const end = index + quote.length;
		const after = text.slice(end, end + suffix.length);
		if ((!prefix || before === prefix) && (!suffix || after === suffix))
			return index;
		index = text.indexOf(quote, index + 1);
	}
	return -1;
}
