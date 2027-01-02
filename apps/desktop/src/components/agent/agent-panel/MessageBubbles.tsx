// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { Button } from "@/components/ui/button";
import { parseEvidenceLink } from "@/lib/research";
import { cn } from "@/lib/utils";
import { type ChatMessage, useAgentStore } from "@/stores/agentStore";
import { openEvidence } from "@/stores/researchStore";
import {
	Brain,
	Check,
	ChevronLeft,
	ChevronRight,
	Loader2,
	Pencil,
	RefreshCw,
	Send,
	X,
	XCircle,
} from "lucide-react";
import type React from "react";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Markdown, { defaultUrlTransform } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";

function BranchNavigator({ messageId }: { messageId: string }) {
	const getSiblingInfo = useAgentStore((s) => s.getSiblingInfo);
	const switchSibling = useAgentStore((s) => s.switchSibling);

	const info = getSiblingInfo(messageId);
	if (!info) return null;

	return (
		<div className="flex items-center gap-0.5 text-[10px] text-muted-foreground select-none">
			<button
				type="button"
				className={cn(
					"p-0.5 rounded transition-colors",
					info.index > 0
						? "hover:bg-accent hover:text-foreground cursor-pointer"
						: "opacity-30 cursor-default",
				)}
				onClick={() => info.index > 0 && switchSibling(messageId, "prev")}
				disabled={info.index <= 0}
			>
				<ChevronLeft className="h-3 w-3" />
			</button>
			<span className="tabular-nums px-0.5">
				{info.index + 1}/{info.total}
			</span>
			<button
				type="button"
				className={cn(
					"p-0.5 rounded transition-colors",
					info.index < info.total - 1
						? "hover:bg-accent hover:text-foreground cursor-pointer"
						: "opacity-30 cursor-default",
				)}
				onClick={() =>
					info.index < info.total - 1 && switchSibling(messageId, "next")
				}
				disabled={info.index >= info.total - 1}
			>
				<ChevronRight className="h-3 w-3" />
			</button>
		</div>
	);
}

export function MessageBubble({
	message,
	isLastAgent = false,
	isStreaming = false,
}: {
	message: ChatMessage;
	isLastAgent?: boolean;
	isStreaming?: boolean;
}) {
	const { t } = useTranslation();
	if (message.role === "user") {
		return <UserMessageBubble message={message} isStreaming={isStreaming} />;
	}

	if (message.role === "agent") {
		// Skip empty agent messages (ghost bubbles from empty/whitespace-only text_chunk)
		if ((!message.text || !message.text.trim()) && !isStreaming) return null;
		return (
			<AgentMessageBubble
				message={message}
				isLastAgent={isLastAgent}
				isStreaming={isStreaming}
			/>
		);
	}

	if (message.role === "thought") {
		// Skip empty/whitespace-only thought messages
		if (!message.text || !message.text.trim()) return null;
		return (
			<div className="flex items-start gap-1.5 text-muted-foreground px-1 min-w-0">
				<Brain className="h-3.5 w-3.5 shrink-0 mt-0.5" />
				<p className="text-xs italic whitespace-pre-wrap break-words min-w-0">
					{message.text}
				</p>
			</div>
		);
	}

	if (message.role === "tool") {
		return <ToolCallBubble message={message} />;
	}

	if (message.role === "plan") {
		return (
			<div className="rounded-md border bg-muted/40 px-2 py-1.5 text-xs">
				<p className="font-medium mb-1">{t("agent.plan")}</p>
				{message.planEntries?.map((entry) => (
					<div
						key={`plan-${entry.content}`}
						className="flex items-center gap-1.5 py-0.5"
					>
						{entry.status === "completed" ? (
							<Check className="h-3 w-3 text-green-500" />
						) : (
							<span className="h-3 w-3 rounded-full border shrink-0" />
						)}
						<span className="truncate">{entry.content}</span>
					</div>
				))}
			</div>
		);
	}

	if (message.role === "error") {
		return (
			<div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
				<XCircle className="h-3 w-3 shrink-0 mt-0.5" />
				<p className="whitespace-pre-wrap">{message.text}</p>
			</div>
		);
	}

	if (message.role === "separator") {
		return (
			<div className="flex items-center gap-2 py-1.5">
				<div className="flex-1 border-t border-dashed border-muted-foreground/30" />
				<span className="text-[10px] text-muted-foreground/60 shrink-0">
					{message.text}
				</span>
				<div className="flex-1 border-t border-dashed border-muted-foreground/30" />
			</div>
		);
	}

	return null;
}

