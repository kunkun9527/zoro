// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { AnnotationToolbar } from "@/components/reader/AnnotationToolbar";
import { HighlightPopup } from "@/components/reader/HighlightPopup";
import { ResearchSelection } from "@/components/research/ResearchSelection";
import * as commands from "@/lib/commands";
import { getHtmlAnnotationScript } from "@/lib/htmlAnnotation";
import { isReaderMessage } from "@/lib/revisionFence";
import { useAnnotationStore } from "@/stores/annotationStore";
import type { AnnotationType, ZoroHighlight } from "@/stores/annotationStore";
import { useNoteStore } from "@/stores/noteStore";
import { useTranslationStore } from "@/stores/translationStore";
import { useIsDarkMode, useUiStore } from "@/stores/uiStore";
import type { HtmlReaderTypography } from "@/stores/uiStore";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { writeText as tauriWriteText } from "@tauri-apps/plugin-clipboard-manager";
import { readFile } from "@tauri-apps/plugin-fs";
import { Globe, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

function getTypographyFontFamily(typo: HtmlReaderTypography): string {
	switch (typo.fontFamily) {
		case "serif":
			return 'Georgia, "Times New Roman", serif';
		case "sans-serif":
			return '"Inter", "Segoe UI", system-ui, sans-serif';
		case "cjk":
			return '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
		case "custom":
			return typo.customFontFamily || "inherit";
		default:
			return "";
	}
}

function buildTypographyCss(typo: HtmlReaderTypography): string {
	const rules: string[] = [];
	const ff = getTypographyFontFamily(typo);
	if (ff) {
		rules.push(`font-family: ${ff} !important;`);
	}
	if (typo.fontSize !== 16) {
		rules.push(`font-size: ${typo.fontSize}px !important;`);
	}
	if (typo.lineHeight !== 1.6) {
		rules.push(`line-height: ${typo.lineHeight} !important;`);
	}
	if (typo.fontWeight !== 400) {
		rules.push(`font-weight: ${typo.fontWeight} !important;`);
	}
	if (rules.length === 0 && typo.maxWidth === 800) return "";

	let css = "";
	if (rules.length > 0) {
		css += `body, body * { ${rules.join(" ")} }\n`;
		// Preserve monospace for code blocks
		css +=
			"pre, code, kbd, samp, .ltx_listing, pre *, code * { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important; }\n";
	}
	if (typo.maxWidth > 0) {
		css += `body > .ltx_page_main, body > main, body > article, body > .content, body { max-width: ${typo.maxWidth}px !important; margin-left: auto !important; margin-right: auto !important; }\n`;
	}
	return css;
}

export function HtmlReader({
	paperId,
	version,
	isActive = true,
}: { paperId?: string; version?: number; isActive?: boolean }) {
	const { t } = useTranslation();
	const [htmlContent, setHtmlContent] = useState<string | null>(null);
	const iframeSession = useMemo(
		() =>
			htmlContent && paperId
				? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
						b.toString(16).padStart(2, "0"),
					).join("")
				: "",
		[htmlContent, paperId],
	);
	const [htmlBasePath, setHtmlBasePath] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const iframeRef = useRef<HTMLIFrameElement>(null);
	const iframeReadyRef = useRef(false);
	// Cache headings locally so we can re-push them to the global store
	// when this tab becomes active again.
	const localHtmlHeadingsRef = useRef<unknown[]>([]);
	const isDark = useIsDarkMode();
	const htmlReaderTypography = useUiStore((s) => s.htmlReaderTypography);
	const bilingualLayout = useUiStore((s) => s.bilingualLayout);
	const zoomLevel = useAnnotationStore((s) => s.zoomLevel);
	const annotations = useAnnotationStore((s) => s.annotations);
	const activeTool = useAnnotationStore((s) => s.activeTool);
	const activeColor = useAnnotationStore((s) => s.activeColor);
	const inkStrokeWidth = useAnnotationStore((s) => s.inkStrokeWidth);
	const inkEraserActive = useAnnotationStore((s) => s.inkEraserActive);
	const fetchAnnotations = useAnnotationStore((s) => s.fetchAnnotations);
	const addHtmlAnnotation = useAnnotationStore((s) => s.addHtmlAnnotation);
	const addHtmlInkAnnotation = useAnnotationStore(
		(s) => s.addHtmlInkAnnotation,
	);
	const deleteAnnotation = useAnnotationStore((s) => s.deleteAnnotation);
	const setScrollToHighlight = useAnnotationStore(
		(s) => s.setScrollToHighlight,
	);

	// Popup state for selection toolbar and highlight popup
	const [selectionPopup, setSelectionPopup] = useState<{
		x: number;
		y: number;
		position: unknown;
		selectedText: string;
	} | null>(null);
	const [highlightPopup, setHighlightPopup] = useState<{
		x: number;
		y: number;
		annotationId: string;
	} | null>(null);

	const closePopups = useCallback(() => {
		setSelectionPopup(null);
		setHighlightPopup(null);
	}, []);

	// Cmd/Ctrl+C support: the iframe selection is inaccessible from the parent
	// when focus is on the popup toolbar. Store selected text and intercept copy.
	// On macOS, the native menu Cmd+C arrives as a "menu-copy" CustomEvent
	// dispatched by useMenuEvents (see PdfAnnotationViewer for full explanation).
	const lastHtmlSelectedTextRef = useRef<string | null>(null);

	useEffect(() => {
		const writeToClipboard = async (text: string) => {
			try {
				await tauriWriteText(text);
			} catch {
				try {
					await navigator.clipboard.writeText(text);
				} catch {
					// ignore — both clipboard methods failed
				}
			}
		};

		const handleMenuCopy = () => {
			const text = lastHtmlSelectedTextRef.current;
			if (!text) return;
			writeToClipboard(text);
		};

		const handleKeyDown = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || e.key !== "c") return;
			const target = e.target as HTMLElement | null;
			const inInput =
				target?.tagName === "INPUT" ||
				target?.tagName === "TEXTAREA" ||
				target?.isContentEditable;
			if (inInput) return;

			const text = lastHtmlSelectedTextRef.current;
			if (!text) return;
			e.preventDefault();
			writeToClipboard(text);
		};

		const handleCopy = (e: ClipboardEvent) => {
			const target = e.target as HTMLElement | null;
			const inInput =
				target?.tagName === "INPUT" ||
				target?.tagName === "TEXTAREA" ||
				target?.isContentEditable;
			if (inInput) return;

			const text = lastHtmlSelectedTextRef.current;
			if (!text) return;
			e.preventDefault();
			e.clipboardData?.setData("text/plain", text);
		};

		window.addEventListener("menu-copy", handleMenuCopy);
		document.addEventListener("keydown", handleKeyDown);
		document.addEventListener("copy", handleCopy);
		return () => {
			window.removeEventListener("menu-copy", handleMenuCopy);
			document.removeEventListener("keydown", handleKeyDown);
			document.removeEventListener("copy", handleCopy);
		};
	}, []);

	const postToIframe = useCallback((message: Record<string, unknown>) => {
		iframeRef.current?.contentWindow?.postMessage(message, "*");
	}, []);

	// Close popups when tool changes
	useEffect(() => {
		// Tool identity invalidates the prior selection popup.
		void activeTool;
		closePopups();
	}, [activeTool, closePopups]);

	// When this tab becomes active, re-push the cached headings to the global store
	// so the outline panel shows the correct headings for this tab.
	useEffect(() => {
		if (isActive && localHtmlHeadingsRef.current.length > 0) {
			// biome-ignore format: import() type assertion must stay on one line for TS
			useAnnotationStore.getState().setHtmlHeadings(localHtmlHeadingsRef.current as import("@/stores/annotationStore").HtmlHeadingItem[]);
		}
	}, [isActive]);

	// Fetch annotations on mount and when this tab becomes active
	useEffect(() => {
		if (paperId && isActive) fetchAnnotations(paperId);
	}, [paperId, isActive, fetchAnnotations]);

	// Set scrollToHighlight for side panel navigation
	useEffect(() => {
		const scrollFn = (highlight: ZoroHighlight) => {
			postToIframe({ type: "zr-html-scroll-to", annotationId: highlight.id });
		};
		setScrollToHighlight(scrollFn);
		return () => setScrollToHighlight(null);
	}, [setScrollToHighlight, postToIframe]);

	// Set scrollToHtmlHeading for outline panel navigation
	const setScrollToHtmlHeading = useAnnotationStore(
		(s) => s.setScrollToHtmlHeading,
	);
	useEffect(() => {
		const scrollFn = (headingId: string) => {
			postToIframe({ type: "zr-html-scroll-to-heading", headingId });
		};
		setScrollToHtmlHeading(scrollFn);
		return () => setScrollToHtmlHeading(null);
	}, [setScrollToHtmlHeading, postToIframe]);

	// Handle pending HTML citation jump from notes panel
	const pendingHtmlCitationJump = useAnnotationStore(
		(s) => s.pendingHtmlCitationJump,
	);
	useEffect(() => {
		if (!pendingHtmlCitationJump || !iframeReadyRef.current) return;
		postToIframe({
			type: "zr-html-scroll-to-position",
			position: JSON.parse(pendingHtmlCitationJump),
		});
		useAnnotationStore.getState().setPendingHtmlCitationJump(null);
	}, [pendingHtmlCitationJump, postToIframe]);

	// Handle pending HTML annotation scroll (from side panel when switching from PDF to HTML mode)
	const pendingHtmlAnnotationScrollId = useAnnotationStore(
		(s) => s.pendingHtmlAnnotationScrollId,
	);
	useEffect(() => {
		if (!pendingHtmlAnnotationScrollId || !iframeReadyRef.current) return;
		setTimeout(() => {
			postToIframe({
				type: "zr-html-scroll-to",
				annotationId: pendingHtmlAnnotationScrollId,
			});
			useAnnotationStore.getState().setPendingHtmlAnnotationScrollId(null);
		}, 300);
	}, [pendingHtmlAnnotationScrollId, postToIframe]);

	// Listen for incremental translation insertions and inject into iframe
	useEffect(() => {
		if (!paperId) return;
		const unlistenPromise = listen<{
			paperId: string;
			tag: string;
			originalTextSnippet: string;
			translationHtml: string;
		}>("html-translation-insert", (event) => {
			if (event.payload.paperId !== paperId) return;
			postToIframe({
				type: "zr-html-insert-translation",
				tag: event.payload.tag,
				originalTextSnippet: event.payload.originalTextSnippet,
				translationHtml: event.payload.translationHtml,
			});
		});
		return () => {
			unlistenPromise.then((fn) => fn());
		};
	}, [paperId, postToIframe]);

	// Send tool state to iframe whenever it changes
	useEffect(() => {
		if (!iframeReadyRef.current) return;
		postToIframe({
			type: "zr-html-set-tool",
			tool: activeTool,
			color: activeColor,
			inkStrokeWidth,
			inkEraserActive,
		});
	}, [activeTool, activeColor, inkStrokeWidth, inkEraserActive, postToIframe]);

	// Sync display mode (original / bilingual / translated) to iframe
	const displayMode = useTranslationStore((s) => s.displayMode);
	useEffect(() => {
		if (!iframeReadyRef.current) return;
		postToIframe({ type: "zr-html-set-display-mode", mode: displayMode });
	}, [displayMode, postToIframe]);

	// Sync bilingual layout (interleaved / side-by-side) to iframe
	useEffect(() => {
		if (!iframeReadyRef.current) return;
		postToIframe({
			type: "zr-html-set-bilingual-layout",
			layout: bilingualLayout,
		});
	}, [bilingualLayout, postToIframe]);

	// Send annotations to iframe whenever they change
	useEffect(() => {
		if (!iframeReadyRef.current) return;
		const htmlAnns = annotations
			.filter((a) => {
				const pos = a.position as unknown as Record<string, unknown>;
				return pos?.format === "html";
			})
			.map((a) => ({
				id: a.id,
				type: a.type,
				color: a.color,
				comment: a.comment.text,
				position: a.position,
			}));
		postToIframe({
			type: "zr-html-restore-annotations",
			annotations: htmlAnns,
		});
	}, [annotations, postToIframe]);

	// Apply store zoomLevel as CSS zoom to iframe content
	useEffect(() => {
		const doc = iframeRef.current?.contentDocument;
		if (doc?.documentElement) {
			doc.documentElement.style.zoom = String(zoomLevel);
		}
	}, [zoomLevel]);

	const applyDarkModeToIframe = useCallback((dark: boolean) => {
		const doc = iframeRef.current?.contentDocument;
		if (!doc) return;

		let style = doc.getElementById("zr-dark-mode") as HTMLStyleElement | null;
		if (!style) {
			style = doc.createElement("style");
			style.id = "zr-dark-mode";
			(doc.head || doc.documentElement).appendChild(style);
		}

		if (!dark) {
			style.textContent = "";
			doc.documentElement.classList.remove("zr-dark");
			return;
		}

		doc.documentElement.classList.add("zr-dark");
		style.textContent = `
			:root, html {
				background-color: #1b1b1f !important;
				color-scheme: dark !important;
			}
			body {
				background-color: #1b1b1f !important;
				color: #d4d4d8 !important;
			}
			*, *::before, *::after {
				color: #d4d4d8 !important;
				border-color: #3f3f46 !important;
				text-decoration-color: #666 !important;
			}
			a, a:link, a:visited {
				color: #7dd3fc !important;
			}
			div, section, article, main, aside, nav, header, footer,
			figure, details, blockquote, ol, ul, dl, p,
			span, b, i, em, strong, small, label, legend,
			figcaption, caption, summary,
			h1, h2, h3, h4, h5, h6, li, dt, dd, table, tr, td {
				background-color: transparent !important;
			}
			pre, code, kbd, samp, .ltx_listing {
				background-color: #262630 !important;
			}
			th {
				background-color: #262630 !important;
			}
			hr {
				background-color: #3f3f46 !important;
			}
			input, textarea, select, button {
				background-color: #262630 !important;
			}
			/* MathJax v2 & v3 */
			.MathJax path, .MathJax rect, .MathJax line,
			.MathJax_SVG path, .MathJax_SVG rect,
			mjx-container path, mjx-container rect, mjx-container line {
				fill: currentColor !important;
			}
			/* Scrollbar */
			html {
				scrollbar-color: #555 #1b1b1f;
			}
			::-webkit-scrollbar { background: #1b1b1f; width: 8px; }
			::-webkit-scrollbar-thumb { background: #555; border-radius: 4px; }
			::-webkit-scrollbar-thumb:hover { background: #666; }
			/* Translation blocks */
			.zr-translation-block {
				border-color: #4b5563 !important;
			}
			.zr-translation-block,
			.zr-translation-block[data-zotero-translation] * {
				color: #c8cfd8 !important;
			}
			/* Ink SVG stays as-is */
			.zr-ink-svg, .zr-ink-svg * {
				color: initial !important;
			}
		`;
	}, []);

	const applyTypographyToIframe = useCallback((typo: HtmlReaderTypography) => {
		const doc = iframeRef.current?.contentDocument;
		if (!doc) return;

		let style = doc.getElementById("zr-typography") as HTMLStyleElement | null;
		if (!style) {
			style = doc.createElement("style");
			style.id = "zr-typography";
			(doc.head || doc.documentElement).appendChild(style);
		}

		style.textContent = buildTypographyCss(typo);
	}, []);

	useEffect(() => {
		applyDarkModeToIframe(isDark);
	}, [isDark, applyDarkModeToIframe]);

	useEffect(() => {
		applyTypographyToIframe(htmlReaderTypography);
	}, [htmlReaderTypography, applyTypographyToIframe]);

	const handleIframeLoad = useCallback(() => {
		const doc = iframeRef.current?.contentDocument;
		if (doc?.documentElement) {
			doc.documentElement.style.zoom = String(
				useAnnotationStore.getState().zoomLevel,
			);
		}
		applyDarkModeToIframe(isDark);
		applyTypographyToIframe(useUiStore.getState().htmlReaderTypography);
	}, [applyDarkModeToIframe, applyTypographyToIframe, isDark]);

	// Listen for messages from the iframe
	useEffect(() => {
		if (!paperId) return;
		const handler = async (event: MessageEvent) => {
			if (
				!isReaderMessage(
					event,
					iframeRef.current?.contentWindow,
					window.location.origin,
					iframeSession,
				)
			)
				return;
			const data = event.data;

			switch (data.type) {
				case "zr-html-annotation-ready": {
					iframeReadyRef.current = true;
					// Send current tool state
					const state = useAnnotationStore.getState();
					postToIframe({
						type: "zr-html-set-tool",
						tool: state.activeTool,
						color: state.activeColor,
						inkStrokeWidth: state.inkStrokeWidth,
						inkEraserActive: state.inkEraserActive,
					});
					// Send existing annotations
					const htmlAnns = state.annotations
						.filter((a) => {
							const pos = a.position as unknown as Record<string, unknown>;
							return pos?.format === "html";
						})
						.map((a) => ({
							id: a.id,
							type: a.type,
							color: a.color,
							comment: a.comment.text,
							position: a.position,
						}));
					postToIframe({
						type: "zr-html-restore-annotations",
						annotations: htmlAnns,
					});
					// Consume pending annotation scroll (set when switching from PDF to HTML mode)
					const pendingScrollId = state.pendingHtmlAnnotationScrollId;
					if (pendingScrollId) {
						setTimeout(() => {
							postToIframe({
								type: "zr-html-scroll-to",
								annotationId: pendingScrollId,
							});
							useAnnotationStore
								.getState()
								.setPendingHtmlAnnotationScrollId(null);
						}, 500);
					}
					// Apply zoom and dark mode here because onLoad may not fire
					// reliably when using srcDoc (load event can fire synchronously
					// before React attaches the listener)
					const iframeDoc = iframeRef.current?.contentDocument;
					if (iframeDoc?.documentElement) {
						iframeDoc.documentElement.style.zoom = String(state.zoomLevel);
					}
					applyDarkModeToIframe(
						document.documentElement.classList.contains("dark"),
					);
					applyTypographyToIframe(useUiStore.getState().htmlReaderTypography);
					// Send current display mode so iframe hides/shows translation blocks
					postToIframe({
						type: "zr-html-set-display-mode",
						mode: useTranslationStore.getState().displayMode,
					});
					// Send current bilingual layout
					postToIframe({
						type: "zr-html-set-bilingual-layout",
						layout: useUiStore.getState().bilingualLayout,
					});
					break;
				}

				case "zr-html-selection": {
					closePopups();
					lastHtmlSelectedTextRef.current = data.selectedText ?? null;
					if (data.tool === "cursor") {
						// Cursor mode: show the annotation toolbar popup
						const cr = data.clientRect;
						if (cr) {
							setSelectionPopup({
								x: cr.left,
								y: cr.top + cr.height + 4,
								position: data.position,
								selectedText: data.selectedText,
							});
						}
					} else {
						// Highlight/underline tool: auto-apply
						const positionJson = JSON.stringify(data.position);
						const result = await addHtmlAnnotation(
							paperId,
							data.tool as AnnotationType,
							useAnnotationStore.getState().activeColor,
							positionJson,
							data.selectedText,
							null,
						);
						if (result) {
							postToIframe({
								type: "zr-html-add-highlight",
								annotation: {
									id: result.id,
									type: result.type,
									color: result.color,
									comment: result.comment.text,
									position: result.position,
								},
							});
						}
					}
					break;
				}

				case "zr-html-annotation-click": {
					closePopups();
					const cr = data.clientRect;
					if (cr && data.annotationId) {
						setHighlightPopup({
							x: cr.left,
							y: cr.top + cr.height + 4,
							annotationId: data.annotationId,
						});
					}
					break;
				}

				case "zr-html-click-empty": {
					closePopups();
					lastHtmlSelectedTextRef.current = null;
					break;
				}

				case "zr-html-note-request": {
					const positionJson = JSON.stringify(data.position);
					const result = await addHtmlAnnotation(
						paperId,
						"note",
						useAnnotationStore.getState().activeColor,
						positionJson,
						data.selectedText,
						null,
					);
					if (result) {
						postToIframe({
							type: "zr-html-add-highlight",
							annotation: {
								id: result.id,
								type: result.type,
								color: result.color,
								comment: result.comment.text,
								position: result.position,
							},
						});
					}
					break;
				}

				case "zr-html-ink-stroke": {
					await addHtmlInkAnnotation(paperId, data.color, {
						strokes: [data.stroke],
						boundingRect: data.boundingRect,
						contentHeight: data.contentHeight,
					});
					break;
				}

				case "zr-html-ink-erase": {
					await deleteAnnotation(data.annotationId, paperId);
					break;
				}

				case "zr-translation-edit": {
					if (
						typeof data.blockIndex === "number" &&
						typeof data.newText === "string"
					) {
						try {
							await commands.saveHtmlTranslationEdit(
								paperId,
								data.blockIndex,
								data.newText,
							);
						} catch (e) {
							console.error("Failed to save translation edit:", e);
						}
					}
					break;
				}

				case "zr-open-url": {
					if (typeof data.url === "string" && /^https?:\/\//i.test(data.url)) {
						try {
							const { open } = await import("@tauri-apps/plugin-shell");
							await open(data.url);
						} catch (e) {
							console.error("Failed to open URL:", e);
						}
					}
					break;
				}

				case "zr-zoom-wheel": {
					if (typeof data.delta === "number") {
						const { zoomLevel: z, setZoomLevel: sz } =
							useAnnotationStore.getState();
						sz(z * (1 - data.delta * 0.002));
					}
					break;
				}

				case "zr-html-headings": {
					if (Array.isArray(data.headings)) {
						localHtmlHeadingsRef.current = data.headings;
						useAnnotationStore.getState().setHtmlHeadings(data.headings);
					}
					break;
				}
			}
		};
		window.addEventListener("message", handler);
		return () => {
			window.removeEventListener("message", handler);
			iframeReadyRef.current = false;
		};
	}, [
		paperId,
		iframeSession,
		postToIframe,
		addHtmlAnnotation,
		addHtmlInkAnnotation,
		deleteAnnotation,
		closePopups,
		applyDarkModeToIframe,
		applyTypographyToIframe,
	]);

	useEffect(() => {
		// A version change reloads the selected document identity.
		void version;
		if (!paperId) return;
		let cancelled = false;
		setLoading(true);
		setError(null);
		setHtmlContent(null);

		(async () => {
			try {
				const htmlPath = await commands.getPaperHtmlPath(paperId);
				const data = await readFile(htmlPath);
				if (cancelled) return;
				const text = new TextDecoder().decode(data);
				// Extract directory path for resolving relative image paths
				const dirPath = htmlPath.substring(0, htmlPath.lastIndexOf("/") + 1);
				setHtmlBasePath(dirPath);
				setHtmlContent(text);
			} catch (e) {
				if (!cancelled) {
					setError(String(e));
				}
			} finally {
				if (!cancelled) {
					setLoading(false);
				}
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [paperId, version]);

	if (loading) {
		return (
			<div className="flex h-full items-center justify-center text-muted-foreground">
				<Loader2 className="h-6 w-6 animate-spin" />
			</div>
		);
	}

	if (error) {
		return (
			<div className="flex h-full items-center justify-center text-muted-foreground">
				<div className="text-center">
					<Globe className="mx-auto mb-4 h-16 w-16" />
					<p className="text-sm">{error}</p>
				</div>
			</div>
		);
	}

	if (htmlContent) {
		const editScript = `
<script>
(function() {
  document.addEventListener('click', function(e) {
    var link = e.target.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href') || '';
    if (href.startsWith('#')) {
      e.preventDefault();
      var id = href.slice(1);
      var target = document.getElementById(id) || document.querySelector('[name="' + id + '"]');
      if (target) target.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    e.preventDefault();
    if (href.startsWith('http://') || href.startsWith('https://')) {
      window.parent.postMessage({ type: 'zr-open-url', url: href }, '*');
    }
  }, true);

  var inGesture = false;
  var pzoom = 1;
  var lockedWidth = 0;
  var anchorCx = 0, anchorCy = 0;
  var ptrX = 0, ptrY = 0;
  var _bilingualLayout = 'interleaved';

  function applyPinchZoom() {
    var b = document.body;
    if (pzoom === 1) {
      b.style.transform = '';
      b.style.transformOrigin = '';
      if (lockedWidth) { b.style.width = ''; lockedWidth = 0; }
      return;
    }
    if (!lockedWidth) {
      lockedWidth = b.offsetWidth;
      b.style.width = lockedWidth + 'px';
    }
    b.style.transformOrigin = '0 0';
    b.style.transform = 'scale(' + pzoom + ')';
  }

  document.addEventListener('wheel', function(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (inGesture) return;
    window.parent.postMessage({ type: 'zr-zoom-wheel', delta: e.deltaY }, '*');
  }, { passive: false });
  var gBase = 1;
  document.addEventListener('gesturestart', function(e) {
    e.preventDefault();
    inGesture = true;
    gBase = pzoom;
    ptrX = e.clientX || 0;
    ptrY = e.clientY || 0;
    anchorCx = (ptrX + window.scrollX) / (pzoom || 1);
    anchorCy = (ptrY + window.scrollY) / (pzoom || 1);
  }, { passive: false });
  document.addEventListener('gesturechange', function(e) {
    e.preventDefault();
    if (e.clientX != null) { ptrX = e.clientX; ptrY = e.clientY; }
    pzoom = Math.max(0.25, Math.min(5, gBase * e.scale));
    applyPinchZoom();
    if (pzoom !== 1) {
      window.scrollTo(anchorCx * pzoom - ptrX, anchorCy * pzoom - ptrY);
    }
  }, { passive: false });
  document.addEventListener('gestureend', function(e) {
    e.preventDefault();
    setTimeout(function() { inGesture = false; }, 100);
  }, { passive: false });

  // Display mode control: show/hide translation blocks and original text
  window.addEventListener('message', function(e) {
    var data = e.data;
    if (!data || data.type !== 'zr-html-set-display-mode') return;
    var mode = data.mode; // 'original' | 'bilingual' | 'translated'
    var styleId = 'zr-display-mode-style';
    var style = document.getElementById(styleId);
    if (!style) {
      style = document.createElement('style');
      style.id = styleId;
      (document.head || document.documentElement).appendChild(style);
    }
    if (mode === 'original') {
      style.textContent = '.zr-translation-block { display: none !important; }';
    } else if (mode === 'translated') {
      style.textContent = '[data-zotero-translation="true"]:not(.zr-translation-block) { display: none !important; }';
    } else {
      style.textContent = '';
    }
  });

  window.addEventListener('message', function(e) {
    var data = e.data;
    if (!data || data.type !== 'zr-html-insert-translation') return;
    var tag = data.tag;
    var snippet = data.originalTextSnippet;
    var html = data.translationHtml;
    if (!document.getElementById('zotero-arxiv-translation-style')) {
      var style = document.createElement('style');
      style.id = 'zotero-arxiv-translation-style';
      style.textContent = '.zr-translation-block { border: 1.5px dashed #9ca3af; border-radius: 6px; padding: 8px 12px; margin-top: 6px; margin-bottom: 4px; } .zr-translation-block, .zr-translation-block[data-zotero-translation] * { color: #374151; } html.zr-dark .zr-translation-block { border-color: #4b5563; } html.zr-dark .zr-translation-block, html.zr-dark .zr-translation-block[data-zotero-translation] * { color: #c8cfd8 !important; }';
      (document.head || document.documentElement).appendChild(style);
    }
    var elements = document.querySelectorAll(tag);
    for (var i = 0; i < elements.length; i++) {
      var el = elements[i];
      if (el.getAttribute('data-zotero-translation') === 'true') continue;
      if (el.classList.contains('zr-translation-block')) continue;
      var text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      var norm = snippet.replace(/\\s+/g, ' ').trim();
      if (text.indexOf(norm) < 0) continue;
      el.setAttribute('data-zotero-translation', 'true');
      var temp = document.createElement('div');
      temp.innerHTML = html;
      var newEl = temp.firstElementChild;
      if (newEl && el.parentNode) {
        el.parentNode.insertBefore(newEl, el.nextSibling);
        if (_bilingualLayout === 'side-by-side') {
          _wrapPair(el, newEl);
        }
      }
      break;
    }
  });

  // Helper: wrap an original+translation pair in a flex container
  function _wrapPair(origEl, transEl) {
    if (origEl.parentNode && origEl.parentNode.classList && origEl.parentNode.classList.contains('zr-bilingual-pair')) return;
    var wrapper = document.createElement('div');
    wrapper.className = 'zr-bilingual-pair';
    origEl.parentNode.insertBefore(wrapper, origEl);
    wrapper.appendChild(origEl);
    wrapper.appendChild(transEl);
  }

  // Bilingual layout: side-by-side vs interleaved
  window.addEventListener('message', function(e) {
    var data = e.data;
    if (!data || data.type !== 'zr-html-set-bilingual-layout') return;
    var layout = data.layout;
    _bilingualLayout = layout;

    var styleId = 'zr-bilingual-layout-style';
    var style = document.getElementById(styleId);
    if (!style) {
      style = document.createElement('style');
      style.id = styleId;
      (document.head || document.documentElement).appendChild(style);
    }

    if (layout === 'side-by-side') {
      style.textContent = '.zr-bilingual-pair { display: flex; gap: 16px; align-items: flex-start; } .zr-bilingual-pair > * { flex: 1; min-width: 0; } .zr-bilingual-pair .zr-translation-block { margin-top: 0; }';
      // Wrap existing pairs
      var originals = document.querySelectorAll('[data-zotero-translation="true"]:not(.zr-translation-block)');
      for (var i = 0; i < originals.length; i++) {
        var orig = originals[i];
        if (orig.parentNode && orig.parentNode.classList && orig.parentNode.classList.contains('zr-bilingual-pair')) continue;
        var trans = orig.nextElementSibling;
        if (trans && trans.classList.contains('zr-translation-block')) {
          _wrapPair(orig, trans);
        }
      }
    } else {
      style.textContent = '';
      // Unwrap all pairs
      var pairs = document.querySelectorAll('.zr-bilingual-pair');
      for (var j = 0; j < pairs.length; j++) {
        var pair = pairs[j];
        var parent = pair.parentNode;
        while (pair.firstChild) {
          parent.insertBefore(pair.firstChild, pair);
        }
        parent.removeChild(pair);
      }
    }
  });

  document.addEventListener('dblclick', function(e) {
    var block = e.target.closest('.zr-translation-block');
    if (!block || block.querySelector('textarea')) return;
    var blocks = Array.from(document.querySelectorAll('.zr-translation-block'));
    var index = blocks.indexOf(block);
    if (index < 0) return;
    var original = block.textContent || '';
    block.textContent = '';
    var ta = document.createElement('textarea');
    ta.value = original;
    ta.style.cssText = 'width:100%;min-height:120px;box-sizing:border-box;font-size:0.95em;line-height:1.5;padding:6px;border:2px solid #4a6cf7;border-radius:4px;';
    block.appendChild(ta);
    ta.focus();
    ta.select();
    var saved = false;
    function commit() {
      if (saved) return;
      saved = true;
      var newText = ta.value.trim() || original;
      block.textContent = newText;
      window.parent.postMessage({ type: 'zr-translation-edit', blockIndex: index, newText: newText }, '*');
    }
    ta.addEventListener('keydown', function(ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); commit(); }
      if (ev.key === 'Escape') { ev.preventDefault(); block.textContent = original; saved = true; }
    });
    ta.addEventListener('blur', function() { commit(); });
  }, true);
})();
</script>`;

		const annotationScript = getHtmlAnnotationScript();

		// Resolve relative image/source paths to local asset URLs so that
		// images that were not inlined as base64 during fetch can still load.
		let resolvedHtml = htmlContent;
		if (htmlBasePath) {
			resolvedHtml = resolvedHtml.replace(
				/(<(?:img|source)\b[^>]*\b(?:src|srcset))\s*=\s*(["'])(?!data:|https?:\/\/|\/\/|blob:)([^"']+)\2/gi,
				(_match, prefix, quote, relPath) => {
					const absPath = htmlBasePath + relPath;
					const assetUrl = convertFileSrc(absPath);
					return `${prefix}=${quote}${assetUrl}${quote}`;
				},
			);
		}

		const safeDocument = new DOMParser().parseFromString(
			resolvedHtml,
			"text/html",
		);
		for (const node of safeDocument.querySelectorAll(
			"script, iframe, frame, object, embed, base, meta[http-equiv]",
		))
			node.remove();
		for (const element of safeDocument.querySelectorAll("*")) {
			for (const attr of Array.from(element.attributes)) {
				if (
					/^on/i.test(attr.name) ||
					/^(?:javascript|vbscript):/i.test(
						Array.from(attr.value)
							.filter((c) => c.charCodeAt(0) > 32 && c.trim())
							.join(""),
					)
				)
					element.removeAttribute(attr.name);
			}
		}
		const nonce = iframeSession;
		const csp = safeDocument.createElement("meta");
		csp.httpEquiv = "Content-Security-Policy";
		csp.content = `script-src 'nonce-${nonce}'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`;
		safeDocument.head.prepend(csp);
		const trusted = `${editScript}${annotationScript}`
			.replace(/<script>/g, `<script nonce="${nonce}">`)
			.replace(
				/window\.parent\.postMessage\(\{/g,
				`window.parent.postMessage({zoroSession:"${nonce}",`,
			);
		const injected = `<!doctype html>${safeDocument.documentElement.outerHTML.replace("</body>", `${trusted}</body>`)}`;

		return (
			<div className="h-full w-full relative">
				<iframe
					ref={iframeRef}
					srcDoc={injected}
					sandbox="allow-same-origin allow-scripts"
					title={t("reader.htmlReader")}
					className="h-full w-full border-0"
					onLoad={handleIframeLoad}
				/>
				{selectionPopup && paperId && (
					<div
						className="absolute z-50"
						style={{ left: selectionPopup.x, top: selectionPopup.y }}
					>
						<AnnotationToolbar
							onConfirm={async (
								type: AnnotationType,
								color: string,
								comment: string,
							) => {
								const positionJson = JSON.stringify(selectionPopup.position);
								const result = await addHtmlAnnotation(
									paperId,
									type,
									color,
									positionJson,
									selectionPopup.selectedText,
									comment || null,
								);
								if (result) {
									postToIframe({
										type: "zr-html-add-highlight",
										annotation: {
											id: result.id,
											type: result.type,
											color: result.color,
											comment: result.comment.text,
											position: result.position,
										},
									});
								}
								setSelectionPopup(null);
							}}
							onCancel={() => setSelectionPopup(null)}
							selectedText={selectionPopup.selectedText}
							onCite={() => {
								useNoteStore.getState().setCitationClipboard({
									format: "html",
									selectedText: selectionPopup.selectedText,
									position: JSON.stringify(selectionPopup.position),
									pageNumber: 0,
								});
								setSelectionPopup(null);
							}}
						/>
						<ResearchSelection
							paperId={paperId}
							text={selectionPopup.selectedText}
							html
							onClose={() => setSelectionPopup(null)}
						/>
					</div>
				)}
				{highlightPopup &&
					(() => {
						const ann = annotations.find(
							(a) => a.id === highlightPopup.annotationId,
						);
						if (!ann) return null;
						return (
							<div
								className="absolute z-50"
								style={{ left: highlightPopup.x, top: highlightPopup.y }}
							>
								<HighlightPopup
									highlight={ann}
									onClose={() => setHighlightPopup(null)}
									onCite={() => {
										useNoteStore.getState().setCitationClipboard({
											format: "html",
											selectedText: ann.selectedText ?? "",
											position: JSON.stringify(ann.position),
											pageNumber: 0,
										});
										setHighlightPopup(null);
									}}
								/>
							</div>
						);
					})()}
			</div>
		);
	}

	return (
		<div className="flex h-full items-center justify-center text-muted-foreground">
			Loading...
		</div>
	);
}
