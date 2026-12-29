# 知行台跨平台桌面版（Linux / macOS / Windows）

同一套 `app/` 网页层，外面换成 **Electron 45 外壳 + 纯 Node 本机服务**（`desktop/server.js`）。
网页层不需要改代码：`app/js/desktop.js` 先找 Windows WebView2 的 `window.chrome.webview`，找不到就用 preload 暴露的 `window.zxtNative`。
Windows 仍然以 `shell/` 的 C# + WebView2 安装版为主；本目录主要解决 **Linux 与 macOS 没有 C# 外壳** 的问题，同时让 Windows 也能用同一套 Electron 包。

## 目录

```
desktop/
  main.js         Electron 主进程：窗口、托盘、全局快捷键、文件对话框、截屏、剪贴板、语音、同步目录、state.json 镜像、更新检查
  preload.js      contextBridge 暴露只读 zxtInit 与 zxtNative 消息桥
  server.js       纯 Node 本机 HTTP 服务：静态资源、/proxy、/fetch、35 个 /api/*、/mcp、插件沙箱桥、跨平台 OCR/TIFF/Office/解压工具
  phone-server.js 跨平台手机传文件本机服务（局域网 8791–8829，随机令牌，与 shell/PhoneServer.cs 同协议）
  mcp-stdio.js    跨平台 MCP stdio 桥（接 Claude Desktop 等）
  build/icon.png  打包图标（512×512）
```

## 本机跑起来

需要 Node.js 20+ 与 npm（首次安装会下载 Electron，约 100–300 MB）：

```bash
npm ci
npm start
```

启动后主进程会在 `127.0.0.1:8787` 起本机服务（占用时自动往后找 33 个端口，仍占用就取随机端口），窗口加载 `http://127.0.0.1:<端口>/index.html?desktop=1&px=...`。

数据目录（可用环境变量 `ZXT_DATA_DIR` 覆盖）：

