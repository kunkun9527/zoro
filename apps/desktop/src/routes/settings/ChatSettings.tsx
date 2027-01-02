// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { Plus, Trash2 } from "lucide-react";
import type { SettingsModel } from "./useSettingsModel";

export function ChatSettings({ model }: { model: Pick<SettingsModel, "chatActivePreset" | "chatConfirmToolCalls" | "chatPresets" | "setChatActivePreset" | "setChatConfirmToolCalls" | "setChatPresets" | "t"> }) {
 const { chatActivePreset, chatConfirmToolCalls, chatPresets, setChatActivePreset, setChatConfirmToolCalls, setChatPresets, t } = model;
 return (
							<div className="space-y-5">
								<div className="space-y-3">
									<div className="flex items-center justify-between">
										<div>
											<h3 className="text-sm font-medium">
												{t("settings.systemPromptPresets")}
											</h3>
											<p className="text-xs text-muted-foreground">
												{t("settings.systemPromptPresetsDesc")}
											</p>
										</div>
										<Button
											size="sm"
											variant="outline"
											onClick={() =>
												setChatPresets([
													...chatPresets,
													{
														name: `Preset ${chatPresets.length + 1}`,
														prompt: "",
													},
												])
											}
										>
											<Plus className="mr-1 h-3 w-3" />
											{t("common.add")}
										</Button>
									</div>

									{chatPresets.map((preset, idx) => (
										<div
											key={`preset-${
												// biome-ignore lint/suspicious/noArrayIndexKey: stable list edited by user
												idx
											}`}
											className={cn(
												"rounded-md border p-3 space-y-2",
												chatActivePreset === preset.name &&
													"border-primary/50 bg-primary/5",
											)}
										>
											<div className="flex items-center gap-2">
												<input
													className="flex-1 rounded-md border bg-background px-2 py-1 text-sm font-medium focus:outline-none focus:ring-1 focus:ring-ring"
													value={preset.name}
													onChange={(e) => {
														const updated = [...chatPresets];
														if (chatActivePreset === updated[idx].name) {
															setChatActivePreset(e.target.value);
														}
														updated[idx] = {
															...updated[idx],
															name: e.target.value,
														};
														setChatPresets(updated);
													}}
													placeholder={t("settings.presetName")}
												/>
												<Button
													size="sm"
													variant={
														chatActivePreset === preset.name
															? "default"
															: "outline"
													}
													className="text-xs shrink-0"
													onClick={() => setChatActivePreset(preset.name)}
												>
													{chatActivePreset === preset.name
														? t("settings.active")
														: t("settings.setActive")}
												</Button>
												<Button
													size="icon"
													variant="ghost"
													className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
													onClick={() => {
														const updated = chatPresets.filter(
															(_, i) => i !== idx,
														);
														setChatPresets(updated);
														if (
															chatActivePreset === preset.name &&
															updated.length > 0
														) {
															setChatActivePreset(updated[0].name);
														}
													}}
												>
													<Trash2 className="h-3.5 w-3.5" />
												</Button>
											</div>
											<textarea
												className="w-full rounded-md border bg-background px-2 py-1.5 text-xs resize-none focus:outline-none focus:ring-1 focus:ring-ring min-h-[80px] max-h-[200px]"
												value={preset.prompt}
												onChange={(e) => {
													const updated = [...chatPresets];
													updated[idx] = {
														...updated[idx],
														prompt: e.target.value,
													};
													setChatPresets(updated);
												}}
												rows={3}
												placeholder={t("settings.enterSystemPrompt")}
											/>
										</div>
									))}

									{chatPresets.length === 0 && (
										<p className="text-xs text-muted-foreground py-4 text-center">
											{t("settings.noPresetsYet")}
										</p>
									)}
								</div>

								<Separator />

								<div className="space-y-3">
									<h3 className="text-sm font-medium">
										{t("settings.toolCallConfirmation")}
									</h3>
									<div className="flex items-center justify-between">
										<div>
											<p className="text-sm">{t("settings.confirmWriteOps")}</p>
											<p className="text-xs text-muted-foreground">
												{t("settings.confirmWriteOpsDesc")}
											</p>
										</div>
										<button
											type="button"
											className={cn(
												"relative inline-flex h-5 w-9 items-center rounded-full transition-colors",
												chatConfirmToolCalls
													? "bg-primary"
													: "bg-muted-foreground/30",
											)}
											onClick={() =>
												setChatConfirmToolCalls(!chatConfirmToolCalls)
											}
										>
											<span
												className={cn(
													"inline-block h-4 w-4 rounded-full bg-white transition-transform",
													chatConfirmToolCalls
														? "translate-x-[18px]"
														: "translate-x-[2px]",
												)}
											/>
										</button>
									</div>
								</div>
							</div>
						);
}

