// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CHAT_AGENT_NAME } from "@/stores/agentStore";
import { ChevronRight, FileText, FolderClosed, FolderOpen, Globe, MessageSquarePlus, PanelLeftClose, Trash2 } from "lucide-react";
import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import "katex/dist/katex.min.css";

interface HistoryPopoverProps {
	sessions: {
		id: string;
		agentName: string;
		title: string;
		messageCount: number;
		updatedAt: string;
		cwd: string | null;
	}[];
	activeChatId: string | null;
	onNewChat: () => void;
	onSwitchChat: (id: string) => void;
	onDeleteChat: (id: string) => void;
}

export const HistoryPopover = React.forwardRef<HTMLDivElement, HistoryPopoverProps>(
	({ sessions, activeChatId, onNewChat, onSwitchChat, onDeleteChat }, ref) => {
		const { t } = useTranslation();
		return (
			<div
				ref={ref}
				className="absolute left-0 top-full z-50 mt-1 w-64 rounded-md border bg-popover shadow-lg"
			>
				<div className="flex items-center justify-between px-3 py-2 border-b">
					<span className="text-xs font-medium text-muted-foreground">
						{t("agent.history")}
					</span>
					<TooltipProvider>
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="icon"
									className="h-6 w-6"
									onClick={onNewChat}
								>
									<MessageSquarePlus className="h-3.5 w-3.5" />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{t("agent.newChat")}</TooltipContent>
						</Tooltip>
					</TooltipProvider>
				</div>
				<ScrollArea className="max-h-72">
					<div className="p-1">
						{sessions.length === 0 ? (
							<p className="px-2 py-4 text-center text-xs text-muted-foreground">
								{t("agent.noConversations")}
							</p>
						) : (
							sessions.map((session) => (
								<SessionItem
									key={session.id}
									session={session}
									active={activeChatId === session.id}
									onSwitch={() => onSwitchChat(session.id)}
									onDelete={() => onDeleteChat(session.id)}
								/>
							))
						)}
					</div>
				</ScrollArea>
			</div>
		);
	},
);

HistoryPopover.displayName = "HistoryPopover";

function formatTime(
	iso: string,
	t: (key: string, opts?: Record<string, unknown>) => string,
) {
	const d = new Date(iso);
	const now = new Date();
	const diffMs = now.getTime() - d.getTime();
	const diffMin = Math.floor(diffMs / 60000);
	if (diffMin < 1) return t("agent.justNow");
	if (diffMin < 60) return t("agent.minuteShort", { count: diffMin });
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return t("agent.hourShort", { count: diffHr });
	const diffDay = Math.floor(diffHr / 24);
	if (diffDay < 7) return t("agent.dayShort", { count: diffDay });
	return d.toLocaleDateString();
}

function SessionItem({
	session,
	active,
	onSwitch,
	onDelete,
}: {
	session: {
		id: string;
		agentName: string;
		title: string;
		updatedAt: string;
	};
	active: boolean;
	onSwitch: () => void;
	onDelete: () => void;
}) {
	const { t } = useTranslation();
	return (
		<div
			className={cn(
				"group flex items-start gap-1 rounded-md px-2 py-1.5 text-xs transition-colors cursor-pointer mb-0.5",
				active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
			)}
		>
			<button
				type="button"
				className="flex-1 min-w-0 text-left"
				onClick={onSwitch}
			>
				<div className="truncate font-medium leading-snug">{session.title}</div>
				<div className="flex items-center gap-1 text-[10px] text-muted-foreground mt-0.5">
					<span className="truncate">
						{session.agentName === CHAT_AGENT_NAME
							? t("agent.chat")
							: session.agentName}
					</span>
					<span>·</span>
					<span>{formatTime(session.updatedAt, t)}</span>
				</div>
			</button>
			<button
				type="button"
				className="shrink-0 mt-0.5 p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive transition-all"
				onClick={(e) => {
					e.stopPropagation();
					onDelete();
				}}
			>
				<Trash2 className="h-3 w-3" />
			</button>
		</div>
	);
}

interface SessionMeta {
	id: string;
	agentName: string;
	title: string;
	messageCount: number;
	updatedAt: string;
	cwd: string | null;
}

