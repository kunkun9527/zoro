// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { MultiSelectContextMenu } from "@/components/library/MultiSelectContextMenu";
import { PaperContextMenu } from "@/components/library/PaperContextMenu";
import {
	ContextMenu,
	ContextMenuCheckboxItem,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { VirtualRows } from "@/components/ui/virtual-rows";
import { useKeybindings } from "@/hooks/useKeybindings";
import { useVisibleTranslations } from "@/hooks/useVisibleTranslations";
import { activateClickOnKey } from "@/lib/accessibility";
import { COLUMN_DEFS, COLUMN_DEF_MAP } from "@/lib/columnConfig";
import type { PaperResponse } from "@/lib/commands";
import { startPaperDrag } from "@/lib/dragState";
import { cn } from "@/lib/utils";
import { useLibraryStore } from "@/stores/libraryStore";
import { useTabStore } from "@/stores/tabStore";
import { useUiStore } from "@/stores/uiStore";
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import { AttachmentRow } from "./paper-table/AttachmentRow";
import { PaperTableRow } from "./paper-table/PaperTableRow";
import { SortIcon } from "./paper-table/SortIcon";

export function PaperTable() {
	const { t } = useTranslation();
	const papers = useLibraryStore((s) => s.papers);
	const selectedPaper = useLibraryStore((s) => s.selectedPaper);
	const setSelectedPaper = useLibraryStore((s) => s.setSelectedPaper);
	const selectedPaperIds = useLibraryStore((s) => s.selectedPaperIds);
	const toggleSelectPaper = useLibraryStore((s) => s.toggleSelectPaper);
	const selectAllPapers = useLibraryStore((s) => s.selectAllPapers);
	const clearSelection = useLibraryStore((s) => s.clearSelection);
	const selectPaperRange = useLibraryStore((s) => s.selectPaperRange);
	const sortBy = useLibraryStore((s) => s.sortBy);
	const setSortBy = useLibraryStore((s) => s.setSortBy);
	const sortOrder = useLibraryStore((s) => s.sortOrder);
	const setSortOrder = useLibraryStore((s) => s.setSortOrder);
	const openTab = useTabStore((s) => s.openTab);

	const hasSelection = selectedPaperIds.size > 0;

	// Keyboard shortcut: Ctrl/Cmd+A to select all (via keybinding system)
	const tableRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const activeTabId = useTabStore((s) => s.activeTabId);
	const librarySelectHandlers = useMemo(
		() => ({
			"library.selectAll": () => {
				selectAllPapers();
			},
		}),
		[selectAllPapers],
	);
	useKeybindings("library", librarySelectHandlers, {
		enabled: activeTabId === "home",
	});

	// Escape to clear selection (not a configurable shortcut)
	useEffect(() => {
		const handler = (e: KeyboardEvent) => {
			if (e.key === "Escape" && hasSelection) {
				clearSelection();
			}
		};
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [clearSelection, hasSelection]);

	// Row click handler with multi-select support
	const handleRowClick = useCallback(
		(paper: PaperResponse, e: React.MouseEvent) => {
			if (e.shiftKey) {
				e.preventDefault();
				selectPaperRange(paper.id);
			} else if (e.metaKey || e.ctrlKey) {
				e.preventDefault();
				toggleSelectPaper(paper.id);
			} else {
				if (hasSelection) {
					clearSelection();
				}
				setSelectedPaper(paper);
			}
			tableRef.current?.focus();
		},
		[
			setSelectedPaper,
			toggleSelectPaper,
			selectPaperRange,
			clearSelection,
			hasSelection,
		],
	);
	const translateWindow = useVisibleTranslations("paper", ["title"]);
	const onWindowChange = useCallback(
		(indices: number[]) =>
			translateWindow(
				indices.flatMap((i) => {
					const p = papers[i];
					return p && p.entry_type !== "note" ? [p.id] : [];
				}),
			),
		[papers, translateWindow],
	);
	const getPaperKey = useCallback(
		(index: number) => papers[index].id,
		[papers],
	);
	const selectedIds = useMemo(
		() => Array.from(selectedPaperIds),
		[selectedPaperIds],
	);

	// Column state from uiStore
	const columns = useUiStore((s) => s.columns);
	const toggleColumnVisibility = useUiStore((s) => s.toggleColumnVisibility);
	const reorderColumns = useUiStore((s) => s.reorderColumns);
	const resizeColumn = useUiStore((s) => s.resizeColumn);
	const resetColumns = useUiStore((s) => s.resetColumns);

	// Visible columns (filtered + ordered)
	const visibleColumns = useMemo(
		() => columns.filter((col) => col.visible),
		[columns],
	);

	// Expand/collapse state
	const [expandedPapers, setExpandedPapers] = useState<Set<string>>(new Set());
	const paperIdsKey = useMemo(
		() => papers.map((p) => p.id).join(","),
		[papers],
	);
	useEffect(() => {
		// Expansion belongs to this ordered result set.
		void paperIdsKey;
		setExpandedPapers(new Set());
	}, [paperIdsKey]);

	const toggleExpand = useCallback((paperId: string) => {
		setExpandedPapers((prev) => {
			const next = new Set(prev);
			if (next.has(paperId)) {
				next.delete(paperId);
			} else {
				next.add(paperId);
			}
			return next;
		});
	}, []);

	// Sorting
	const toggleSort = (field: string) => {
		if (sortBy === field) {
			setSortOrder(sortOrder === "asc" ? "desc" : "asc");
		} else {
			setSortBy(field);
			setSortOrder("desc");
		}
	};

	// --- Column drag reorder state ---
	const [dragColumnId, setDragColumnId] = useState<string | null>(null);
	const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
	const dragOverIndexRef = useRef<number | null>(null);
	const dragStartX = useRef(0);
	const dragStarted = useRef(false);

	// Keep ref in sync with state
	useEffect(() => {
		dragOverIndexRef.current = dragOverIndex;
	}, [dragOverIndex]);

	// Keep refs for columns/visibleColumns to avoid stale closures
	const columnsRef = useRef(columns);
	const visibleColumnsRef = useRef(visibleColumns);
	useEffect(() => {
		columnsRef.current = columns;
	}, [columns]);
	useEffect(() => {
		visibleColumnsRef.current = visibleColumns;
	}, [visibleColumns]);

	const handleColumnDragStart = useCallback(
		(e: ReactPointerEvent, columnId: string) => {
			// Only left button
			if (e.button !== 0) return;
			// Don't start drag on resize handle
			if ((e.target as HTMLElement).dataset.resizeHandle) return;

			dragStartX.current = e.clientX;
			dragStarted.current = false;

			const onMove = (me: globalThis.PointerEvent) => {
				const dx = Math.abs(me.clientX - dragStartX.current);
				if (!dragStarted.current && dx > 5) {
					dragStarted.current = true;
					setDragColumnId(columnId);
				}
				if (dragStarted.current) {
					// Find which header cell we're over
					const headerCells = document.querySelectorAll("[data-column-header]");
					for (let i = 0; i < headerCells.length; i++) {
						const rect = headerCells[i].getBoundingClientRect();
						if (me.clientX >= rect.left && me.clientX <= rect.right) {
							dragOverIndexRef.current = i;
							setDragOverIndex(i);
							break;
						}
					}
				}
			};

			const onUp = () => {
				document.removeEventListener("pointermove", onMove);
				document.removeEventListener("pointerup", onUp);

				const overIdx = dragOverIndexRef.current;
				const cols = columnsRef.current;
				const visCols = visibleColumnsRef.current;

				if (dragStarted.current && overIdx !== null) {
					const fromFullIndex = cols.findIndex((c) => c.id === columnId);
					const targetVisibleCol = visCols[overIdx];
					if (targetVisibleCol) {
						const toFullIndex = cols.findIndex(
							(c) => c.id === targetVisibleCol.id,
						);
						if (
							fromFullIndex !== -1 &&
							toFullIndex !== -1 &&
							fromFullIndex !== toFullIndex
						) {
							reorderColumns(fromFullIndex, toFullIndex);
						}
					}
				}

				setDragColumnId(null);
				setDragOverIndex(null);
				dragOverIndexRef.current = null;
				dragStarted.current = false;
			};

			document.addEventListener("pointermove", onMove);
			document.addEventListener("pointerup", onUp);
		},
		[reorderColumns],
	);

	// --- Column resize state ---
	const [resizingColumnId, setResizingColumnId] = useState<string | null>(null);
	const resizeStartX = useRef(0);
	const resizeStartWidth = useRef(0);

	const handleResizeStart = useCallback(
		(e: ReactPointerEvent, columnId: string, currentWidth: number) => {
			e.preventDefault();
			e.stopPropagation();
			setResizingColumnId(columnId);
			resizeStartX.current = e.clientX;
			resizeStartWidth.current = currentWidth;

			const onMove = (me: globalThis.PointerEvent) => {
				const dx = me.clientX - resizeStartX.current;
				const newWidth = resizeStartWidth.current + dx;
				resizeColumn(columnId, newWidth);
			};

			const onUp = () => {
				document.removeEventListener("pointermove", onMove);
				document.removeEventListener("pointerup", onUp);
				setResizingColumnId(null);
			};

			document.addEventListener("pointermove", onMove);
			document.addEventListener("pointerup", onUp);
		},
		[resizeColumn],
	);

	// Compute total fixed width for attachment sub-row spacer
	const totalFixedWidth = useMemo(() => {
		let total = 0;
		for (const col of visibleColumns) {
			if (col.id !== "title" && col.width > 0) {
				total += col.width;
			}
		}
		return total;
	}, [visibleColumns]);

	return (
		<div ref={tableRef} className="flex h-full flex-col" tabIndex={-1}>
			<ScrollArea className="flex-1" viewportRef={viewportRef}>
				<div className="w-max min-w-full">
					{/* Column header with right-click context menu */}
					<ContextMenu>
						<ContextMenuTrigger asChild>
							<div
								className="flex items-center border-b bg-muted text-xs font-medium text-muted-foreground select-none sticky top-0 z-10"
								style={{
									cursor: resizingColumnId ? "col-resize" : undefined,
								}}
							>
								{/* Expand arrow placeholder */}
								<div className="w-6 shrink-0" />

								{visibleColumns.map((col, visIdx) => {
									const def = COLUMN_DEF_MAP[col.id];
									if (!def) return null;
									const isFlex = col.width === -1;
									const isSortable = !!def.sortField;
									const isDragTarget =
										dragColumnId !== null &&
										dragColumnId !== col.id &&
										dragOverIndex === visIdx;

									return (
										<div
											tabIndex={isSortable ? 0 : undefined}
											onKeyDown={isSortable ? activateClickOnKey : undefined}
											key={col.id}
											data-column-header={col.id}
											className={cn(
												"relative px-3 py-2 flex items-center overflow-hidden",
												!isFlex && "shrink-0",
												isFlex && "min-w-0",
												isSortable && "cursor-pointer hover:text-foreground",
												dragColumnId === col.id && "opacity-40",
												isDragTarget && "border-l-2 border-primary",
											)}
											style={
												isFlex
													? {
															flex: "1 1 0%",
															minWidth: `${def.minWidth}px`,
														}
													: {
															width: `${col.width}px`,
														}
											}
											onClick={() => {
												if (
													isSortable &&
													def.sortField &&
													!dragStarted.current
												) {
													toggleSort(def.sortField);
												}
											}}
											onPointerDown={(e) => handleColumnDragStart(e, col.id)}
										>
											<span className="truncate">{t(def.label)}</span>
											{isSortable && def.sortField && (
												<SortIcon
													field={def.sortField}
													sortBy={sortBy}
													sortOrder={sortOrder}
												/>
											)}

											{/* Resize handle */}
											<div
												data-resize-handle="true"
												className="absolute right-0 top-0 bottom-0 w-[4px] cursor-col-resize hover:bg-primary/30 z-20"
												onPointerDown={(e) => {
													const actualWidth = isFlex
														? (
																e.currentTarget.parentElement as HTMLElement
															).getBoundingClientRect().width
														: col.width;
													handleResizeStart(e, col.id, actualWidth);
												}}
											/>
										</div>
									);
								})}
							</div>
						</ContextMenuTrigger>

						{/* Right-click menu for column visibility */}
						<ContextMenuContent className="w-48 max-h-[70vh] overflow-y-auto">
							{COLUMN_DEFS.map((def) => {
								const colState = columns.find((c) => c.id === def.id);
								return (
									<ContextMenuCheckboxItem
										key={def.id}
										checked={colState?.visible ?? false}
										disabled={def.pinned}
										onCheckedChange={() => toggleColumnVisibility(def.id)}
										onSelect={(e) => e.preventDefault()}
									>
										{t(def.label)}
									</ContextMenuCheckboxItem>
								);
							})}
							<ContextMenuSeparator />
							<ContextMenuItem onSelect={() => resetColumns()}>
								{t("library.resetColumns")}
							</ContextMenuItem>
						</ContextMenuContent>
					</ContextMenu>

					{/* Table body */}
					<VirtualRows
						count={papers.length}
						getKey={getPaperKey}
						scrollRef={viewportRef}
						estimate={43}
						onWindowChange={onWindowChange}
						renderRow={(index) => {
							const paper = papers[index];
							const isExpanded = expandedPapers.has(paper.id);
							const isChecked = selectedPaperIds.has(paper.id);

							const rowContent = (
								<PaperTableRow
									paper={paper}
									selected={selectedPaper?.id === paper.id}
									checked={isChecked}
									expanded={isExpanded}
									visibleColumns={visibleColumns}
									onToggleExpand={() => toggleExpand(paper.id)}
									onClick={(e) => handleRowClick(paper, e)}
									onDoubleClick={() => {
										if (paper.entry_type === "note") {
											openTab({
												type: "note",
												paperId: paper.id,
												title: paper.title,
											});
										} else {
											openTab({
												type: "reader",
												paperId: paper.id,
												readerMode: paper.has_pdf ? "pdf" : "html",
												title: paper.title,
											});
										}
									}}
								/>
							);

							// Wrap with multi-select or single context menu
							// When multi-select is active, right-clicking any row (even unselected)
							// should show the multi-select menu and auto-include that row.
							const multiSelectIds = hasSelection
								? isChecked
									? selectedIds
									: [...selectedIds, paper.id]
								: null;

							const wrappedRow = multiSelectIds ? (
								<MultiSelectContextMenu paperIds={multiSelectIds}>
									{rowContent}
								</MultiSelectContextMenu>
							) : (
								<PaperContextMenu paper={paper}>{rowContent}</PaperContextMenu>
							);

							return (
								<div
									key={paper.id}
									onMouseDown={(e) => startPaperDrag(e, paper.id, paper.title)}
								>
									{wrappedRow}
									{/* Attachment sub-rows */}
									{isExpanded &&
										paper.attachments.map((att) => (
											<AttachmentRow
												key={att.id}
												attachment={att}
												paperId={paper.id}
												totalFixedWidth={totalFixedWidth}
												onDoubleClick={() => {
													if (
														(att.file_type === "pdf" ||
															att.file_type === "html") &&
														att.is_local
													) {
														openTab({
															type: "reader",
															paperId: paper.id,
															readerMode: att.file_type,
															pdfFilename:
																att.file_type === "pdf"
																	? att.filename
																	: undefined,
															title: `${att.filename} - ${paper.title}`,
														});
													}
												}}
											/>
										))}
								</div>
							);
						}}
					/>
				</div>
			</ScrollArea>
		</div>
	);
}
