// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import type { KeyboardEvent } from "react";

/** For the composite rows/cards that already have mouse activation and nested
 * interactive controls. Never redirect a child's own keyboard event. */
export function activateClickOnKey(event: KeyboardEvent<HTMLElement>) {
	if (
		event.target !== event.currentTarget ||
		!["Enter", " "].includes(event.key)
	)
		return;
	event.preventDefault();
	event.currentTarget.click();
}
/** Stable callback ref for an explicitly opened inline editing field. */
export function focusMountedField(element: HTMLElement | null) {
	element?.focus();
}

export function activateRowOnKey(
	event: KeyboardEvent<HTMLElement>,
	open: () => void,
) {
	if (event.target !== event.currentTarget) return;
	if (event.key === "Enter") {
		event.preventDefault();
		open();
	} else {
		activateClickOnKey(event);
	}
}
