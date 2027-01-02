// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { focusMountedField } from "@/lib/accessibility";
import * as commands from "@/lib/commands";
import { logger } from "@/lib/logger";
import { cn } from "@/lib/utils";
import { useAcpProxyStore } from "@/stores/acpProxyStore";
import { useLabStore } from "@/stores/labStore";
import {
	Check,
	ChevronDown,
	ChevronRight,
	ExternalLink,
	Loader2,
	Plus,
	RefreshCw,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export function LabSection() {
	const { t } = useTranslation();
	const {
		enabled,
		setEnabled,
		providers,
		models,
		proxyStatus,
		config,
		loading,
		modelsLoading,
		addProviderKey,
		removeProviderKey,
		getProviderKeys,
		refreshModels,
		toggleModelDisabled,
		toggleProviderDisabled,
		setRoutingStrategy,
		setProxyPort,
		setLanAccess,
		getConfiguredCount,
	} = useLabStore();

	const [showMoreProviders, setShowMoreProviders] = useState(false);
	const [editingKeys, setEditingKeys] = useState<Record<string, string>>({});
	const [expandedProviders, setExpandedProviders] = useState<
		Record<string, boolean>
	>({});
	const [providerMaskedKeys, setProviderMaskedKeys] = useState<
		Record<string, string[]>
	>({});
	const [expandedModelGroups, setExpandedModelGroups] = useState<
		Record<string, boolean>
	>({});
	const [editingPort, setEditingPort] = useState(false);
	const [portValue, setPortValue] = useState("");

	const primaryProviders = providers.filter((p) => p.tier === "primary");
	const secondaryProviders = providers.filter((p) => p.tier === "secondary");

	const routingStrategy = config?.routing_strategy || "auto";
	const configuredCount = getConfiguredCount();

	const handleSaveKey = (providerId: string) => {
		const key = editingKeys[providerId]?.trim();
		if (key) {
			addProviderKey(providerId, key);
			setEditingKeys((prev) => {
				const next = { ...prev };
				delete next[providerId];
				return next;
			});
			// Clear cached masked keys so they refresh on next expand
			setProviderMaskedKeys((prev) => {
				const next = { ...prev };
				delete next[providerId];
				return next;
			});
		}
	};

	const handleToggleExpand = async (providerId: string) => {
		const isExpanded = expandedProviders[providerId];
		if (!isExpanded && !providerMaskedKeys[providerId]) {
			// Fetch masked keys on first expand
			const keys = await getProviderKeys(providerId);
			setProviderMaskedKeys((prev) => ({ ...prev, [providerId]: keys }));
		}
		setExpandedProviders((prev) => ({ ...prev, [providerId]: !isExpanded }));
	};

	const handleRemoveKey = async (providerId: string, keyIndex: number) => {
		await removeProviderKey(providerId, keyIndex);
		// Refresh masked keys from backend
		const keys = await getProviderKeys(providerId);
		setProviderMaskedKeys((prev) => ({ ...prev, [providerId]: keys }));
	};

	const handleSavePort = async () => {
		const port = Number.parseInt(portValue, 10);
		if (port >= 1024 && port <= 65535) {
			await setProxyPort(port);
			setEditingPort(false);
		}
	};

	// ── ACP Proxy ──────────────────────────────────────────
	const {
		config: acpConfig,
		status: acpStatus,
		agents: acpAgents,
		configOptions: acpConfigOptions,
		configOptionsLoading: acpConfigOptionsLoading,
		loading: acpLoading,
		initializing: acpInitializing,
		error: acpError,
		initialize: acpInitialize,
		setEnabled: acpSetEnabled,
		updateConfig: acpUpdateConfig,
		switchAgent: acpSwitchAgent,
		start: acpStart,
		stop: acpStop,
		refreshStatus: acpRefreshStatus,
	} = useAcpProxyStore();

	const [acpEditingPort, setAcpEditingPort] = useState(false);
	const [acpPortValue, setAcpPortValue] = useState("");
	const [acpEditingWorkers, setAcpEditingWorkers] = useState(false);
	const [acpWorkersValue, setAcpWorkersValue] = useState("");
	const [acpEditingToken, setAcpEditingToken] = useState(false);
	const [acpTokenValue, setAcpTokenValue] = useState("");

	useEffect(() => {
		acpInitialize();
	}, [acpInitialize]);

	// Poll ACP status while running
	useEffect(() => {
		if (!acpStatus?.running) return;
		const timer = setInterval(acpRefreshStatus, 3000);
		return () => clearInterval(timer);
	}, [acpStatus?.running, acpRefreshStatus]);

	const handleAcpToggle = async () => {
		if (!acpConfig) return;
		await acpSetEnabled(!acpConfig.enabled);
	};

	const handleAcpAgentChange = async (agentName: string) => {
		if (!acpConfig) return;
		acpSwitchAgent(agentName);
	};

	const handleAcpSavePort = async () => {
		if (!acpConfig) return;
		const port = Number.parseInt(acpPortValue, 10);
		if (port >= 1024 && port <= 65535) {
			await acpUpdateConfig({ ...acpConfig, port });
			setAcpEditingPort(false);
		}
	};

	const handleAcpSaveWorkers = async () => {
		if (!acpConfig) return;
		const count = Number.parseInt(acpWorkersValue, 10);
		if (count >= 1) {
			await acpUpdateConfig({ ...acpConfig, workerCount: count });
			setAcpEditingWorkers(false);
		}
	};

	const handleAcpSaveToken = async () => {
		if (!acpConfig) return;
		await acpUpdateConfig({ ...acpConfig, accessToken: acpTokenValue });
		setAcpEditingToken(false);
	};

	const handleAcpLanToggle = async () => {
		if (!acpConfig) return;
		await acpUpdateConfig({ ...acpConfig, lanAccess: !acpConfig.lanAccess });
	};

	const handleAcpConfigOptionChange = async (
		category: string,
		configId: string,
		value: string,
	) => {
		if (!acpConfig) return;
		if (category === "mode") {
			await acpUpdateConfig({
				...acpConfig,
				modeConfigId: configId,
				modeValue: value,
			});
		} else if (category === "model") {
			await acpUpdateConfig({
				...acpConfig,
				modelConfigId: configId,
				modelValue: value,
			});
		}
		// Apply the config change to running workers in real-time
		if (acpStatus?.running) {
			commands.acpProxyApplyConfigOption(configId, value).catch((err) => {
				logger.warn(
					"settings",
					"Failed to apply config option to workers",
					err,
				);
			});
		}
	};

	const acpWorkerStatusIcon = (s: string) => {
		switch (s) {
			case "warming":
				return "🟡";
			case "idle":
				return "🟢";
			case "busy":
				return "🔵";
			case "error":
				return "🔴";
			default:
				return "⚪";
		}
	};

	const acpWorkerStatusLabel = (s: string) => {
		switch (s) {
			case "warming":
				return t("settings.acpWorkerWarming");
			case "idle":
				return t("settings.acpWorkerIdle");
			case "busy":
				return t("settings.acpWorkerBusy");
			case "error":
				return t("settings.acpWorkerError");
			default:
				return s;
		}
	};

	return (
		<div className="space-y-5">
			{/* Title + Toggle */}
			<div>
				<h3 className="text-sm font-semibold">
					{t("settings.labFreeLlmTitle")}
				</h3>
				<p className="text-[11px] text-muted-foreground mt-1">
					{t("settings.labFreeLlmDesc")}
				</p>
				<div className="flex items-center gap-3 mt-3">
					<button
						type="button"
						onClick={() => setEnabled(!enabled)}
						disabled={loading}
						className={cn(
							"relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors",
							enabled ? "bg-primary" : "bg-muted-foreground/30",
						)}
					>
						<span
							className={cn(
								"pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform",
								enabled ? "translate-x-4" : "translate-x-0",
							)}
						/>
					</button>
					<span className="text-xs font-medium">
						{t("settings.labFreeLlmEnabled")}
					</span>
				</div>
			</div>

			{enabled && (
				<>
					{/* Proxy Status */}
					<div className="flex items-center gap-2 rounded-md border p-2.5 text-xs">
						<div
							className={cn(
								"h-2 w-2 rounded-full",
								proxyStatus?.running ? "bg-green-500" : "bg-red-500",
							)}
						/>
						<span className="font-medium">
							{proxyStatus?.running
								? t("settings.labProxyRunning")
								: t("settings.labProxyStopped")}
						</span>
						{proxyStatus?.running && (
							<span className="text-muted-foreground">
								127.0.0.1:{proxyStatus.port} · {proxyStatus.provider_count}{" "}
								{t("settings.labProxyProviders")} · {proxyStatus.model_count}{" "}
								{t("settings.labProxyModels")}
							</span>
						)}
					</div>

					{/* Provider count */}
					<div className="flex items-center gap-2 text-xs">
						<span className="text-muted-foreground">
							{t("settings.labProvidersConfiguredCount", {
								configured: configuredCount,
								total: providers.length,
							})}
						</span>
					</div>

					<Separator />

					{/* Provider Configuration */}
					<div>
						<h4 className="text-sm font-medium mb-1">
							{t("settings.labProviderConfig")}
						</h4>
						<p className="text-[11px] text-muted-foreground mb-3">
							{t("settings.labProviderConfigHint")}
						</p>

						<div className="space-y-2">
							{primaryProviders.map((provider) => {
								const isConfigured = provider.has_key;
								const isEditing = editingKeys[provider.id] !== undefined;
								const isExpanded = expandedProviders[provider.id] ?? false;
								const maskedKeys = providerMaskedKeys[provider.id] ?? [];
								return (
									<div
										key={provider.id}
										className={cn(
											"rounded-md border p-2.5 transition-colors",
											isConfigured
												? "border-green-500/30 bg-green-50/50 dark:bg-green-950/20"
												: "border-border",
										)}
									>
										<div className="flex items-center gap-3">
											<div className="min-w-0 flex-1">
												<div className="flex items-center gap-2">
													<span className="text-sm font-medium">
														{provider.display_name}
													</span>
													{isConfigured && (
														<Badge
															variant="secondary"
															className="text-[10px] h-4 px-1.5 text-green-700 dark:text-green-400 bg-green-100 dark:bg-green-900/40"
														>
															{provider.key_count === 1
																? t("settings.labConfigured")
																: t("settings.labKeyCount", {
																		count: provider.key_count,
																	})}
															{provider.model_count > 0 &&
																` · ${provider.model_count}`}
														</Badge>
													)}
												</div>
												<div className="flex items-center gap-1.5 mt-0.5">
													<Button
														variant={isConfigured ? "ghost" : "outline"}
														size="sm"
														className="h-6 px-2 text-[11px]"
														onClick={() =>
															setEditingKeys((prev) => ({
																...prev,
																[provider.id]: "",
															}))
														}
													>
														<Plus className="h-3 w-3 mr-1" />
														{t("settings.labAddKey")}
													</Button>
													{isConfigured && provider.key_count > 0 && (
														<Button
															variant="ghost"
															size="sm"
															className="h-6 px-2 text-[11px]"
															onClick={() => handleToggleExpand(provider.id)}
														>
															{isExpanded ? (
																<ChevronDown className="h-3 w-3 mr-1" />
															) : (
																<ChevronRight className="h-3 w-3 mr-1" />
															)}
															{t("settings.labViewKeys", {
																count: provider.key_count,
															})}
														</Button>
													)}
												</div>
											</div>
											<a
												href={provider.sign_up_url}
												target="_blank"
												rel="noopener noreferrer"
												className="flex items-center gap-1 text-[11px] text-primary hover:underline shrink-0"
											>
												{t("settings.labGetKey")}
												<ExternalLink className="h-3 w-3" />
											</a>
										</div>

										{/* Add key input */}
										{isEditing && (
											<div className="flex items-center gap-1.5 mt-2">
												<input
													type="password"
													placeholder={
														provider.key_prefix
															? `${provider.key_prefix}...`
															: t("onboarding.freeProviderApiKeyPlaceholder")
													}
													value={editingKeys[provider.id] || ""}
													onChange={(e) =>
														setEditingKeys((prev) => ({
															...prev,
															[provider.id]: e.target.value,
														}))
													}
													onKeyDown={(e) => {
														if (e.key === "Enter") handleSaveKey(provider.id);
													}}
													className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
													ref={focusMountedField}
												/>
												<Button
													variant="default"
													size="sm"
													className="h-7 px-2 text-xs"
													disabled={!editingKeys[provider.id]?.trim()}
													onClick={() => handleSaveKey(provider.id)}
												>
													{t("common.save")}
												</Button>
												<Button
													variant="ghost"
													size="sm"
													className="h-7 px-2 text-xs"
													onClick={() =>
														setEditingKeys((prev) => {
															const next = { ...prev };
															delete next[provider.id];
															return next;
														})
													}
												>
													{t("common.cancel")}
												</Button>
											</div>
										)}

										{/* Expanded key list */}
										{isExpanded && maskedKeys.length > 0 && (
											<div className="mt-2 space-y-1">
												{maskedKeys.map((maskedKey, idx) => (
													<div
														key={`${provider.id}-key-${idx}`}
														className="flex items-center justify-between rounded border px-2 py-1 text-xs"
													>
														<span className="font-mono text-muted-foreground">
															{maskedKey}
														</span>
														<button
															type="button"
															onClick={() => handleRemoveKey(provider.id, idx)}
															className="text-destructive hover:text-destructive/80 transition-colors ml-2"
															title={t("common.delete")}
														>
															<Trash2 className="h-3 w-3" />
														</button>
													</div>
												))}
											</div>
										)}
									</div>
								);
							})}
						</div>

						{secondaryProviders.length > 0 && (
							<button
								type="button"
								className="flex items-center gap-1 mt-2 text-xs text-muted-foreground hover:text-foreground transition-colors"
								onClick={() => setShowMoreProviders(!showMoreProviders)}
							>
								{showMoreProviders ? (
									<>
										<ChevronRight className="h-3 w-3 transition-transform rotate-90" />
										{t("settings.labShowLess")}
									</>
								) : (
									<>
										<ChevronRight className="h-3 w-3 transition-transform" />
										{t("settings.labShowMore")} ({secondaryProviders.length})
									</>
								)}
							</button>
						)}

						{showMoreProviders && (
							<div className="space-y-2 mt-2">
								{secondaryProviders.map((provider) => {
									const isConfigured = provider.has_key;
									const isEditing = editingKeys[provider.id] !== undefined;
									const isExpanded = expandedProviders[provider.id] ?? false;
									const maskedKeys = providerMaskedKeys[provider.id] ?? [];
									return (
										<div
											key={provider.id}
											className={cn(
												"rounded-md border p-2.5 transition-colors",
												isConfigured
													? "border-green-500/30 bg-green-50/50 dark:bg-green-950/20"
													: "border-border",
											)}
										>
											<div className="flex items-center gap-3">
												<div className="min-w-0 flex-1">
													<div className="flex items-center gap-2">
														<span className="text-sm font-medium">
															{provider.display_name}
														</span>
														{isConfigured && (
															<span className="inline-flex items-center gap-1 rounded-full bg-green-100 dark:bg-green-900/40 px-2 py-0.5 text-[10px] font-medium text-green-700 dark:text-green-400">
																{t("settings.labConfigured")} ·{" "}
																{provider.model_count}
															</span>
														)}
													</div>
												</div>
												<div className="flex items-center gap-1.5 shrink-0">
													<button
														type="button"
														onClick={() =>
															setEditingKeys((prev) => ({
																...prev,
																[provider.id]: prev[provider.id] ?? "",
															}))
														}
														className="flex items-center gap-1 text-[11px] text-primary hover:underline"
													>
														<Plus className="h-3 w-3" />
														{t("settings.labAddKey")}
													</button>
													{maskedKeys.length > 0 && (
														<button
															type="button"
															onClick={() =>
																setExpandedProviders((prev) => ({
																	...prev,
																	[provider.id]: !prev[provider.id],
																}))
															}
															className="flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
														>
															<ChevronRight
																className={cn(
																	"h-3 w-3 transition-transform",
																	isExpanded && "rotate-90",
																)}
															/>
															{maskedKeys.length} {t("settings.labKeyCount")}
														</button>
													)}
													<a
														href={provider.sign_up_url}
														target="_blank"
														rel="noopener noreferrer"
														className="flex items-center gap-0.5 text-[11px] text-primary hover:underline"
													>
														{t("settings.labGetKey")}
														<ExternalLink className="h-2.5 w-2.5" />
													</a>
												</div>
											</div>

											{isEditing && (
												<div className="flex items-center gap-1.5 mt-2">
													<input
														type="password"
														placeholder={
															provider.key_prefix
																? `${provider.key_prefix}...`
																: t("onboarding.freeProviderApiKeyPlaceholder")
														}
														value={editingKeys[provider.id] || ""}
														onChange={(e) =>
															setEditingKeys((prev) => ({
																...prev,
																[provider.id]: e.target.value,
															}))
														}
														onKeyDown={(e) => {
															if (e.key === "Enter") handleSaveKey(provider.id);
														}}
														className="h-7 flex-1 rounded-md border bg-transparent px-2 text-xs"
														ref={focusMountedField}
													/>
													<Button
														variant="default"
														size="sm"
														className="h-7 px-2 text-xs"
														disabled={!editingKeys[provider.id]?.trim()}
														onClick={() => handleSaveKey(provider.id)}
													>
														{t("common.save")}
													</Button>
													<Button
														variant="ghost"
														size="sm"
														className="h-7 px-2 text-xs"
														onClick={() =>
															setEditingKeys((prev) => {
																const next = { ...prev };
																delete next[provider.id];
																return next;
															})
														}
													>
														{t("common.cancel")}
													</Button>
												</div>
											)}

											{isExpanded && maskedKeys.length > 0 && (
												<div className="mt-2 space-y-1">
													{maskedKeys.map((maskedKey, idx) => (
														<div
															key={`${provider.id}-key-${idx}`}
															className="flex items-center justify-between rounded border px-2 py-1 text-xs"
														>
															<span className="font-mono text-muted-foreground">
																{maskedKey}
															</span>
															<button
																type="button"
																onClick={() =>
																	handleRemoveKey(provider.id, idx)
																}
																className="text-destructive hover:text-destructive/80 transition-colors ml-2"
																title={t("common.delete")}
															>
																<Trash2 className="h-3 w-3" />
															</button>
														</div>
													))}
												</div>
											)}
										</div>
									);
								})}
							</div>
						)}
					</div>

					<Separator />

					{/* Routing Strategy */}
					<div className="space-y-2">
						<div>
							<h4 className="text-sm font-medium">
								{t("settings.labRoutingStrategy")}
							</h4>
							<p className="text-[11px] text-muted-foreground mt-0.5">
								{t("settings.labRoutingStrategyDesc")}
							</p>
						</div>
						<div className="grid grid-cols-3 gap-2">
							{(["auto", "round-robin", "manual"] as const).map((strategy) => (
								<button
									key={strategy}
									type="button"
									onClick={() => setRoutingStrategy(strategy)}
									className={cn(
										"flex flex-col items-start gap-0.5 rounded-lg border-2 p-2.5 text-left transition-all",
										routingStrategy === strategy
											? "border-primary bg-primary/5"
											: "border-border hover:border-muted-foreground/40",
									)}
								>
									<span className="text-xs font-semibold">
										{t(`settings.labRouting_${strategy}`)}
									</span>
									<span className="text-[10px] text-muted-foreground leading-tight">
										{t(`settings.labRouting_${strategy}_desc`)}
									</span>
								</button>
							))}
						</div>
					</div>

					<Separator />

					{/* Proxy Settings */}
					<div className="space-y-2">
						<h4 className="text-sm font-medium">
							{t("settings.labProxySettings")}
						</h4>
						<div className="flex items-center gap-3">
							<span className="text-xs text-muted-foreground">
								{t("settings.labProxyPort")}
							</span>
							{editingPort ? (
								<div className="flex items-center gap-1.5">
									<input
										type="number"
										value={portValue}
										onChange={(e) => setPortValue(e.target.value)}
										className="h-7 w-24 rounded-md border bg-transparent px-2 text-xs"
										min={1024}
										max={65535}
										onKeyDown={(e) => {
											if (e.key === "Enter") handleSavePort();
										}}
										ref={focusMountedField}
									/>
									<Button
										variant="default"
										size="sm"
										className="h-7 px-2 text-xs"
										onClick={handleSavePort}
									>
										{t("common.save")}
									</Button>
									<Button
										variant="ghost"
										size="sm"
										className="h-7 px-2 text-xs"
										onClick={() => setEditingPort(false)}
									>
										{t("common.cancel")}
									</Button>
								</div>
							) : (
								<button
									type="button"
									className="text-xs font-mono text-foreground hover:text-primary transition-colors"
									onClick={() => {
										setPortValue(String(config?.proxy_port || 29170));
										setEditingPort(true);
									}}
								>
									{config?.proxy_port || 29170}
								</button>
							)}
						</div>
						<div className="flex items-center gap-3">
							<button
								type="button"
								onClick={() => setLanAccess(!config?.lan_access)}
								className={cn(
									"relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors",
									config?.lan_access ? "bg-primary" : "bg-muted-foreground/30",
								)}
							>
								<span
									className={cn(
										"pointer-events-none inline-block h-3 w-3 rounded-full bg-white shadow-sm transition-transform",
										config?.lan_access ? "translate-x-3" : "translate-x-0",
									)}
								/>
							</button>
							<span className="text-xs text-muted-foreground">
								{t("settings.labLanAccess")}
							</span>
						</div>
					</div>

					<Separator />

					{/* Model Management — disable/enable individual models */}
					<div className="space-y-2">
						<div className="flex items-center justify-between">
							<div>
								<h4 className="text-sm font-medium">
									{t("settings.labModelManagement")}
								</h4>
								<p className="text-[11px] text-muted-foreground mt-0.5">
									{t("settings.labModelManagementDesc")}
								</p>
							</div>
							<Button
								variant="outline"
								size="sm"
								onClick={() => refreshModels()}
								disabled={modelsLoading}
								className="h-7 text-xs shrink-0"
							>
								{modelsLoading ? (
									<Loader2 className="mr-1 h-3 w-3 animate-spin" />
								) : (
									<RefreshCw className="mr-1 h-3 w-3" />
								)}
								{t("settings.labRefreshModels")}
							</Button>
						</div>

						{models.length === 0 ? (
							<p className="text-xs text-muted-foreground italic">
								{t("settings.noModelsConfigured")}
							</p>
						) : (
							<div className="space-y-3">
								{/* Group models by provider_id */}
								{Array.from(new Set(models.map((m) => m.provider_id))).map(
									(providerId) => {
										const provider = providers.find((p) => p.id === providerId);
										const providerModels = models.filter(
											(m) => m.provider_id === providerId,
										);
										if (providerModels.length === 0) return null;
										const allDisabled = providerModels.every((m) => m.disabled);
										const allEnabled = providerModels.every((m) => !m.disabled);
										return (
											<div key={providerId}>
												<div className="flex items-center gap-2 mb-1.5">
													<p className="text-xs font-medium">
														{provider?.display_name || providerId} 🧑‍🔬
													</p>
													<button
														type="button"
														onClick={() =>
															toggleProviderDisabled(providerId, false)
														}
														disabled={allEnabled}
														className={cn(
															"text-[10px] px-1.5 py-0.5 rounded border transition-all cursor-pointer select-none",
															allEnabled
																? "border-border text-muted-foreground/40 cursor-not-allowed"
																: "border-primary/30 text-primary hover:bg-primary/10",
														)}
														title={t("settings.labEnableAll")}
													>
														{t("settings.labEnableAll")}
													</button>
													<button
														type="button"
														onClick={() =>
															toggleProviderDisabled(providerId, true)
														}
														disabled={allDisabled}
														className={cn(
															"text-[10px] px-1.5 py-0.5 rounded border transition-all cursor-pointer select-none",
															allDisabled
																? "border-border text-muted-foreground/40 cursor-not-allowed"
																: "border-destructive/30 text-destructive hover:bg-destructive/10",
														)}
														title={t("settings.labDisableAll")}
													>
														{t("settings.labDisableAll")}
													</button>
												</div>
												{(() => {
													const COLLAPSED_COUNT = 10;
													const isExpanded =
														expandedModelGroups[providerId] ?? false;
													const shouldCollapse =
														providerModels.length > COLLAPSED_COUNT;
													// When collapsed, prioritize enabled models at the top
													const sortedModels =
														shouldCollapse && !isExpanded
															? [...providerModels].sort(
																	(a, b) =>
																		Number(a.disabled) - Number(b.disabled),
																)
															: providerModels;
													const visibleModels =
														shouldCollapse && !isExpanded
															? sortedModels.slice(0, COLLAPSED_COUNT)
															: sortedModels;
													return (
														<>
															{shouldCollapse && (
																<button
																	type="button"
																	onClick={() =>
																		setExpandedModelGroups((prev) => ({
																			...prev,
																			[providerId]: !isExpanded,
																		}))
																	}
																	className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer select-none mb-1"
																>
																	{isExpanded ? (
																		<>
																			<ChevronRight className="h-3 w-3 transition-transform rotate-90" />
																			{t("settings.labCollapseModels")}
																		</>
																	) : (
																		<>
																			<ChevronRight className="h-3 w-3 transition-transform" />
																			{t("settings.labShowAllModels", {
																				count: providerModels.length,
																			})}
																		</>
																	)}
																</button>
															)}
															<div className="flex flex-wrap gap-1.5">
																{visibleModels.map((model) => (
																	<button
																		key={model.id}
																		type="button"
																		onClick={() =>
																			toggleModelDisabled(
																				providerId,
																				model.id,
																				!model.disabled,
																			)
																		}
																		className={cn(
																			"px-2 py-0.5 rounded-md text-[11px] border transition-all cursor-pointer select-none active:scale-95",
																			model.disabled
																				? "border-border bg-muted/30 text-muted-foreground/60 line-through opacity-50 hover:opacity-70 hover:border-muted-foreground/30"
																				: "border-primary/40 bg-primary/10 text-primary font-medium hover:bg-primary/15 hover:border-primary/60",
																		)}
																		title={
																			model.disabled
																				? t("settings.labModelDisabled")
																				: t("settings.labModelEnabled")
																		}
																	>
																		{model.name || model.id}
																	</button>
																))}
															</div>
														</>
													);
												})()}
											</div>
										);
									},
								)}
							</div>
						)}
					</div>

					{/* Provider Health */}
					{proxyStatus?.running && proxyStatus.health.length > 0 && (
						<>
							<Separator />
							<div className="space-y-2">
								<h4 className="text-sm font-medium">
									{t("settings.labProviderHealth")}
								</h4>
								<div className="space-y-1">
									{proxyStatus.health.map((h) => {
										const provider = providers.find(
											(p) => p.id === h.provider_id,
										);
										return (
											<div
												key={h.provider_id}
												className="flex items-center justify-between text-xs rounded-md border px-2 py-1.5"
											>
												<div className="flex items-center gap-2">
													<div
														className={cn(
															"h-1.5 w-1.5 rounded-full",
															h.on_cooldown
																? "bg-yellow-500"
																: h.healthy
																	? "bg-green-500"
																	: "bg-red-500",
														)}
													/>
													<span>{provider?.display_name || h.provider_id}</span>
												</div>
												<span className="text-muted-foreground">
													{h.total_requests > 0 && `${h.total_requests} req`}
													{h.total_failures > 0 &&
														` · ${h.total_failures} fail`}
													{h.on_cooldown && ` · ${t("settings.labOnCooldown")}`}
												</span>
											</div>
										);
									})}
								</div>
							</div>
						</>
					)}
				</>
			)}

			{/* ── ACP Proxy ──────────────────────────────────────── */}
			<Separator className="my-6" />

			<div>
				<h3 className="text-sm font-semibold">{t("settings.acpProxyTitle")}</h3>
				<p className="text-[11px] text-muted-foreground mt-1">
					{t("settings.acpProxyDesc")}
				</p>
				<div className="flex items-center gap-3 mt-3">
					<button
						type="button"
						onClick={handleAcpToggle}
						disabled={acpLoading || acpInitializing}
						className={cn(
							"relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors",
							acpInitializing
								? "bg-muted-foreground/20 animate-pulse"
								: acpConfig?.enabled
									? "bg-primary"
									: "bg-muted-foreground/30",
						)}
					>
						<span
							className={cn(
								"pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform",
								acpConfig?.enabled ? "translate-x-4" : "translate-x-0",
							)}
						/>
					</button>
					<span className="text-xs font-medium">
						{acpInitializing
							? t("settings.acpProxyLoading")
							: t("settings.acpProxyEnabled")}
					</span>
				</div>
			</div>

			{/* ACP Error display */}
			{acpError && (
				<div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
					{acpError}
				</div>
			)}

			{acpConfig?.enabled && (
				<>
					{/* Proxy Status */}
					<div className="flex items-center gap-2 rounded-md border p-2.5 text-xs">
						<div
							className={cn(
								"h-2 w-2 rounded-full",
								acpStatus?.running
									? "bg-green-500"
									: acpStatus?.starting
										? "bg-yellow-500 animate-pulse"
										: "bg-red-500",
							)}
						/>
						<span className="font-medium">
							{acpStatus?.running
								? t("settings.acpProxyRunning")
								: acpStatus?.starting
									? t("settings.acpProxyStarting")
									: t("settings.acpProxyStopped")}
						</span>
						{acpStatus?.running && (
							<span className="text-muted-foreground">
								{acpStatus.listenAddr}:{acpStatus.port} ·{" "}
								{acpStatus.workerCount} {t("settings.acpWorkers")}
								{acpStatus.queueSize > 0 &&
									` · ${acpStatus.queueSize} ${t("settings.acpQueued")}`}
							</span>
						)}
					</div>

					<Separator />

					{/* Agent Selection */}
					<div>
						<h4 className="text-sm font-medium mb-1">
							{t("settings.acpAgent")}
						</h4>
						<p className="text-[11px] text-muted-foreground mb-2">
							{t("settings.acpAgentHint")}
						</p>
						<div className="flex flex-wrap gap-1.5">
							{acpAgents.map((agent) => (
								<button
									key={agent.name}
									type="button"
									onClick={() => handleAcpAgentChange(agent.name)}
									className={cn(
										"px-2.5 py-1 rounded-md text-xs border transition-all cursor-pointer select-none",
										acpConfig.agentName === agent.name
											? "border-primary/60 bg-primary/10 text-primary font-medium"
											: "border-border hover:border-muted-foreground/30",
									)}
								>
									{agent.title || agent.name}
								</button>
							))}
							{acpAgents.length === 0 && (
								<p className="text-xs text-muted-foreground italic">
									{t("settings.acpNoAgents")}
								</p>
							)}
						</div>
					</div>

					{/* Mode & Model Selection (from agent config options) */}
					{acpConfig.agentName && acpConfigOptions.length > 0 && (
						<div className="flex flex-wrap items-center gap-3 mt-2">
							{acpConfigOptions.map((opt) => {
								const category = opt.category ?? "other";
								const currentValue =
									category === "mode"
										? acpConfig.modeValue
										: category === "model"
											? acpConfig.modelValue
											: "";
								const displayLabel =
									category === "mode"
										? t("settings.acpMode")
										: category === "model"
											? t("settings.acpModel")
											: opt.name;
								return (
									<div key={opt.id} className="flex flex-col gap-1">
										<span className="text-[10px] text-muted-foreground font-medium">
											{displayLabel}
										</span>
										{category === "model" && (
											<p className="text-[9px] text-muted-foreground/70 italic -mt-0.5">
												{t("settings.acpModelMayNotApply")}
											</p>
										)}
										<div className="flex flex-wrap gap-1">
											{opt.options.map((o) => (
												<button
													key={o.value}
													type="button"
													onClick={() =>
														handleAcpConfigOptionChange(
															category,
															opt.id,
															o.value,
														)
													}
													className={cn(
														"px-2 py-0.5 rounded text-xs border transition-all cursor-pointer select-none",
														(currentValue || opt.current_value) === o.value
															? "border-primary/60 bg-primary/10 text-primary font-medium"
															: "border-border hover:border-muted-foreground/30",
													)}
												>
													{o.name}
												</button>
											))}
										</div>
									</div>
								);
							})}
						</div>
					)}
					{acpConfig.agentName && acpConfigOptionsLoading && (
						<p className="text-[10px] text-muted-foreground italic mt-1">
							{t("settings.acpLoadingOptions")}
						</p>
					)}

					<Separator />

					{/* Worker Count */}
					<div className="flex items-center justify-between">
						<div>
							<span className="text-xs font-medium">
								{t("settings.acpWorkerCount")}
							</span>
							<p className="text-[10px] text-muted-foreground">
								{t("settings.acpWorkerCountHint")}
							</p>
						</div>
						{acpEditingWorkers ? (
							<div className="flex items-center gap-1.5">
								<input
									type="number"
									min={1}
									value={acpWorkersValue}
									onChange={(e) => setAcpWorkersValue(e.target.value)}
									onKeyDown={(e) => e.key === "Enter" && handleAcpSaveWorkers()}
									className="w-16 h-7 rounded-md border bg-background px-2 text-xs"
									ref={focusMountedField}
								/>
								<Button
									size="sm"
									variant="ghost"
									onClick={handleAcpSaveWorkers}
									className="h-7 px-2"
								>
									<Check className="h-3 w-3" />
								</Button>
								<Button
									size="sm"
									variant="ghost"
									onClick={() => setAcpEditingWorkers(false)}
									className="h-7 px-2"
								>
									<X className="h-3 w-3" />
								</Button>
							</div>
						) : (
							<button
								type="button"
								onClick={() => {
									setAcpWorkersValue(String(acpConfig.workerCount));
									setAcpEditingWorkers(true);
								}}
								className="text-xs text-primary hover:underline cursor-pointer"
							>
								{acpConfig.workerCount}
							</button>
						)}
					</div>

					{/* Port */}
					<div className="flex items-center justify-between">
						<span className="text-xs font-medium">{t("settings.acpPort")}</span>
						{acpEditingPort ? (
							<div className="flex items-center gap-1.5">
								<input
									type="number"
									min={1024}
									max={65535}
									value={acpPortValue}
									onChange={(e) => setAcpPortValue(e.target.value)}
									onKeyDown={(e) => e.key === "Enter" && handleAcpSavePort()}
									className="w-20 h-7 rounded-md border bg-background px-2 text-xs"
									ref={focusMountedField}
								/>
								<Button
									size="sm"
									variant="ghost"
									onClick={handleAcpSavePort}
									className="h-7 px-2"
								>
									<Check className="h-3 w-3" />
								</Button>
								<Button
									size="sm"
									variant="ghost"
									onClick={() => setAcpEditingPort(false)}
									className="h-7 px-2"
								>
									<X className="h-3 w-3" />
								</Button>
							</div>
						) : (
							<button
								type="button"
								onClick={() => {
									setAcpPortValue(String(acpConfig.port));
									setAcpEditingPort(true);
								}}
								className="text-xs text-primary hover:underline cursor-pointer"
							>
								{acpConfig.port}
							</button>
						)}
					</div>

					{/* LAN Access */}
					<div className="flex items-center justify-between">
						<span className="text-xs font-medium">
							{t("settings.acpLanAccess")}
						</span>
						<button
							type="button"
							onClick={handleAcpLanToggle}
							className={cn(
								"relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors",
								acpConfig.lanAccess ? "bg-primary" : "bg-muted-foreground/30",
							)}
						>
							<span
								className={cn(
									"pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform",
									acpConfig.lanAccess ? "translate-x-4" : "translate-x-0",
								)}
							/>
						</button>
					</div>

					{/* Access Token */}
					<div className="flex items-center justify-between">
						<div>
							<span className="text-xs font-medium">
								{t("settings.acpAccessToken")}
							</span>
							<p className="text-[10px] text-muted-foreground">
								{t("settings.acpAccessTokenHint")}
							</p>
						</div>
						{acpEditingToken ? (
							<div className="flex items-center gap-1.5">
								<input
									type="password"
									value={acpTokenValue}
									onChange={(e) => setAcpTokenValue(e.target.value)}
									onKeyDown={(e) => e.key === "Enter" && handleAcpSaveToken()}
									placeholder={t("settings.acpTokenPlaceholder")}
									className="w-40 h-7 rounded-md border bg-background px-2 text-xs"
									ref={focusMountedField}
								/>
								<Button
									size="sm"
									variant="ghost"
									onClick={handleAcpSaveToken}
									className="h-7 px-2"
								>
									<Check className="h-3 w-3" />
								</Button>
								<Button
									size="sm"
									variant="ghost"
									onClick={() => setAcpEditingToken(false)}
									className="h-7 px-2"
								>
									<X className="h-3 w-3" />
								</Button>
							</div>
						) : (
							<button
								type="button"
								onClick={() => {
									setAcpTokenValue(acpConfig.accessToken);
									setAcpEditingToken(true);
								}}
								className="text-xs text-primary hover:underline cursor-pointer"
							>
								{acpConfig.accessToken
									? t("settings.acpTokenSet")
									: t("settings.acpTokenEmpty")}
							</button>
						)}
					</div>

					{/* Worker Status (when running) */}
					{acpStatus?.running && acpStatus.workers.length > 0 && (
						<>
							<Separator />
							<div className="space-y-2">
								<h4 className="text-sm font-medium">
									{t("settings.acpWorkerStatus")}
								</h4>
								<div className="space-y-1">
									{acpStatus.workers.map((w) => (
										<div
											key={w.index}
											className="flex items-center justify-between text-xs rounded-md border px-2 py-1.5"
										>
											<div className="flex items-center gap-2">
												<span>{acpWorkerStatusIcon(w.status)}</span>
												<span>Worker {w.index + 1}</span>
											</div>
											<span className="text-muted-foreground">
												{acpWorkerStatusLabel(w.status)}
											</span>
										</div>
									))}
								</div>
								{acpStatus.queueSize > 0 && (
									<p className="text-[10px] text-muted-foreground">
										{t("settings.acpQueueWaiting", {
											count: acpStatus.queueSize,
										})}
									</p>
								)}
							</div>
						</>
					)}

					{/* Proxy URL display */}
					{acpStatus?.running && (
						<>
							<Separator />
							<div className="rounded-md border bg-muted/30 p-2.5">
								<p className="text-[10px] text-muted-foreground mb-1">
									{t("settings.acpEndpoint")}
								</p>
								<code className="text-xs font-mono">
									http://
									{acpStatus.listenAddr === "0.0.0.0"
										? "127.0.0.1"
										: acpStatus.listenAddr}
									:{acpStatus.port}/v1
								</code>
							</div>
						</>
					)}

					{/* Start / Stop buttons */}
					<div className="flex items-center gap-2">
						{!acpStatus?.running ? (
							<Button
								size="sm"
								onClick={acpStart}
								disabled={acpLoading || !acpConfig.agentName}
								className="h-7 text-xs"
							>
								{acpLoading && (
									<Loader2 className="mr-1 h-3 w-3 animate-spin" />
								)}
								{t("settings.acpStart")}
							</Button>
						) : (
							<Button
								size="sm"
								variant="outline"
								onClick={acpStop}
								disabled={acpLoading}
								className="h-7 text-xs"
							>
								{acpLoading && (
									<Loader2 className="mr-1 h-3 w-3 animate-spin" />
								)}
								{t("settings.acpStop")}
							</Button>
						)}
					</div>
				</>
			)}
		</div>
	);
}
