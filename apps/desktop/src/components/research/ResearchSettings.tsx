import { Button } from "@/components/ui/button";
import {
	AdvancedDetails,
	DesktopSelect,
	Switch,
} from "@/components/ui/desktop-controls";
import { VirtualRows } from "@/components/ui/virtual-rows";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import * as commands from "@/lib/commands";
import type {
	QualityMode,
	ResearchData,
	ResearchProfile,
	TermStrategy,
	WorkflowPrefs,
} from "@/lib/research";
import { useLibraryStore } from "@/stores/libraryStore";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";

export function ResearchSettings({
	advancedContent,
}: { advancedContent?: ReactNode }) {
	const { t } = useTranslation();
	const [data, setData] = useState<ResearchData | null>(null);
	const [scope, setScope] = useState("global");
	const activeScope = useRef("global");
	const request = useRef(0);
	const [loadedScope, setLoadedScope] = useState("");
	const [prefs, setPrefs] = useState<WorkflowPrefs | null>(null);
	const [name, setName] = useState("");
	const [rename, setRename] = useState("");
	const [source, setSource] = useState("");
	const [target, setTarget] = useState("");
	const [strategy, setStrategy] = useState<TermStrategy>("translate");
	const [format, setFormat] = useState("csv");
	const [content, setContent] = useState("");
	const [binding, setBinding] = useState("");
	const [busy, setBusy] = useState(false);
	const [status, setStatus] = useState("");
	const collections = useLibraryStore((s) => s.collections);
	const tags = useLibraryStore((s) => s.tags);
	const refresh = useCallback(async () => {
		const requestedScope = activeScope.current;
		const id = ++request.current;
		try {
			const d = await commands.researchGet(null, requestedScope);
			if (id !== request.current) return;
			setData(d);
			setLoadedScope(requestedScope);
			setPrefs((old) => old ?? d.prefs);
		} catch (e) {
			if (id === request.current) setStatus(String(e));
		}
	}, []);
	const changeScope = (next: string) => {
		activeScope.current = next;
		request.current++;
		setScope(next);
		setLoadedScope("");
		setSource("");
		setTarget("");
		setRename("");
		setContent("");
	};
	useEffect(() => {
		void scope;
		void refresh();
	}, [refresh, scope]);
	useEffect(() => {
		void useLibraryStore.getState().fetchCollections();
		void useLibraryStore.getState().fetchTags();
	}, []);
	async function action(fn: () => Promise<unknown>) {
		setBusy(true);
		setStatus("");
		try {
			await fn();
			await refresh();
			setStatus(t("research.saved"));
		} catch (e) {
			setStatus(String(e));
		} finally {
			setBusy(false);
		}
	}
	const scopeReady = scope === loadedScope;
	const termsViewport = useRef<HTMLDivElement>(null);
	const scopeTerms = scopeReady ? data?.scoped_terms : undefined;
	const termKey = useCallback(
		(i: number) => scopeTerms?.[i].source ?? i,
		[scopeTerms],
	);
	const selected = scopeReady
		? data?.profiles.find((p) => scope === `profile:${p.id}`)
		: undefined;
	const updateProfile = (p: ResearchProfile) =>
		action(() => commands.researchSaveProfile(p));
	const saveTerm = () =>
		action(async () => {
			if (!data || !scopeReady) return;
			await commands.researchSaveTerms(scope, data.lang, [
				{ source, target: strategy === "keep" ? source : target, strategy },
			]);
			setSource("");
			setTarget("");
		});
	return (
		<section className="zoro-settings-card space-y-3 rounded-md border p-3">
			<h3 className="text-sm font-semibold">{t("research.workflow")}</h3>
			<p className="text-xs text-muted-foreground">
				{t("research.workflowDesc")}
			</p>
			{prefs && (
				<div className="grid gap-2 text-xs">
					<label
						className="flex items-center justify-between gap-2"
						htmlFor="zoro-researchsettings-control-1"
					>
						{t("research.quality")}
						<DesktopSelect
							id="zoro-researchsettings-control-1"
							value={prefs.quality}
							onChange={(e) =>
								setPrefs({ ...prefs, quality: e.target.value as QualityMode })
							}
							className="rounded border bg-background p-1"
						>
							{(["quick", "standard", "refined"] as const).map((m) => (
								<option key={m} value={m}>
									{t(`research.${m}`)}
								</option>
							))}
						</DesktopSelect>
					</label>
					<p className="text-muted-foreground">
						{t(`research.${prefs.quality}Description`)}
					</p>
					<Button
						size="sm"
						disabled={busy}
						onClick={() => void action(() => commands.researchSavePrefs(prefs))}
					>
						{t("common.save")}
					</Button>
				</div>
			)}
			<h4 className="text-xs font-semibold">{t("research.profiles")}</h4>
			<label
				className="block text-xs"
				htmlFor="zoro-researchsettings-control-2"
			>
				{t("research.scope")}
				<DesktopSelect
					id="zoro-researchsettings-control-2"
					value={scope}
					disabled={busy}
					onChange={(e) => changeScope(e.target.value)}
					className="block w-full rounded border bg-background p-1"
				>
					<option value="global">{t("research.global")}</option>
					{data?.profiles.map((p) => (
						<option key={p.id} value={`profile:${p.id}`}>
							{p.id === "ic"
								? t("research.icProfile")
								: p.id === "ai"
									? t("research.aiProfile")
									: p.name}
						</option>
					))}
				</DesktopSelect>
			</label>
			<h4 className="text-xs font-semibold">
				{t("research.terms")} ({data?.lang})
			</h4>
			<div className="grid grid-cols-2 gap-2 text-xs">
				<input
					aria-label={t("research.source")}
					placeholder={t("research.source")}
					className="rounded border bg-background p-1"
					value={source}
					onChange={(e) => setSource(e.target.value)}
				/>
				<input
					aria-label={t("research.target")}
					placeholder={t("research.target")}
					className="rounded border bg-background p-1"
					disabled={strategy === "keep"}
					value={target}
					onChange={(e) => setTarget(e.target.value)}
				/>
				<DesktopSelect
					aria-label={t("research.strategy")}
					value={strategy}
					onChange={(e) => setStrategy(e.target.value as TermStrategy)}
					className="rounded border bg-background p-1"
				>
					{(["translate", "keep", "first_gloss"] as const).map((s) => (
						<option key={s} value={s}>
							{t(`research.${s}`)}
						</option>
					))}
				</DesktopSelect>
				<Button
					size="sm"
					disabled={
						busy ||
						!scopeReady ||
						!source.trim() ||
						(strategy !== "keep" && !target.trim())
					}
					onClick={() => void saveTerm()}
				>
					{t("common.save")}
				</Button>
			</div>
			<div className="max-h-64 overflow-auto text-xs" ref={termsViewport}>
				{scopeTerms && data && (
					<VirtualRows
						count={scopeTerms.length}
						getKey={termKey}
						estimate={38}
						scrollRef={termsViewport}
						renderRow={(i) => {
							const term = scopeTerms[i];
							return (
								<div
									key={term.source}
									className="flex items-center justify-between gap-2 border-b py-1"
								>
									<button
										type="button"
										className="text-left"
										onClick={() => {
											setSource(term.source);
											setTarget(term.target);
											setStrategy(term.strategy);
										}}
									>
										{term.source} → {term.target}{" "}
										<span className="text-muted-foreground">
											{t(`research.${term.strategy}`)}
										</span>
									</button>
									<Button
										size="sm"
										variant="ghost"
										disabled={busy}
										onClick={() =>
											void action(() =>
												commands.researchDeleteTerm(
													scope,
													data.lang,
													term.source,
												),
											)
										}
									>
										{t("common.delete")}
									</Button>
								</div>
							);
						}}
					/>
				)}
			</div>
			<AdvancedDetails className="rounded-md border p-3">
				<div className="mt-3 space-y-3">
					{prefs && (
						<div className="grid gap-2 text-xs">
							<label>
								{t("research.reviewModel")}
								<input
									className="block w-full rounded border bg-background p-1"
									placeholder={t("settings.useGlobalDefault")}
									value={prefs.review_model}
									onChange={(e) =>
										setPrefs({ ...prefs, review_model: e.target.value })
									}
								/>
							</label>
							<label
								className="flex items-center gap-2"
								htmlFor="zoro-researchsettings-control-3"
							>
								<Switch
									id="zoro-researchsettings-control-3"
									checked={prefs.refine_core_only}
									onChange={(e) =>
										setPrefs({ ...prefs, refine_core_only: e.target.checked })
									}
								/>
								{t("research.coreOnly")}
							</label>
							<label
								className="flex items-center gap-2"
								htmlFor="zoro-researchsettings-control-4"
							>
								<Switch
									id="zoro-researchsettings-control-4"
									checked={prefs.preflight_pdf}
									onChange={(e) =>
										setPrefs({ ...prefs, preflight_pdf: e.target.checked })
									}
								/>
								{t("research.pdfPreflight")}
							</label>
							<label>
								{t("research.termModel")}
								<input
									className="block w-full rounded border bg-background p-1"
									placeholder={t("settings.useGlobalDefault")}
									value={prefs.term_extraction_model}
									onChange={(e) =>
										setPrefs({
											...prefs,
											term_extraction_model: e.target.value,
										})
									}
								/>
							</label>
							<label
								className="flex items-center gap-2"
								htmlFor="zoro-researchsettings-control-5"
							>
								<Switch
									id="zoro-researchsettings-control-5"
									checked={prefs.save_auto_extracted_glossary}
									onChange={(e) =>
										setPrefs({
											...prefs,
											save_auto_extracted_glossary: e.target.checked,
										})
									}
								/>
								{t("research.saveExtracted")}
							</label>
							<Button
								size="sm"
								disabled={busy}
								onClick={() =>
									void action(() => commands.researchSavePrefs(prefs))
								}
							>
								{t("common.save")}
							</Button>
						</div>
					)}
					<div className="flex gap-2">
						<input
							aria-label={t("research.profileName")}
							placeholder={t("research.profileName")}
							value={name}
							onChange={(e) => setName(e.target.value)}
							className="min-w-0 flex-1 rounded border bg-background p-1 text-xs"
						/>
						<Button
							size="sm"
							disabled={!name.trim() || busy}
							onClick={() =>
								void action(async () => {
									const id = crypto.randomUUID();
									await commands.researchSaveProfile({
										id,
										name: name.trim(),
										priority: 0,
										bindings: [],
									});
									setName("");
									changeScope(`profile:${id}`);
								})
							}
						>
							{t("research.addProfile")}
						</Button>
					</div>
					{selected && (
						<div className="space-y-2 rounded border p-2 text-xs">
							<div className="flex gap-2">
								<input
									aria-label={t("research.profileName")}
									placeholder={selected.name}
									value={rename}
									onChange={(e) => setRename(e.target.value)}
									className="min-w-0 flex-1 rounded border bg-background p-1"
								/>
								<Button
									size="sm"
									disabled={!rename.trim() || busy}
									onClick={() =>
										void action(async () => {
											await commands.researchSaveProfile({
												...selected,
												name: rename.trim(),
											});
											setRename("");
										})
									}
								>
									{t("research.rename")}
								</Button>
								<Button
									size="sm"
									variant="outline"
									disabled={busy}
									onClick={() => {
										if (window.confirm(t("research.deleteProfileConfirm"))) {
											void action(async () => {
												await commands.researchDeleteProfile(selected.id);
												changeScope("global");
											});
										}
									}}
								>
									{t("common.delete")}
								</Button>
							</div>
							<label>
								{t("research.priority")}{" "}
								<input
									type="number"
									className="w-20 rounded border bg-background p-1"
									defaultValue={selected.priority}
									key={selected.id}
									onBlur={(e) => {
										const priority = Number(e.target.value);
										if (
											Number.isSafeInteger(priority) &&
											priority !== selected.priority
										)
											void updateProfile({ ...selected, priority });
									}}
								/>
							</label>
							<p>{t("research.bindDesc")}</p>
							<div className="flex gap-2">
								<DesktopSelect
									aria-label={t("research.bind")}
									value={binding}
									onChange={(e) => setBinding(e.target.value)}
									className="min-w-0 flex-1 rounded border bg-background p-1"
								>
									<option value="">{t("research.bind")}</option>
									{collections.map((c) => (
										<option
											key={`collection:${c.id}`}
											value={`collection:${c.id}`}
										>
											{t("research.collection")}: {c.name}
										</option>
									))}
									{tags.map((tag) => (
										<option key={`tag:${tag.id}`} value={`tag:${tag.id}`}>
											{t("research.tag")}: {tag.name}
										</option>
									))}
								</DesktopSelect>
								<Button
									size="sm"
									disabled={!binding || busy}
									onClick={() => {
										const [kind, target_id] = binding.split(":");
										if (
											!selected.bindings.some(
												(b) => b.kind === kind && b.target_id === target_id,
											)
										)
											void updateProfile({
												...selected,
												bindings: [...selected.bindings, { kind, target_id }],
											});
									}}
								>
									{t("research.bind")}
								</Button>
							</div>
							{selected.bindings.map((b) => (
								<div
									key={`${b.kind}:${b.target_id}`}
									className="flex items-center justify-between gap-2"
								>
									<span>
										{(b.kind === "collection" ? collections : tags).find(
											(x) => x.id === b.target_id,
										)?.name ?? b.target_id}
									</span>
									<Button
										size="sm"
										variant="ghost"
										disabled={busy}
										onClick={() =>
											void updateProfile({
												...selected,
												bindings: selected.bindings.filter((x) => x !== b),
											})
										}
									>
										{t("research.unbind")}
									</Button>
								</div>
							))}
						</div>
					)}
					<div className="space-y-1 text-xs">
						<label htmlFor="zoro-researchsettings-control-6">
							{t("research.format")}{" "}
							<DesktopSelect
								id="zoro-researchsettings-control-6"
								value={format}
								onChange={(e) => setFormat(e.target.value)}
								className="rounded border bg-background p-1"
							>
								<option value="csv">CSV</option>
								<option value="yaml">YAML</option>
							</DesktopSelect>
						</label>
						<input
							type="file"
							accept=".csv,.yaml,.yml"
							aria-label={t("research.import")}
							onChange={(e) => {
								const file = e.target.files?.[0];
								if (file) {
									setFormat(file.name.endsWith(".csv") ? "csv" : "yaml");
									void file
										.text()
										.then(setContent)
										.catch((error) => setStatus(String(error)));
								}
							}}
						/>
						<textarea
							aria-label={t("research.importExportText")}
							className="min-h-20 w-full rounded border bg-background p-1 font-mono"
							value={content}
							onChange={(e) => setContent(e.target.value)}
						/>
						<div className="flex gap-2">
							<Button
								size="sm"
								disabled={busy || !scopeReady || !data || !content.trim()}
								onClick={() =>
									void action(() =>
										commands.researchImportTerms(
											scope,
											data?.lang ?? "",
											format,
											content,
										),
									)
								}
							>
								{t("research.import")}
							</Button>
							<Button
								size="sm"
								disabled={busy || !scopeReady || !data}
								onClick={() =>
									void action(async () =>
										setContent(
											await commands.researchExportTerms(
												scope,
												data?.lang ?? "",
												format,
											),
										),
									)
								}
							>
								{t("research.export")}
							</Button>
							<Button
								size="sm"
								variant="outline"
								disabled={!content}
								onClick={() =>
									void navigator.clipboard
										.writeText(content)
										.catch((error) => setStatus(String(error)))
								}
							>
								{t("research.copy")}
							</Button>
							<Button
								size="sm"
								variant="outline"
								disabled={!content}
								onClick={() => {
									const url = URL.createObjectURL(
										new Blob([content], { type: "text/plain" }),
									);
									const link = document.createElement("a");
									link.href = url;
									link.download = `glossary.${format}`;
									link.click();
									setTimeout(() => URL.revokeObjectURL(url), 1000);
								}}
							>
								{t("research.download")}
							</Button>
						</div>
					</div>

					{advancedContent}
				</div>
			</AdvancedDetails>
			{status && (
				<p aria-live="polite" className="text-xs break-words">
					{status}
				</p>
			)}
		</section>
	);
}
