// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/desktop-controls";
import { VirtualRows } from "@/components/ui/virtual-rows";
import { focusMountedField } from "@/lib/accessibility";
import * as commands from "@/lib/commands";
import type { AiConfigResponse, GlossaryTermResponse } from "@/lib/commands";
import { logger } from "@/lib/logger";
import { cn, confirmAction } from "@/lib/utils";
import {
	ArrowUp,
	Book,
	CheckCircle,
	ChevronDown,
	ChevronRight,
	Pencil,
	Plus,
	RefreshCw,
	Search,
	Trash2,
} from "lucide-react";
import { useId } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export function GlossarySection({
	aiConfig,
	glossaryEnabled,
	setGlossaryEnabled,
	glossaryThreshold,
	setGlossaryThreshold,
	onSaveGlossaryConfig,
}: {
	aiConfig: AiConfigResponse | null;
	glossaryEnabled: boolean;
	setGlossaryEnabled: (v: boolean) => void;
	glossaryThreshold: number;
	setGlossaryThreshold: (v: number) => void;
	onSaveGlossaryConfig: () => void;
}) {
	const labelBase = useId();

	const { t } = useTranslation();
	const [terms, setTerms] = useState<GlossaryTermResponse[]>([]);
	const [loading, setLoading] = useState(false);
	const [showCandidates, setShowCandidates] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [addSource, setAddSource] = useState("");
	const [addTranslated, setAddTranslated] = useState("");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editValue, setEditValue] = useState("");

	const loadTerms = useCallback(async () => {
		setLoading(true);
		try {
			const data = await commands.getGlossary();
			setTerms(data);
		} catch (e) {
			logger.error("settings", "Failed to load glossary", e);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (aiConfig?.nativeLang) {
			loadTerms();
		}
	}, [aiConfig?.nativeLang, loadTerms]);

	const activeTerms = useMemo(
		() =>
			terms.filter(
				(term) =>
					term.occurrenceCount >= glossaryThreshold || term.source === "manual",
			),
		[terms, glossaryThreshold],
	);
	const candidateTerms = useMemo(
		() =>
			terms.filter(
				(term) =>
					term.occurrenceCount < glossaryThreshold && term.source !== "manual",
			),
		[terms, glossaryThreshold],
	);
	const filterBySearch = useCallback(
		(list: GlossaryTermResponse[]) => {
			const q = searchQuery.toLowerCase();
			return !q.trim()
				? list
				: list.filter(
						(term) =>
							term.sourceTerm.toLowerCase().includes(q) ||
							term.translatedTerm.toLowerCase().includes(q),
					);
		},
		[searchQuery],
	);
	const filteredActive = useMemo(
		() => filterBySearch(activeTerms),
		[filterBySearch, activeTerms],
	);
	const filteredCandidates = useMemo(
		() => filterBySearch(candidateTerms),
		[filterBySearch, candidateTerms],
	);
	const activeViewport = useRef<HTMLDivElement>(null);
	const candidateViewport = useRef<HTMLDivElement>(null);
	const activeKey = useCallback(
		(i: number) => filteredActive[i].id,
		[filteredActive],
	);
	const candidateKey = useCallback(
		(i: number) => filteredCandidates[i].id,
		[filteredCandidates],
	);

	const handleAdd = async () => {
		if (!addSource.trim() || !addTranslated.trim()) return;
		try {
			await commands.addGlossaryTerm({
				sourceTerm: addSource.trim(),
				translatedTerm: addTranslated.trim(),
			});
			setAddSource("");
			setAddTranslated("");
			await loadTerms();
		} catch (e) {
			logger.error("settings", "Failed to add term", e);
		}
	};

	const handleDelete = async (id: string) => {
		try {
			await commands.deleteGlossaryTerm(id);
			await loadTerms();
		} catch (e) {
			logger.error("settings", "Failed to delete term", e);
		}
	};

	const handlePromote = async (id: string) => {
		try {
			await commands.promoteGlossaryTerm(id);
			await loadTerms();
		} catch (e) {
			logger.error("settings", "Failed to promote term", e);
		}
	};

	const handleEditSave = async (id: string) => {
		if (!editValue.trim()) return;
		try {
			await commands.updateGlossaryTerm({
				id,
				translatedTerm: editValue.trim(),
			});
			setEditingId(null);
			await loadTerms();
		} catch (e) {
			logger.error("settings", "Failed to update term", e);
		}
	};

	const handleClear = async () => {
		if (!(await confirmAction(t("settings.clearGlossaryConfirm")))) return;
		try {
			await commands.clearGlossary();
			await loadTerms();
		} catch (e) {
			logger.error("settings", "Failed to clear glossary", e);
		}
	};

	const renderTermRow = ({
		term,
		showPromote,
	}: { term: GlossaryTermResponse; showPromote?: boolean }) => (
		<div className="flex items-center gap-2 py-1.5 px-2 rounded hover:bg-muted/50 group text-xs">
			<span className="w-[35%] truncate font-mono" title={term.sourceTerm}>
				{term.sourceTerm}
			</span>
			{editingId === term.id ? (
				<div className="flex-1 flex items-center gap-1">
					<input
						value={editValue}
						onChange={(e) => setEditValue(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") handleEditSave(term.id);
							if (e.key === "Escape") setEditingId(null);
						}}
						className="flex-1 h-6 rounded border bg-transparent px-1.5 text-xs"
						ref={focusMountedField}
					/>
					<Button
						variant="ghost"
						size="sm"
						className="h-6 px-1.5"
						onClick={() => handleEditSave(term.id)}
					>
						<CheckCircle className="h-3 w-3" />
					</Button>
				</div>
			) : (
				<span className="flex-1 truncate" title={term.translatedTerm}>
					{term.translatedTerm}
				</span>
			)}
			<span className="w-10 text-center text-muted-foreground tabular-nums">
				{term.occurrenceCount}
			</span>
			<span className="w-12 text-center">
				{term.source === "manual" ? (
					<Badge variant="secondary" className="text-[10px] px-1 py-0">
						{t("settings.manual")}
					</Badge>
				) : (
					<Badge variant="outline" className="text-[10px] px-1 py-0">
						{t("settings.auto")}
					</Badge>
				)}
			</span>
			<div className="w-20 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 justify-end">
				{showPromote && (
					<Button
						variant="ghost"
						size="sm"
						className="h-6 w-6 p-0"
						title={t("settings.promoteToActive")}
						onClick={() => handlePromote(term.id)}
					>
						<ArrowUp className="h-3 w-3" />
					</Button>
				)}
				<Button
					variant="ghost"
					size="sm"
					className="h-6 w-6 p-0"
					title={t("settings.editTranslation")}
					onClick={() => {
						setEditingId(term.id);
						setEditValue(term.translatedTerm);
					}}
				>
					<Pencil className="h-3 w-3" />
				</Button>
				<Button
					variant="ghost"
					size="sm"
					className="h-6 w-6 p-0 text-destructive"
					title={t("common.delete")}
					onClick={() => handleDelete(term.id)}
				>
					<Trash2 className="h-3 w-3" />
				</Button>
			</div>
		</div>
	);

	return (
		<div className="pt-4 space-y-3">
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-2">
					<Book className="h-4 w-4" />
					<p className="text-sm font-semibold">
						{t("settings.translationGlossary")}
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Button
						variant="ghost"
						size="sm"
						className="text-xs h-7"
						onClick={loadTerms}
						disabled={loading}
					>
						<RefreshCw
							className={cn("mr-1 h-3 w-3", loading && "animate-spin")}
						/>
						{t("common.refresh")}
					</Button>
					{terms.length > 0 && (
						<Button
							variant="ghost"
							size="sm"
							className="text-xs h-7 text-destructive"
							onClick={handleClear}
						>
							<Trash2 className="mr-1 h-3 w-3" />
							{t("settings.clearAll")}
						</Button>
					)}
				</div>
			</div>
			<p className="text-[11px] text-muted-foreground">
				{t("settings.glossaryDesc")}
			</p>

			<div className="flex items-center gap-4">
				<label
					className="flex items-center gap-2 text-sm cursor-pointer"
					htmlFor="zoro-settings-control-1"
				>
					<Switch
						id="zoro-settings-control-1"
						checked={glossaryEnabled}
						onChange={(e) => {
							setGlossaryEnabled(e.target.checked);
							onSaveGlossaryConfig();
						}}
						className="rounded"
					/>
					{t("settings.enableGlossary")}
				</label>
				<div className="flex items-center gap-2">
					<label
						htmlFor={`${labelBase}-1`}
						className="text-xs text-muted-foreground"
					>
						{t("settings.threshold")}:
					</label>
					<input
						id={`${labelBase}-1`}
						type="number"
						min={1}
						max={100}
						value={glossaryThreshold}
						onChange={(e) => {
							const v = Math.max(
								1,
								Math.min(100, Number.parseInt(e.target.value) || 5),
							);
							setGlossaryThreshold(v);
						}}
						onBlur={onSaveGlossaryConfig}
						className="h-7 w-14 rounded-md border bg-transparent px-1.5 text-xs text-center"
					/>
					<span className="text-[11px] text-muted-foreground">
						{t("settings.occurrences")}
					</span>
				</div>
			</div>

			{glossaryEnabled && (
				<>
					{/* Add term form */}
					<div className="flex items-center gap-2">
						<input
							placeholder={t("settings.sourceTerm")}
							value={addSource}
							onChange={(e) => setAddSource(e.target.value)}
							onKeyDown={(e) => e.key === "Enter" && handleAdd()}
							className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
						/>
						<input
							placeholder={t("settings.translation")}
							value={addTranslated}
							onChange={(e) => setAddTranslated(e.target.value)}
							onKeyDown={(e) => e.key === "Enter" && handleAdd()}
							className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
						/>
						<Button
							variant="outline"
							size="sm"
							className="h-7"
							onClick={handleAdd}
							disabled={!addSource.trim() || !addTranslated.trim()}
						>
							<Plus className="mr-1 h-3 w-3" />
							{t("common.add")}
						</Button>
					</div>

					{/* Search */}
					{terms.length > 5 && (
						<div className="relative">
							<Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
							<input
								placeholder={t("settings.searchTerms")}
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								className="h-7 w-full rounded-md border bg-transparent pl-7 pr-2 text-xs"
							/>
						</div>
					)}

					{/* Active terms table */}
					<div className="space-y-1">
						<div className="flex items-center gap-2 px-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">
							<span className="w-[35%]">{t("settings.sourceTerm")}</span>
							<span className="flex-1">{t("settings.translation")}</span>
							<span className="w-10 text-center">{t("settings.count")}</span>
							<span className="w-12 text-center">{t("paper.source")}</span>
							<span className="w-20" />
						</div>

						<p className="text-[11px] font-medium text-muted-foreground px-2 pt-1">
							{t("settings.activeTerms", { count: filteredActive.length })}
						</p>
						{filteredActive.length === 0 && (
							<p className="text-[11px] text-muted-foreground px-2 py-2 italic">
								{t("settings.noActiveTerms")}
							</p>
						)}
						<div className="max-h-[280px] overflow-y-auto" ref={activeViewport}>
							<VirtualRows
								count={filteredActive.length}
								getKey={activeKey}
								estimate={37}
								scrollRef={activeViewport}
								renderRow={(i) => renderTermRow({ term: filteredActive[i] })}
							/>
						</div>
					</div>

					{/* Candidates (collapsed by default) */}
					{candidateTerms.length > 0 && (
						<div className="space-y-1">
							<button
								type="button"
								className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground px-2 py-1 hover:text-foreground cursor-pointer"
								onClick={() => setShowCandidates(!showCandidates)}
							>
								{showCandidates ? (
									<ChevronDown className="h-3 w-3" />
								) : (
									<ChevronRight className="h-3 w-3" />
								)}
								Candidates ({filteredCandidates.length})
								<span className="font-normal ml-1">
									— {t("settings.belowThreshold")}
								</span>
							</button>
							{showCandidates && (
								<div
									className="max-h-[200px] overflow-y-auto"
									ref={candidateViewport}
								>
									<VirtualRows
										count={filteredCandidates.length}
										getKey={candidateKey}
										estimate={37}
										scrollRef={candidateViewport}
										renderRow={(i) =>
											renderTermRow({
												term: filteredCandidates[i],
												showPromote: true,
											})
										}
									/>
								</div>
							)}
						</div>
					)}
				</>
			)}
		</div>
	);
}
