// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/uiStore";
import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import {
	Children,
	Fragment,
	type InputHTMLAttributes,
	type ReactNode,
	isValidElement,
} from "react";
import { useTranslation } from "react-i18next";

export function Switch({
	className,
	...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
	return (
		<input
			{...props}
			type="checkbox"
			role="switch"
			aria-checked={props.checked ?? props.defaultChecked ?? false}
			className={cn("zoro-switch", className)}
		/>
	);
}

interface Option {
	value: string;
	label: ReactNode;
	disabled?: boolean;
}
function optionsFrom(children: ReactNode): Option[] {
	const result: Option[] = [];
	Children.forEach(children, (child) => {
		if (
			!isValidElement<{
				children?: ReactNode;
				value?: string | number;
				disabled?: boolean;
			}>(child)
		)
			return;
		if (child.type === Fragment || child.type === "optgroup") {
			result.push(...optionsFrom(child.props.children));
		} else if (child.type === "option") {
			result.push({
				value: String(child.props.value ?? child.props.children ?? ""),
				label: child.props.children,
				disabled: child.props.disabled,
			});
		}
	});
	return result;
}

// Reuses the existing option declarations and supports valid empty values
// (Radix itself reserves the empty string for a cleared selection).
interface DesktopSelectProps {
	id?: string;
	value?: string | number | null;
	onChange?: (event: { target: { value: string } }) => void;
	className?: string;
	children?: ReactNode;
	disabled?: boolean;
	"aria-label"?: string;
	title?: string;
}
export function DesktopSelect({
	id,
	value,
	onChange,
	className,
	children,
	disabled,
	title,
	"aria-label": ariaLabel,
}: DesktopSelectProps) {
	const options = optionsFrom(children);
	const current = String(value ?? "");
	const selected = options.find((o) => o.value === current);
	// Keep a saved custom or temporarily unavailable model visible.
	return (
		<Select.Root
			value={`option:${current}`}
			disabled={disabled}
			onValueChange={(v) => onChange?.({ target: { value: v.slice(7) } })}
		>
			<Select.Trigger
				id={id}
				aria-label={ariaLabel}
				title={title}
				className={cn("zoro-select", className)}
			>
				<span className="min-w-0 flex-1 truncate text-left">
					<Select.Value>{selected?.label ?? current}</Select.Value>
				</span>
				<Select.Icon asChild>
					<ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
				</Select.Icon>
			</Select.Trigger>
			<Select.Portal>
				<Select.Content
					position="popper"
					sideOffset={5}
					collisionPadding={8}
					className="zoro-select-menu"
				>
					<Select.ScrollUpButton className="flex justify-center py-1">
						<ChevronUp className="h-3.5 w-3.5" />
					</Select.ScrollUpButton>
					<Select.Viewport className="p-1">
						{options.map((o) => (
							<Select.Item
								key={o.value}
								value={`option:${o.value}`}
								disabled={o.disabled}
								className="zoro-select-option"
							>
								<Select.ItemText>{o.label}</Select.ItemText>
								<Select.ItemIndicator>
									<Check className="h-3.5 w-3.5 text-primary" />
								</Select.ItemIndicator>
							</Select.Item>
						))}
					</Select.Viewport>
					<Select.ScrollDownButton className="flex justify-center py-1">
						<ChevronDown className="h-3.5 w-3.5" />
					</Select.ScrollDownButton>
				</Select.Content>
			</Select.Portal>
		</Select.Root>
	);
}

export function SegmentedControl<T extends string>({
	value,
	onChange,
	options,
	label,
}: {
	value: T;
	onChange: (value: T) => void;
	options: readonly { value: T; label: ReactNode }[];
	label: string;
}) {
	return (
		<fieldset className="zoro-segmented" aria-label={label}>
			{options.map((option) => (
				<button
					type="button"
					key={option.value}
					aria-pressed={value === option.value}
					onClick={() => onChange(option.value)}
				>
					{option.label}
				</button>
			))}
		</fieldset>
	);
}

export function AdvancedDetails({
	children,
	className,
}: { children: ReactNode; className?: string }) {
	const { t } = useTranslation();
	const expanded = useUiStore((s) => s.advancedSettings);
	const setExpanded = useUiStore((s) => s.setAdvancedSettings);
	return (
		<details
			open={expanded}
			className={cn("zoro-settings-card", className)}
			data-advanced-settings
			onToggle={(event) => {
				if (event.currentTarget.open !== expanded)
					setExpanded(event.currentTarget.open);
			}}
		>
			<summary className="cursor-pointer text-sm font-medium">
				{t("settings.translationAdvanced")}
			</summary>
			<div className="mt-3 space-y-3">{children}</div>
		</details>
	);
}