| 系统 | 默认数据目录 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Zhixingtai` |
| macOS | `~/Library/Application Support/Zhixingtai` |
| Linux | `$XDG_DATA_HOME/Zhixingtai`，没设就是 `~/.local/share/Zhixingtai` |

数据目录里仍是熟悉的 `state.json`、`mcp-token.txt`、`mcp-url.txt`、`mcp-audit.jsonl` 等文件，和 Windows 安装版共用同一套格式。

## 打包

```bash
npm run dist:linux     # dist/desktop/Zhixingtai-<版本>-linux-x86_64.AppImage 与 Zhixingtai-<版本>-linux-x64.tar.gz
npm run dist:mac       # macOS 上跑：dmg + zip（Intel x64 / Apple Silicon arm64）
npm run dist:mac -- --x64 --arm64
npm run dist:win       # Windows 上跑：Electron 版 nsis + portable（可选，不是 C# 安装版）
```

- Linux：直接 `chmod +x Zhixingtai-5.93.0-linux-x86_64.AppImage && ./Zhixingtai-5.93.0-linux-x86_64.AppImage`；无 FUSE 环境可加 `APPIMAGE_EXTRACT_AND_RUN=1` 运行，或解压 `.tar.gz` 后跑 `zhixingtai`。
- macOS：当前没有 Apple 开发者签名与公证（`mac.identity: null`、`CSC_IDENTITY_AUTO_DISCOVERY=false`）。第一次打开若被 Gatekeeper 拦住，在「访达」里右键 App → 打开，或执行：
  `xattr -dr com.apple.quarantine /Applications/Zhixingtai.app`
- CI 的 `desktop-linux` / `desktop-macos` 两个 job 会自动构建；打 `v*` 标签时还会把 Linux / macOS 安装包上传到对应的 GitHub Release。

## 测试

```bash
node tests/desktop-server.test.js   # 本机服务 211 项断言（静态/穿越/CSP/REST/MCP/代理/SSE/插件桥/限流/文件工具）
node tests/phone-server.test.js     # 手机传文件 45 项断言（令牌校验、上传、取回、路径穿越、超限）
node tests/e2e/app-e2e.js           # Electron 页面端到端 48 项（需要先起 Electron，带 --remote-debugging-port=9333）
```

跨平台文件工具都能用环境变量指定可执行文件（`ZXT_TESSERACT` / `ZXT_MAGICK` / `ZXT_SOFFICE` / `ZXT_7Z` / `ZXT_TAR` / `ZXT_UNZIP` / `ZXT_SIPS` / `ZXT_TEXTUTIL` / `ZXT_PYTHON` / `ZXT_PDFTOTEXT`），单测也用这个机制注入假工具；`ZXT_FILE_TOOL_DISABLE=1` 可临时禁用这些外部工具。

Electron 无头环境（Xvfb、CI 冒烟）可加 `ZXT_NO_TRAY=1` 与 `ZXT_NO_SHORTCUTS=1` 跳过托盘与全局快捷键，避免无桌面会话时卡住。

## 跨平台能力对照

| 能力 | Windows（C# 外壳） | Linux / macOS（Electron 外壳） |
| --- | --- | --- |
| 任务 / 日程 / 专注 / 记账 / 习惯 / 倒数日 / 统计 | 完整 | 完整（同一套 `app/`） |
| AI 对话（流式 SSE）、全权执行 | 完整 | 完整（`/proxy` 支持 SSE 逐块转发） |
| 本地 REST `/api/*` 35 个接口、MCP 32 工具 / 7 资源 / 5 提示词、`/api/openapi.json`、只读模式、审计、写限流、换令牌 | 完整 | 完整（`server.js` 与 `LocalServer.cs` 同协议） |
| 网页插件沙箱（`app/sandbox.html` + `/__plugin` 桥） | 完整 | 完整 |
| 窗口控制 / 置顶 / 小窗 / 托盘 / 全局快捷键 / 开机自启 / 通知 | 完整 | 完整（Electron 实现；无桌面会话时可用环境变量关掉托盘与快捷键） |
| 截屏、剪贴板文字/图片/文件、文本保存、本地代理、同步目录、state.json 备份与恢复 | 完整 | 完整（Electron 45 异步 Clipboard API、`desktopCapturer`） |
| 键盘 `speak` 朗读 | 完整（SAPI） | 完整（`speechSynthesis`；没有语音后端时会在几百毫秒内回 `speakdone`，不会卡住） |
| 检查更新 | GitHub Releases + 一键下载覆盖升级（失败回滚） | 仍请求 GitHub Releases 比较版本并显示更新说明，但「一键升级」只打开 Release 下载页，由用户手动安装 |
| 本机 OCR | Windows 系统 OCR（离线） | 调用 `tesseract`（`chi_sim+eng`，缺中文包自动退 `eng`）；没装时返回安装提示并自动改走视觉模型 |
| TIFF / 多页扫描件转图 | Windows GDI+（最多 8 页、宽 ≤1600） | 依次尝试 ImageMagick（`magick` / `convert`）、Python Pillow、macOS `sips`；没装时给出安装提示 |
| 旧版 Office / WPS 读取（.doc/.xls/.xlsb/.ppt/.wps/.et/.dps） | Windows Office / WPS COM | macOS `textutil` + LibreOffice（`soffice`，Word/表格转 txt/csv、演示转 PDF 再 `pdftotext`）；没装时提示另存为 docx/xlsx/PDF |
| 非 zip 压缩包解压（rar/7z/tar 等） | 7-Zip 或系统 tar（24 个文件、单个 ≤64MB、合计 ≤96MB，带扩展名白名单） | 依次尝试 7-Zip（`7z`/`7zz`/`7za`）、`unzip`、系统 `tar`（tar 系优先 `tar`）；同样的数量和大小上限、同样的扩展名白名单 |
| 讯飞听写 | 软件内录音 + 讯飞听写，失败退 Windows 系统听写 | 软件内录音 + 讯飞听写可用（在设置里填讯飞 AppID/APIKey/APISecret）；失败退浏览器语音识别，不支持时给出提示 |
| 手机传文件（局域网扫码） | `PhoneServer.cs`，8791–8829，随机令牌 | `phone-server.js` 同协议：局域网 8791–8829、120MB 上限、随机令牌；启动后设置页和命令面板自动出现入口 |
| 安装包自动装 WebView2 / 写「应用和功能」卸载项 | 安装器完整支持 | 不需要 WebView2；Linux 用 AppImage/tar.gz，macOS 用 dmg/zip |

## 安全说明

- 本机服务只监听 `127.0.0.1`，所有 `/api/*`、`/mcp`、`/__plugin` 都要求 `mcp-token.txt` 里的令牌（`/health`、`/index.html` 等静态资源与只读的 `/mcp/config` 等不含敏感数据的入口除外）。
- 手机传文件服务监听 `0.0.0.0:8791–8829`，`/m`、`/up`、`/inbox` 全部校验 16 字节随机令牌；只接收上传到数据目录 `inbox/` 的文件，取回接口只允许 `inbox/` 内的文件名，禁止路径穿越。
- OCR / Office / 解压等外部工具一律用参数数组调用（不经过 shell），临时文件放系统临时目录并在请求结束的 `finally` 里删除；解压结果有扩展名白名单、24 个文件 / 单个 64MB / 合计 96MB 上限，与 Windows 版一致。
- `/proxy` 与 `/fetch` 只允许 http/https，禁止本机回环、私网地址和文件协议，限制重定向次数、响应大小与超时，并去掉跨域跳转时的敏感头。
- 插件代码在 `sandbox="allow-scripts"` 的独立 iframe（`app/sandbox.html`）里执行：没有同源权限、读不到主页面 DOM / localStorage；沙箱页 CSP 把网络锁死到本机插件桥，主页面 CSP 已彻底移除 `'unsafe-eval'`。需要返回值的能力通过同步 XHR 调本机 `/__plugin/call`，由主进程里的 `UserPlugins.bridge` 再校验一次权限。
- 数据默认只存本机；只有主动使用 AI 功能时，相关文字才发给用户自己配置的服务商。API Key 在 Electron 版用系统钥匙串（Electron `safeStorage`）加密保存，系统不支持时退回仅当前用户可读的本地文件。