import type { FieldRevisions } from "@/lib/settingsDraft";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import {
	type Dispatch,
	type SetStateAction,
	useCallback,
	useState,
} from "react";

/** Separate a user edit from an IPC hydration (which must never mark dirty). */
export function useDraftField<T>(
	initial: T,
	revisions: FieldRevisions,
	field: string,
): [T, Dispatch<SetStateAction<T>>, Dispatch<SetStateAction<T>>] {
	const [value, hydrate] = useState(initial);
	const edit = useCallback(
		(next: SetStateAction<T>) => {
			revisions.edit(field);
			hydrate(next);
		},
		[revisions, field],
	);
	return [value, edit, hydrate];
}
