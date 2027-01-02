// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import type {
	AiProviderResponse,
	UpdateAiConfigInput,
	UpdateAiProviderInput,
} from "./commands";

export function parseProxyModelIds(body: string): string[] {
	const value: unknown = JSON.parse(body);
	if (
		typeof value !== "object" ||
		value === null ||
		!("data" in value) ||
		!Array.isArray(value.data)
	)
		return [];
	return value.data.flatMap((item: unknown) => {
		if (
			typeof item !== "object" ||
			item === null ||
			!("id" in item) ||
			typeof item.id !== "string" ||
			!item.id
		)
			return [];
		return [item.id];
	});
}
/** The backend owns stored secrets. Omission preserves them; only a pending
 * explicit key is forwarded. Main is first, followed by real user providers
 * and the currently available internal proxy, never stale virtual entries. */
export function buildProviderPayload(
	providers: AiProviderResponse[],
	pending: Readonly<Record<string, string>>,
	lab?: { port: number; models: string[] },
): Pick<UpdateAiConfigInput, "baseUrl" | "apiKey" | "providers"> {
	const main = providers.find((p) => p.id === "__main__");
	const user = providers.filter(
		(p) =>
			p.id !== "__main__" &&
			p.id !== "__acp_proxy__" &&
			!p.id.startsWith("__lab_"),
	);
	const ordered = main ? [main, ...user] : user;
	const entries: UpdateAiProviderInput[] = ordered.map((p) => ({
		id: p.id,
		name: p.name,
		baseUrl: p.baseUrl,
		apiKey: pending[p.id] || undefined,
		models: p.models,
		format: p.format,
		headers: p.headers,
	}));
	if (lab?.models.length)
		entries.push({
			id: "__lab_proxy__",
			name: "Lab LLM Proxy 🧑‍🔬",
			baseUrl: `http://127.0.0.1:${lab.port}/v1`,
			apiKey: "",
			models: lab.models,
		});
	return {
		baseUrl: main?.baseUrl || "",
		apiKey: main ? pending[main.id] || undefined : undefined,
		providers: entries,
	};
}
