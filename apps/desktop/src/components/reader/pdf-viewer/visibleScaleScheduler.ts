// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

/** PDF.js layout methods require a real scrollport. A mounted display:none
 * tab has no page offsetParent, even when an earlier resize queued work. */
export function hasViewerLayout(
	element:
		| Pick<HTMLElement, "isConnected" | "clientWidth" | "clientHeight">
		| null
		| undefined,
): boolean {
	return (
		!!element?.isConnected &&
		element.clientWidth > 0 &&
		element.clientHeight > 0
	);
}
/** Keep the dependency's existing 500 ms debounce, with a cancellable
 * receipt and a visibility check performed at execution, not scheduling. */
export function scheduleVisibleScale(
	visible: () => boolean,
	scale: () => void,
) {
	let timer: ReturnType<typeof setTimeout> | null = null;
	const cancel = () => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
	};
	const schedule = () => {
		cancel();
		timer = setTimeout(() => {
			timer = null;
			if (visible()) scale();
		}, 500);
	};
	return Object.assign(schedule, { cancel });
}
