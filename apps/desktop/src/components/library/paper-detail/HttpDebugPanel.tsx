// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import type { HttpDebugInfo } from "@/lib/commands";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

export function HttpDebugPanel({
	debug,
	open,
	onToggle,
}: { debug: HttpDebugInfo; open: boolean; onToggle: () => void }) {
	const { t } = useTranslation();
	const requestLine = `${debug.method} ${debug.request_url}`;
	const requestHeaders = Object.entries(debug.request_headers)
		.map(([k, v]) => `${k}: ${v}`)
		.join("\n");
	const responseLine = `HTTP ${debug.status_code} (final: ${debug.final_url})`;
	const responseHeaders = Object.entries(debug.response_headers)
		.map(([k, v]) => `${k}: ${v}`)
		.join("\n");

	const raw = [
		`> ${requestLine}`,
		...requestHeaders.split("\n").map((h) => `> ${h}`),
		"",
		`< ${responseLine}`,
		...responseHeaders.split("\n").map((h) => `< ${h}`),
		"",
		debug.body,
	].join("\n");

	return (
		<div className="border border-muted rounded-md overflow-hidden">
			<button
				type="button"
				className="flex items-center gap-1 w-full px-2 py-1 text-[10px] font-medium text-muted-foreground hover:bg-muted/50 transition-colors"
				onClick={onToggle}
			>
				<ChevronRight
					className={`h-3 w-3 transition-transform ${open ? "rotate-90" : ""}`}
				/>
				{t("reader.rawHttp")}
			</button>
			{open && (
				<pre className="text-[10px] font-mono leading-relaxed bg-muted/30 p-2 overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap break-all border-t border-muted">
					{raw}
				</pre>
			)}
		</div>
	);
}
