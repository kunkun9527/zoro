// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import type { HtmlReaderTypography } from "@/stores/uiStore";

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

export function buildTypographyCss(typo: HtmlReaderTypography): string {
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

/** Keep host path spelling; relative assets may use POSIX or Windows paths. */
export function htmlDirectoryPath(path: string): string {
	return path.slice(
		0,
		Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
	);
}
