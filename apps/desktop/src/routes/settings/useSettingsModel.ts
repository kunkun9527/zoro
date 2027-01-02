// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import * as commands from "@/lib/commands";
import type {
	AiConfigResponse,
	AiProviderResponse,
	StorageInfoResponse,
	SyncConfig,
	SyncStatus,
} from "@/lib/commands";
import { emptyModelOverrides } from "@/lib/desktopPreferences";
import { logger } from "@/lib/logger";
import { RevisionFence } from "@/lib/revisionFence";
import { FieldRevisions, providerDisplayName } from "@/lib/settingsDraft";
import { confirmAction } from "@/lib/utils";
import { usePluginStore } from "@/plugins/pluginStore";
import { useLabStore } from "@/stores/labStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { useTabStore } from "@/stores/tabStore";
import { useTranslationStore } from "@/stores/translationStore";
import { useUiStore } from "@/stores/uiStore";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ALL_NAV_ITEMS,
	NAV_GROUPS,
	type NavItem,
	type SettingsSection,
	resolveLucideIcon,
} from "./navigation";
import { useDraftField } from "./useDraftField";

export function useSettingsModel() {
	const aiDraft = useRef(new FieldRevisions()).current;
	const retentionDraft = useRef(new FieldRevisions()).current;
	const retentionQueue = useRef<Promise<void>>(Promise.resolve());

	const { t } = useTranslation();

	// Map internal model IDs to user-friendly display names
	const modelDisplayName = useCallback(
		(id: string) =>
			id === "__lab_auto__" ? `✨ ${t("settings.labAutoModelName")}` : id,
		[t],
	);

	// Read initial section from tab's settingsSection (e.g. navigating from reader)
	const settingsTab = useTabStore((s) =>
		s.tabs.find((tab) => tab.id === "settings"),
	);
	const [section, setSection] = useState<SettingsSection>(
		settingsTab?.settingsSection === "ai-mcp"
			? "ai-cli"
			: settingsTab?.settingsSection || "ai-general",
	);

	// When the settingsSection on the tab changes (e.g. reader opens settings to a specific section), sync it
	useEffect(() => {
		if (settingsTab?.settingsSection) {
			setSection(
				settingsTab.settingsSection === "ai-mcp"
					? "ai-cli"
					: settingsTab.settingsSection,
			);
		}
	}, [settingsTab?.settingsSection]);

	// Dynamic plugin settings contributions
	const plugins = usePluginStore((s) => s.plugins);
	const loadedModules = usePluginStore((s) => s.loadedModules);
	const getContributions = usePluginStore((s) => s.getContributionsForSlot);

	const pluginSettingsContribs = useMemo(() => {
		void plugins;
		void loadedModules;
		return getContributions("settings");
	}, [plugins, loadedModules, getContributions]);

	// Build dynamic nav groups that include plugin settings entries
	const dynamicNavGroups = useMemo(() => {
		const pluginNavItems: NavItem[] = pluginSettingsContribs.map((c) => ({
			id: `plugin-settings-${c.pluginId}-${c.contribution.id}` as SettingsSection,
			labelKey: c.pluginName, // Use plugin name directly; t() falls back to key itself
			icon: resolveLucideIcon(
				(c.contribution as { icon?: string }).icon ?? "Puzzle",
			),
		}));

		return NAV_GROUPS.map((group) => {
			if (
				group.groupLabelKey === "settings.navPlugins" &&
				pluginNavItems.length > 0
			) {
				return { ...group, items: [...group.items, ...pluginNavItems] };
			}
			return group;
		});
	}, [pluginSettingsContribs]);

	const allDynamicNavItems = useMemo(
		() => dynamicNavGroups.flatMap((g) => g.items),
		[dynamicNavGroups],
	);

	const showUncategorized = useUiStore((s) => s.showUncategorized);
	const setShowUncategorized = useUiStore((s) => s.setShowUncategorized);
	const debugMode = useUiStore((s) => s.debugMode);
	const setDebugMode = useUiStore((s) => s.setDebugMode);
	const disableNativeContextMenu = useUiStore(
		(s) => s.disableNativeContextMenu,
	);
	const setDisableNativeContextMenu = useUiStore(
		(s) => s.setDisableNativeContextMenu,
	);
	const showBackgroundTasks = useUiStore((s) => s.showBackgroundTasks);
	const setShowBackgroundTasks = useUiStore((s) => s.setShowBackgroundTasks);

	// Log persistence config
	const [logToFile, setLogToFile] = useState(true);
	const [closeToTray, setCloseToTray] = useState<boolean | null>(null);
	const [traySaving, setTraySaving] = useState(false);
	const [trayError, setTrayError] = useState("");
	const [resettingModels, setResettingModels] = useState(false);
	const [resetModelStatus, setResetModelStatus] = useState("");
	const aiSaveQueue = useRef<Promise<void>>(Promise.resolve());
	const [logRetentionDays, setLogRetentionDays] = useState(7);
	const [logConfigLoaded, setLogConfigLoaded] = useState(false);

	// Network proxy config
	const [proxyEnabled, setProxyEnabled] = useState(false);
	const [proxyUrl, setProxyUrl] = useState("");
	const [proxyNoProxy, setProxyNoProxy] = useState("");
	const [proxyConfigLoaded, setProxyConfigLoaded] = useState(false);
	const proxyUrlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const noProxyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const aiSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pdfSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const chatSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const retentionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
		null,
	);
	const aiConfigLoadedRef = useRef(false);
	const chatConfigLoadedRef = useRef(false);
	const storageInfoLoadedRef = useRef(false);
	const pdfConfigLoadedRef = useRef(false);
	const [pdfHydrated, setPdfHydrated] = useState(false);
	const pdfFence = useRef(new RevisionFence());
	const pdfSaveQueue = useRef<Promise<void>>(Promise.resolve());
	const pdfArgsEdited = useRef(false);
	const markPdfDirty = () => {
		pdfFence.current.edit();
	};
	const [proxyTestUrl, setProxyTestUrl] = useState("https://www.google.com");
	const [proxyTesting, setProxyTesting] = useState(false);
	const [proxyTestResult, setProxyTestResult] = useState<{
		success: boolean;
		status: number | null;
		latencyMs: number;
		error: string | null;
	} | null>(null);

	// HTML fetch config
	const [autoFetchArxivHtml, setAutoFetchArxivHtml] = useState(false);
	const [htmlFetchConcurrency, setHtmlFetchConcurrency] = useState(2);
	const [htmlFetchDelaySecs, setHtmlFetchDelaySecs] = useState(3);
	const [htmlFetchConfigLoaded, setHtmlFetchConfigLoaded] = useState(false);
	const [fetchAllMissingLoading, setFetchAllMissingLoading] = useState(false);
	const [fetchAllMissingResult, setFetchAllMissingResult] = useState<
		number | null
	>(null);

	const theme = useUiStore((s) => s.theme);
	const setTheme = useUiStore((s) => s.setTheme);
	const confirmBeforeDelete = useUiStore((s) => s.confirmBeforeDelete);
	const setConfirmBeforeDelete = useUiStore((s) => s.setConfirmBeforeDelete);
	const defaultView = useUiStore((s) => s.defaultView);
	const setDefaultView = useUiStore((s) => s.setDefaultView);
	const defaultListMode = useUiStore((s) => s.defaultListMode);
	const setDefaultListMode = useUiStore((s) => s.setDefaultListMode);
	const defaultSortBy = useUiStore((s) => s.defaultSortBy);
	const setDefaultSortBy = useUiStore((s) => s.setDefaultSortBy);
	const defaultSortOrder = useUiStore((s) => s.defaultSortOrder);
	const setDefaultSortOrder = useUiStore((s) => s.setDefaultSortOrder);
	const resetColumns = useUiStore((s) => s.resetColumns);
	const citationPreviewMode = useUiStore((s) => s.citationPreviewMode);
	const setCitationPreviewMode = useUiStore((s) => s.setCitationPreviewMode);
	const terminalFontSize = useUiStore((s) => s.terminalFontSize);
	const setTerminalFontSize = useUiStore((s) => s.setTerminalFontSize);
	const language = useUiStore((s) => s.language);
	const setLanguage = useUiStore((s) => s.setLanguage);
	const uiScale = useUiStore((s) => s.uiScale);
	const setUiScale = useUiStore((s) => s.setUiScale);
	const htmlReaderTypography = useUiStore((s) => s.htmlReaderTypography);
	const setHtmlReaderTypography = useUiStore((s) => s.setHtmlReaderTypography);
	const resetHtmlReaderTypography = useUiStore(
		(s) => s.resetHtmlReaderTypography,
	);
	const bilingualLayout = useUiStore((s) => s.bilingualLayout);
	const setBilingualLayout = useUiStore((s) => s.setBilingualLayout);

	// Lab store — Free LLM Proxy
	const labEnabled = useLabStore((s) => s.enabled);
	const labProxyStatus = useLabStore((s) => s.proxyStatus);
	const labInitialize = useLabStore((s) => s.initialize);

	const subscriptions = useLibraryStore((s) => s.subscriptions);
	const fetchSubscriptions = useLibraryStore((s) => s.fetchSubscriptions);
	const exportBibtex = useLibraryStore((s) => s.exportBibtex);
	const collections = useLibraryStore((s) => s.collections);
	const tags = useLibraryStore((s) => s.tags);
	const fetchCollections = useLibraryStore((s) => s.fetchCollections);
	const fetchTags = useLibraryStore((s) => s.fetchTags);

	const [connectorStatus, setConnectorStatus] = useState<{
		enabled: boolean;
		port: number;
		running: boolean;
		zotero_compat_enabled: boolean;
		zotero_compat_port: number;
		zotero_compat_running: boolean;
		zotero_compat_error: string | null;
	} | null>(null);
	const [exportResult, setExportResult] = useState<string | null>(null);
	const [zoteroCompatSaving, setZoteroCompatSaving] = useState(false);
	const [storageInfo, setStorageInfo] = useState<StorageInfoResponse | null>(
		null,
	);
	const [retentionDays, setRetentionDays, hydrateRetentionDays] = useDraftField(
		7,
		retentionDraft,
		"retentionDays",
	);
	const [, setRetentionSaving] = useState(false);
	const [clearingCache, setClearingCache] = useState(false);
	const [changingDataDir, setChangingDataDir] = useState(false);
	const [zoteroImportOpen, setZoteroImportOpen] = useState(false);

	// Sync state
	const [syncUrl, setSyncUrl] = useState("");
	const [syncUsername, setSyncUsername] = useState("");
	const [syncPassword, setSyncPassword] = useState("");
	const [syncPasswordSet, setSyncPasswordSet] = useState(false);
	const [syncRemotePath, setSyncRemotePath] = useState("/");
	const [syncEnabled, setSyncEnabled] = useState(false);
	const [syncInterval, setSyncInterval] = useState(5);
	const [syncDeviceId, setSyncDeviceId] = useState("");
	const [syncDeviceName, setSyncDeviceName] = useState("");
	const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
	const [syncTesting, setSyncTesting] = useState(false);
	const [syncTestResult, setSyncTestResult] = useState<{
		ok: boolean;
		msg: string;
	} | null>(null);
	const [syncSaving, setSyncSaving] = useState(false);
	const [syncTriggering, setSyncTriggering] = useState(false);
	// Sync content options
	const [syncCollections, setSyncCollections] = useState(true);
	const [syncTags, setSyncTags] = useState(true);
	const [syncAnnotations, setSyncAnnotations] = useState(true);
	const [syncReaderState, setSyncReaderState] = useState(false);
	const [syncNotes, setSyncNotes] = useState(true);
	const [syncAttachments, setSyncAttachments] = useState(false);
	const [maxFileSizeMb, setMaxFileSizeMb] = useState(0);
	const [pdfDownloadMode, setPdfDownloadMode] = useState("on_demand");
	const [conflictStrategy, setConflictStrategy] = useState("auto_merge");

	// AI / Translation state
	const fetchAiConfig = useTranslationStore((s) => s.fetchAiConfig);
	const [aiConfig, setAiConfig] = useState<AiConfigResponse | null>(null);
	const [aiNativeLang, setAiNativeLang, hydrateAiNativeLang] = useDraftField(
		"",
		aiDraft,
		"nativeLanguage",
	);
	const [aiAutoTranslate, setAiAutoTranslate, hydrateAiAutoTranslate] =
		useDraftField(false, aiDraft, "aiAutoTranslate");
	const [aiTesting, setAiTesting] = useState(false);
	const [aiTestResult, setAiTestResult] = useState<{
		ok: boolean;
		msg: string;
	} | null>(null);
	const [, setAiSaving] = useState(false);
	// Unified provider list — includes the "main" config as a virtual provider
	const [aiProviders, setAiProviders, hydrateAiProviders] = useDraftField<
		(AiProviderResponse & { isDefault?: boolean })[]
	>([], aiDraft, "aiProviders");
	// NOTE: defaultProviderId removed — the global default model is the
	// single source of truth; providers are all treated equally.
	const [editingProvider, setEditingProvider] = useState<{
		id: string;
		name: string;
		baseUrl: string;
		apiKey: string;
		models: string;
		format: "openai" | "gemini" | "anthropic";
		headers: Record<string, string>;
	} | null>(null);
	// Track pending API keys for providers that haven't been saved yet
	const [
		pendingProviderKeys,
		setPendingProviderKeys,
		hydratePendingProviderKeys,
	] = useDraftField<Record<string, string>>({}, aiDraft, "pendingProviderKeys");
	const [fetchingProviderModels, setFetchingProviderModels] = useState(false);
	const [customNativeLang, setCustomNativeLang, hydrateCustomNativeLang] =
		useDraftField("", aiDraft, "nativeLanguage");
	const [promptTitleSystem, setPromptTitleSystem, hydratePromptTitleSystem] =
		useDraftField("", aiDraft, "promptTitleSystem");
	const [promptTitleUser, setPromptTitleUser, hydratePromptTitleUser] =
		useDraftField("", aiDraft, "promptTitleUser");
	const [
		promptAbstractSystem,
		setPromptAbstractSystem,
		hydratePromptAbstractSystem,
	] = useDraftField("", aiDraft, "promptAbstractSystem");
	const [promptAbstractUser, setPromptAbstractUser, hydratePromptAbstractUser] =
		useDraftField("", aiDraft, "promptAbstractUser");
	const [htmlConcurrency, setHtmlConcurrency, hydrateHtmlConcurrency] =
		useDraftField(8, aiDraft, "htmlConcurrency");

	// Glossary state
	const [glossaryEnabled, setGlossaryEnabled, hydrateGlossaryEnabled] =
		useDraftField(true, aiDraft, "glossaryEnabled");
	const [glossaryThreshold, setGlossaryThreshold, hydrateGlossaryThreshold] =
		useDraftField(5, aiDraft, "glossaryThreshold");

	// Global default model state
	const [globalDefaultModel, setGlobalDefaultModel, hydrateGlobalDefaultModel] =
		useDraftField("", aiDraft, "globalDefaultModel");

	// Task Model Defaults state
	const [taskQuickModel, setTaskQuickModel, hydrateTaskQuickModel] =
		useDraftField("", aiDraft, "taskQuickModel");
	const [taskNormalModel, setTaskNormalModel, hydrateTaskNormalModel] =
		useDraftField("", aiDraft, "taskNormalModel");
	const [taskHeavyModel, setTaskHeavyModel, hydrateTaskHeavyModel] =
		useDraftField("", aiDraft, "taskHeavyModel");
	const [taskGlossaryModel, setTaskGlossaryModel, hydrateTaskGlossaryModel] =
		useDraftField("", aiDraft, "taskGlossaryModel");

	// PDF Translation state
	const [pdfEnabled, setPdfEnabled] = useState(false);
	const [pdfBabeldocCmd, setPdfBabeldocCmd] = useState("babeldoc");
	const [pdfUseAiConfig, setPdfUseAiConfig] = useState(true);
	const [pdfCustomApiKey, setPdfCustomApiKey] = useState("");
	const [pdfCustomBaseUrl, setPdfCustomBaseUrl] = useState("");
	const [pdfCustomModel, setPdfCustomModel] = useState("");
	const [pdfQps, setPdfQps] = useState(4);
	const [pdfExtraArgs, setPdfExtraArgs] = useState("--no-dual");
	const [, setPdfSaving] = useState(false);
	const [pdfTesting, setPdfTesting] = useState(false);
	const [pdfTestResult, setPdfTestResult] = useState<{
		ok: boolean;
		msg: string;
	} | null>(null);

	// Chat settings state
	const [chatPresets, setChatPresets] = useState<commands.SystemPromptPreset[]>(
		[],
	);
	const [chatActivePreset, setChatActivePreset] = useState("");
	const [chatConfirmToolCalls, setChatConfirmToolCalls] = useState(true);

	// CLI state
	const [cliStatus, setCliStatus] = useState<commands.CliStatusResponse | null>(
		null,
	);
	const [cliLoading, setCliLoading] = useState(false);

	// Subscription toggling/refreshing
	const [togglingSubId, setTogglingSubId] = useState<string | null>(null);
	const [refreshingSubId, setRefreshingSubId] = useState<string | null>(null);
	const [refreshResult, setRefreshResult] = useState<{
		subId: string;
		count: number;
	} | null>(null);

	// Export extra state
	const [exportRisResult, setExportRisResult] = useState<string | null>(null);
	const [clearingTranslations, setClearingTranslations] = useState(false);

	const fetchStorageInfo = useCallback(async () => {
		const token = retentionDraft.beginRead();
		try {
			const info = await commands.getStorageInfo();
			if (retentionDraft.latest(token)) setStorageInfo(info);
			if (retentionDraft.canHydrate(token, "retentionDays"))
				hydrateRetentionDays(info.feed_cache_retention_days);
			storageInfoLoadedRef.current = true;
		} catch (err) {
			logger.error("settings", "Failed to fetch storage info", err);
		}
	}, [retentionDraft, hydrateRetentionDays]);

	const fetchSyncStatus = useCallback(async () => {
		try {
			const [status, config] = await Promise.all([
				commands.getSyncStatus(),
				commands.getSyncConfig(),
			]);
			setSyncStatus(status);
			setSyncEnabled(status.enabled);
			// Populate form fields from saved config
			if (config.url) setSyncUrl(config.url);
			if (config.username) setSyncUsername(config.username);
			setSyncPasswordSet(config.password_set);
			setSyncRemotePath(config.remote_path || "/");
			setSyncInterval(config.interval_minutes || 5);
			if (config.device_id) setSyncDeviceId(config.device_id);
			if (config.device_name) setSyncDeviceName(config.device_name);
			setSyncCollections(config.sync_collections);
			setSyncTags(config.sync_tags);
			setSyncAnnotations(config.sync_annotations);
			setSyncReaderState(config.sync_reader_state);
			setSyncNotes(config.sync_notes);
			setSyncAttachments(config.sync_attachments);
			setMaxFileSizeMb(config.max_file_size_mb || 0);
			setPdfDownloadMode(config.pdf_download_mode || "on_demand");
			setConflictStrategy(config.conflict_strategy || "auto_merge");
		} catch (err) {
			logger.error("settings", "Failed to fetch sync status", err);
		}
	}, []);

	const loadAiConfig = useCallback(async () => {
		const pdfToken = pdfFence.current.startRead();
		const aiToken = aiDraft.beginRead();
		try {
			const config = await commands.getAiConfig();
			if (aiDraft.latest(aiToken)) setAiConfig(config);
			if (aiDraft.canHydrate(aiToken, "nativeLanguage"))
				hydrateAiNativeLang(config.nativeLang);
			if (aiDraft.canHydrate(aiToken, "aiAutoTranslate"))
				hydrateAiAutoTranslate(config.autoTranslate);
			if (aiDraft.canHydrate(aiToken, "promptTitleSystem"))
				hydratePromptTitleSystem(config.translationPrompts.titleSystem);
			if (aiDraft.canHydrate(aiToken, "promptTitleUser"))
				hydratePromptTitleUser(config.translationPrompts.titleUser);
			if (aiDraft.canHydrate(aiToken, "promptAbstractSystem"))
				hydratePromptAbstractSystem(config.translationPrompts.abstractSystem);
			if (aiDraft.canHydrate(aiToken, "promptAbstractUser"))
				hydratePromptAbstractUser(config.translationPrompts.abstractUser);
			if (aiDraft.canHydrate(aiToken, "htmlConcurrency"))
				hydrateHtmlConcurrency(config.htmlConcurrency || 8);
			if (aiDraft.canHydrate(aiToken, "glossaryEnabled"))
				hydrateGlossaryEnabled(config.glossaryEnabled ?? true);
			if (aiDraft.canHydrate(aiToken, "glossaryThreshold"))
				hydrateGlossaryThreshold(config.glossaryThreshold ?? 5);
			if (pdfFence.current.canApply(pdfToken)) {
				setPdfEnabled(config.pdfTranslation.enabled);
				setPdfBabeldocCmd(config.pdfTranslation.babeldocCommand || "babeldoc");
				setPdfUseAiConfig(config.pdfTranslation.useAiConfig);
				setPdfCustomBaseUrl(config.pdfTranslation.customBaseUrl);
				setPdfCustomModel(config.pdfTranslation.customModel);
				setPdfQps(config.pdfTranslation.qps || 4);
				setPdfExtraArgs(config.pdfTranslation.extraArgs ?? "--no-dual");
			}

			if (aiDraft.canHydrate(aiToken, "pendingProviderKeys"))
				hydratePendingProviderKeys({});

			// Load global default model
			if (aiDraft.canHydrate(aiToken, "globalDefaultModel"))
				hydrateGlobalDefaultModel(config.model || "");

			// Load task model defaults
			if (aiDraft.canHydrate(aiToken, "taskQuickModel"))
				hydrateTaskQuickModel(config.taskModelDefaults?.quickTranslation || "");
			if (aiDraft.canHydrate(aiToken, "taskNormalModel"))
				hydrateTaskNormalModel(
					config.taskModelDefaults?.normalTranslation || "",
				);
			if (aiDraft.canHydrate(aiToken, "taskHeavyModel"))
				hydrateTaskHeavyModel(config.taskModelDefaults?.heavyTranslation || "");
			if (aiDraft.canHydrate(aiToken, "taskGlossaryModel"))
				hydrateTaskGlossaryModel(
					config.taskModelDefaults?.glossaryExtraction || "",
				);

			// Build the unified providers list:
			// - The main config becomes a virtual provider with id "__main__"
			// - Additional providers follow
			// If __main__ was previously saved into providers, recover its models
			// from there so they are NOT overwritten by the global default model.
			const savedMainProvider = (config.providers || []).find(
				(p) => p.id === "__main__",
			);
			const mainModels =
				savedMainProvider && savedMainProvider.models.length > 0
					? savedMainProvider.models
					: config.model
						? [config.model]
						: [];
			const mainProvider: AiProviderResponse & { isDefault?: boolean } = {
				id: "__main__",
				name: providerDisplayName(config.provider, config.baseUrl),
				baseUrl: config.baseUrl,
				apiKeySet: config.apiKeySet,
				models: mainModels,
				format: savedMainProvider?.format || "openai",
				headers: savedMainProvider?.headers || {},
				isDefault: false,
			};
			const additionalProviders = (config.providers || [])
				// Hide old internal lab providers, but keep __lab_proxy__ and
				// __acp_proxy__ visible (they are virtual providers injected at
				// runtime and should appear in the UI when enabled).
				// Exclude __main__ since it's handled separately above.
				.filter(
					(p) =>
						p.id !== "__main__" &&
						(!p.id.startsWith("__lab_") || p.id === "__lab_proxy__"),
				)
				.map((p) => ({
					...p,
					isDefault: false,
				}));
			if (aiDraft.canHydrate(aiToken, "aiProviders"))
				hydrateAiProviders([mainProvider, ...additionalProviders]);

			// Detect if native lang is a custom (non-preset) value
			const presetLangs = [
				"zh",
				"ja",
				"ko",
				"es",
				"fr",
				"de",
				"pt",
				"ru",
				"ar",
				"it",
				"vi",
				"th",
				"id",
				"hi",
				"en",
				"",
			];
			if (config.nativeLang && !presetLangs.includes(config.nativeLang)) {
				if (aiDraft.canHydrate(aiToken, "nativeLanguage"))
					hydrateCustomNativeLang(config.nativeLang);
				if (aiDraft.canHydrate(aiToken, "nativeLanguage"))
					hydrateAiNativeLang("__custom__");
			} else {
				if (aiDraft.canHydrate(aiToken, "nativeLanguage"))
					hydrateCustomNativeLang("");
			}
			aiConfigLoadedRef.current = true;
			pdfConfigLoadedRef.current = true;
			setPdfHydrated(true);
		} catch (err) {
			logger.error("settings", "Failed to load AI config", err);
		}
	}, [
		aiDraft,
		hydrateAiNativeLang,
		hydrateCustomNativeLang,
		hydrateAiAutoTranslate,
		hydrateAiProviders,
		hydratePendingProviderKeys,
		hydratePromptTitleSystem,
		hydratePromptTitleUser,
		hydratePromptAbstractSystem,
		hydratePromptAbstractUser,
		hydrateHtmlConcurrency,
		hydrateGlossaryEnabled,
		hydrateGlossaryThreshold,
		hydrateGlobalDefaultModel,
		hydrateTaskQuickModel,
		hydrateTaskNormalModel,
		hydrateTaskHeavyModel,
		hydrateTaskGlossaryModel,
	]);

	const loadChatConfig = useCallback(async () => {
		try {
			const config = await commands.chatGetConfig();
			setChatPresets(config.presets);
			setChatActivePreset(config.activePreset);
			setChatConfirmToolCalls(config.confirmToolCalls);
			chatConfigLoadedRef.current = true;
		} catch (err) {
			logger.error("settings", "Failed to load chat config", err);
		}
	}, []);

	const loadCliStatus = useCallback(async () => {
		try {
			const status = await commands.checkCliInstalled();
			setCliStatus(status);
		} catch (err) {
			logger.error("settings", "Failed to check CLI status", err);
		}
	}, []);

	useEffect(() => {
		commands
			.getConnectorStatus()
			.then(setConnectorStatus)
			.catch((e: unknown) =>
				logger.error("settings", "Failed to get connector status", e),
			);
		commands
			.getCloseToTray()
			.then(setCloseToTray)
			.catch((e: unknown) => setTrayError(String(e)));
		commands
			.getLogConfig()
			.then((cfg) => {
				setLogToFile(cfg.logToFile);
				setLogRetentionDays(cfg.logRetentionDays);
				setLogConfigLoaded(true);
			})
			.catch((e: unknown) =>
				logger.error("settings", "Failed to load log config", e),
			);
		commands
			.getProxyConfig()
			.then((cfg) => {
				setProxyEnabled(cfg.enabled);
				setProxyUrl(cfg.url);
				setProxyNoProxy(cfg.noProxy);
				setProxyConfigLoaded(true);
			})
			.catch((e: unknown) =>
				logger.error("settings", "Failed to load proxy config", e),
			);
		commands
			.getHtmlFetchConfig()
			.then((cfg) => {
				setAutoFetchArxivHtml(cfg.autoFetchArxivHtml);
				setHtmlFetchConcurrency(cfg.htmlFetchConcurrency);
				setHtmlFetchDelaySecs(cfg.htmlFetchDelaySecs);
				setHtmlFetchConfigLoaded(true);
			})
			.catch((e: unknown) =>
				logger.error("settings", "Failed to load HTML fetch config", e),
			);
		fetchSubscriptions();
		fetchStorageInfo();
		fetchSyncStatus();
		loadAiConfig();
		loadChatConfig();
		loadCliStatus();
		fetchCollections();
		fetchTags();

		const unlistenZoteroError = listen<string>("zotero-compat-error", () => {
			commands
				.getConnectorStatus()
				.then(setConnectorStatus)
				.catch((e: unknown) =>
					logger.error(
						"settings",
						"Failed to get connector status on zotero error",
						e,
					),
				);
		});
		return () => {
			unlistenZoteroError.then((fn) => fn());
		};
	}, [
		fetchSubscriptions,
		fetchStorageInfo,
		fetchSyncStatus,
		loadAiConfig,
		loadChatConfig,
		loadCliStatus,
		fetchCollections,
		fetchTags,
	]);

	// Auto-sync lab proxy provider to Rust backend AiConfig.providers
	// When lab proxy is running, inject a single "__lab_proxy__" provider entry
	// pointing to the local proxy server. All lab routing is handled by the proxy.
	useEffect(() => {
		const syncLabProxy = async () => {
			try {
				// Initialize lab store on mount
				await labInitialize();
			} catch (err) {
				logger.error("settings", "Failed to initialize lab store", err);
			}
		};
		syncLabProxy();
	}, [labInitialize]);

	useEffect(() => {
		// Skip sync until lab store has finished initializing (proxyStatus
		// starts as null and is set to a real object after initialize()).
		// Without this guard the effect fires on the null→object transition
		// and may briefly remove the __lab_proxy__ provider before the proxy
		// has had a chance to start, causing a visible flicker in the list.
		if (labProxyStatus === null) return;

		const syncLabProxyProvider = async () => {
			try {
				const config = await commands.getAiConfig();
				const currentProviders = config.providers || [];

				// Keep ALL existing providers untouched, only strip old __lab_ entries
				const nonLabProviders = currentProviders.filter(
					(p) => !p.id.startsWith("__lab_"),
				);

				// Build the __lab_proxy__ entry only when lab is enabled and running
				let labProxy: {
					id: string;
					name: string;
					baseUrl: string;
					apiKey?: string;
					models: string[];
				} | null = null;
				if (labEnabled && labProxyStatus?.running) {
					const proxyBaseUrl = `http://127.0.0.1:${labProxyStatus.port}/v1`;
					let modelIds: string[] = [];
					try {
						const resp = await commands.httpProxyGet(
							`${proxyBaseUrl}/models`,
							{},
						);
						if (resp.status >= 200 && resp.status < 300) {
							const json = JSON.parse(resp.body);
							if (Array.isArray(json.data)) {
								modelIds = json.data
									.map((m: { id?: string }) => m.id ?? "")
									.filter(Boolean);
							}
						}
					} catch (fetchErr) {
						logger.warn(
							"settings",
							"Failed to fetch models from proxy /v1/models",
							fetchErr,
						);
					}
					if (modelIds.length > 0) {
						labProxy = {
							id: "__lab_proxy__",
							name: "Free LLM (🧑‍🔬)",
							baseUrl: proxyBaseUrl,
							apiKey: "",
							models: modelIds,
						};
					}
				}

				// Only write back if the __lab_proxy__ entry actually changed.
				// Non-lab providers are passed through with apiKey=undefined so
				// the backend preserves their existing keys untouched.
				const oldLabProxy = currentProviders.find(
					(p) => p.id === "__lab_proxy__",
				);
				const labChanged =
					// was present, now gone (or vice versa)
					!!oldLabProxy !== !!labProxy ||
					// models list changed
					(oldLabProxy &&
						labProxy &&
						JSON.stringify(oldLabProxy.models) !==
							JSON.stringify(labProxy.models));

				if (!labChanged) {
					return; // nothing to do — don't touch user providers
				}

				await commands.updateAiConfig({
					providers: [
						// Preserve all user-configured providers exactly as-is
						...nonLabProviders.map((p) => ({
							id: p.id,
							name: p.name,
							baseUrl: p.baseUrl,
							apiKey: undefined, // tells backend to keep existing key
							models: p.models,
							format: p.format,
							headers: p.headers,
						})),
						// Append lab proxy if available
						...(labProxy ? [labProxy] : []),
					],
				});
				// Reload AI config to pick up the new models in UI
				await loadAiConfig();
			} catch (err) {
				logger.error(
					"settings",
					"Failed to sync lab proxy provider to AI config",
					err,
				);
			}
		};
		syncLabProxyProvider();
	}, [labEnabled, labProxyStatus, loadAiConfig]);

	const handleExportAll = async () => {
		try {
			const bibtex = await exportBibtex();
			setExportResult(bibtex);
		} catch (err) {
			logger.error("settings", "Export failed", err);
		}
	};

	const handleDebugToggle = async (enabled: boolean) => {
		try {
			await commands.setDebugMode(enabled);
			setDebugMode(enabled);
		} catch (err) {
			logger.error("settings", "Failed to toggle debug mode", err);
		}
	};

	const handleLogToFileToggle = async (enabled: boolean) => {
		try {
			await commands.updateLogConfig(enabled, undefined);
			setLogToFile(enabled);
		} catch (err) {
			logger.error("settings", "Failed to update log config", err);
		}
	};

	const handleLogRetentionSave = async (days: number) => {
		try {
			await commands.updateLogConfig(undefined, days);
			setLogRetentionDays(days);
		} catch (err) {
			logger.error("settings", "Failed to update log retention", err);
		}
	};

	const handleProxyEnabledToggle = async (enabled: boolean) => {
		try {
			await commands.updateProxyConfig(enabled, undefined, undefined);
			setProxyEnabled(enabled);
		} catch (err) {
			logger.error("settings", "Failed to update proxy config", err);
		}
	};

	const handleProxyUrlChange = (value: string) => {
		setProxyUrl(value);
		if (proxyUrlTimerRef.current) clearTimeout(proxyUrlTimerRef.current);
		proxyUrlTimerRef.current = setTimeout(async () => {
			try {
				await commands.updateProxyConfig(undefined, value, undefined);
			} catch (err) {
				logger.error("settings", "Failed to update proxy URL", err);
			}
		}, 500);
	};

	const handleNoProxyChange = (value: string) => {
		setProxyNoProxy(value);
		if (noProxyTimerRef.current) clearTimeout(noProxyTimerRef.current);
		noProxyTimerRef.current = setTimeout(async () => {
			try {
				await commands.updateProxyConfig(undefined, undefined, value);
			} catch (err) {
				logger.error("settings", "Failed to update no-proxy list", err);
			}
		}, 500);
	};

	const handleTestProxyConnection = async () => {
		setProxyTesting(true);
		setProxyTestResult(null);
		try {
			const result = await commands.testProxyConnection(
				proxyTestUrl,
				proxyUrl,
				proxyNoProxy,
			);
			setProxyTestResult(result);
		} catch (err) {
			setProxyTestResult({
				success: false,
				status: null,
				latencyMs: 0,
				error: String(err),
			});
		} finally {
			setProxyTesting(false);
		}
	};

	const handleAutoFetchToggle = async (enabled: boolean) => {
		try {
			await commands.updateHtmlFetchConfig(enabled, undefined, undefined);
			setAutoFetchArxivHtml(enabled);
		} catch (err) {
			logger.error("settings", "Failed to update HTML fetch config", err);
		}
	};

	const handleHtmlFetchConcurrencySave = async (value: number) => {
		try {
			await commands.updateHtmlFetchConfig(undefined, value, undefined);
			setHtmlFetchConcurrency(value);
		} catch (err) {
			logger.error("settings", "Failed to update HTML fetch concurrency", err);
		}
	};

	const handleHtmlFetchDelaySave = async (value: number) => {
		try {
			await commands.updateHtmlFetchConfig(undefined, undefined, value);
			setHtmlFetchDelaySecs(value);
		} catch (err) {
			logger.error("settings", "Failed to update HTML fetch delay", err);
		}
	};

	const handleFetchAllMissing = async () => {
		setFetchAllMissingLoading(true);
		setFetchAllMissingResult(null);
		try {
			const count = await commands.fetchAllMissingArxivHtml();
			setFetchAllMissingResult(count);
		} catch (err) {
			logger.error("settings", "Failed to fetch all missing arXiv HTML", err);
		} finally {
			setFetchAllMissingLoading(false);
		}
	};

	const handleZoteroCompatToggle = async (enabled: boolean) => {
		setZoteroCompatSaving(true);
		try {
			await commands.updateConnectorConfig({
				zotero_compat_enabled: enabled,
			});
			const status = await commands.getConnectorStatus();
			setConnectorStatus(status);
		} catch (err) {
			logger.error("settings", "Failed to update Zotero compat setting", err);
		} finally {
			setZoteroCompatSaving(false);
		}
	};

	const retentionRevision = retentionDraft.revision;
	const handleRetentionSave = useCallback(async () => {
		const save = async () => {
			setRetentionSaving(true);
			try {
				await commands.updateSubscriptionsConfig(retentionDays);
				retentionDraft.ack(retentionRevision);
				await fetchStorageInfo();
			} catch (err) {
				logger.error("settings", "Failed to update retention", err);
			} finally {
				setRetentionSaving(false);
			}
		};
		retentionQueue.current = retentionQueue.current.then(save, save);
		await retentionQueue.current;
	}, [retentionDays, retentionRevision, retentionDraft, fetchStorageInfo]);

	const handleClearCache = async () => {
		if (
			!(await confirmAction(
				"Delete all cached feed items that haven't been added to your library?",
			))
		) {
			return;
		}
		setClearingCache(true);
		try {
			const deleted = await commands.clearFeedCache();
			logger.info("settings", `Cleared ${deleted} cached items`);
			await fetchStorageInfo();
		} catch (err) {
			logger.error("settings", "Failed to clear cache", err);
		} finally {
			setClearingCache(false);
		}
	};

	const handleChangeDataDir = async () => {
		try {
			const { open } = await import("@tauri-apps/plugin-dialog");
			const selected = await open({
				directory: true,
				multiple: false,
				title: t("settings.selectNewDataDirectory"),
			});
			if (!selected) return;

			const newPath = selected as string;
			const moveData = confirm(t("settings.moveDataConfirm"));

			setChangingDataDir(true);
			await commands.changeDataDir(newPath, moveData);
			alert(t("settings.dataDirectoryChangedRestart"));
			await fetchStorageInfo();
		} catch (err) {
			logger.error("settings", "Failed to change data directory", err);
			alert(`${t("settings.dataDirectoryChangeFailed")}: ${err}`);
		} finally {
			setChangingDataDir(false);
		}
	};

	const handleSyncTest = async () => {
		setSyncTesting(true);
		setSyncTestResult(null);
		try {
			const msg = await commands.testWebdavConnection(
				syncUrl,
				syncUsername,
				syncPassword,
			);
			setSyncTestResult({ ok: true, msg });
		} catch (err) {
			setSyncTestResult({ ok: false, msg: String(err) });
		} finally {
			setSyncTesting(false);
		}
	};

	const handleSyncSave = async () => {
		setSyncSaving(true);
		try {
			let deviceId = syncDeviceId;
			if (!deviceId) {
				deviceId = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
				setSyncDeviceId(deviceId);
			}
			let deviceName = syncDeviceName;
			if (!deviceName) {
				deviceName = `${navigator.platform || "Unknown"}-${Date.now().toString(36)}`;
				setSyncDeviceName(deviceName);
			}
			const config: SyncConfig = {
				enabled: true,
				url: syncUrl,
				username: syncUsername,
				password: syncPassword,
				remote_path: syncRemotePath || "/",
				device_id: deviceId,
				device_name: deviceName,
				interval_minutes: syncInterval,
				sync_collections: syncCollections,
				sync_tags: syncTags,
				sync_annotations: syncAnnotations,
				sync_reader_state: syncReaderState,
				sync_notes: syncNotes,
				sync_attachments: syncAttachments,
				max_file_size_mb: maxFileSizeMb,
				pdf_download_mode: pdfDownloadMode,
				conflict_strategy: conflictStrategy,
			};
			await commands.saveSyncConfig(config);
			setSyncEnabled(true);
			await fetchSyncStatus();
		} catch (err) {
			logger.error("settings", "Failed to save sync config", err);
		} finally {
			setSyncSaving(false);
		}
	};

	const handleSyncDisable = async () => {
		setSyncSaving(true);
		try {
			const config: SyncConfig = {
				enabled: false,
				url: syncUrl,
				username: syncUsername,
				password: syncPassword,
				remote_path: syncRemotePath,
				device_id: syncDeviceId,
				device_name: syncDeviceName,
				interval_minutes: syncInterval,
				sync_collections: syncCollections,
				sync_tags: syncTags,
				sync_annotations: syncAnnotations,
				sync_reader_state: syncReaderState,
				sync_notes: syncNotes,
				sync_attachments: syncAttachments,
				max_file_size_mb: maxFileSizeMb,
				pdf_download_mode: pdfDownloadMode,
				conflict_strategy: conflictStrategy,
			};
			await commands.saveSyncConfig(config);
			setSyncEnabled(false);
			await fetchSyncStatus();
		} catch (err) {
			logger.error("settings", "Failed to disable sync", err);
		} finally {
			setSyncSaving(false);
		}
	};

	const handleTriggerSync = async () => {
		setSyncTriggering(true);
		try {
			await commands.triggerSync();
			await fetchSyncStatus();
		} catch (err) {
			logger.error("settings", "Sync failed", err);
		} finally {
			setSyncTriggering(false);
		}
	};

	const aiRevision = aiDraft.revision;
	const handleAiSave = useCallback(
		async (propagateError = false) => {
			const save = async () => {
				setAiSaving(true);
				try {
					// All user-configured providers (exclude internal lab providers and __main__)
					const userProviders = aiProviders.filter(
						(p) =>
							p.id !== "__main__" &&
							p.id !== "__acp_proxy__" &&
							!p.id.startsWith("__lab_"),
					);

					// __main__ provider holds the primary (fallback) base_url and api_key.
					// The backend's resolve_for_model() will override these when the global
					// default model belongs to a different provider.
					const mainP = aiProviders.find((p) => p.id === "__main__");

					// Fetch lab proxy models from /v1/models endpoint (same as regular providers)
					let labProxyModels: string[] = [];
					if (labEnabled && labProxyStatus?.running) {
						try {
							const proxyBaseUrl = `http://127.0.0.1:${labProxyStatus.port}/v1`;
							const resp = await commands.httpProxyGet(
								`${proxyBaseUrl}/models`,
								{},
							);
							if (resp.status >= 200 && resp.status < 300) {
								const json = JSON.parse(resp.body);
								if (Array.isArray(json.data)) {
									labProxyModels = json.data
										.map((m: { id?: string }) => m.id ?? "")
										.filter(Boolean);
								}
							}
						} catch (fetchErr) {
							logger.warn(
								"settings",
								"Failed to fetch proxy models during save",
								fetchErr,
							);
						}
					}

					await commands.updateAiConfig({
						provider: "",
						baseUrl: mainP?.baseUrl || "",
						apiKey: mainP
							? pendingProviderKeys[mainP.id] || undefined
							: undefined,
						model: globalDefaultModel || "",
						nativeLang:
							aiNativeLang === "__custom__" ? customNativeLang : aiNativeLang,
						autoTranslate: aiAutoTranslate,
						htmlConcurrency: htmlConcurrency,
						glossaryEnabled,
						glossaryThreshold,
						translationPrompts: {
							titleSystem: promptTitleSystem,
							titleUser: promptTitleUser,
							abstractSystem: promptAbstractSystem,
							abstractUser: promptAbstractUser,
						},
						providers: [
							// Persist __main__ provider's models list so it survives
							// global default model changes (the models array is independent
							// of config.ai.model which only stores the global default).
							...(mainP
								? [
										{
											id: mainP.id,
											name: mainP.name,
											baseUrl: mainP.baseUrl,
											apiKey: pendingProviderKeys[mainP.id] || undefined,
											models: mainP.models,
											format: mainP.format,
											headers: mainP.headers,
										},
									]
								: []),
							// All user-configured providers (treated equally)
							...userProviders.map((p) => ({
								id: p.id,
								name: p.name,
								baseUrl: p.baseUrl,
								apiKey: pendingProviderKeys[p.id] || undefined,
								models: p.models,
								format: p.format,
								headers: p.headers,
							})),
							// Auto-inject lab proxy provider (when lab is enabled and proxy is running)
							...(labEnabled &&
							labProxyStatus?.running &&
							labProxyModels.length > 0
								? [
										{
											id: "__lab_proxy__",
											name: "Lab LLM Proxy 🧑‍🔬",
											baseUrl: `http://127.0.0.1:${labProxyStatus.port}/v1`,
											apiKey: "",
											models: labProxyModels,
										},
									]
								: []),
						],
						taskModelDefaults: {
							quickTranslation: taskQuickModel,
							normalTranslation: taskNormalModel,
							heavyTranslation: taskHeavyModel,
							glossaryExtraction: taskGlossaryModel,
						},
					});
					aiDraft.ack(aiRevision);
					await loadAiConfig();
					await fetchAiConfig(); // Refresh the global store
				} catch (err) {
					logger.error("settings", "Failed to save AI config", err);
					if (propagateError) throw err;
				} finally {
					setAiSaving(false);
				}
			};
			aiSaveQueue.current = aiSaveQueue.current.then(save, save);
			await aiSaveQueue.current;
		},
		[
			aiRevision,
			aiDraft,
			aiProviders,
			labEnabled,
			labProxyStatus,
			pendingProviderKeys,
			globalDefaultModel,
			aiNativeLang,
			customNativeLang,
			aiAutoTranslate,
			htmlConcurrency,
			glossaryEnabled,
			glossaryThreshold,
			promptTitleSystem,
			promptTitleUser,
			promptAbstractSystem,
			promptAbstractUser,
			taskQuickModel,
			taskNormalModel,
			taskHeavyModel,
			taskGlossaryModel,
			loadAiConfig,
			fetchAiConfig,
		],
	);
	const resetModels = async () => {
		if (resettingModels) return;
		setResettingModels(true);
		setResetModelStatus("");
		if (aiSaveTimerRef.current) clearTimeout(aiSaveTimerRef.current);
		try {
			// Flush debounced non-model edits first; a reset must never discard them.
			await handleAiSave(true);
			await commands.clearModelOverrides();
			if (aiDraft.revision === aiRevision) {
				const empty = emptyModelOverrides();
				hydrateTaskQuickModel(empty.quickTranslation);
				hydrateTaskNormalModel(empty.normalTranslation);
				hydrateTaskHeavyModel(empty.heavyTranslation);
				hydrateTaskGlossaryModel(empty.glossaryExtraction);
			}
			await loadAiConfig();
			await fetchAiConfig();
			setResetModelStatus(t("research.saved"));
		} catch (e) {
			setResetModelStatus(String(e));
		} finally {
			setResettingModels(false);
		}
	};

	const handleAiTest = async () => {
		setAiTesting(true);
		setAiTestResult(null);
		try {
			// Save the full config (including providers) first so the backend
			// has everything it needs for resolve_for_model() to route correctly
			await handleAiSave();
			const msg = await commands.testAiConnection();
			setAiTestResult({ ok: true, msg: `Connection OK: ${msg}` });
		} catch (err) {
			setAiTestResult({ ok: false, msg: String(err) });
		} finally {
			setAiTesting(false);
		}
	};

	const handleResetPrompts = async () => {
		try {
			await handleAiSave(true);
			await commands.resetTranslationPrompts();
			await loadAiConfig();
		} catch (err) {
			logger.error("settings", "Failed to reset prompts", err);
		}
	};

	const handlePdfTest = async () => {
		setPdfTesting(true);
		setPdfTestResult(null);
		try {
			// Save first so the backend tests the latest command
			await commands.updateAiConfig({
				pdfTranslation: {
					babeldocCommand: pdfBabeldocCmd,
				},
			});
			const msg = await commands.testBabeldoc();
			setPdfTestResult({ ok: true, msg });
		} catch (err) {
			setPdfTestResult({ ok: false, msg: String(err) });
		} finally {
			setPdfTesting(false);
		}
	};

	const handlePdfTranslationSave = useCallback(async () => {
		const revision = pdfFence.current.current;
		if (revision === pdfFence.current.saved) return;
		const payload = {
			enabled: pdfEnabled,
			babeldocCommand: pdfBabeldocCmd,
			useAiConfig: pdfUseAiConfig,
			customApiKey: pdfCustomApiKey || undefined,
			customBaseUrl: pdfCustomBaseUrl,
			customModel: pdfCustomModel,
			qps: pdfQps,
			extraArgs: pdfArgsEdited.current ? pdfExtraArgs : undefined,
		};
		const save = async () => {
			setPdfSaving(true);
			try {
				await commands.updateAiConfig({ pdfTranslation: payload });
				if (pdfFence.current.ack(revision)) {
					pdfArgsEdited.current = false;
					setPdfCustomApiKey("");
					await fetchAiConfig();
				}
			} catch (err) {
				logger.error("settings", "Failed to save PDF translation config", err);
			} finally {
				setPdfSaving(false);
			}
		};
		pdfSaveQueue.current = pdfSaveQueue.current.then(save, save);
		await pdfSaveQueue.current;
	}, [
		pdfEnabled,
		pdfBabeldocCmd,
		pdfUseAiConfig,
		pdfCustomApiKey,
		pdfCustomBaseUrl,
		pdfCustomModel,
		pdfQps,
		pdfExtraArgs,
		fetchAiConfig,
	]);

	// Auto-save AI fields only when an actual edit is still unacknowledged.
	useEffect(() => {
		if (!aiConfigLoadedRef.current || resettingModels || !aiDraft.dirty) return;
		if (aiSaveTimerRef.current) clearTimeout(aiSaveTimerRef.current);
		aiSaveTimerRef.current = setTimeout(() => {
			void handleAiSave();
		}, 1500);
		return () => {
			if (aiSaveTimerRef.current) clearTimeout(aiSaveTimerRef.current);
		};
	}, [resettingModels, aiDraft, handleAiSave]);

	// Auto-save: PDF Translation (debounce 1500ms)
	useEffect(() => {
		if (!pdfHydrated || !pdfConfigLoadedRef.current) return;
		if (pdfSaveTimerRef.current) clearTimeout(pdfSaveTimerRef.current);
		pdfSaveTimerRef.current = setTimeout(() => {
			handlePdfTranslationSave();
		}, 1500);
		return () => {
			if (pdfSaveTimerRef.current) clearTimeout(pdfSaveTimerRef.current);
		};
	}, [pdfHydrated, handlePdfTranslationSave]);

	// Auto-save: Chat (debounce 1500ms)
	useEffect(() => {
		if (!chatConfigLoadedRef.current) return;
		if (chatSaveTimerRef.current) clearTimeout(chatSaveTimerRef.current);
		chatSaveTimerRef.current = setTimeout(async () => {
			try {
				await commands.chatUpdateConfig({
					activePreset: chatActivePreset,
					confirmToolCalls: chatConfirmToolCalls,
					presets: chatPresets,
				});
			} catch (err) {
				logger.error("settings", "Failed to save chat config", err);
			}
		}, 1500);
		return () => {
			if (chatSaveTimerRef.current) clearTimeout(chatSaveTimerRef.current);
		};
	}, [chatActivePreset, chatConfirmToolCalls, chatPresets]);

	// Auto-save retention only for a real edit; serialized with its own fence.
	useEffect(() => {
		if (!storageInfoLoadedRef.current || !retentionDraft.dirty) return;
		if (retentionSaveTimerRef.current)
			clearTimeout(retentionSaveTimerRef.current);
		retentionSaveTimerRef.current = setTimeout(() => {
			void handleRetentionSave();
		}, 1500);
		return () => {
			if (retentionSaveTimerRef.current)
				clearTimeout(retentionSaveTimerRef.current);
		};
	}, [retentionDraft, handleRetentionSave]);

	const handleInstallCli = async () => {
		setCliLoading(true);
		try {
			const status = await commands.installCli();
			setCliStatus(status);
		} catch (err) {
			logger.error("settings", "Failed to install CLI", err);
		} finally {
			setCliLoading(false);
		}
	};

	const handleUninstallCli = async () => {
		setCliLoading(true);
		try {
			const status = await commands.uninstallCli();
			setCliStatus(status);
		} catch (err) {
			logger.error("settings", "Failed to uninstall CLI", err);
		} finally {
			setCliLoading(false);
		}
	};

	const handleToggleSubscription = async (id: string, enabled: boolean) => {
		setTogglingSubId(id);
		try {
			await commands.toggleSubscription(id, enabled);
			await fetchSubscriptions();
		} catch (err) {
			logger.error("settings", "Failed to toggle subscription", err);
		} finally {
			setTogglingSubId(null);
		}
	};

	const handleRefreshSubscription = async (id: string) => {
		setRefreshingSubId(id);
		setRefreshResult(null);
		try {
			const count = await commands.refreshSubscription(id);
			setRefreshResult({ subId: id, count });
			await fetchSubscriptions();
		} catch (err) {
			logger.error("settings", "Failed to refresh subscription", err);
		} finally {
			setRefreshingSubId(null);
		}
	};

	const handleExportRis = async () => {
		try {
			const ris = await commands.exportRis();
			setExportRisResult(ris);
		} catch (err) {
			logger.error("settings", "RIS export failed", err);
		}
	};

	const handleClearTranslations = async () => {
		if (
			!(await confirmAction(
				"Delete all cached translations? They will be re-generated on next view.",
			))
		) {
			return;
		}
		setClearingTranslations(true);
		try {
			// Clear by deleting for all papers — bulk approach
			const papers = await commands.listPapers({});
			let cleared = 0;
			for (const p of papers) {
				const count = await commands.deleteTranslations("paper", p.id);
				cleared += count;
			}
			logger.info("settings", `Cleared ${cleared} translations`);
		} catch (err) {
			logger.error("settings", "Failed to clear translations", err);
		} finally {
			setClearingTranslations(false);
		}
	};

	const activeNav =
		allDynamicNavItems.find((n) => n.id === section) ?? ALL_NAV_ITEMS[0];
	// Find which group the active nav belongs to
	const activeGroup = dynamicNavGroups.find((g) =>
		g.items.some((item) => item.id === section),
	);

	return {
		activeGroup,
		activeNav,
		aiAutoTranslate,
		aiConfig,
		aiNativeLang,
		aiProviders,
		aiTestResult,
		aiTesting,
		autoFetchArxivHtml,
		bilingualLayout,
		changingDataDir,
		chatActivePreset,
		chatConfirmToolCalls,
		chatPresets,
		citationPreviewMode,
		clearingCache,
		clearingTranslations,
		cliLoading,
		cliStatus,
		closeToTray,
		collections,
		confirmBeforeDelete,
		conflictStrategy,
		connectorStatus,
		customNativeLang,
		debugMode,
		defaultListMode,
		defaultSortBy,
		defaultSortOrder,
		defaultView,
		disableNativeContextMenu,
		dynamicNavGroups,
		editingProvider,
		exportResult,
		exportRisResult,
		fetchAllMissingLoading,
		fetchAllMissingResult,
		fetchingProviderModels,
		globalDefaultModel,
		glossaryEnabled,
		glossaryThreshold,
		handleAiTest,
		handleAutoFetchToggle,
		handleChangeDataDir,
		handleClearCache,
		handleClearTranslations,
		handleDebugToggle,
		handleExportAll,
		handleExportRis,
		handleFetchAllMissing,
		handleHtmlFetchConcurrencySave,
		handleHtmlFetchDelaySave,
		handleInstallCli,
		handleLogRetentionSave,
		handleLogToFileToggle,
		handleNoProxyChange,
		handlePdfTest,
		handleProxyEnabledToggle,
		handleProxyUrlChange,
		handleRefreshSubscription,
		handleResetPrompts,
		handleSyncDisable,
		handleSyncSave,
		handleSyncTest,
		handleTestProxyConnection,
		handleToggleSubscription,
		handleTriggerSync,
		handleUninstallCli,
		handleZoteroCompatToggle,
		htmlConcurrency,
		htmlFetchConcurrency,
		htmlFetchConfigLoaded,
		htmlFetchDelaySecs,
		htmlReaderTypography,
		language,
		logConfigLoaded,
		logRetentionDays,
		logToFile,
		markPdfDirty,
		maxFileSizeMb,
		modelDisplayName,
		pdfArgsEdited,
		pdfBabeldocCmd,
		pdfCustomApiKey,
		pdfCustomBaseUrl,
		pdfCustomModel,
		pdfDownloadMode,
		pdfEnabled,
		pdfExtraArgs,
		pdfQps,
		pdfTestResult,
		pdfTesting,
		pdfUseAiConfig,
		pendingProviderKeys,
		pluginSettingsContribs,
		plugins,
		promptAbstractSystem,
		promptAbstractUser,
		promptTitleSystem,
		promptTitleUser,
		proxyConfigLoaded,
		proxyEnabled,
		proxyNoProxy,
		proxyTestResult,
		proxyTestUrl,
		proxyTesting,
		proxyUrl,
		refreshResult,
		refreshingSubId,
		resetColumns,
		resetHtmlReaderTypography,
		resetModelStatus,
		resetModels,
		resettingModels,
		retentionDays,
		section,
		setAiAutoTranslate,
		setAiNativeLang,
		setAiProviders,
		setBilingualLayout,
		setChatActivePreset,
		setChatConfirmToolCalls,
		setChatPresets,
		setCitationPreviewMode,
		setCloseToTray,
		setConfirmBeforeDelete,
		setConflictStrategy,
		setCustomNativeLang,
		setDefaultListMode,
		setDefaultSortBy,
		setDefaultSortOrder,
		setDefaultView,
		setDisableNativeContextMenu,
		setEditingProvider,
		setFetchingProviderModels,
		setGlobalDefaultModel,
		setGlossaryEnabled,
		setGlossaryThreshold,
		setHtmlConcurrency,
		setHtmlReaderTypography,
		setLanguage,
		setLogRetentionDays,
		setMaxFileSizeMb,
		setPdfBabeldocCmd,
		setPdfCustomApiKey,
		setPdfCustomBaseUrl,
		setPdfCustomModel,
		setPdfDownloadMode,
		setPdfEnabled,
		setPdfExtraArgs,
		setPdfQps,
		setPdfUseAiConfig,
		setPendingProviderKeys,
		setPromptAbstractSystem,
		setPromptAbstractUser,
		setPromptTitleSystem,
		setPromptTitleUser,
		setProxyTestUrl,
		setRetentionDays,
		setSection,
		setShowBackgroundTasks,
		setShowUncategorized,
		setSyncAnnotations,
		setSyncAttachments,
		setSyncCollections,
		setSyncInterval,
		setSyncNotes,
		setSyncPassword,
		setSyncReaderState,
		setSyncRemotePath,
		setSyncTags,
		setSyncUrl,
		setSyncUsername,
		setTaskGlossaryModel,
		setTaskHeavyModel,
		setTaskNormalModel,
		setTaskQuickModel,
		setTerminalFontSize,
		setTheme,
		setTrayError,
		setTraySaving,
		setUiScale,
		setZoteroImportOpen,
		showBackgroundTasks,
		showUncategorized,
		storageInfo,
		subscriptions,
		syncAnnotations,
		syncAttachments,
		syncCollections,
		syncEnabled,
		syncInterval,
		syncNotes,
		syncPassword,
		syncPasswordSet,
		syncReaderState,
		syncRemotePath,
		syncSaving,
		syncStatus,
		syncTags,
		syncTestResult,
		syncTesting,
		syncTriggering,
		syncUrl,
		syncUsername,
		t,
		tags,
		taskGlossaryModel,
		taskHeavyModel,
		taskNormalModel,
		taskQuickModel,
		terminalFontSize,
		theme,
		togglingSubId,
		trayError,
		traySaving,
		uiScale,
		zoteroCompatSaving,
		zoteroImportOpen,
	};
}
export type SettingsModel = ReturnType<typeof useSettingsModel>;
