# PDF 内核与大文献库窗口化

桌面阅读器将 API、worker 和 PDFViewer 精确统一到 PDF.js **6.5.438**。
删除无实际调用的 React-PDF；保留 React-PDF-Highlighter 8.0.0-rc.0 既有批注
交互组件，用明确固定的 pnpm 兼容性补丁将其 viewer 改为统一包的公开模块，
不再打包内嵌的旧 viewer；初始化时即配置原生查找控制器，并维护选区、坐标和
卸载生命周期。批注专用 CSS 保留原 MIT 许可，viewer CSS 使用新版官方资源。
新矩形保存创建时旋转角；缺少旋转信息的旧矩形继续按旧语义读取，不猜测旧数据。

原图钉选、缩略图、引文预览与主/双语 PDF 阅读器使用同一套 PDF.js。Vite
`pdfAssets` 插件把 CMap、标准字体、WASM、ICC 配置和批注图标按原文件名放在
生产产物的 `pdfjs/`，开发模式亦从相同本地文件服务。worker 由 Vite 打包，
不依赖 CDN；本轮不改 PDF 原件、译稿 provenance、已有批注或 SQLite 格式。
证据锚点失配仍只导航原页，不画错位高亮。渲染、canvas 缓冲与空闲回收由新版
PDF.js 管理，删除旧版的内部队列持续预渲染和禁止空闲回收的猴子补丁。

论文表格（含展开附件）、论文卡片组、每日订阅列表、Papers.cool 结果、
传统术语库的活跃/候选术语、研究设置中的本文/领域词表以及待审术语均使用
同一个 TanStack Virtual 测量窗口。每一侧保留 4 行 overscan；行以真实数据 ID
作为 key，动态附件与媒体内容变化时按实际 DOM 高度校准，不用固定高度把内容
截断。原有单选、多选、范围选择、Ctrl/Cmd+A、右键菜单、拖拽目标、
筛选/排序和空态留在原组件。键盘聚焦的编辑行在离开当前窗口时仍可以保留，
滚动可以到达列表真实末尾。响应式卡片按实际列数将可视行分组。

全文检索、复杂排序及术语匹配仍走现有 Rust/SQLite FTS5 与翻译后端，不把它们
搬到 React 热路径。自动翻译改为按当前加载窗口合并请求：保留原有批次并发
3，不继续提交已离开窗口的待处理项目，已下发 I/O 可以完成，旧翻译缓存保留，
原文档模式不因此增加模型调用。

## 可重复验证

使用 Node 24 和仓库指定 pnpm 10.5.2：
`pnpm install --frozen-lockfile`；
`pnpm --filter @zoro/desktop type-check`；
`pnpm --filter @zoro/desktop test`；
`pnpm --filter @zoro/desktop build`。

浏览器证明夹具使用与生产构建相同的实际 PDF.js、worker 和本地资产插件：

```sh
cd apps/desktop
pnpm exec vite build --config vite.browser-proof.config.ts --outDir /tmp/zoro-proof --emptyOutDir
python test/browser/check.py --dist /tmp/zoro-proof --chromium /path/to/chromium --output /tmp/zoro-proof.json
```

需要 Python playwright、reportlab、Pillow、NumPy。可选 `--samples /private/samples`
仅从指定私有目录读取原稿/对照稿（还需 PyMuPDF），可选
`--baseline-pdfjs /path/to/unpacked/pdfjs-dist-4.4.168` 在同一 Chromium 中与旧版
比较像素。输出仅含结构计数、SHA-256 与数值指标，不包含论文 PDF 或页面位图。

Windows 原生 WebView2、安装包与所有实际桌面环境仍需运行既有原生 CI，并由机主
完成实机验收。
