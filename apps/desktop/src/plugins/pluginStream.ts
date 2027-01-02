// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

type Unsubscribe = () => void | Promise<void>;
interface StreamResult {
	ok: boolean;
	content?: string;
	error?: string;
}
interface StreamPort {
	onChunk: (receive: (chunk: string) => void) => Promise<Unsubscribe>;
	onDone: (receive: (result: StreamResult) => void) => Promise<Unsubscribe>;
	start: () => Promise<void>;
	reportError: (error: unknown) => void;
}
/** Register both subscriptions before starting IPC. Completion is a value,
 * not a rejecting Promise, so an early done message cannot go unhandled.
 * Every registered listener is reclaimed on all exit paths.
 */
export async function runPluginStream(
	port: StreamPort,
	receive: (chunk: string) => void,
): Promise<void> {
	const cleanups: Unsubscribe[] = [];
	let settle: (result: StreamResult) => void = () => {};
	const done = new Promise<StreamResult>((resolve) => {
		settle = resolve;
	});
	try {
		cleanups.push(
			await port.onChunk((chunk) => {
				try {
					receive(chunk);
				} catch (error) {
					port.reportError(error);
				}
			}),
		);
		cleanups.push(await port.onDone(settle));
		await port.start();
		const result = await done;
		if (!result.ok) throw new Error(result.error ?? "AI stream failed");
	} finally {
		for (const cleanup of cleanups) {
			try {
				await cleanup();
			} catch (error) {
				port.reportError(error);
			}
		}
	}
}
