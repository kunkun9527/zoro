// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import {
	type PaletteItem,
	filterCommands,
	moveSelection,
} from "@/lib/commandPalette";
import * as commands from "@/lib/commands";
import { originalPdfFor } from "@/lib/translationFiles";
import { cn } from "@/lib/utils";
import { useTabStore } from "@/stores/tabStore";
import { useTranslationStore } from "@/stores/translationStore";
import { useUiStore } from "@/stores/uiStore";
import * as Dialog from "@radix-ui/react-dialog";
import {
	FileText,
	Languages,
	Search,
	Settings,
	SlidersHorizontal,
	Sun,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

interface Action extends PaletteItem {
	icon: typeof Search;
	run: () => void | Promise<void>;
}
export function CommandPalette() {
	const { t } = useTranslation();
	const open = useUiStore((s) => s.commandPaletteOpen);
	const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
	const [query, setQuery] = useState("");
	const [papers, setPapers] = useState<commands.PalettePaper[]>([]);
	const [selected, setSelected] = useState(0);
	const [error, setError] = useState("");
	const [running, setRunning] = useState(false);
	const epoch = useRef(0);
	const list = useRef<HTMLUListElement>(null);
	const activePaper = useTabStore((s) =>
		s.tabs.find((tab) => tab.id === s.activeTabId),
	);
	const advanced = useUiStore((s) => s.advancedSettings);

	useEffect(() => {
		const toggle = () =>
			useUiStore
				.getState()
				.setCommandPaletteOpen(!useUiStore.getState().commandPaletteOpen);
		const key = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				event.isComposing ||
				event.repeat ||
				event.altKey ||
				event.shiftKey ||
				!(event.ctrlKey || event.metaKey) ||
				event.key.toLowerCase() !== "k"
			)
				return;
			// Existing Mod+K inside the rich-text editor remains Insert Link.
			if ((event.target as HTMLElement | null)?.closest(".ProseMirror, .xterm"))
				return;
			event.preventDefault();
			toggle();
		};
		window.addEventListener("keydown", key);
		window.addEventListener("zoro-command-palette", toggle);
		return () => {
			window.removeEventListener("keydown", key);
			window.removeEventListener("zoro-command-palette", toggle);
		};
	}, []);
	useEffect(() => {
		if (!open) return;
		setQuery("");
		setSelected(0);
		setError("");
	}, [open]);
	useEffect(() => {
		if (!open) return;
		const request = ++epoch.current;
		// Invalidate old results immediately; only the most recent query may apply.
		setPapers([]);
		const timer = window.setTimeout(
			() => {
				void commands
					.palettePapers(query)
					.then((rows) => {
						if (request === epoch.current) setPapers(rows);
					})
					.catch(() => {
						/* commands remain available when library search is unavailable */
					});
			},
			query ? 140 : 0,
		);
		return () => {
			window.clearTimeout(timer);
			epoch.current++;
		};
	}, [open, query]);

	const items = useMemo(() => {
		const actions: Action[] = [
			{
				id: "settings",
				label: t("common.settings"),
				keywords: "settings preferences",
				icon: Settings,
				run: () =>
					useTabStore.getState().openTab({
						id: "settings",
						type: "settings",
						title: t("common.settings"),
						settingsSection: "general",
					}),
			},
			...(["system", "light", "dark"] as const).map((mode) => ({
				id: `theme-${mode}`,
				label: `${t("settings.appearance")} · ${t(`settings.theme${mode[0].toUpperCase() + mode.slice(1)}`)}`,
				keywords: `theme ${mode}`,
				icon: Sun,
				run: () => useUiStore.getState().setTheme(mode),
			})),
			{
				id: "advanced",
				label: t(advanced ? "desktop.advancedOff" : "desktop.advancedOn"),
				keywords: "advanced settings",
				icon: SlidersHorizontal,
				run: () => useUiStore.getState().setAdvancedSettings(!advanced),
			},
		];
		if (activePaper?.paperId && activePaper.type === "reader") {
			const paperId = activePaper.paperId;
			actions.push({
				id: "translate",
				label: t("desktop.translateCurrent"),
				keywords: "translate pdf language",
				icon: Languages,
				run: async () => {
					const state = useTranslationStore.getState();
					if (activePaper.readerMode === "html") {
						await state.startHtmlTranslation(paperId);
						return;
					}
					if (state.isPdfTranslating(paperId)) return;
					const paper = await commands.getPaper(paperId);
					const original =
						originalPdfFor(paper.attachments, activePaper.pdfFilename) ??
						activePaper.pdfFilename;
					state.setPdfTranslating(paperId, true);
					try {
						await commands.translatePdf(paperId, original);
					} catch (e) {
						state.setPdfTranslating(paperId, false);
						throw e;
					}
				},
			});
		}
		const matched = filterCommands(actions, query);
		const rows: Action[] = papers.map((paper) => ({
			id: `paper-${paper.id}`,
			label: paper.title,
			icon: FileText,
			run: async () => {
				const current = await commands.getPaper(paper.id);
				useTabStore.getState().openTab({
					paperId: current.id,
					type: current.entry_type === "note" ? "note" : "reader",
					title: current.title,
					readerMode: current.has_pdf || !current.has_html ? "pdf" : "html",
				});
			},
		}));
		return [...matched, ...rows];
	}, [activePaper, advanced, papers, query, t]);

	const position = Math.min(selected, Math.max(items.length - 1, 0));
	const selectedId = items[position]?.id;
	useEffect(() => {
		if (!selectedId) return;
		const option = document.getElementById(`zoro-choice-${selectedId}`);
		if (option && list.current?.contains(option))
			option.scrollIntoView({ block: "nearest" });
	}, [selectedId]);
	const execute = async (item: Action | undefined) => {
		if (!item || running) return;
		setRunning(true);
		setError("");
		try {
			await item.run();
			setOpen(false);
		} catch (e) {
			setError(String(e));
		} finally {
			setRunning(false);
		}
	};
	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<Dialog.Portal>
				<Dialog.Overlay className="zoro-palette-overlay" />
				<Dialog.Content
					className="zoro-palette"
					onOpenAutoFocus={(event) => {
						event.preventDefault();
						document.getElementById("zoro-command-input")?.focus();
					}}
					onKeyDown={(event) => {
						if (event.key === "ArrowDown" || event.key === "ArrowUp") {
							event.preventDefault();
							setSelected(
								moveSelection(
									position,
									event.key === "ArrowDown" ? 1 : -1,
									items.length,
								),
							);
						}
						if (event.key === "Enter" && !event.nativeEvent.isComposing) {
							event.preventDefault();
							void execute(items[position]);
						}
					}}
				>
					<Dialog.Title className="sr-only">
						{t("desktop.commandPalette")}
					</Dialog.Title>
					<Dialog.Description className="sr-only">
						{t("desktop.paletteSearch")}
					</Dialog.Description>
					<div className="flex items-center gap-3 border-b px-4 py-3">
						<Search className="h-5 w-5 shrink-0 text-muted-foreground" />
						<input
							id="zoro-command-input"
							className="flex-1 min-w-0 bg-transparent outline-none text-sm"
							type="search"
							aria-label={t("desktop.paletteSearch")}
							aria-controls="zoro-command-results"
							value={query}
							onChange={(event) => {
								setQuery(event.target.value);
								setSelected(0);
							}}
							placeholder={t("desktop.paletteSearch")}
							autoComplete="off"
						/>
						<kbd className="text-xs rounded border px-1.5 py-0.5 text-muted-foreground">
							Esc
						</kbd>
					</div>
					<span className="sr-only" aria-live="polite">
						{items[position]?.label}
					</span>
					<ul
						className="max-h-[50vh] overflow-auto p-2"
						ref={list}
						id="zoro-command-results"
						aria-label={t("desktop.commandPalette")}
					>
						{items.map((item, i) => (
							<li key={item.id}>
								<button
									id={`zoro-choice-${item.id}`}
									aria-current={i === position ? "true" : undefined}
									type="button"
									tabIndex={i === position ? 0 : -1}
									disabled={running}
									className={cn(
										"zoro-palette-option",
										i === position && "is-selected",
									)}
									onPointerMove={() => setSelected(i)}
									onClick={() => void execute(item)}
								>
									<item.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
									<span className="min-w-0 flex-1 truncate text-left">
										{item.label}
									</span>
									{i === position && (
										<kbd className="text-xs text-muted-foreground">↵</kbd>
									)}
								</button>
							</li>
						))}
						{!items.length && (
							<li className="px-3 py-8 text-center text-sm text-muted-foreground">
								{t("desktop.noCommands")}
							</li>
						)}
					</ul>
					{error && (
						<p
							role="alert"
							className="border-t p-3 text-xs text-destructive break-words"
						>
							{error}
						</p>
					)}
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
