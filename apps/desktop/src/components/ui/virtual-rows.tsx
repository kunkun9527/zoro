// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { Range } from "@tanstack/react-virtual";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

export const ROW_OVERSCAN = 4;

export interface VirtualRowsProps {
	count: number;
	getKey: (index: number) => string | number;
	renderRow: (index: number) => ReactNode;
	scrollRef: RefObject<HTMLDivElement | null>;
	estimate: number;
	gap?: number;
	className?: string;
	onWindowChange?: (indices: number[]) => void;
}

/** One measured range for tables, responsive grid rows, and editable lists.
 * Keep React state/keys on the real data item, not a recycled viewport slot.
 * Actual DOM heights compensate for expanding attachments and late media. */
export function VirtualRows({
	count,
	getKey,
	renderRow,
	scrollRef,
	estimate,
	gap = 0,
	className,
	onWindowChange,
}: VirtualRowsProps) {
	const listRef = useRef<HTMLDivElement>(null);
	const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(
		null,
	);
	const [margin, setMargin] = useState(0);
	const [focused, setFocused] = useState<number | null>(null);
	useEffect(() => {
		const viewport = scrollRef.current;
		setScrollElement(viewport);
		const list = listRef.current;
		if (!viewport || !list) return;
		const update = () => {
			const next =
				list.getBoundingClientRect().top -
				viewport.getBoundingClientRect().top +
				viewport.scrollTop;
			setMargin((previous) =>
				Math.abs(previous - next) < 0.5 ? previous : next,
			);
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(viewport);
		for (
			let node: HTMLElement | null = list;
			node && node !== viewport;
			node = node.parentElement
		) {
			observer.observe(node);
			for (
				let sibling = node.previousElementSibling;
				sibling;
				sibling = sibling.previousElementSibling
			)
				observer.observe(sibling);
		}
		return () => observer.disconnect();
	}, [scrollRef]);

	const rangeExtractor = useCallback(
		(range: Range) => {
			const rows = defaultRangeExtractor(range);
			// Editing or keyboard-focused controls stay mounted while scrolling.
			if (
				focused !== null &&
				focused >= 0 &&
				focused < range.count &&
				!rows.includes(focused)
			) {
				rows.push(focused);
				rows.sort((a, b) => a - b);
			}
			return rows;
		},
		[focused],
	);
	const virtualizer = useVirtualizer({
		count,
		getScrollElement: () => scrollElement,
		getItemKey: getKey,
		estimateSize: () => estimate,
		overscan: ROW_OVERSCAN,
		scrollMargin: margin,
		gap,
		rangeExtractor,
	});
	const rows = virtualizer.getVirtualItems();
	const windowKey = rows.map((row) => row.index).join(",");
	useEffect(() => {
		if (onWindowChange)
			onWindowChange(windowKey ? windowKey.split(",").map(Number) : []);
	}, [windowKey, onWindowChange]);

	return (
		<div
			ref={listRef}
			className={className}
			style={{
				position: "relative",
				height: virtualizer.getTotalSize(),
				width: "100%",
			}}
		>
			{rows.map((row) => (
				<div
					key={row.key}
					data-index={row.index}
					data-virtual-row=""
					ref={virtualizer.measureElement}
					style={{
						position: "absolute",
						top: 0,
						left: 0,
						width: "100%",
						transform: `translateY(${row.start - margin}px)`,
					}}
					onFocusCapture={() => setFocused(row.index)}
					onBlurCapture={(event) => {
						if (!event.currentTarget.contains(event.relatedTarget))
							setFocused((current) => (current === row.index ? null : current));
					}}
				>
					{renderRow(row.index)}
				</div>
			))}
		</div>
	);
}

/** Same adaptive column rule as the previous CSS auto-fill grid. Observe only
 * the viewport, not each card, and window groups of rows (not full columns). */
export function useGridColumns(
	scrollRef: RefObject<HTMLDivElement | null>,
	minimum: number,
	gap: number,
	padding = 0,
) {
	const [columns, setColumns] = useState(1);
	useEffect(() => {
		const viewport = scrollRef.current;
		if (!viewport) return;
		const update = () =>
			setColumns(
				Math.max(
					1,
					Math.floor(
						(viewport.clientWidth - padding * 2 + gap) / (minimum + gap),
					),
				),
			);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(viewport);
		return () => observer.disconnect();
	}, [scrollRef, minimum, gap, padding]);
	return columns;
}

export function VirtualGrid<T>({
	items,
	getKey,
	renderItem,
	scrollRef,
	minimum,
	gap,
	estimate,
	padding = 16,
	onWindowChange,
}: {
	items: readonly T[];
	getKey: (item: T) => string | number;
	renderItem: (item: T) => ReactNode;
	scrollRef: RefObject<HTMLDivElement | null>;
	minimum: number;
	gap: number;
	estimate: number;
	padding?: number;
	onWindowChange?: (indices: number[]) => void;
}) {
	const columns = useGridColumns(scrollRef, minimum, gap, padding);
	const key = useCallback(
		(row: number) => getKey(items[row * columns]),
		[getKey, items, columns],
	);
	const reportWindow = useCallback(
		(rows: number[]) => {
			if (!onWindowChange) return;
			const indices = rows.flatMap((row) =>
				Array.from(
					{ length: Math.min(columns, items.length - row * columns) },
					(_, column) => row * columns + column,
				),
			);
			onWindowChange(indices);
		},
		[onWindowChange, columns, items.length],
	);
	return (
		<div style={{ padding }}>
			<VirtualRows
				count={Math.ceil(items.length / columns)}
				getKey={key}
				scrollRef={scrollRef}
				estimate={estimate}
				gap={gap}
				onWindowChange={reportWindow}
				renderRow={(row) => (
					<div
						style={{
							display: "grid",
							gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
							gap,
						}}
					>
						{items.slice(row * columns, (row + 1) * columns).map((item) => (
							<div key={getKey(item)} className="min-w-0">
								{renderItem(item)}
							</div>
						))}
					</div>
				)}
			/>
		</div>
	);
}
