// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { AttachmentResponse } from "@/lib/commands";
import * as commands from "@/lib/commands";
import { cn, confirmAction } from "@/lib/utils";
import { useLibraryStore } from "@/stores/libraryStore";
import { useTabStore } from "@/stores/tabStore";
import { useUiStore } from "@/stores/uiStore";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
	Camera,
	Copy,
	Download,
	File,
	FileText,
	FolderOpen,
	Globe,
	Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";

function AttachmentIcon({
	fileType,
	isLocal,
	className,
}: {
	fileType: string;
	isLocal: boolean;
	className?: string;
}) {
	const colorClass = isLocal ? "" : "text-muted-foreground opacity-50";

	switch (fileType) {
		case "pdf":
			return (
				<FileText
					className={cn(
						"h-3.5 w-3.5",
						isLocal ? "text-orange-500" : colorClass,
						className,
					)}
				/>
			);
		case "html":
			return <Globe className={cn("h-3.5 w-3.5", colorClass, className)} />;
		case "snapshot":
			return <Camera className={cn("h-3.5 w-3.5", colorClass, className)} />;
		default:
			return <File className={cn("h-3.5 w-3.5", colorClass, className)} />;
	}
}

export function AttachmentRow({
	attachment,
	paperId,
	totalFixedWidth,
	onDoubleClick,
}: {
	attachment: AttachmentResponse;
	paperId: string;
	totalFixedWidth: number;
	onDoubleClick: () => void;
}) {
	const { t } = useTranslation();
	const openTab = useTabStore((s) => s.openTab);
	const deleteAttachment = useLibraryStore((s) => s.deleteAttachment);
	const confirmBeforeDelete = useUiStore((s) => s.confirmBeforeDelete);
	const createdDate = new Date(attachment.created_date).toLocaleDateString(
		undefined,
		{ month: "short", day: "numeric" },
	);

	const isOpenable =
		attachment.is_local &&
		(attachment.file_type === "pdf" || attachment.file_type === "html");

	const handleOpen = () => {
		if (attachment.file_type === "pdf") {
			openTab({
				type: "reader",
				paperId,
				readerMode: "pdf",
				pdfFilename: attachment.filename,
				title: attachment.filename,
			});
		} else if (attachment.file_type === "html") {
			openTab({
				type: "reader",
				paperId,
				readerMode: "html",
				title: attachment.filename,
			});
		}
	};

	const handleExport = async () => {
		try {
			if (attachment.file_type === "pdf") {
				await commands.exportPdf(paperId, attachment.filename);
			} else if (attachment.file_type === "html") {
				await commands.exportHtml(paperId);
			}
		} catch (err) {
			console.error("Failed to export attachment:", err);
		}
	};

	const handleCopyFilename = async () => {
		try {
			await writeText(attachment.filename);
		} catch (err) {
			console.error("Failed to copy filename:", err);
		}
	};

	const handleShowInFolder = async () => {
		try {
			await commands.showAttachmentInFolder(paperId, attachment.filename);
		} catch (err) {
			console.error("Failed to show in folder:", err);
		}
	};

	const handleDelete = () => {
		setTimeout(async () => {
			if (
				confirmBeforeDelete &&
				!(await confirmAction(t("contextMenu.deleteAttachmentConfirm")))
			) {
				return;
			}
			try {
				await deleteAttachment(paperId, attachment.id);
			} catch (err) {
				console.error("Failed to delete attachment:", err);
			}
		}, 0);
	};

	const isMac = navigator.platform.toUpperCase().includes("MAC");
	const showInFolderLabel = isMac
		? t("paperTable.showInFinder")
		: t("paperTable.showInFileExplorer");

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div
					className="flex items-center border-b border-border/30 text-xs text-muted-foreground hover:bg-accent/30 cursor-default transition-colors select-none"
					onDoubleClick={onDoubleClick}
				>
					{/* Indent: expand arrow width */}
					<div className="w-6 shrink-0" />
					<div className="flex items-center gap-2 flex-1 min-w-0 px-3 py-1 pl-4">
						<AttachmentIcon
							fileType={attachment.file_type}
							isLocal={attachment.is_local}
						/>
						<span
							className={cn(
								"truncate text-[12px]",
								!attachment.is_local && "opacity-60",
							)}
						>
							{attachment.filename}
						</span>
					</div>
					{/* Spacer to fill remaining columns */}
					<div
						className="shrink-0 px-3 py-1 text-xs text-right"
						style={{ width: `${totalFixedWidth}px` }}
					>
						{createdDate}
					</div>
				</div>
			</ContextMenuTrigger>
			<ContextMenuContent className="w-48">
				{isOpenable && (
					<ContextMenuItem onSelect={handleOpen}>
						<FileText className="mr-2 h-4 w-4" />
						{t("common.open")}
					</ContextMenuItem>
				)}
				{attachment.is_local && (
					<ContextMenuItem onSelect={handleExport}>
						<Download className="mr-2 h-4 w-4" />
						{t("common.export")}
					</ContextMenuItem>
				)}
				{attachment.is_local && (
					<ContextMenuItem onSelect={handleShowInFolder}>
						<FolderOpen className="mr-2 h-4 w-4" />
						{showInFolderLabel}
					</ContextMenuItem>
				)}
				{(isOpenable || attachment.is_local) && <ContextMenuSeparator />}
				<ContextMenuItem onSelect={handleCopyFilename}>
					<Copy className="mr-2 h-4 w-4" />
					{t("contextMenu.copyFilename")}
				</ContextMenuItem>
				<ContextMenuSeparator />
				<ContextMenuItem
					onSelect={handleDelete}
					className="text-destructive focus:text-destructive"
				>
					<Trash2 className="mr-2 h-4 w-4" />
					{t("common.delete")}
				</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}
