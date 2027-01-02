// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { FeedAnnotationPlaceholder } from "@/components/reader/FeedAnnotationPlaceholder";
import { SidebarTabPanel } from "@/components/reader/SidebarTabPanel";
import { ResearchPanel } from "@/components/research/ResearchPanel";
import {
	ResizableHandle,
	ResizablePanel,
	ResizablePanelGroup,
} from "@/components/ui/resizable";
import { useLocalAnnotations } from "@/hooks/useLocalAnnotations";
import * as commands from "@/lib/commands";
import type { FeedItemResponse } from "@/lib/commands";
import { getAllAvailableTabs } from "@/lib/readerTabs";
import { originalPdfFor, translationsForPdf } from "@/lib/translationFiles";
import { usePluginStore } from "@/plugins/pluginStore";
import { useAnnotationStore } from "@/stores/annotationStore";
import type { ZoroHighlight } from "@/stores/annotationStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { useResearchStore } from "@/stores/researchStore";
import { useTabStore } from "@/stores/tabStore";
import { useUiStore } from "@/stores/uiStore";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useGroupRef, usePanelRef } from "react-resizable-panels";
import { useShallow } from "zustand/shallow";
import { FeedReaderMetadataPanel } from "./reader/FeedReaderMetadataPanel";
import { ReaderCenterPanel } from "./reader/ReaderCenterPanel";
import { ReaderToolbar } from "./reader/ReaderToolbar";

interface ReaderProps {
	tabId: string;
	paperId: string | null;
	feedItem: FeedItemResponse | null;
	readerMode: "pdf" | "html";
	pdfFilename?: string;
}

