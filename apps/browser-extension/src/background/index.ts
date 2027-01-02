// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { messageType, parsePaperMetadata, readRecord } from "../lib/capture";
import type { PaperMetadata } from "../lib/types";
import { checkConnection } from "./connector";

// Track detected papers per tab
const detectedPapers = new Map<number, PaperMetadata>();

// Check connection on startup
checkConnection();

// Listen for paper detection from content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	const tabId = sender.tab?.id;
	if (messageType(message) === "PAPER_DETECTED" && tabId !== undefined) {
		const metadata = parsePaperMetadata(readRecord(message)?.metadata);
		if (!metadata) return false;
		detectedPapers.set(tabId, metadata);

		// Update badge to show paper detected
		chrome.action.setBadgeText({
			tabId,
			text: "1",
		});
		chrome.action.setBadgeBackgroundColor({
			tabId,
			color: "#3b82f6",
		});
	}

	if (messageType(message) === "GET_DETECTED_PAPER" && tabId !== undefined) {
		sendResponse(detectedPapers.get(tabId) || null);
	}

	return false;
});

// Clean up when tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
	detectedPapers.delete(tabId);
});

// Clean up when tab navigates
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
	if (changeInfo.url) {
		detectedPapers.delete(tabId);
		chrome.action.setBadgeText({ tabId, text: "" });
	}
});
