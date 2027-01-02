// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

/** One independently versioned asynchronous result stream. Starting a new
 * read or clearing its owner invalidates outstanding receipts, not the IO.
 */
export class LatestRequest {
	private generation = 0;
	begin(): number {
		return ++this.generation;
	}
	isCurrent(token: number): boolean {
		return token === this.generation;
	}
}