function UserMessageBubble({
	message,
	isStreaming,
}: {
	message: ChatMessage;
	isStreaming: boolean;
}) {
	const { t } = useTranslation();
	const [editing, setEditing] = useState(false);
	const [editText, setEditText] = useState(message.text);
	const editRef = useRef<HTMLTextAreaElement>(null);
	const editAndRegenerate = useAgentStore((s) => s.editAndRegenerate);

	const handleStartEdit = useCallback(() => {
		setEditText(message.text);
		setEditing(true);
		requestAnimationFrame(() => {
			if (editRef.current) {
				editRef.current.focus();
				editRef.current.style.height = "auto";
				editRef.current.style.height = `${editRef.current.scrollHeight}px`;
			}
		});
	}, [message.text]);

	const handleCancelEdit = useCallback(() => {
		setEditing(false);
		setEditText(message.text);
	}, [message.text]);

	const handleSubmitEdit = useCallback(() => {
		const trimmed = editText.trim();
		if (!trimmed) return;
		setEditing(false);
		if (trimmed !== message.text) {
			editAndRegenerate(message.id, trimmed, message.images);
		}
	}, [editText, message.id, message.text, message.images, editAndRegenerate]);

	const handleEditKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			if (e.key === "Enter" && !e.shiftKey) {
				e.preventDefault();
				handleSubmitEdit();
			}
			if (e.key === "Escape") {
				handleCancelEdit();
			}
		},
		[handleSubmitEdit, handleCancelEdit],
	);

	if (editing) {
		return (
			<div className="flex">
				<div className="w-full rounded-lg border-2 border-primary/50 bg-primary/5 px-3 py-2">
					<textarea
						ref={editRef}
						className="w-full resize-none bg-transparent text-sm focus:outline-none min-h-[38px] max-h-[200px]"
						value={editText}
						onChange={(e) => {
							setEditText(e.target.value);
							const el = e.target;
							el.style.height = "auto";
							el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
						}}
						onKeyDown={handleEditKeyDown}
					/>
					<div className="flex items-center justify-end gap-1.5 mt-1.5">
						<Button
							variant="ghost"
							size="sm"
							className="h-6 px-2 text-xs"
							onClick={handleCancelEdit}
						>
							{t("agent.cancel")}
						</Button>
						<Button
							size="sm"
							className="h-6 px-2 text-xs"
							onClick={handleSubmitEdit}
							disabled={!editText.trim()}
						>
							<Send className="h-3 w-3 mr-1" />
							{t("agent.submitAndRegenerate")}
						</Button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="group flex flex-col items-end gap-1 min-w-0">
			<div className="w-fit rounded-lg bg-primary px-3 py-2 text-primary-foreground">
				{message.images && message.images.length > 0 && (
					<div className="mb-2 flex flex-wrap gap-1">
						{message.images.map((img) => (
							<img
								key={`user-img-${img.mimeType}-${img.base64Data.slice(0, 16)}`}
								src={`data:${img.mimeType};base64,${img.base64Data}`}
								alt="Attached"
								className="h-20 w-auto rounded"
							/>
						))}
					</div>
				)}
				<p className="text-sm whitespace-pre-wrap break-words">
					{message.text}
				</p>
			</div>
			<div className="flex items-center gap-1 h-5">
				<BranchNavigator messageId={message.id} />
				{!isStreaming && (
					<button
						type="button"
						className="p-0.5 rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground transition-all"
						onClick={handleStartEdit}
						title={t("agent.editAndRegenerate")}
					>
						<Pencil className="h-3 w-3" />
					</button>
				)}
			</div>
		</div>
	);
}

function AgentMessageBubble({
	message,
	isLastAgent,
	isStreaming,
}: {
	message: ChatMessage;
	isLastAgent: boolean;
	isStreaming: boolean;
}) {
	const { t } = useTranslation();
	const regenerateLastResponse = useAgentStore((s) => s.regenerateLastResponse);

	return (
		<div className="group flex flex-col gap-1 min-w-0">
			<div className="w-fit rounded-lg bg-muted px-3 py-2">
				<div
					className={cn(
						"prose prose-sm dark:prose-invert max-w-none break-words",
						"prose-p:my-1.5 prose-headings:my-2 prose-li:my-0.5 prose-hr:my-3",
						"prose-pre:rounded-md prose-pre:bg-black/20 [&_pre]:overflow-x-auto [&_pre]:max-w-full",
						"prose-code:bg-black/20 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:text-[0.85em] prose-code:before:content-none prose-code:after:content-none",
						"prose-blockquote:border-primary/40",
						"prose-a:text-primary prose-a:no-underline hover:prose-a:underline",
						"prose-ol:pl-4 prose-ul:pl-4",
						"prose-img:rounded-md",
					)}
				>
					<Markdown
						remarkPlugins={[remarkGfm, remarkMath]}
						rehypePlugins={[rehypeKatex]}
						urlTransform={(url) =>
							parseEvidenceLink(url) ? url : defaultUrlTransform(url)
						}
						components={{
							a: ({ href, children }) => {
								const anchor = href ? parseEvidenceLink(href) : null;
								return anchor ? (
									<button
										type="button"
										className="rounded border border-primary/40 px-1 text-primary"
										title={t(`research.${anchor.source_type}`)}
										onClick={() => void openEvidence(anchor)}
									>
										{children}
									</button>
								) : (
									<a href={href}>{children}</a>
								);
							},
						}}
					>
						{message.text}
					</Markdown>
				</div>
			</div>
			<div className="flex items-center gap-1 h-5">
				<BranchNavigator messageId={message.id} />
				{isLastAgent && !isStreaming && (
					<button
						type="button"
						className="p-0.5 rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground transition-all"
						onClick={regenerateLastResponse}
						title={t("agent.regenerateResponse")}
					>
						<RefreshCw className="h-3 w-3" />
					</button>
				)}
			</div>
		</div>
	);
}

