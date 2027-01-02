// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

export interface DraftRead {
	readonly read: number;
	readonly savedAtStart: number;
}

/** A clean read may hydrate untouched fields, but not a field edited or
 * in-flight when the read began. Save receipts cannot acknowledge later edits.
 * This also prevents read-after-write hydration from triggering another save. */
export class FieldRevisions {
	private lastEdit = new Map<string, number>();
	private reads = 0;
	private saved = 0;
	revision = 0;
	edit(field: string): number {
		const revision = ++this.revision;
		this.lastEdit.set(field, revision);
		return revision;
	}
	get dirty(): boolean {
		return this.saved !== this.revision;
	}
	beginRead(): DraftRead {
		return { read: ++this.reads, savedAtStart: this.saved };
	}
	latest(token: DraftRead): boolean {
		return token.read === this.reads;
	}
	canHydrate(token: DraftRead, field: string): boolean {
		return (
			this.latest(token) &&
			(this.lastEdit.get(field) ?? 0) <= token.savedAtStart
		);
	}
	ack(revision: number): void {
		if (revision <= this.revision) this.saved = Math.max(this.saved, revision);
	}
}
export function providerDisplayName(provider: string, baseUrl: string): string {
	if (provider === "openai") return "OpenAI";
	if (provider === "deepseek") return "DeepSeek";
	if (provider === "ollama") return "Ollama";
	if (!baseUrl) return "Default";
	try {
		return new URL(baseUrl).hostname || baseUrl;
	} catch {
		return baseUrl;
	}
}
