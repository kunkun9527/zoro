// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

/** A native, keyboard-reachable primary action inside a composite row. Its
 * ordinary visual layout is unchanged; the focused action becomes visible.
 * Separate child menus and checkboxes retain their own semantics. */
export function KeyboardRowAction({
	label,
	onActivate,
}: { label: string; onActivate?: () => void }) {
	return (
		<button
			type="button"
			className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:rounded focus:bg-background focus:px-2 focus:py-1 focus:ring-2 focus:ring-primary"
			onClick={
				onActivate
					? (event) => {
							event.stopPropagation();
							onActivate();
						}
					: undefined
			}
		>
			{label}
		</button>
	);
}
