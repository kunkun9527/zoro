// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import type { AttachmentResponse } from "./commands";
const normalize = (file: string) => file.replaceAll("\\", "/");
const legacy =
	/^(.*)\.(?:zh(?:[-_]CN)?|en|ja|ko|es|fr|de|pt|ru|ar|it|vi|th|id|hi)(?:_(?:unchecked_)?[0-9a-f]{32})?\.pdf$/i;
function selectedPath(
	attachments: AttachmentResponse[],
	filename: string,
): string {
	const name = normalize(filename);
	// Match the backend's root-first resolution for a bare filename, or an
	// explicitly selected relative path. Never reduce a nested path to basename.
	const exact = attachments.find(
		(a) => normalize(a.relative_path ?? a.filename) === name,
	);
	if (exact || name.includes("/")) return name;
	return normalize(
		attachments.find((a) => a.filename === filename)?.relative_path ?? filename,
	);
}
export function originalPdfFor(
	attachments: AttachmentResponse[],
	filename?: string,
): string | undefined {
	if (!filename) return undefined;
	const selected = selectedPath(attachments, filename);
	const attachment = attachments.find(
		(a) => normalize(a.relative_path ?? a.filename) === selected,
	);
	if (attachment?.translation_source)
		return normalize(attachment.translation_source);
	const match = selected.match(legacy);
	if (!match) return undefined;
	const original = `${match[1]}.pdf`;
	return attachments.some(
		(a) => normalize(a.relative_path ?? a.filename) === original,
	)
		? original
		: undefined;
}
export function translationsForPdf(
	attachments: AttachmentResponse[],
	filename?: string,
): AttachmentResponse[] {
	const original = selectedPath(attachments, filename ?? "paper.pdf");
	return attachments
		.filter(
			(a) =>
				a.is_local &&
				a.file_type === "pdf" &&
				originalPdfFor(attachments, a.relative_path ?? a.filename) === original,
		)
		.reverse()
		.sort(
			(a, b) =>
				Number(a.filename.includes("_unchecked_")) -
				Number(b.filename.includes("_unchecked_")),
		);
}
