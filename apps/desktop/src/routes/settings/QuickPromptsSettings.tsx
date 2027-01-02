// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
	PRESET_COLORS,
	type PromptIndicator,
	type QuickPrompt,
	useQuickPromptStore,
} from "@/stores/quickPromptStore";
import {
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	ChevronDown,
	ChevronRight,
	GripVertical,
	Plus,
	RotateCcw,
	Trash2,
} from "lucide-react";
import { useId } from "react";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

export function QuickPromptsSettings() {
	const { t } = useTranslation();
	const {
		prompts,
		addPrompt,
		updatePrompt,
		removePrompt,
		reorderPrompts,
		resetToDefaults,
	} = useQuickPromptStore();
	const [expandedId, setExpandedId] = useState<string | null>(null);

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);

	const handleDragEnd = useCallback(
		(event: DragEndEvent) => {
			const { active, over } = event;
			if (over && active.id !== over.id) {
				const ids = prompts.map((p) => p.id);
				const oldIndex = ids.indexOf(active.id as string);
				const newIndex = ids.indexOf(over.id as string);
				const newIds = [...ids];
				newIds.splice(oldIndex, 1);
				newIds.splice(newIndex, 0, active.id as string);
				reorderPrompts(newIds);
			}
		},
		[prompts, reorderPrompts],
	);

	const handleAdd = useCallback(() => {
		const id = `qp-${Date.now()}`;
		const newPrompt: QuickPrompt = {
			id,
			label: "New Prompt",
			content: "",
			indicator: { type: "emoji", value: "✨" },
		};
		addPrompt(newPrompt);
		setExpandedId(id);
	}, [addPrompt]);

	return (
		<div className="space-y-4">
			<div>
				<p className="text-sm font-semibold">{t("settings.quickPrompts")}</p>
				<p className="text-[11px] text-muted-foreground mt-0.5">
					{t("settings.quickPromptsDesc")}
				</p>
			</div>

			<DndContext
				sensors={sensors}
				collisionDetection={closestCenter}
				onDragEnd={handleDragEnd}
			>
				<SortableContext
					items={prompts.map((p) => p.id)}
					strategy={verticalListSortingStrategy}
				>
					<div className="space-y-1">
						{prompts.map((prompt) => (
							<SortablePromptItem
								key={prompt.id}
								prompt={prompt}
								expanded={expandedId === prompt.id}
								onToggleExpand={() =>
									setExpandedId(expandedId === prompt.id ? null : prompt.id)
								}
								onUpdate={(patch) => updatePrompt(prompt.id, patch)}
								onRemove={() => removePrompt(prompt.id)}
							/>
						))}
					</div>
				</SortableContext>
			</DndContext>

			<div className="flex items-center gap-2">
				<Button
					variant="outline"
					size="sm"
					className="text-xs h-7"
					onClick={handleAdd}
				>
					<Plus className="mr-1 h-3 w-3" />
					{t("settings.quickPromptAdd")}
				</Button>
				<Button
					variant="ghost"
					size="sm"
					className="text-xs h-7"
					onClick={resetToDefaults}
				>
					<RotateCcw className="mr-1 h-3 w-3" />
					{t("settings.resetToDefaults")}
				</Button>
			</div>
		</div>
	);
}

export function PromptIndicatorBadge({
	indicator,
}: { indicator: PromptIndicator }) {
	if (indicator.type === "emoji") {
		return <span className="text-sm leading-none">{indicator.value}</span>;
	}
	return (
		<span
			className="inline-flex items-center justify-center h-5 w-5 rounded text-[11px] font-bold text-white leading-none"
			style={{ backgroundColor: indicator.color }}
		>
			{indicator.value}
		</span>
	);
}

