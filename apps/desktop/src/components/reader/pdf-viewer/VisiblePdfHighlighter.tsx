// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { type IHighlight, PdfHighlighter } from "react-pdf-highlighter";
import { hasViewerLayout, scheduleVisibleScale } from "./visibleScaleScheduler";

/** The library's public class schedules auto-scale on ResizeObserver and
 * window resize; hidden retained tabs have no offsetParent. Keep the native
 * PDF.js render queue and library scale logic, but give scale work a visible
 * layout boundary. No library patch, lockfile change, or console filtering. */
export class VisiblePdfHighlighter<
	T extends IHighlight,
> extends PdfHighlighter<T> {
	constructor(props: ConstructorParameters<typeof PdfHighlighter<T>>[0]) {
		super(props);
		const handleScale = this.handleScaleValue;
		const visible = () => hasViewerLayout(this.containerNode);
		this.handleScaleValue = () => {
			if (visible()) handleScale();
		};
		this.debouncedScaleValue = scheduleVisibleScale(visible, handleScale);
		this.resizeObserver?.disconnect();
		if (typeof ResizeObserver !== "undefined")
			this.resizeObserver = new ResizeObserver(this.debouncedScaleValue);
	}
}