export function Reader({
	tabId,
	paperId,
	feedItem,
	readerMode,
	pdfFilename,
}: ReaderProps) {
	const { t } = useTranslation();
	const updateTab = useTabStore((s) => s.updateTab);
	const activeTabId = useTabStore((s) => s.activeTabId);
	const tab = useTabStore(
		useShallow((s) => s.tabs.find((t) => t.id === tabId)),
	);
	const isActive = activeTabId === tabId;
	const listedPaper = useLibraryStore(
		useShallow((s) =>
			paperId ? (s.papers.find((p) => p.id === paperId) ?? null) : null,
		),
	);
	const [fetchedPaper, setFetchedPaper] = useState<Awaited<
		ReturnType<typeof commands.getPaper>
	> | null>(null);
	const paper =
		listedPaper ?? (fetchedPaper?.id === paperId ? fetchedPaper : null);
	const resetReaderState = useAnnotationStore((s) => s.resetReaderState);
	const setHtmlHeadings = useAnnotationStore((s) => s.setHtmlHeadings);
	const setPdfDocument = useAnnotationStore((s) => s.setPdfDocument);

	const [htmlVersion, setHtmlVersion] = useState(0);
	const [researchOpen, setResearchOpen] = useState(false);
	const researchRevision = useResearchStore((s) => s.revision);
	const expandedPaper = useResearchStore((s) => s.expandedPaper);
	const handleHtmlChanged = useCallback(() => setHtmlVersion((v) => v + 1), []);

	const readerPanelLayout = useUiStore((s) => s.readerPanelLayout);
	const setReaderPanelLayout = useUiStore((s) => s.setReaderPanelLayout);
	const readerSidebarConfig = useUiStore((s) => s.readerSidebarConfig);

	// Plugin sidebar tab contributions (shared between left/right panels)
	const pluginsList = usePluginStore((s) => s.plugins);
	const loadedModules = usePluginStore((s) => s.loadedModules);
	const getContributions = usePluginStore((s) => s.getContributionsForSlot);
	const pluginSidebarTabs = useMemo(() => {
		void pluginsList;
		void loadedModules;
		return getContributions("reader_sidebar");
	}, [pluginsList, loadedModules, getContributions]);

	// Auto-register new plugin tabs into sidebar config
	useEffect(() => {
		const allTabs = getAllAvailableTabs(pluginSidebarTabs);
		const config = useUiStore.getState().readerSidebarConfig;
		const knownIds = new Set([...config.left, ...config.right]);
		const newPluginIds = allTabs
			.filter((t) => t.isPlugin && !knownIds.has(t.id))
			.map((t) => t.id);
		if (newPluginIds.length > 0) {
			useUiStore.getState().setReaderSidebarConfig({
				...config,
				right: [...config.right, ...newPluginIds],
			});
		}
	}, [pluginSidebarTabs]);

	const groupRef = useGroupRef();
	const leftPanelRef = usePanelRef();
	const rightPanelRef = usePanelRef();
	const isLocalResize = useRef(false);

	useEffect(() => {
		if (isLocalResize.current) {
			isLocalResize.current = false;
			return;
		}
		groupRef.current?.setLayout(readerPanelLayout);
	}, [readerPanelLayout, groupRef]);

	const handlePanelLayoutChanged = useCallback(
		(layout: Record<string, number>) => {
			isLocalResize.current = true;
			setReaderPanelLayout(layout);
		},
		[setReaderPanelLayout],
	);

	const toggleLeftPanel = useCallback(() => {
		const panel = leftPanelRef.current;
		if (!panel) return;
		panel.isCollapsed() ? panel.expand() : panel.collapse();
	}, [leftPanelRef]);

	const toggleRightPanel = useCallback(() => {
		const panel = rightPanelRef.current;
		if (!panel) return;
		panel.isCollapsed() ? panel.expand() : panel.collapse();
	}, [rightPanelRef]);

	useEffect(() => {
		if (researchRevision > 0 && expandedPaper === paperId && isActive) {
			setResearchOpen(true);
			rightPanelRef.current?.expand();
		}
	}, [researchRevision, expandedPaper, paperId, isActive, rightPanelRef]);
	const isFeedReaderMode = !!feedItem && !paperId;

	const bilingualMode = tab?.bilingualMode ?? false;
	const bilingualSyncScroll = tab?.bilingualSyncScroll ?? true;
	const bilingualTranslationFile = tab?.bilingualTranslationFile;

	const translationPdfs = useMemo(
		() => translationsForPdf(paper?.attachments ?? [], pdfFilename),
		[paper?.attachments, pdfFilename],
	);
	const originalPdfFilename = useMemo(
		() => originalPdfFor(paper?.attachments ?? [], pdfFilename),
		[paper?.attachments, pdfFilename],
	);
	const isOpeningTranslation = originalPdfFilename !== undefined;

	const translationAnns = useLocalAnnotations(
		bilingualMode && bilingualTranslationFile ? paperId : null,
		bilingualTranslationFile || "paper.pdf",
	);

	const translationScrollRef = useRef<((h: ZoroHighlight) => void) | null>(
		null,
	);

	const handleToggleBilingual = useCallback(() => {
		if (bilingualMode) {
			updateTab(tabId, { bilingualMode: false });
			leftPanelRef.current?.expand();
			rightPanelRef.current?.expand();
		} else if (isOpeningTranslation && originalPdfFilename) {
			// Currently viewing a translation — switch to bilingual with original as left pane
			updateTab(tabId, {
				bilingualMode: true,
				pdfFilename: originalPdfFilename,
				bilingualTranslationFile: pdfFilename,
				bilingualSyncScroll: bilingualSyncScroll,
			});
			leftPanelRef.current?.collapse();
			rightPanelRef.current?.collapse();
		} else {
			const file =
				bilingualTranslationFile ?? translationPdfs[0]?.filename ?? null;
			if (file) {
				updateTab(tabId, {
					bilingualMode: true,
					bilingualTranslationFile: file,
					bilingualSyncScroll: bilingualSyncScroll,
				});
				leftPanelRef.current?.collapse();
				rightPanelRef.current?.collapse();
			}
		}
	}, [
		bilingualMode,
		bilingualTranslationFile,
		bilingualSyncScroll,
		translationPdfs,
		tabId,
		updateTab,
		leftPanelRef,
		rightPanelRef,
		isOpeningTranslation,
		originalPdfFilename,
		pdfFilename,
	]);

	const handleToggleSyncScroll = useCallback(() => {
		updateTab(tabId, { bilingualSyncScroll: !bilingualSyncScroll });
	}, [tabId, bilingualSyncScroll, updateTab]);

	const handleSelectTranslationFile = useCallback(
		(file: string) => {
			updateTab(tabId, { bilingualTranslationFile: file });
		},
		[tabId, updateTab],
	);

	// Palette, CLI and evidence navigation can reach papers outside the current
	// library filter. A reader owns that metadata; never repopulate or change
	// the Home selection just to open another paper.
	useEffect(() => {
		if (!paperId || listedPaper || !isActive) return;
		let cancelled = false;
		let generation = 0;
		const refresh = () => {
			const request = ++generation;
			void commands
				.getPaper(paperId)
				.then((value) => {
					if (!cancelled && request === generation) setFetchedPaper(value);
				})
				.catch(() => {
					/* A missing paper retains the existing unavailable state. */
				});
		};
		refresh();
		const updated = listen<{ paperId: string }>("paper-updated", (event) => {
			if (event.payload.paperId === paperId) refresh();
		});
		const changed = listen("library-changed", refresh);
		return () => {
			cancelled = true;
			void updated.then((stop) => stop());
			void changed.then((stop) => stop());
		};
	}, [paperId, listedPaper, isActive]);

	useEffect(() => {
		// Releasing an inactive cached reader must not erase the current one.
		void paperId;
		return () => {
			const tab = useTabStore.getState();
			const active = tab.tabs.find((t) => t.id === tab.activeTabId);
			if (!active || active.type !== "reader" || active.id === tabId)
				resetReaderState();
		};
	}, [paperId, tabId, resetReaderState]);

	// When this tab becomes active, re-sync state to the global store
	// so the side panel shows the correct data for the current tab.
	useEffect(() => {
		if (!isActive) return;
		// Clear stale state from previous tab's different mode
		if (readerMode === "html") {
			setPdfDocument(null);
		} else {
			setHtmlHeadings([]);
		}
	}, [isActive, readerMode, setHtmlHeadings, setPdfDocument]);

	const title = isFeedReaderMode
		? feedItem?.title
		: paper?.title || t("common.loading");

	const pdfUrl = isFeedReaderMode ? (feedItem?.pdf_url ?? null) : null;

	const handleToggleMode = (mode: "pdf" | "html") => {
		updateTab(tabId, { readerMode: mode });
	};

	const setPendingHtmlAnnotationScrollId = useAnnotationStore(
		(s) => s.setPendingHtmlAnnotationScrollId,
	);

	const handleNavigateToHtmlAnnotation = useCallback(
		(ann: ZoroHighlight) => {
			setPendingHtmlAnnotationScrollId(ann.id);
			updateTab(tabId, { readerMode: "html" });
		},
		[tabId, updateTab, setPendingHtmlAnnotationScrollId],
	);

	return (
		<div className="flex h-full w-full flex-col bg-background">
			<ReaderToolbar
				title={title ?? ""}
				paper={paper}
				isFeedReaderMode={isFeedReaderMode}
				readerMode={readerMode}
				pdfFilename={pdfFilename}
				isActive={isActive}
				isOpeningTranslation={isOpeningTranslation}
				onToggleMode={handleToggleMode}
				onHtmlChanged={handleHtmlChanged}
				onToggleLeftPanel={toggleLeftPanel}
				onToggleRightPanel={toggleRightPanel}
				bilingualMode={bilingualMode}
				bilingualSyncScroll={bilingualSyncScroll}
				bilingualTranslationFile={bilingualTranslationFile}
				translationPdfs={translationPdfs}
				onToggleBilingual={handleToggleBilingual}
				onToggleSyncScroll={handleToggleSyncScroll}
				onSelectTranslationFile={handleSelectTranslationFile}
				researchOpen={researchOpen}
				onToggleResearch={() => {
					setResearchOpen((open) => !open);
					rightPanelRef.current?.expand();
				}}
			/>

			<div className="flex-1 overflow-hidden">
				<ResizablePanelGroup
					orientation="horizontal"
					groupRef={groupRef}
					defaultLayout={readerPanelLayout}
					onLayoutChanged={handlePanelLayoutChanged}
				>
					<ResizablePanel
						id="reader-left"
						panelRef={leftPanelRef}
						defaultSize="22%"
						minSize="15%"
						maxSize="35%"
						collapsible
					>
						{isFeedReaderMode ? (
							<FeedAnnotationPlaceholder />
						) : paper ? (
							<SidebarTabPanel
								side="left"
								tabIds={readerSidebarConfig.left}
								paper={paper}
								tabId={tabId}
								readerMode={readerMode}
								paperId={paperId}
								bilingualMode={bilingualMode}
								translationFile={bilingualTranslationFile}
								translationAnnotations={translationAnns.annotations}
								onDeleteTranslationAnnotation={translationAnns.deleteAnnotation}
								onUpdateTranslationAnnotation={translationAnns.updateAnnotation}
								onUpdateTranslationAnnotationType={
									translationAnns.updateAnnotationType
								}
								scrollToTranslationHighlight={translationScrollRef}
								onNavigateToHtmlAnnotation={
									readerMode !== "html"
										? handleNavigateToHtmlAnnotation
										: undefined
								}
								pluginSidebarTabs={pluginSidebarTabs}
							/>
						) : (
							<div className="flex h-full items-center justify-center text-sm text-muted-foreground">
								Loading...
							</div>
						)}
					</ResizablePanel>
					<ResizableHandle />

					<ResizablePanel id="reader-center" defaultSize="48%" minSize="30%">
						<ReaderCenterPanel
							readerMode={readerMode}
							bilingualMode={bilingualMode}
							bilingualTranslationFile={bilingualTranslationFile}
							bilingualSyncScroll={bilingualSyncScroll}
							paperId={paperId}
							pdfUrl={pdfUrl}
							pdfFilename={pdfFilename}
							isActive={isActive}
							translationAnns={translationAnns}
							translationScrollRef={translationScrollRef}
							htmlVersion={htmlVersion}
							tabId={tabId}
						/>
					</ResizablePanel>
					<ResizableHandle />

					<ResizablePanel
						id="reader-right"
						panelRef={rightPanelRef}
						defaultSize="30%"
						minSize="18%"
						maxSize="45%"
						collapsible
					>
						{isFeedReaderMode && feedItem ? (
							<FeedReaderMetadataPanel item={feedItem} />
						) : researchOpen && paperId ? (
							<ResearchPanel key={paperId} paperId={paperId} />
						) : paper ? (
							<SidebarTabPanel
								side="right"
								tabIds={readerSidebarConfig.right}
								paper={paper}
								tabId={tabId}
								readerMode={readerMode}
								paperId={paperId}
								bilingualMode={bilingualMode}
								translationFile={bilingualTranslationFile}
								translationAnnotations={translationAnns.annotations}
								onDeleteTranslationAnnotation={translationAnns.deleteAnnotation}
								onUpdateTranslationAnnotation={translationAnns.updateAnnotation}
								onUpdateTranslationAnnotationType={
									translationAnns.updateAnnotationType
								}
								scrollToTranslationHighlight={translationScrollRef}
								onNavigateToHtmlAnnotation={
									readerMode !== "html"
										? handleNavigateToHtmlAnnotation
										: undefined
								}
								pluginSidebarTabs={pluginSidebarTabs}
							/>
						) : (
							<div className="flex h-full items-center justify-center text-sm text-muted-foreground">
								Loading...
							</div>
						)}
					</ResizablePanel>
				</ResizablePanelGroup>
			</div>
		</div>
	);
}
