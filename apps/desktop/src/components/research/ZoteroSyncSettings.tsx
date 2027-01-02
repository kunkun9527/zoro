import { Button } from "@/components/ui/button";
import { DesktopSelect, Switch } from "@/components/ui/desktop-controls";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import * as commands from "@/lib/commands";
import type { ZoteroLibrary, ZoteroSyncResult } from "@/lib/research";
import { useLibraryStore } from "@/stores/libraryStore";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { useTranslation } from "react-i18next";
export function ZoteroSyncSettings() {
	const { t } = useTranslation();
	const [path, setPath] = useState(
		() => localStorage.getItem("zoro-zotero-sync-path") ?? "",
	);
	const [libraries, setLibraries] = useState<ZoteroLibrary[]>([]);
	const [library, setLibrary] = useState<number | null>(null);
	const [collection, setCollection] = useState("");
	const [linked, setLinked] = useState(false);
	const [base, setBase] = useState("");
	const [bib, setBib] = useState("");
	const [busy, setBusy] = useState(false);
	const [status, setStatus] = useState("");
	const [scannedPath, setScannedPath] = useState("");
	const [result, setResult] = useState<ZoteroSyncResult | null>(null);
	const selected = libraries.find((l) => l.id === library);
	const scan = async () => {
		setBusy(true);
		setStatus("");
		try {
			const found = await commands.zoteroSyncLibraries(path);
			setLibraries(found);
			setScannedPath(path);
			setLibrary(found[0]?.id ?? null);
			setCollection("");
			localStorage.setItem("zoro-zotero-sync-path", path);
		} catch (error) {
			setLibraries([]);
			setLibrary(null);
			setStatus(String(error));
		} finally {
			setBusy(false);
		}
	};
	const sync = async () => {
		if (library === null || scannedPath !== path) return;
		setBusy(true);
		setStatus("");
		try {
			setResult(
				await commands.zoteroIncrementalSync({
					zotero_dir: path,
					library_id: library,
					collection_key: collection || null,
					include_linked: linked,
					linked_base_dir: base || null,
					bib_file: bib || null,
				}),
			);
			await useLibraryStore.getState().fetchPapers();
		} catch (error) {
			setStatus(String(error));
		} finally {
			setBusy(false);
		}
	};
	const browse = async (
		directory: boolean,
		change: (value: string) => void,
	) => {
		setBusy(true);
		try {
			const value = await open({ directory, multiple: false });
			if (typeof value === "string") change(value);
		} catch (error) {
			setStatus(String(error));
		} finally {
			setBusy(false);
		}
	};
	return (
		<section className="zoro-settings-card space-y-2 rounded-md border p-3 text-xs">
			<h3 className="text-sm font-semibold">{t("research.zoteroSync")}</h3>
			<p className="text-muted-foreground">{t("research.zoteroDesc")}</p>
			<label>
				{t("zoteroImport.dataDirectory")}
				<input
					value={path}
					disabled={busy}
					onChange={(e) => {
						setPath(e.target.value);
						setLibraries([]);
						setLibrary(null);
						setResult(null);
					}}
					className="block w-full rounded border bg-background p-1"
				/>
			</label>
			<div className="flex gap-2">
				<Button
					size="sm"
					variant="outline"
					disabled={busy}
					onClick={() =>
						void browse(true, (v) => {
							setPath(v);
							setLibraries([]);
							setLibrary(null);
							setResult(null);
						})
					}
				>
					{t("zoteroImport.browse")}
				</Button>
				<Button
					size="sm"
					disabled={busy || !path.trim()}
					onClick={() => void scan()}
				>
					{t("research.scanLibraries")}
				</Button>
			</div>
			{libraries.length > 0 && (
				<>
					<label htmlFor="zoro-zoterosyncsettings-control-1">
						{t("research.library")}
						<DesktopSelect
							id="zoro-zoterosyncsettings-control-1"
							value={library ?? ""}
							disabled={busy}
							onChange={(e) => {
								setLibrary(Number(e.target.value));
								setCollection("");
							}}
							className="block w-full rounded border bg-background p-1"
						>
							{libraries.map((l) => (
								<option key={l.id} value={l.id}>
									{l.name}
								</option>
							))}
						</DesktopSelect>
					</label>
					<label htmlFor="zoro-zoterosyncsettings-control-2">
						{t("research.collection")}
						<DesktopSelect
							id="zoro-zoterosyncsettings-control-2"
							value={collection}
							disabled={busy}
							onChange={(e) => setCollection(e.target.value)}
							className="block w-full rounded border bg-background p-1"
						>
							<option value="">{t("research.allCollections")}</option>
							{selected?.collections.map((c) => (
								<option key={c.key} value={c.key}>
									{c.name}
								</option>
							))}
						</DesktopSelect>
					</label>
				</>
			)}
			<label
				className="flex items-center gap-2"
				htmlFor="zoro-zoterosyncsettings-control-3"
			>
				<Switch
					id="zoro-zoterosyncsettings-control-3"
					checked={linked}
					disabled={busy}
					onChange={(e) => setLinked(e.target.checked)}
				/>
				{t("research.linkedFiles")}
			</label>
			{linked && (
				<div className="flex gap-2">
					<input
						aria-label={t("research.linkedBase")}
						placeholder={t("research.linkedBase")}
						value={base}
						disabled={busy}
						onChange={(e) => setBase(e.target.value)}
						className="min-w-0 flex-1 rounded border bg-background p-1"
					/>
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onClick={() => void browse(true, setBase)}
					>
						{t("zoteroImport.browse")}
					</Button>
				</div>
			)}
			<div className="flex gap-2">
				<input
					aria-label={t("research.bibFile")}
					placeholder={t("research.bibFile")}
					value={bib}
					disabled={busy}
					onChange={(e) => setBib(e.target.value)}
					className="min-w-0 flex-1 rounded border bg-background p-1"
				/>
				<Button
					size="sm"
					variant="outline"
					disabled={busy}
					onClick={() => void browse(false, setBib)}
				>
					{t("zoteroImport.browse")}
				</Button>
			</div>
			<Button
				size="sm"
				disabled={busy || library === null || scannedPath !== path}
				onClick={() => void sync()}
			>
				{busy ? t("common.loading") : t("research.syncNow")}
			</Button>
			{result && (
				<div aria-live="polite" className="space-y-1">
					<p>
						{t("research.syncResult", {
							created: result.created,
							updated: result.updated,
							unchanged: result.unchanged,
							copied: result.attachments_copied,
							skipped: result.skipped,
							candidates: result.doi_candidates,
						})}
					</p>
					{result.errors.length > 0 && (
						<ul className="max-h-40 overflow-auto">
							{result.errors.map((e, i) => (
								<li key={`${i}:${e}`} className="break-words">
									{e}
								</li>
							))}
						</ul>
					)}
				</div>
			)}
			{status && <p aria-live="polite">{status}</p>}
		</section>
	);
}
