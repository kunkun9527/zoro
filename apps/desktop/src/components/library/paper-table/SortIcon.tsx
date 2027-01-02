// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { ArrowDown, ArrowUp } from "lucide-react";

export function SortIcon({
	field,
	sortBy,
	sortOrder,
}: {
	field: string;
	sortBy: string;
	sortOrder: string;
}) {
	if (sortBy !== field) return null;
	return sortOrder === "asc" ? (
		<ArrowUp className="ml-1 h-3 w-3 shrink-0" />
	) : (
		<ArrowDown className="ml-1 h-3 w-3 shrink-0" />
	);
}
