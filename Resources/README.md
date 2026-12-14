# Resources（包内测试网页）

## 已放入

- `index.html`：测试版 **C73**（文件内 `EMBEDDED_CHANGELOG` 首条为 C73，
  2026-12-14 14:44），2026-12-14 从源树
  `~/workspace/ts-spaces/tai-yu-dan-ci-qia/index.html` 原样复制，未改一字。
- 大小：1,371,971 字节（约 1.31 MiB）。
- sha256：`b2474e456695ea70545b5ef8b56ab3818b2f413f63ae9f3c28063f87346fefea`
  （源文件与本目录副本一致，`cmp` 校验通过）。
- 只放测试版，不放正式版；本次复制未改源树、未改正式站任何文件。
- 学习记录走 WKWebView localStorage 持久化。
- Xcode 工程（`../Xcode/project.yml`）把本目录作为 Resources 打进测试 App 包；
  `../Package.swift` 的 SPM target 只含 `Sources/`，未声明 resources，
  走 SPM 时包内没有这份网页。

## 引用核对（重要：目前只有 index.html，断网不完整）

C73 不是单文件网页，它引用同目录下的 `assets/` 本地资源。本次按任务只放入
`index.html`，**没有**复制 `assets/`，所以壳能找到包内网页（不再显示占位页），
但下列引用在包内缺失，词库/引擎等加载不到，不能算断网可完整使用：

- 首屏静态引用（源树中均存在，合计 3,755,172 字节）：
  `assets/data.js?v=20261213z42`、`assets/a1a2.js?v=20261213-43`、
  `assets/engine.js?v=20261213e`、`assets/groups.js?v=20261210c`、
  `assets/logo-light.png`、`assets/logo-dark.png`、`assets/manifest.json`、
  `assets/apple-touch-icon.png`（均带 `?v=20261212newlogo2`），
  以及 CSS 引用的 4 个 `assets/fonts/Sarabun-thai-{400,500,600,700}.woff2`。
- 运行时动态加载（源树中均存在，合计 16,700,140 字节）：
  `assets/exdict.js`、`assets/exseg.js`、`assets/headsvg-core750.js`、
  `assets/headsvg-scene.js`（13,639,999 字节，最大）、
  `assets/audio/syl/manifest.json`。
- 音频走相对路径 `assets/audio/...`（源树 `assets/audio/` 共 15,913 个文件、
  162,272,656 字节），另有部分音频与联网功能走远程：
  `taiyu-audio.pages.dev`、测试后端
  `taiyu-cards-api-test.wangdelei1997.workers.dev` 等。

下一步需拍板：`assets/` 是全量进包、只进非音频部分（约 20 MB）、
还是靠测试 manifest 热更新下载。在此之前不要宣称包内版断网可用。

## 文件内既有的正式域名引用（原样保留，未改）

C73 原文件里有 10 处 `taiyu-cards.pages.dev`（正式站域名），包括纠错反馈
`/api/feedback`、联网发音 `/api/tts`、在线人数 `/api/presence`、
`/app-content/manifest.json`、分享链接，以及 `taiyu:` 协议下音频相对路径
改走正式站的兜底。本次为保持 C73 原样未做任何替换；如测试隔离要求清掉，
应在源树出新 C 版再重新复制，不要只改本目录副本。

## 换版方法

源树出新测试版后，整文件覆盖本目录 `index.html`，并重新核对：
文件内更新日志首条版本号、大小、sha256 与源文件一致，再更新本 README。
