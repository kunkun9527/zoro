// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

export class RevisionFence {
	current = 0;
	saved = 0;
	private read = 0;

	edit() {
		return ++this.current;
	}
	startRead() {
		return {
			revision: this.current,
			read: ++this.read,
			clean: this.saved === this.current,
		};
	}
	canApply(token: { revision: number; read: number; clean: boolean }) {
		return (
			token.clean &&
			token.read === this.read &&
			token.revision === this.current &&
			this.saved === this.current
		);
	}
	ack(revision: number) {
		this.saved = Math.max(this.saved, revision);
		return revision === this.current;
	}
	isCurrent(revision: number) {
		return revision === this.current;
	}
}

export function isReaderMessage(
	event: Pick<MessageEvent, "source" | "origin" | "data">,
	frame: Window | null | undefined,
	origin: string,
	session: string,
): boolean {
	return (
		frame != null &&
		event.source === frame &&
		event.origin === origin &&
		typeof event.data?.type === "string" &&
		event.data.zoroSession === session
	);
}
