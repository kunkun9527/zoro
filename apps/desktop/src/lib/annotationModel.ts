// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import type { AnnotationResponse } from "@/lib/commands";
import type { AnnotationType, ZoroHighlight } from "@/stores/annotationStore";
import type { ScaledPosition } from "react-pdf-highlighter";

export function responseToHighlight(resp: AnnotationResponse): ZoroHighlight {
	const parsed: unknown = JSON.parse(resp.position_json);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
		throw new Error("Invalid annotation position");
	const position = parsed as ScaledPosition;
	return {
		id: resp.id,
		type: resp.type as AnnotationType,
		color: resp.color,
		paperId: resp.paper_id,
		selectedText: resp.selected_text,
		imageData: resp.image_data,
		pageNumber: resp.page_number,
		createdDate: resp.created_date,
		modifiedDate: resp.modified_date,
		position,
		content: {
			text: resp.selected_text ?? undefined,
			image: resp.image_data ?? undefined,
		},
		comment: {
			text: resp.comment ?? "",
			emoji: "",
		},
	};
}

export function decodeAnnotations(responses: AnnotationResponse[]) {
	const annotations: ZoroHighlight[] = [];
	let rejected = 0;
	for (const response of responses) {
		try {
			annotations.push(responseToHighlight(response));
		} catch {
			rejected++;
		}
	}
	return { annotations, rejected };
}