export function SortablePromptItem({
	prompt,
	expanded,
	onToggleExpand,
	onUpdate,
	onRemove,
}: {
	prompt: QuickPrompt;
	expanded: boolean;
	onToggleExpand: () => void;
	onUpdate: (patch: Partial<Omit<QuickPrompt, "id">>) => void;
	onRemove: () => void;
}) {
	const labelBase = useId();

	const { t } = useTranslation();
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: prompt.id });

	const style = {
		transform: CSS.Transform.toString(transform),
		transition,
		opacity: isDragging ? 0.5 : 1,
	};

	return (
		<div
			ref={setNodeRef}
			style={style}
			className="rounded-md border bg-card/50"
		>
			{/* Header row */}
			<div className="flex items-center gap-2 px-3 py-2">
				<button
					type="button"
					className="cursor-grab text-muted-foreground hover:text-foreground touch-none"
					{...attributes}
					{...listeners}
				>
					<GripVertical className="h-4 w-4" />
				</button>
				<PromptIndicatorBadge indicator={prompt.indicator} />
				<button
					type="button"
					className="flex-1 text-left text-sm truncate"
					onClick={onToggleExpand}
				>
					{prompt.label}
				</button>
				<button
					type="button"
					className="text-muted-foreground hover:text-foreground"
					onClick={onToggleExpand}
				>
					{expanded ? (
						<ChevronDown className="h-3.5 w-3.5" />
					) : (
						<ChevronRight className="h-3.5 w-3.5" />
					)}
				</button>
				<button
					type="button"
					className="text-muted-foreground hover:text-destructive"
					onClick={onRemove}
				>
					<Trash2 className="h-3.5 w-3.5" />
				</button>
			</div>

			{/* Expanded editor */}
			{expanded && (
				<div className="border-t px-3 py-3 space-y-3">
					{/* Indicator type */}
					<div className="space-y-1.5">
						<p className="text-xs font-medium">
							{t("settings.quickPromptIndicatorType")}
						</p>
						<div className="flex items-center gap-2">
							<button
								type="button"
								className={cn(
									"rounded-md border px-2.5 py-1 text-xs",
									prompt.indicator.type === "emoji"
										? "border-primary bg-primary/10 text-primary"
										: "text-muted-foreground hover:bg-accent",
								)}
								onClick={() =>
									onUpdate({
										indicator: {
											type: "emoji",
											value:
												prompt.indicator.type === "emoji"
													? prompt.indicator.value
													: "✨",
										},
									})
								}
							>
								{t("settings.quickPromptEmoji")}
							</button>
							<button
								type="button"
								className={cn(
									"rounded-md border px-2.5 py-1 text-xs",
									prompt.indicator.type === "letter"
										? "border-primary bg-primary/10 text-primary"
										: "text-muted-foreground hover:bg-accent",
								)}
								onClick={() =>
									onUpdate({
										indicator: {
											type: "letter",
											value:
												prompt.indicator.type === "letter"
													? prompt.indicator.value
													: prompt.label.charAt(0).toUpperCase(),
											color:
												prompt.indicator.type === "letter"
													? prompt.indicator.color
													: PRESET_COLORS[4].value,
										},
									})
								}
							>
								{t("settings.quickPromptLetter")}
							</button>
						</div>

						{prompt.indicator.type === "emoji" ? (
							<div>
								<input
									type="text"
									value={prompt.indicator.value}
									onChange={(e) =>
										onUpdate({
											indicator: { type: "emoji", value: e.target.value },
										})
									}
									className="h-8 w-16 rounded-md border bg-transparent px-2 text-center text-lg"
									maxLength={2}
								/>
							</div>
						) : (
							<div className="flex items-center gap-3">
								<input
									type="text"
									value={prompt.indicator.value}
									onChange={(e) => {
										if (prompt.indicator.type !== "letter") return;
										onUpdate({
											indicator: {
												type: "letter",
												value: e.target.value.slice(0, 1).toUpperCase(),
												color: prompt.indicator.color,
											},
										});
									}}
									className="h-8 w-10 rounded-md border bg-transparent px-2 text-center text-sm font-bold"
									maxLength={1}
								/>
								<div className="flex items-center gap-1">
									{PRESET_COLORS.map((c) => (
										<button
											key={c.name}
											type="button"
											className={cn(
												"h-5 w-5 rounded-full border-2 transition-transform",
												prompt.indicator.type === "letter" &&
													prompt.indicator.color === c.value
													? "border-foreground scale-110"
													: "border-transparent hover:scale-110",
											)}
											style={{ backgroundColor: c.value }}
											onClick={() => {
												if (prompt.indicator.type !== "letter") return;
												onUpdate({
													indicator: {
														type: "letter",
														value: prompt.indicator.value,
														color: c.value,
													},
												});
											}}
										/>
									))}
								</div>
							</div>
						)}
					</div>

					{/* Label */}
					<div>
						<label htmlFor={`${labelBase}-1`} className="text-xs font-medium">
							{t("settings.quickPromptLabel")}
						</label>
						<input
							id={`${labelBase}-1`}
							type="text"
							value={prompt.label}
							onChange={(e) => onUpdate({ label: e.target.value })}
							className="mt-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm"
						/>
					</div>

					{/* Content */}
					<div>
						<label htmlFor={`${labelBase}-2`} className="text-xs font-medium">
							{t("settings.quickPromptContent")}
						</label>
						<textarea
							id={`${labelBase}-2`}
							value={prompt.content}
							onChange={(e) => onUpdate({ content: e.target.value })}
							rows={3}
							className="mt-1 w-full rounded-md border bg-transparent px-2 py-1.5 text-xs font-mono resize-y"
						/>
					</div>
				</div>
			)}
		</div>
	);
}
