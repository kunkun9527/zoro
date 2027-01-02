// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Button } from "@/components/ui/button";
import * as commands from "@/lib/commands";
import { useTabStore } from "@/stores/tabStore";
import { useTranslationStore } from "@/stores/translationStore";
import { Languages, Loader2 } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

export function TranslateToolbar({
	paperId,
	readerMode,
	isRetranslation,
	pdfFilename,
	onHtmlChanged,
}: {
	paperId: string;
	readerMode: "pdf" | "html";
	isRetranslation: boolean;
	pdfFilename?: string;
	onHtmlChanged: () => void;
}) {
	const { t } = useTranslation();
	const openTab = useTabStore((s) => s.openTab);

	// PDF translation state from global store (survives spawn-and-return)
	const pdfTranslating = useTranslationStore((s) =>
		s.isPdfTranslating(paperId),
	);
	const setPdfTranslating = useTranslationStore((s) => s.setPdfTranslating);

	const startHtmlTranslation = useTranslationStore(
		(s) => s.startHtmlTranslation,
	);
	const htmlTranslating = useTranslationStore((s) =>
		s.isHtmlTranslating(paperId),
	);
	const progress = useTranslationStore((s) =>
		s.getHtmlTranslationProgress(paperId),
	);
	const registerComplete = useTranslationStore(
		(s) => s.registerHtmlTranslationComplete,
	);
	const unregisterComplete = useTranslationStore(
		(s) => s.unregisterHtmlTranslationComplete,
	);
	const syncActive = useTranslationStore((s) => s.syncActiveHtmlTranslations);

	useEffect(() => {
		syncActive();
	}, [syncActive]);

	useEffect(() => {
		registerComplete(paperId, onHtmlChanged);
		return () => unregisterComplete(paperId);
	}, [paperId, onHtmlChanged, registerComplete, unregisterComplete]);

	const handleTranslate = async () => {
		if (readerMode === "html") {
			startHtmlTranslation(paperId);
		} else {
			// Mark as translating immediately; the store state will be kept
			// alive by background-task events from Rust even after spawn returns.
			setPdfTranslating(paperId, true);
			try {
				await commands.translatePdf(paperId, pdfFilename);
			} catch (err) {
				const msg = String(err);
				console.error("Failed to start PDF translation:", msg);
				setPdfTranslating(paperId, false);
				// Detect BabelDOC / configuration issues and offer to open settings
				const isConfigIssue =
					msg.includes("not enabled") ||
					msg.includes("not configured") ||
					msg.includes("BabelDOC") ||
					msg.includes("babeldoc") ||
					msg.includes("Native language") ||
					msg.includes("API key") ||
					msg.includes("base URL") ||
					msg.includes("model");
				if (isConfigIssue) {
					const goToSettings = confirm(
						`${msg}\n\n${t("reader.openSettingsPrompt")}`,
					);
					if (goToSettings) {
						openTab({
							id: "settings",
							type: "settings",
							title: t("settings.title"),
						});
					}
				}
			}
		}
	};

	const translating = readerMode === "html" ? htmlTranslating : pdfTranslating;

	const translateTitle = (() => {
		if (!translating) {
			return readerMode === "html"
				? t("reader.translateBilingual")
				: t(isRetranslation ? "reader.retranslatePdf" : "reader.translatePdf");
		}
		const label = t("paper.translating");
		if (readerMode === "html" && progress && progress.total > 0) {
			return `${label} ${progress.done}/${progress.total}`;
		}
		return label;
	})();

	return (
		<>
			<div className="h-5 w-px bg-border" />
			<Button
				variant="ghost"
				size="icon"
				className="h-7 w-7"
				onClick={handleTranslate}
				disabled={translating}
				title={translateTitle}
			>
				{translating ? (
					<Loader2 className="h-3.5 w-3.5 animate-spin" />
				) : (
					<Languages className="h-3.5 w-3.5" />
				)}
			</Button>
		</>
	);
}