export function ChatSidebar({
	sessions,
	activeChatId,
	onNewChat,
	onSwitchChat,
	onDeleteChat,
	onCollapse,
	papers,
	browserMode,
	onSwitchToBrowser,
}: {
	sessions: SessionMeta[];
	activeChatId: string | null;
	onNewChat: () => void;
	onSwitchChat: (id: string) => void;
	onDeleteChat: (id: string) => void;
	onCollapse: () => void;
	papers: { slug: string; title: string; short_title: string | null }[];
	browserMode?: boolean;
	onSwitchToBrowser?: () => void;
}) {
	const { t } = useTranslation();
	const [paperFolderOpen, setPaperFolderOpen] = useState(false);
	const [expandedPapers, setExpandedPapers] = useState<Set<string>>(new Set());

	const generalSessions = sessions.filter((s) => !s.cwd);
	const paperSessions = sessions.filter((s) => !!s.cwd);

	const paperGroups: {
		cwd: string;
		title: string;
		fullTitle: string;
		sessions: SessionMeta[];
	}[] = [];
	const cwdMap = new Map<string, SessionMeta[]>();
	for (const s of paperSessions) {
		const key = s.cwd as string;
		if (!cwdMap.has(key)) cwdMap.set(key, []);
		cwdMap.get(key)!.push(s);
	}
	for (const [cwd, cwdSessions] of cwdMap) {
		const slug = cwd.split("/").filter(Boolean).pop() ?? cwd;
		const paper = papers.find((p) => p.slug === slug);
		const title = paper?.short_title ?? paper?.title ?? slug;
		const fullTitle = paper?.title ?? slug;
		paperGroups.push({ cwd, title, fullTitle, sessions: cwdSessions });
	}
	paperGroups.sort((a, b) => {
		const aMax = Math.max(
			...a.sessions.map((s) => new Date(s.updatedAt).getTime()),
		);
		const bMax = Math.max(
			...b.sessions.map((s) => new Date(s.updatedAt).getTime()),
		);
		return bMax - aMax;
	});

	useEffect(() => {
		if (!activeChatId) return;
		const active = sessions.find((s) => s.id === activeChatId);
		if (active?.cwd) {
			setPaperFolderOpen(true);
			setExpandedPapers((prev) => {
				if (prev.has(active.cwd as string)) return prev;
				const next = new Set(prev);
				next.add(active.cwd as string);
				return next;
			});
		}
	}, [activeChatId, sessions]);

	const togglePaperGroup = (cwd: string) => {
		setExpandedPapers((prev) => {
			const next = new Set(prev);
			if (next.has(cwd)) next.delete(cwd);
			else next.add(cwd);
			return next;
		});
	};

	return (
		<div className="flex h-full w-56 shrink-0 flex-col border-r bg-muted/20">
			<div className="flex items-center justify-between px-3 py-3">
				<div className="flex items-center gap-1">
					<TooltipProvider>
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="icon"
									className="h-6 w-6"
									onClick={onCollapse}
								>
									<PanelLeftClose className="h-3.5 w-3.5" />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{t("agent.hideHistory")}</TooltipContent>
						</Tooltip>
					</TooltipProvider>
					<span className="text-xs font-medium text-muted-foreground">
						{t("agent.history")}
					</span>
				</div>
				<TooltipProvider>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant="ghost"
								size="icon"
								className="h-6 w-6"
								onClick={onNewChat}
							>
								<MessageSquarePlus className="h-3.5 w-3.5" />
							</Button>
						</TooltipTrigger>
						<TooltipContent>{t("agent.newChat")}</TooltipContent>
					</Tooltip>
				</TooltipProvider>
			</div>

			<ScrollArea className="flex-1">
				<div className="px-2 pb-2">
					{generalSessions.length === 0 && paperSessions.length === 0 && (
						<p className="px-2 py-6 text-center text-xs text-muted-foreground">
							{t("agent.noConversations")}
						</p>
					)}

					{generalSessions.map((session) => (
						<SessionItem
							key={session.id}
							session={session}
							active={activeChatId === session.id}
							onSwitch={() => onSwitchChat(session.id)}
							onDelete={() => onDeleteChat(session.id)}
						/>
					))}

					{paperSessions.length > 0 && (
						<>
							{generalSessions.length > 0 && <div className="my-1.5" />}
							<button
								type="button"
								className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent/50 transition-colors"
								onClick={() => setPaperFolderOpen((v) => !v)}
							>
								<ChevronRight
									className={cn(
										"h-3 w-3 shrink-0 transition-transform",
										paperFolderOpen && "rotate-90",
									)}
								/>
								{paperFolderOpen ? (
									<FolderOpen className="h-3.5 w-3.5 shrink-0" />
								) : (
									<FolderClosed className="h-3.5 w-3.5 shrink-0" />
								)}
								<span className="font-medium">{t("agent.paperChats")}</span>
								<span className="ml-auto text-[10px] opacity-60">
									{paperSessions.length}
								</span>
							</button>

							{paperFolderOpen && (
								<div className="ml-2 border-l pl-1">
									{paperGroups.map((group) => (
										<div key={group.cwd}>
											<button
												type="button"
												className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent/50 transition-colors"
												onClick={() => togglePaperGroup(group.cwd)}
												title={group.fullTitle}
											>
												<ChevronRight
													className={cn(
														"h-2.5 w-2.5 shrink-0 transition-transform",
														expandedPapers.has(group.cwd) && "rotate-90",
													)}
												/>
												<FileText className="h-3 w-3 shrink-0" />
												<span className="flex-1 min-w-0 truncate font-medium text-left">
													{group.title}
												</span>
												<span className="shrink-0 text-[10px] opacity-60">
													{group.sessions.length}
												</span>
											</button>

											{expandedPapers.has(group.cwd) && (
												<div className="ml-2 border-l pl-1">
													{group.sessions.map((session) => (
														<SessionItem
															key={session.id}
															session={session}
															active={activeChatId === session.id}
															onSwitch={() => onSwitchChat(session.id)}
															onDelete={() => onDeleteChat(session.id)}
														/>
													))}
												</div>
											)}
										</div>
									))}
								</div>
							)}
						</>
					)}
				</div>
			</ScrollArea>

			{/* Browser entry */}
			{onSwitchToBrowser && (
				<div className="border-t px-2 py-2">
					<button
						type="button"
						className={cn(
							"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors",
							browserMode
								? "bg-accent text-foreground font-medium"
								: "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
						)}
						onClick={onSwitchToBrowser}
					>
						<Globe className="h-3.5 w-3.5" />
						{t("agent.browser")}
					</button>
				</div>
			)}
		</div>
	);
}