function ToolCallBubble({ message }: { message: ChatMessage }) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const confirmTool = useAgentStore((s) => s.confirmTool);

	const isPending = message.toolStatus === "pending_confirmation";
	const isCompleted = message.toolStatus === "completed";
	const isError = message.toolStatus === "error";
	const hasDetails = message.toolArguments || message.toolResult;

	const statusIcon = isCompleted ? (
		<Check className="h-3 w-3 text-green-500 shrink-0" />
	) : isError ? (
		<XCircle className="h-3 w-3 text-destructive shrink-0" />
	) : isPending ? (
		<span className="h-3 w-3 rounded-full border-2 border-amber-500 shrink-0" />
	) : (
		<Loader2 className="h-3 w-3 animate-spin text-muted-foreground shrink-0" />
	);

	return (
		<div className="text-xs group">
			{/* Clickable header row — Cursor style */}
			<button
				type="button"
				className={cn(
					"flex items-center gap-1.5 w-full text-left px-1.5 py-1 rounded-md transition-colors",
					"hover:bg-muted/60",
					expanded && "bg-muted/40",
				)}
				onClick={() => hasDetails && setExpanded((v) => !v)}
			>
				{statusIcon}
				<span className="text-muted-foreground flex-1 min-w-0 truncate">
					{message.toolTitle || t("agent.toolCall")}
				</span>
				{hasDetails && (
					<ChevronRight
						className={cn(
							"h-3 w-3 text-muted-foreground/50 shrink-0 transition-transform",
							"opacity-0 group-hover:opacity-100",
							expanded && "rotate-90 opacity-100",
						)}
					/>
				)}
			</button>

			{/* Pending confirmation actions */}
			{isPending && (
				<div className="flex items-center gap-1.5 pl-6 pb-1">
					<span className="text-amber-600 text-[10px]">
						{t("agent.approveAction")}
					</span>
					<Button
						variant="outline"
						size="sm"
						className="h-5 px-2 text-[10px]"
						onClick={() => confirmTool(true)}
					>
						<Check className="h-2.5 w-2.5 mr-0.5" />
						{t("agent.allow")}
					</Button>
					<Button
						variant="ghost"
						size="sm"
						className="h-5 px-2 text-[10px] text-destructive hover:text-destructive"
						onClick={() => confirmTool(false)}
					>
						<X className="h-2.5 w-2.5 mr-0.5" />
						{t("agent.reject")}
					</Button>
				</div>
			)}

			{/* Expandable details panel */}
			{expanded && hasDetails && (
				<div className="ml-[18px] mt-0.5 rounded-md border bg-muted/30 px-2 py-1.5 space-y-1.5">
					{message.toolArguments && (
						<div>
							<p className="text-[10px] text-muted-foreground font-medium mb-0.5">
								{t("agent.input")}
							</p>
							<pre className="text-[10px] bg-background/60 rounded p-1.5 overflow-x-auto max-h-40 whitespace-pre-wrap break-all">
								{formatJson(message.toolArguments)}
							</pre>
						</div>
					)}
					{message.toolResult && (
						<div>
							<p className="text-[10px] text-muted-foreground font-medium mb-0.5">
								{t("agent.output")}
							</p>
							<pre className="text-[10px] bg-background/60 rounded p-1.5 overflow-x-auto max-h-60 overflow-y-auto whitespace-pre-wrap break-all">
								{formatJson(message.toolResult)}
							</pre>
						</div>
					)}
				</div>
			)}
		</div>
	);
}

function formatJson(text: string): string {
	try {
		return JSON.stringify(JSON.parse(text), null, 2);
	} catch {
		return text;
	}
}
