// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import type { ConfigOptionInfo } from "@/lib/commands";
import { cn } from "@/lib/utils";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "katex/dist/katex.min.css";

interface FlatModelOption {
	providerId: string;
	providerName: string;
	model: string;
	label: string;
}

function buildModelOptions(
	providers: { id: string; name: string; models: string[] }[],
	t: (key: string) => string,
): FlatModelOption[] {
	const options: FlatModelOption[] = [];
	let labAutoAdded = false;
	for (const provider of providers) {
		for (const model of provider.models) {
			if (model === "__lab_auto__") {
				// 只保留一个 Auto 条目，避免多个 provider 都包含该模型时重复
				if (labAutoAdded) continue;
				labAutoAdded = true;
				options.push({
					providerId: provider.id,
					providerName: provider.name,
					model,
					label: t("agent.autoModel"),
				});
			} else {
				options.push({
					providerId: provider.id,
					providerName: provider.name,
					model,
					label: `${model} (${provider.name})`,
				});
			}
		}
	}
	return options;
}

export function ChatModelSelector({
	providers,
	activeProviderId,
	activeModel,
	onSelect,
}: {
	providers: { id: string; name: string; models: string[] }[];
	activeProviderId: string | null;
	activeModel: string;
	onSelect: (providerId: string, model: string) => void;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		function handleClick(e: MouseEvent) {
			if (ref.current && !ref.current.contains(e.target as Node)) {
				setOpen(false);
			}
		}
		document.addEventListener("mousedown", handleClick);
		return () => document.removeEventListener("mousedown", handleClick);
	}, [open]);

	const options = buildModelOptions(providers, t);
	const active = options.find(
		(o) => o.providerId === activeProviderId && o.model === activeModel,
	);
	const label = active?.label ?? (activeModel || t("agent.selectModel"));

	return (
		<div ref={ref} className="relative">
			<button
				type="button"
				className="flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs hover:bg-accent/50 transition-colors"
				onClick={() => setOpen(!open)}
			>
				<span className="text-muted-foreground">{t("agent.modelLabel")}:</span>
				<span className="font-medium max-w-[240px] truncate">{label}</span>
				<ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
			</button>
			{open && (
				<div className="absolute left-0 top-full z-50 mt-1 max-h-72 min-w-[240px] overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
					{options.map((opt) => {
						const isActive =
							opt.providerId === activeProviderId && opt.model === activeModel;
						return (
							<button
								key={`${opt.providerId}::${opt.model}`}
								type="button"
								className={cn(
									"flex w-full items-center gap-2 rounded-sm px-2 py-1 text-xs text-left hover:bg-accent/50 transition-colors",
									isActive && "bg-accent",
								)}
								onClick={() => {
									onSelect(opt.providerId, opt.model);
									setOpen(false);
								}}
							>
								<div className="flex-1 min-w-0">
									<div className="truncate font-medium">{opt.label}</div>
								</div>
								{isActive && (
									<Check className="h-3 w-3 shrink-0 text-primary" />
								)}
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
}

export function ConfigSelector({
	option,
	onChange,
}: {
	option: ConfigOptionInfo;
	onChange: (value: string) => void;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		function handleClick(e: MouseEvent) {
			if (ref.current && !ref.current.contains(e.target as Node)) {
				setOpen(false);
			}
		}
		document.addEventListener("mousedown", handleClick);
		return () => document.removeEventListener("mousedown", handleClick);
	}, [open]);

	const selected = option.options.find((o) => o.value === option.current_value);
	const label =
		option.category === "model" ? t("agent.modelLabel") : option.name;

	return (
		<div ref={ref} className="relative">
			<button
				type="button"
				className="flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs hover:bg-accent/50 transition-colors"
				onClick={() => setOpen(!open)}
			>
				<span className="text-muted-foreground">{label}:</span>
				<span className="font-medium max-w-[140px] truncate">
					{selected?.name ?? option.current_value}
				</span>
				<ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
			</button>
			{open && (
				<div className="absolute left-0 top-full z-50 mt-1 max-h-64 min-w-[180px] overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
					{option.options.map((opt) => (
						<button
							key={opt.value}
							type="button"
							className={cn(
								"flex w-full items-center gap-2 rounded-sm px-2 py-1 text-xs text-left hover:bg-accent/50 transition-colors",
								opt.value === option.current_value && "bg-accent",
							)}
							onClick={() => {
								onChange(opt.value);
								setOpen(false);
							}}
						>
							<div className="flex-1 min-w-0">
								<div className="truncate">{opt.name}</div>
								{opt.description && (
									<div className="truncate text-[10px] text-muted-foreground">
										{opt.description}
									</div>
								)}
							</div>
							{opt.value === option.current_value && (
								<Check className="h-3 w-3 shrink-0 text-primary" />
							)}
						</button>
					))}
				</div>
			)}
		</div>
	);
}
