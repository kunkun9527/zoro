// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { createLatestWindowWork } from "@/lib/visibleWork";
import { useTranslationStore } from "@/stores/translationStore";
import { useCallback, useEffect, useState } from "react";

/** Coalesce overlapping scroll windows. Do not launch an independent LLM
 * queue on every scroll frame; a newer window replaces pending old work. */
export function useVisibleTranslations(entityType: string, fields: string[]) {
	const displayMode = useTranslationStore((s) => s.displayMode);
	const ensure = useTranslationStore((s) => s.ensureTranslatedBatch);
	const nativeLang = useTranslationStore((s) => s.aiConfig?.nativeLang);
	const apiKeySet = useTranslationStore((s) => s.aiConfig?.apiKeySet);
	const [queue] = useState(() =>
		createLatestWindowWork((error) =>
			console.warn("Visible translation batch failed", error),
		),
	);
	const fieldsKey = fields.join(",");
	useEffect(() => () => queue.cancel(), [queue]);
	return useCallback(
		(ids: string[]) => {
			void queue.schedule(
				displayMode === "original" || !nativeLang || !apiKeySet || !ids.length
					? null
					: (isCurrent) =>
							ensure(entityType, ids, fieldsKey.split(","), isCurrent),
			);
		},
		[queue, ensure, entityType, fieldsKey, displayMode, nativeLang, apiKeySet],
	);
}
