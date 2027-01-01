import { Button } from "@/components/ui/button";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import * as commands from "@/lib/commands";
import type {
	Comparison,
	EvidenceAnchor,
	EvidenceHit,
	ResearchData,
	SavedAnchor,
	ZoteroLink,
} from "@/lib/research";
import { openEvidence, useResearchStore } from "@/stores/researchStore";
import { readFile } from "@tauri-apps/plugin-fs";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
function PinPreview({ anchor }: { anchor: EvidenceAnchor }) {
	const { t } = useTranslation();
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const [status, setStatus] = useState("");
	useEffect(() => {
		let disposed = false;
		let destroy: (() => void) | undefined;
		let cancel: (() => void) | undefined;
		setStatus("");
		void (async () => {
			try {
				const r = await commands.evidenceResolve(anchor);
				if (disposed) return;
				if (!r.matched || !r.anchor.bbox) {
					setStatus(t("research.pageOnly"));
					return;
				}
				const data = await readFile(r.path);
				const digest = Array.from(
					new Uint8Array(
						await crypto.subtle.digest(
							"SHA-256",
							data as unknown as BufferSource,
						),
					),
				)
					.map((b) => b.toString(16).padStart(2, "0"))
					.join("");
				if (disposed) return;
				if (digest !== anchor.source_hash) {
					setStatus(t("research.pageOnly"));
					return;
				}
				GlobalWorkerOptions.workerSrc = pdfWorker;
				const task = getDocument({ data });
				destroy = () => {
					void task.destroy();
				};
				const doc = await task.promise;
				const page = await doc.getPage(anchor.page);
				if (disposed) return;
				const [l, top, right, bottom] = r.anchor.bbox;
				const unit = page.getViewport({ scale: 1, rotation: 0 });
				const scale = Math.min(
					3,
					1200 /
						Math.max(unit.width * (right - l), unit.height * (bottom - top)),
				);
				const view = page.getViewport({ scale, rotation: 0 });
				const canvas = canvasRef.current;
				if (!canvas) return;
				canvas.width = Math.max(1, Math.ceil(view.width * (right - l)));
				canvas.height = Math.max(1, Math.ceil(view.height * (bottom - top)));
				const context = canvas.getContext("2d");
				if (!context) return;
				const render = page.render({
					canvasContext: context,
					viewport: view,
					transform: [1, 0, 0, 1, -view.width * l, -view.height * top],
				});
				cancel = () => render.cancel();
				await render.promise;
			} catch (error) {
				if (!disposed) setStatus(String(error));
			}
		})();
		return () => {
			disposed = true;
			cancel?.();
			destroy?.();
		};
	}, [anchor, t]);
	return (
		<div className="space-y-1">
			{status ? <p aria-live="polite">{status}</p> : null}
			<canvas
				ref={canvasRef}
				className="max-w-full rounded border"
				aria-label={anchor.label}
			/>
		</div>
	);
}
const conditionNames = [
	"process",
	"supply",
	"load",
	"temperature",
	"dataset",
	"model_size",
	"error_conditions",
];
export function ResearchPanel({ paperId }: { paperId: string }) {
	const { t } = useTranslation();
	const revision = useResearchStore((s) => s.revision);
	const notice = useResearchStore((s) => s.notice);
	const [data, setData] = useState<ResearchData | null>(null);
	const [anchors, setAnchors] = useState<SavedAnchor[]>([]);
	const [links, setLinks] = useState<ZoteroLink[]>([]);
	const [comparisons, setComparisons] = useState<Comparison[]>([]);
	const [chosen, setChosen] = useState<EvidenceAnchor | null>(null);
	const [pin, setPin] = useState<EvidenceAnchor | null>(null);
	const [scope, setScope] = useState(`paper:${paperId}`);
	const [query, setQuery] = useState("");
	const [hits, setHits] = useState<EvidenceHit[]>([]);
	const [comparisonId, setComparisonId] = useState("");
	const [title, setTitle] = useState("");
	const [metric, setMetric] = useState("");
	const [value, setValue] = useState("");
	const [unit, setUnit] = useState("");
	const [conditions, setConditions] = useState<Record<string, string>>({});
	const [status, setStatus] = useState("");
	const [busy, setBusy] = useState(false);
	const refresh = useCallback(async () => {
		const [d, a, l, c] = await Promise.all([
			commands.researchGet(paperId, `paper:${paperId}`),
			commands.evidenceList(paperId),
			commands.zoteroLinks(paperId),
			commands.evidenceComparisons(),
		]);
		setData(d);
		setAnchors(a);
		setLinks(l.filter((x) => !x.attachment_key));
		setComparisons(c);
		setScope((old) =>
			old === `paper:${paperId}` && d.bound_profiles.length > 0
				? `profile:${d.bound_profiles[d.bound_profiles.length - 1]}`
				: old,
		);
		setPin((old) => old ?? a.find((x) => x.pinned)?.anchor ?? null);
	}, [paperId]);
	useEffect(() => {
		void revision;
		void refresh().catch((error) => setStatus(String(error)));
	}, [revision, refresh]);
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
	const search = (text: string) =>
		void run(async () => {
			setQuery(text);
			const report = await commands.evidenceSearch(paperId, text);
			setHits(report.hits);
			setStatus(
				t("research.searchResult", {
					count: report.hits.length,
					partial: report.unreadable_pages,
				}) + (report.limited ? ` · ${t("research.limited")}` : ""),
			);
		});
	const addRow = () =>
		void run(async () => {
			if (!chosen) return;
			const comparison = comparisons.find((c) => c.id === comparisonId) ?? {
				id: crypto.randomUUID(),
				title: title.trim(),
				rows: [],
			};
			if (!comparison.title || !metric.trim()) return;
			const row = {
				metric: metric.trim(),
				value: value.trim() || null,
				unit: unit.trim() || null,
				conditions: Object.fromEntries(
					conditionNames.map((k) => [k, conditions[k]?.trim() || null]),
				),
				evidence: chosen,
			};
			await commands.evidenceSaveComparison({
				...comparison,
				rows: [...comparison.rows, row],
			});
			setComparisonId(comparison.id);
			setMetric("");
			setValue("");
			setUnit("");
			setConditions({});
			await refresh();
		});
	const current = comparisons.find((c) => c.id === comparisonId);
	return (
		<aside className="flex h-full flex-col gap-3 overflow-auto p-2 text-xs">
			<h2 className="font-semibold">{t("research.reader")}</h2>
			{notice && (
				<p aria-live="polite" className="rounded bg-muted p-1">
					{notice}
				</p>
			)}
			{status && (
				<p aria-live="polite" className="break-words">
					{status}
				</p>
			)}
			<section className="space-y-1">
				<h3 className="font-semibold">{t("research.pinned")}</h3>
				{anchors
					.filter((a) => a.pinned)
					.map((a) => (
						<div key={a.id} className="flex items-center justify-between gap-1">
							<button
								type="button"
								className="text-left text-primary"
								onClick={() => {
									setPin(a.anchor);
									setChosen(a.anchor);
								}}
							>
								{a.anchor.label} · p.{a.anchor.page}
							</button>
							<button
								type="button"
								className="underline"
								onClick={() => void openEvidence(a.anchor)}
							>
								{t("research.jump")}
							</button>
							<button
								type="button"
								aria-label={t("common.delete")}
								onClick={() =>
									void run(async () => {
										await commands.evidenceRemove(a.id);
										if (pin === a.anchor) setPin(null);
										await refresh();
									})
								}
							>
								×
							</button>
						</div>
					))}
				{pin && (
					<PinPreview
						key={`${pin.source_hash}:${pin.page}:${pin.bbox}`}
						anchor={pin}
					/>
				)}
				{anchors
					.filter((a) => !a.pinned)
					.map((a) => (
						<button
							key={a.id}
							type="button"
							className="block text-left text-primary"
							onClick={() => {
								setChosen(a.anchor);
								void openEvidence(a.anchor);
							}}
						>
							{a.anchor.label} · p.{a.anchor.page}
						</button>
					))}
			</section>
			<section className="space-y-1 border-t pt-2">
				<h3 className="font-semibold">{t("research.contextCard")}</h3>
				{data?.card ? (
					<>
						<p>
							{data.card.topic} · {data.card.domain} · {data.card.register}
						</p>
						<h4>{t("research.symbols")}</h4>
						{data.card.symbols.map((s, i) => (
							<div key={`${s.symbol}:${i}`} className="border-b py-1">
								<button
									type="button"
									className="font-medium text-primary"
									onClick={() => search(s.excerpt ?? s.symbol)}
								>
									{s.symbol}
								</button>{" "}
								· {s.definition} · {s.unit ?? t("research.unspecified")}
							</div>
						))}
					</>
				) : (
					<p className="text-muted-foreground">{t("research.noCard")}</p>
				)}
				<h4 className="font-semibold">{t("research.pending")}</h4>
				{!!data?.pending.length && (
					<select
						aria-label={t("research.scope")}
						className="w-full rounded border bg-background p-1"
						value={scope}
						onChange={(e) => setScope(e.target.value)}
					>
						<option value={`paper:${paperId}`}>
							{t("research.thisPaper")}
						</option>
						{data.profiles.map((p) => (
							<option key={p.id} value={`profile:${p.id}`}>
								{p.name}
							</option>
						))}
					</select>
				)}
				{data?.pending.map((item) => (
					<div
						key={`${item.lang}:${item.source}`}
						className="space-y-1 border-b py-1"
					>
						<p>
							{item.source} → {item.target}
						</p>
						<div className="flex flex-wrap gap-1">
							{(["translate", "keep", "ignore"] as const).map((mode) => (
								<Button
									key={mode}
									size="sm"
									variant="outline"
									disabled={busy}
									onClick={() =>
										void run(async () => {
											await commands.researchReviewTerm(
												item,
												mode === "ignore" ? null : scope,
												mode === "keep" ? "keep" : "translate",
											);
											await refresh();
										})
									}
								>
									{t(`research.${mode === "translate" ? "adopt" : mode}`)}
								</Button>
							))}
						</div>
					</div>
				))}
			</section>
			<section className="space-y-1 border-t pt-2">
				<h3 className="font-semibold">{t("research.evidenceSearch")}</h3>
				<div className="flex gap-1">
					<input
						aria-label={t("research.evidenceSearch")}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && query.trim()) search(query);
						}}
						className="min-w-0 flex-1 rounded border bg-background p-1"
					/>
					<Button
						size="sm"
						disabled={busy || !query.trim()}
						onClick={() => search(query)}
					>
						{t("research.search")}
					</Button>
				</div>
				{hits.map((h) => (
					<div key={h.citation_markdown} className="border-b py-1">
						<button
							type="button"
							className="text-primary"
							onClick={() => {
								setChosen(h.anchor);
								void openEvidence(h.anchor);
							}}
						>
							p.{h.anchor.page} · {t(`research.${h.anchor.source_type}`)}
						</button>
						<p className="whitespace-pre-wrap break-words">{h.excerpt}</p>
						<Button
							size="sm"
							variant="ghost"
							onClick={() => setChosen(h.anchor)}
						>
							{t("research.chooseEvidence")}
						</Button>
					</div>
				))}
				{hits.length > 0 && (
					<Button
						size="sm"
						variant="outline"
						onClick={() => {
							useResearchStore
								.getState()
								.setAgentContext(
									hits
										.map((h) => `${h.citation_markdown}\n${h.excerpt}`)
										.join("\n\n"),
								);
							useResearchStore
								.getState()
								.setNotice(t("research.evidenceAttached"));
						}}
					>
						{t("research.attachAgent")}
					</Button>
				)}
			</section>
			<section className="space-y-1 border-t pt-2">
				<h3 className="font-semibold">{t("research.compare")}</h3>
				<select
					aria-label={t("research.compare")}
					className="w-full rounded border bg-background p-1"
					value={comparisonId}
					onChange={(e) => setComparisonId(e.target.value)}
				>
					<option value="">{t("research.newComparison")}</option>
					{comparisons.map((c) => (
						<option key={c.id} value={c.id}>
							{c.title}
						</option>
					))}
				</select>
				{!comparisonId && (
					<input
						aria-label={t("research.comparisonTitle")}
						placeholder={t("research.comparisonTitle")}
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						className="w-full rounded border bg-background p-1"
					/>
				)}
				{current?.rows.map((row, i) => (
					<div
						key={`${row.evidence.paper_id}:${i}`}
						className="space-y-1 border-b py-1"
					>
						<button
							type="button"
							className="text-primary text-left"
							onClick={() => void openEvidence(row.evidence)}
						>
							{row.metric}: {row.value ?? t("research.unspecified")}{" "}
							{row.unit ?? ""} · p.{row.evidence.page}
						</button>
						<div>
							{conditionNames.map((key) => (
								<div key={key}>
									{t(`research.${key}`)}:{" "}
									{row.conditions[key] ?? t("research.unspecified")}
								</div>
							))}
						</div>
						<button
							type="button"
							className="underline"
							onClick={() =>
								void run(async () => {
									await commands.evidenceSaveComparison({
										...current,
										rows: current.rows.filter((_, j) => i !== j),
									});
									await refresh();
								})
							}
						>
							{t("common.delete")}
						</button>
					</div>
				))}
				<p>
					{chosen
						? `${t("research.chooseEvidence")}: ${chosen.label} p.${chosen.page}`
						: t("research.chooseEvidenceHint")}
				</p>
				<input
					aria-label={t("research.metric")}
					placeholder={t("research.metric")}
					value={metric}
					onChange={(e) => setMetric(e.target.value)}
					className="w-full rounded border bg-background p-1"
				/>
				<div className="flex gap-1">
					<input
						aria-label={t("research.value")}
						placeholder={t("research.value")}
						value={value}
						onChange={(e) => setValue(e.target.value)}
						className="w-2/3 rounded border bg-background p-1"
					/>
					<input
						aria-label={t("research.unit")}
						placeholder={t("research.unit")}
						value={unit}
						onChange={(e) => setUnit(e.target.value)}
						className="w-1/3 rounded border bg-background p-1"
					/>
				</div>
				{conditionNames.map((key) => (
					<label key={key} className="flex justify-between gap-1">
						{t(`research.${key}`)}
						<input
							value={conditions[key] ?? ""}
							placeholder={t("research.unspecified")}
							onChange={(e) =>
								setConditions({ ...conditions, [key]: e.target.value })
							}
							className="w-1/2 rounded border bg-background p-1"
						/>
					</label>
				))}
				<Button
					size="sm"
					disabled={
						!chosen ||
						!metric.trim() ||
						(!comparisonId && !title.trim()) ||
						busy
					}
					onClick={addRow}
				>
					{t("research.addRow")}
				</Button>
			</section>
			{links.length > 0 && (
				<section className="space-y-1 border-t pt-2">
					<h3 className="font-semibold">Zotero</h3>
					{links.map((link) => (
						<div
							key={`${link.library_id}:${link.item_key}`}
							className="flex flex-wrap items-center gap-1"
						>
							<Button
								size="sm"
								variant="outline"
								onClick={() =>
									void run(() =>
										commands.zoteroOpenItem(
											paperId,
											link.library_id,
											link.item_key,
										),
									)
								}
							>
								{t("research.openZotero")}
							</Button>
							{link.citekey && (
								<Button
									size="sm"
									variant="outline"
									onClick={() =>
										void run(() =>
											navigator.clipboard.writeText(`\\cite{${link.citekey}}`),
										)
									}
								>
									{link.citekey}
								</Button>
							)}
						</div>
					))}
				</section>
			)}
		</aside>
	);
}
