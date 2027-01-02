// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { pdfAssets } from "./build/pdfAssets";
export default defineConfig({
	plugins:[react(),pdfAssets()],
	resolve:{alias:{"@":path.resolve(__dirname,"src")}},
	build:{rollupOptions:{input:path.resolve(__dirname,"test/browser/index.html")}},
});
