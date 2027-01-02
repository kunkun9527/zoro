# PDF rendering and large-library windows

The desktop viewer uses one exact PDF.js 6.5.438 API/worker/viewer. The
previous unused React-PDF dependency is removed. React-PDF-Highlighter
8.0.0-rc.0's annotation UI remains, with an explicitly pinned pnpm compatibility
patch: the viewer is imported from the same PDF.js package instead of the
embedded old viewer, a native find controller is installed at construction,
and lifecycle/selection/viewport geometry are kept compatible with existing
annotations. The upstream MIT annotation-only CSS notice is retained; the
viewer CSS comes from PDF.js itself. New rectangles additionally record the
creation rotation; older rectangles without it retain their legacy meaning.

All PDF rendering entry points, including the research original-region crop,
share the same local worker. Vite's `pdfAssets` plugin emits CMaps, standard
fonts, WASM, ICC profiles and annotation images with their exact original
filenames under `pdfjs/` in the production output, serving the same assets in
dev. Neither a CDN worker nor external CMaps/fonts are required. The original
PDF, translation provenance, annotations and SQLite storage are unchanged.
A version-mismatched research anchor remains a page-only navigation, not a
fabricated shifted rectangle. PDF.js manages canvas rendering and eviction;
the old private rendering-queue pump and idle-cleanup suppression are removed.

Paper table rows (including expanded attachments), paper-card groups, daily
subscription items, Papers.cool, active/candidate glossary entries and
research scoped/pending terms use the shared measured TanStack Virtual
window. Four overscan rows on either side cover ordinary fast scrolls. Rows
are keyed by real item identity, not pooled visual position, and current
heights are measured even when attachment or media content expands. Selection
state remains in the existing stores, as do range selection, Ctrl/Cmd+A,
context menus and drag targets. The same scroll viewport and existing
filter/sort controls are retained. Explicitly loaded content is not truncated:
scrolling reaches the last row. A focused editable row may remain mounted
outside the ordinary range until focus leaves.

Heavy full-library search and sorting remain in Rust/SQLite (FTS5 and
allowlisted SQL ordering); glossary matching and PDF translation remain in
the backend. A visible-window translation queue coalesces scroll requests,
retains the existing three-request concurrency per batch and stops scheduling
stale windows after already-issued work completes. The previously cached
translations are retained; no model calls are introduced for original-only
mode.

## Reproducible checks

Use Node 24 and the repository-pinned pnpm 10.5.2. Run
`pnpm install --frozen-lockfile`, `pnpm --filter @zoro/desktop type-check`,
`pnpm --filter @zoro/desktop test`, and
`pnpm --filter @zoro/desktop build`.

The offline browser harness builds the same PDF engine and asset plugin from
`apps/desktop/vite.browser-proof.config.ts`:

```sh
cd apps/desktop
pnpm exec vite build --config vite.browser-proof.config.ts --outDir /tmp/zoro-proof --emptyOutDir
python test/browser/check.py --dist /tmp/zoro-proof --chromium /path/to/chromium --output /tmp/zoro-proof.json
```

The harness requires Python playwright, reportlab, Pillow and NumPy. Optional
`--samples /private/samples` reads the authorized original/control files from
their existing directory (requires PyMuPDF); optional
`--baseline-pdfjs /path/to/unpacked/pdfjs-dist-4.4.168` compares pixels in the
same Chromium instance. Private PDF files/pixels are never included in outputs,
only diagnostic counts, SHA-256, and numeric comparison results.

Windows native WebView2 integration and installers remain subject to the
repository's existing native CI, followed by real-machine acceptance.
