// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

type Work = (isCurrent: () => boolean) => Promise<void>;

/** At most one running batch, plus the latest requested batch. Superseded
 * work may finish already-issued I/O, but cannot start another group. */
export function createLatestWindowWork(onError: (error: unknown) => void) {
	let generation = 0;
	let pending: { run: Work; generation: number } | null = null;
	let running: Promise<void> | null = null;
	const drain = async () => {
		while (pending) {
			const work = pending;
			pending = null;
			try {
				await work.run(() => work.generation === generation);
			} catch (error) {
				onError(error);
			}
		}
	};
	const start = (): Promise<void> => {
		if (!running && pending) {
			running = drain().finally(() => {
				running = null;
				if (pending) return start();
			});
		}
		return running ?? Promise.resolve();
	};
	return {
		schedule(run: Work | null) {
			const current = ++generation;
			pending = run ? { run, generation: current } : null;
			return start();
		},
		cancel() {
			generation++;
			pending = null;
		},
	};
}
