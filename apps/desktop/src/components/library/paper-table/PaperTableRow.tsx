// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { KeyboardRowAction } from "@/components/ui/keyboard-row-action";
import { activateClickOnKey, activateRowOnKey } from "@/lib/accessibility";
import { COLUMN_DEF_MAP } from "@/lib/columnConfig";
import type { PaperResponse } from "@/lib/commands";
import { cn } from "@/lib/utils";
import { ChevronDown, ChevronRight } from "lucide-react";
import { CellRenderer } from "./Cells";

interface PaperTableRowProps {
	paper: PaperResponse;
	selected: boolean;
	checked: boolean;
	expanded: boolean;
	visibleColumns: { id: string; visible: boolean; width: number }[];
	onToggleExpand: () => void;
	onClick: (e: React.MouseEvent) => void;
	onDoubleClick: () => void;
}

export function PaperTableRow({
	paper,
	selected,
	checked,
	expanded,
	visibleColumns,
	onToggleExpand,
	onClick,
	onDoubleClick,
}: PaperTableRowProps) {
	const hasAttachments = paper.attachments.length > 0;

	return (
		<div
			onKeyDown={(e) => activateRowOnKey(e, onDoubleClick)}
			data-paper-id={paper.id}
			className={cn(
				"flex items-center border-b border-border/50 text-sm cursor-pointer hover:bg-accent/50 transition-colors select-none",
				selected && "bg-accent",
				checked && "bg-primary/10",
			)}
			onClick={onClick}
			onDoubleClick={onDoubleClick}
		>
			<KeyboardRowAction label={paper.title} onActivate={onDoubleClick} />
			{/* Expand/collapse arrow */}
			<div
				tabIndex={hasAttachments ? 0 : undefined}
				onKeyDown={hasAttachments ? activateClickOnKey : undefined}
				className="w-6 shrink-0 flex items-center justify-center"
				onClick={(e) => {
					if (hasAttachments) {
						e.stopPropagation();
						onToggleExpand();
					}
				}}
			>
				{hasAttachments ? (
					expanded ? (
						<ChevronDown className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground" />
					) : (
						<ChevronRight className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground" />
					)
				) : null}
			</div>

			{/* Data cells */}
			{visibleColumns.map((col) => {
				const def = COLUMN_DEF_MAP[col.id];
				if (!def) return null;
				const isFlex = col.width === -1;

				return (
					<div
						key={col.id}
						className={cn(
							"px-3 py-2 min-w-0 overflow-hidden",
							!isFlex && "shrink-0",
						)}
						style={
							isFlex
								? {
										flex: "1 1 0%",
										minWidth: `${def.minWidth}px`,
									}
								: { width: `${col.width}px` }
						}
					>
						<CellRenderer columnId={col.id} paper={paper} />
					</div>
				);
			})}
		</div>
	);
}
