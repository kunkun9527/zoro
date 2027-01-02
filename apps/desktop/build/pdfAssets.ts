// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { createRequire } from "node:module";
import { createReadStream, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

export function pdfAssets(): Plugin {
	const require = createRequire(import.meta.url);
	const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
	const files = new Map<string, string>();
	for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs", "web/images"]) {
		const directory = path.join(root, folder);
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			if (entry.isFile()) {
				files.set(`pdfjs/${folder}/${entry.name}`, path.join(directory, entry.name));
			}
		}
	}
	return {
		name: "zoro-pdfjs-assets",
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const relative = req.url?.split("?")[0].replace(/^\//, "");
				const file = relative && files.get(relative);
				if (!file) return next();
				res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" :
					file.endsWith(".js") ? "application/javascript" :
					file.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream");
				createReadStream(file).pipe(res);
			});
		},
		generateBundle() {
			for (const [fileName, source] of files) {
				this.emitFile({ type: "asset", fileName, source: readFileSync(source) });
			}
		},
	};
}
