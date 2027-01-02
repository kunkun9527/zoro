// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Loader2, RefreshCw } from "lucide-react";
import type { SettingsModel } from "./useSettingsModel";

export function SubscriptionSettings({ model }: { model: Pick<SettingsModel, "handleRefreshSubscription" | "handleToggleSubscription" | "refreshResult" | "refreshingSubId" | "subscriptions" | "t" | "togglingSubId"> }) {
 const { handleRefreshSubscription, handleToggleSubscription, refreshResult, refreshingSubId, subscriptions, t, togglingSubId } = model;
 return (
							<div className="space-y-2">
								{subscriptions.length === 0 && (
									<p className="text-sm text-muted-foreground">
										{t("settings.noSubscriptions")}
									</p>
								)}
								{subscriptions.map((sub) => (
									<div key={sub.id} className="rounded-md border p-3 space-y-2">
										<div className="flex items-center justify-between">
											<div>
												<p className="font-medium text-sm">{sub.name}</p>
												<p className="text-[11px] text-muted-foreground">
													{t("settings.pollsEvery", {
														minutes: sub.poll_interval_minutes,
													})}
													{sub.last_polled &&
														` · ${t("settings.lastPolled")}: ${new Date(sub.last_polled).toLocaleString()}`}
												</p>
											</div>
											<div className="flex items-center gap-2">
												<Button
													variant="ghost"
													size="sm"
													className="h-7 px-2 text-xs"
													disabled={refreshingSubId === sub.id || !sub.enabled}
													onClick={() => handleRefreshSubscription(sub.id)}
												>
													{refreshingSubId === sub.id ? (
														<Loader2 className="mr-1 h-3 w-3 animate-spin" />
													) : (
														<RefreshCw className="mr-1 h-3 w-3" />
													)}
													{t("settings.refresh")}
												</Button>
												<button
													type="button"
													disabled={togglingSubId === sub.id}
													onClick={() =>
														handleToggleSubscription(sub.id, !sub.enabled)
													}
													className={cn(
														"relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors",
														sub.enabled
															? "bg-primary"
															: "bg-muted-foreground/30",
														togglingSubId === sub.id && "opacity-50",
													)}
												>
													<span
														className={cn(
															"pointer-events-none block h-4 w-4 rounded-full bg-background shadow-sm transition-transform",
															sub.enabled ? "translate-x-4" : "translate-x-0",
														)}
													/>
												</button>
											</div>
										</div>
										{refreshResult?.subId === sub.id && (
											<p className="text-[11px] text-green-600 dark:text-green-400">
												{t("settings.fetchedNewItems", {
													count: refreshResult.count,
												})}
											</p>
										)}
									</div>
								))}
							</div>
						);
}

