// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { KeyboardRowAction } from "@/components/ui/keyboard-row-action";
import { activateClickOnKey } from "@/lib/accessibility";
import { cn } from "@/lib/utils";
import { ChevronDown, Star } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export function SidebarItem({
	active,
	onClick,
	title,
	children,
	bookmarked,
	onToggleBookmark,
}: {
	active: boolean;
	onClick: () => void;
	title?: string;
	children: React.ReactNode;
	bookmarked: boolean;
	onToggleBookmark: () => void;
}) {
	const { t } = useTranslation();
	return (
		<div
			onKeyDown={activateClickOnKey}
			className={cn(
				"group flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-accent/50 transition-colors cursor-pointer",
				active && "bg-accent text-accent-foreground font-medium",
			)}
			onClick={onClick}
			title={title}
		>
			<KeyboardRowAction
				label={title ?? t("common.open")}
				onActivate={onClick}
			/>
			<button
				type="button"
				className={cn(
					"shrink-0 transition-opacity",
					bookmarked ? "opacity-100" : "opacity-0 group-hover:opacity-100",
				)}
				onClick={(e) => {
					e.stopPropagation();
					onToggleBookmark();
				}}
				title={
					bookmarked
						? t("papersCool.removeBookmark")
						: t("papersCool.addBookmark")
				}
			>
				<Star
					className={cn(
						"h-3 w-3",
						bookmarked
							? "fill-yellow-400 text-yellow-400"
							: "text-muted-foreground hover:text-yellow-400",
					)}
				/>
			</button>
			<div className="flex flex-1 items-center gap-1.5 text-left min-w-0">
				{children}
			</div>
		</div>
	);
}

export function CollapsibleGroup({
	title,
	icon,
	children,
	defaultOpen = false,
	depth = 0,
}: {
	title: string;
	icon?: React.ReactNode;
	children: React.ReactNode;
	defaultOpen?: boolean;
	depth?: number;
}) {
	const [open, setOpen] = useState(defaultOpen);

	return (
		<div>
			<button
				type="button"
				className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-accent/30 transition-colors"
				style={{ paddingLeft: `${depth * 12 + 6}px` }}
				onClick={() => setOpen(!open)}
			>
				<ChevronDown
					className={cn(
						"h-3 w-3 shrink-0 transition-transform",
						!open && "-rotate-90",
					)}
				/>
				{icon && <span className="shrink-0">{icon}</span>}
				<span className="truncate">{title}</span>
			</button>
			{open && <div>{children}</div>}
		</div>
	);
}
