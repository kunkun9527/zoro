import { Button } from "@/components/ui/button";
import * as commands from "@/lib/commands";
import type { RegionKind, ResearchData, ResolvedAnchor } from "@/lib/research";
import { useResearchStore } from "@/stores/researchStore";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
export function ResearchSelection({
	paperId,
	text,
	makeAnchor,
	onClose,
	html = false,
}: {
	paperId: string;
	text: string;
	makeAnchor?: (kind: RegionKind) => Promise<ResolvedAnchor>;
	onClose: () => void;
	html?: boolean;
}) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const [data, setData] = useState<ResearchData | null>(null);
	const [source, setSource] = useState(text);
	const [target, setTarget] = useState("");
	const [scope, setScope] = useState(`paper:${paperId}`);
	const [status, setStatus] = useState("");
	const [busy, setBusy] = useState(false);
	const [refined, setRefined] = useState("");
	useEffect(() => {
		if (!expanded) return;
		let disposed = false;
		void commands
			.researchGet(paperId, `paper:${paperId}`)
			.then((d) => {
				if (!disposed) setData(d);
			})
			.catch((e) => {
				if (!disposed) setStatus(String(e));
			});
		return () => {
			disposed = true;
		};
	}, [expanded, paperId]);
	const run = async (fn: () => Promise<void>) => {
		setBusy(true);
		setStatus("");
		try {
			await fn();
		} catch (error) {
			setStatus(String(error));
		} finally {
			setBusy(false);
		}
	};
	const saveAnchor = (kind: RegionKind) =>
		void run(async () => {
			if (!makeAnchor) return;
			const resolved = await makeAnchor(kind);
			await commands.evidenceSave(
				resolved.anchor,
				kind !== "excerpt",
				kind === "excerpt" ? text || resolved.anchor.label : null,
			);
			const store = useResearchStore.getState();
			store.setNotice(resolved.reason);
			store.changed(paperId);
			onClose();
		});
	const saveTerm = (keep: boolean) =>
		void run(async () => {
			if (!data) return;
			await commands.researchSaveTerms(scope, data.lang, [
				{
					source: source.trim(),
					target: keep ? source.trim() : target.trim(),
					strategy: keep ? "keep" : "translate",
				},
			]);
			useResearchStore.getState().changed(paperId);
			setStatus(t("research.saved"));
		});
	return (
		<div className="mt-1 space-y-1 rounded border bg-popover p-1 text-xs shadow">
			<div className="flex flex-wrap gap-1">
				{makeAnchor && (
					<>
						<Button
							size="sm"
							variant="ghost"
							disabled={busy}
							onClick={() => saveAnchor("figure")}
						>
							{t("research.pinFigure")}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							disabled={busy}
							onClick={() => saveAnchor("equation")}
						>
							{t("research.pinEquation")}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							disabled={busy}
							onClick={() => saveAnchor("table")}
						>
							{t("research.pinTable")}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							disabled={busy}
							onClick={() => saveAnchor("excerpt")}
						>
							{t("research.saveExcerpt")}
						</Button>
					</>
				)}
				{!!text && (
					<Button
						size="sm"
						variant="ghost"
						onClick={() => setExpanded(!expanded)}
					>
						{t("research.correctTerm")}
					</Button>
				)}
			</div>
			{expanded && (
				<div className="space-y-1">
					<input
						aria-label={t("research.source")}
						placeholder={t("research.source")}
						value={source}
						onChange={(e) => setSource(e.target.value)}
						className="w-full rounded border bg-background p-1"
					/>
					<input
						aria-label={t("research.target")}
						placeholder={t("research.target")}
						value={target}
						onChange={(e) => setTarget(e.target.value)}
						className="w-full rounded border bg-background p-1"
					/>
					<select
						aria-label={t("research.scope")}
						value={scope}
						onChange={(e) => setScope(e.target.value)}
						className="w-full rounded border bg-background p-1"
					>
						<option value={`paper:${paperId}`}>
							{t("research.thisPaper")}
						</option>
						{data?.profiles.map((p) => (
							<option key={p.id} value={`profile:${p.id}`}>
								{p.name}
							</option>
						))}
						<option value="global">{t("research.global")}</option>
					</select>
					<div className="flex flex-wrap gap-1">
						<Button
							size="sm"
							disabled={!data || !source.trim() || !target.trim() || busy}
							onClick={() => saveTerm(false)}
						>
							{t("research.lockTranslation")}
						</Button>
						<Button
							size="sm"
							disabled={!data || !source.trim() || busy}
							onClick={() => saveTerm(true)}
						>
							{t("research.keep")}
						</Button>
						{html && (
							<Button
								size="sm"
								variant="outline"
								disabled={!source.trim() || busy}
								onClick={() =>
									void run(async () => {
										await commands.researchRetranslate(
											paperId,
											source.trim(),
											true,
										);
										setStatus(t("research.retranslateStarted"));
									})
								}
							>
								{t("research.retranslateAffected")}
							</Button>
						)}
						<Button
							size="sm"
							variant="outline"
							disabled={!source.trim() || busy}
							onClick={() =>
								void run(async () =>
									setRefined(
										await commands.researchRefineSelection(
											paperId,
											source.trim(),
										),
									),
								)
							}
						>
							{t("research.refineSelection")}
						</Button>
					</div>
					{!html && (
						<p className="text-muted-foreground">
							{t("research.pdfNoInplace")}
						</p>
					)}
					{refined && (
						<div className="max-h-32 overflow-auto whitespace-pre-wrap rounded border p-1">
							{refined}
						</div>
					)}
				</div>
			)}
			{status && (
				<p aria-live="polite" className="break-words">
					{status}
				</p>
			)}
		</div>
	);
}
