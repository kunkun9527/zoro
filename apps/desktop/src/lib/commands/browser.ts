// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export const createBrowserWebview = (
	label: string,
	url: string,
	x: number,
	y: number,
	width: number,
	height: number,
) =>
	invoke<void>("create_browser_webview", { label, url, x, y, width, height });

export const closeBrowserWebview = (label: string) =>
	invoke<void>("close_browser_webview", { label });

export const showBrowserWebview = (label: string) =>
	invoke<void>("show_browser_webview", { label });

export const hideBrowserWebview = (label: string) =>
	invoke<void>("hide_browser_webview", { label });

export const hideAllBrowserWebviews = () =>
	invoke<void>("hide_all_browser_webviews");

export const resizeBrowserWebview = (
	label: string,
	x: number,
	y: number,
	width: number,
	height: number,
) => invoke<void>("resize_browser_webview", { label, x, y, width, height });

export const browserNavigate = (label: string, url: string) =>
	invoke<void>("browser_navigate", { label, url });

export const browserGoBack = (label: string) =>
	invoke<void>("browser_go_back", { label });

export const browserGoForward = (label: string) =>
	invoke<void>("browser_go_forward", { label });

export const browserReload = (label: string) =>
	invoke<void>("browser_reload", { label });

export const browserGetUrl = (label: string) =>
	invoke<string>("browser_get_url", { label });

export const browserSetDarkMode = (dark: boolean) =>
	invoke<void>("browser_set_dark_mode", { dark });
