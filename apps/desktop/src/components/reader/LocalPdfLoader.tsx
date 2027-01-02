// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { loadPdf } from "@/lib/pdfEngine";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

export function LocalPdfLoader({
	url,
	beforeLoad,
	children,
	onLoaded,
	onError,
}: {
	url: string;
	beforeLoad: ReactNode;
	children: (pdf: PDFDocumentProxy) => ReactNode;
	onLoaded: (pdf: PDFDocumentProxy) => void;
	onError: (error: string) => void;
}) {
	const [loaded, setLoaded] = useState<{
		url: string;
		pdf: PDFDocumentProxy;
	} | null>(null);
	useEffect(() => {
		let disposed = false;
		const task = loadPdf({ url });
		void task.promise
			.then((pdf) => {
				if (!disposed) setLoaded({ url, pdf });
			})
			.catch((error) => {
				if (!disposed) onError(String(error));
			});
		return () => {
			disposed = true;
			void task.destroy().catch(() => {});
		};
	}, [url, onError]);
	useEffect(() => {
		if (loaded?.url === url) onLoaded(loaded.pdf);
	}, [loaded, url, onLoaded]);
	return loaded?.url === url ? children(loaded.pdf) : beforeLoad;
}
