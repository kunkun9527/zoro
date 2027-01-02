// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { messageType } from "../lib/capture";
import type { DetectionResult } from "../lib/types";
import { detectArxiv } from "./detectors/arxiv";
import { detectDoi } from "./detectors/doi";
import { detectGeneric } from "./detectors/generic";

function detectPaper(): DetectionResult {
	const url = window.location.href;

	// Try detectors in priority order
	const arxivResult = detectArxiv(url, document);
	if (arxivResult.detected) return arxivResult;

	const doiResult = detectDoi(url, document);
	if (doiResult.detected) return doiResult;

	const genericResult = detectGeneric(url, document);
	if (genericResult.detected) return genericResult;

	return { detected: false, source: "none" };
}

// Run detection and send result to background
const result = detectPaper();

if (result.detected && result.metadata) {
	chrome.runtime.sendMessage({
		type: "PAPER_DETECTED",
		metadata: result.metadata,
		source: result.source,
	});
}

// Listen for requests from popup
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (messageType(message) === "GET_PAPER_METADATA") {
		const result = detectPaper();
		sendResponse({ ...result, pageUrl: window.location.href });
	}
	if (messageType(message) === "GET_PAGE_HTML") {
		// Get the full page HTML for saving
		const html = document.documentElement.outerHTML;
		sendResponse({ html, pageUrl: window.location.href });
	}
	return false; // All responses are synchronous.
});
