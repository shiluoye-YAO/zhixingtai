# 知行台跨平台桌面版（Linux / macOS / Windows）

同一套 `app/` 网页层，外面换成 **Electron 45 外壳 + 纯 Node 本机服务**（`desktop/server.js`）。
网页层不需要改代码：`app/js/desktop.js` 先找 Windows WebView2 的 `window.chrome.webview`，找不到就用 preload 暴露的 `window.zxtNative`。
Windows 仍然以 `shell/` 的 C# + WebView2 安装版为主；本目录主要解决 **Linux 与 macOS 没有 C# 外壳** 的问题，同时让 Windows 也能用同一套 Electron 包。

## 目录

```
desktop/
  main.js         Electron 主进程：窗口、托盘、全局快捷键、文件对话框、截屏、剪贴板、语音、同步目录、state.json 镜像、更新检查与自动升级调度
  preload.js      contextBridge 暴露只读 zxtInit 与 zxtNative 消息桥
  server.js       纯 Node 本机 HTTP 服务：静态资源、/proxy、/fetch、35 个 /api/*、/mcp、插件沙箱桥、跨平台 OCR/TIFF/Office/解压工具
  phone-server.js 跨平台手机传文件本机服务（局域网 8791–8829，随机令牌，与 shell/PhoneServer.cs 同协议）
  updater.js      纯 Node 自动更新模块：版本比较、平台/形态判定、资产严格挑选、流式下载 + sha256/大小校验、Linux AppImage / macOS .app 与 Windows 便携版/NSIS 替换助手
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

- Linux：直接 `chmod +x Zhixingtai-5.97.0-linux-x86_64.AppImage && ./Zhixingtai-5.97.0-linux-x86_64.AppImage`；无 FUSE 环境可加 `APPIMAGE_EXTRACT_AND_RUN=1` 运行，或解压 `.tar.gz` 后跑 `zhixingtai`。
- macOS：v5.95 起 `mac.identity: "-"`，由 electron-builder 自动做 ad-hoc 签名（无需 Apple 开发者账号）；CI 在打包后对 x64 与 arm64 的 `Zhixingtai.app` 执行 `codesign --verify --deep --strict` 并断言 `Signature=adhoc`，再用 `ditto -x -k` 解包实际 zip 复验签名。仍没有 Apple Developer ID 签名与公证，第一次打开若被 Gatekeeper 拦住，在「访达」里右键 App → 打开，或执行：
  `xattr -dr com.apple.quarantine /Applications/Zhixingtai.app`
- CI 的 `desktop-linux` / `desktop-macos` 两个 job 会自动构建；macOS job 还会运行 `node tests/mac-swap-live.js`，在 macOS runner 上实测更新替换助手（真 ditto 解压、假 `.app` 替换、清理、坏 zip 失败路径）；打 `v*` 标签时还会把 Linux / macOS 安装包上传到对应的 GitHub Release。

## 自动覆盖升级（v5.94 起；macOS v5.96 起；Linux 解压版 v5.97 起）

Linux AppImage、Linux `.tar.gz` 解压版（安装目录及其父目录可写时）、macOS 打包版（ad-hoc 签名 `.app` 且应用所在目录可写）、Windows Electron 安装版（NSIS）与 Windows 便携版（portable）支持在设置页「检查更新 → 一键升级」自动完成下载、校验、替换/安装并重启；其余形态（Linux 安装目录不可写、macOS 应用目录不可写如直接从 DMG 运行、开发模式 `npm start`）会回落到「打开发布页」手动下载对应安装包。

- **判定方式（凭据，不靠猜）**：`APPIMAGE` 环境变量存在 → `appimage`；Linux 已打包但无 `APPIMAGE` → `linuxdir`（反推 exe 所在应用目录并校验含同 exe 与 `resources/app.asar`；目录与父目录都可写才 `autoApply:true`）；macOS 已打包（`app.isPackaged`）→ `macos`（检查 `.app` 父目录可写，不可写则 `autoApply:false`）；Windows 上 `PORTABLE_EXECUTABLE_FILE` / `PORTABLE_EXECUTABLE_DIR` 存在 → `portable`；Windows 已打包其余情况 → `nsis`；其它（开发模式）→ `unsupported`。
- **资产严格匹配**：按 `zhixingtai-<版本>-win-x64-setup.exe`、`zhixingtai-<版本>-win-x64-portable.exe`、`Zhixingtai-<版本>-linux-x86_64.AppImage`、`Zhixingtai-<版本>-linux-aarch64.AppImage`、`Zhixingtai-<版本>-linux-x64.tar.gz`、`Zhixingtai-<版本>-linux-arm64.tar.gz`、`Zhixingtai-<版本>-mac-arm64.zip`、`Zhixingtai-<版本>-mac-x64.zip` 命名精确匹配，多版本资产取版本号最大的，挑不到就返回 `null`，不退而求其次选错平台（macOS 不选 dmg，因为自动替换需要 zip 里的 `.app` 目录）。
- **下载安全**：先写 `.part` 临时文件，流式下载边下边算 sha256，结束后校验大小与 GitHub 返回的 `sha256:` 摘要，不一致立即删除 `.part` 并报错；仓库已公开，默认用浏览器下载地址且不带令牌，配置了只读令牌时才走 `api.github.com` 资产 API 带 Bearer 令牌，非 `api.github.com` 地址绝不附带令牌；文件名经清洗（去路径与危险字符、折叠 `..`、Windows 保留名加 `_`、截断 160 字符）。
- **Linux AppImage 助手**：等待旧 PID 退出（最多 60 秒）→ `mv -f` 覆盖目标 AppImage（同目录原子替换）→ `chmod +x` → 若旧实例带调试端口，用 `bash -c` 关闭 3..1023 继承的 fd 后 `exec` 新 AppImage（没有 `bash` 时退回 `/bin/sh` 关 3..9）→ 清理自身；关掉继承 fd 解决了旧实例 `--remote-debugging-port=9333` socket 被新实例继承、导致新实例无响应的真实问题。
- **Windows 助手**：所有路径只以 base64 嵌入 PowerShell 脚本（不拼原命令行）；因 Windows 上 `detached` 的 PowerShell 会不执行脚本、非 detached 又会被父进程退出带走，主进程先用一个引导 PowerShell 调 `Start-Process` 启动独立的隐藏 PowerShell，再等真正脚本写出 `ready` 握手文件后才退出；脚本等待旧 PID 退出（最多 40 秒）→ 安装版 `Start-Process 安装包 '/S','--updated','--force-run' -Wait` 并清理暂存目录；便携版对原 exe 重试 `Copy-Item` 80 次 × 500ms → 启动新 exe → 清理下载文件；结束后清理脚本与握手文件。
- **macOS 助手（v5.96）**：路径以单引号转义嵌入 bash 脚本（不拼环境变量）；主进程等脚本写出 `ready` 后再退出；脚本等旧 PID 退出（最多 60 秒）→ 在 `.app` 同目录创建隐藏解压目录（保证同盘原子 `mv`）→ `ditto -x -k` 解压 zip（无 ditto 回退 `unzip -q`）→ `codesign --verify --deep --strict` 验证新 `.app` 签名 → 把旧 `.app` 移到 `.zxt-old` 备份 → 新 `.app` 移入目标位置 → `xattr -dr com.apple.quarantine` 去隔离 → 删除 zip/解压目录/备份/脚本/ready → `open -n` 重启新版本；任一步失败自动把备份移回并重新打开旧版本（旧进程还没退出时不会重复打开），日志写入数据目录 `logs/mac-update-<日期>.log`。
- **Linux 解压版助手（v5.97）**：`linuxdir` 形态选中 `Zhixingtai-<版本>-linux-x64.tar.gz`，下载校验后由 bash 助手等旧 PID 退出（最多 60 秒）→ 在应用目录同级的隐藏工作目录解压 tar.gz（兼容 electron-builder 的 `Zhixingtai-<版本>-linux-x64/` 顶层目录前缀与无前缀两种布局）→ 校验 `zhixingtai` 与 `resources/app.asar` 存在 → 旧目录备份为备份目录 → 新目录移入目标位置 → 再次校验成功后删除备份 / 工作目录 / tar / 脚本，用 `nohup bash -c ... exec` 重启新版（关 3..1023 fd，没有 bash 时直接 `nohup`）；任一步失败自动把备份移回并清理临时文件，旧进程已退出时重开旧版，日志写入数据目录 `logs/linux-update-<日期>.log`。
- **失败处理**：下载/校验/助手启动失败会清理下载文件与 `.part`，写 `update.log`，页面回到失败状态并显示原因，不退出程序。

## 防篡改与使用限制（v5.97）

- **app 完整性校验**：`desktop/integrity.js` 按相对路径排序逐文件算 SHA-256 并汇总出 `root`；`tools/gen-app-integrity.js` 在打包前生成 `desktop/app-integrity.json`（随 `app.asar` 一起打包，同时生成 C# 外壳用的 `shell/AppIntegrity.g.cs`）。打包态主进程在 `app.whenReady()` 里先校验 `app/`，被修改 / 缺失 / 多出文件都会弹错并退出，`app/js/keys.local.js`（用户自己的 API Key 文件）不参与校验；开发态 `npm start` 跳过。C# 外壳在 `Program.Main` 用同一算法校验，同样拒绝启动被改过的应用。`shell/build.ps1` 与 `npm run dist:*` 会自动重新生成清单。
- **Electron fuses**：`package.json` 的 `build.electronFuses` 开启 `onlyLoadAppFromAsar: true`、`enableEmbeddedAsarIntegrityValidation: true`、`runAsNode: false`、`enableNodeOptionsEnvironmentVariable: false`、`enableNodeCliInspectArguments: false`、`enableCookieEncryption: true`——改 `app.asar` 会触发完整性失败，禁用 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` / `--inspect` 调试入口。
- **使用限制**：仓库根 `LICENSE` 为保留所有权利（公开仅供查看，未经作者书面许可不得使用、复制、修改、分发，仅供作者本人自用）；仓库只保留所有者一个协作者并关闭 Issues / Wiki / Projects / Discussions。
- **未做（受条件或风险限制跳过）**：JS 混淆 / bytenode 字节码、原生模块、NativeAOT 改造、云端授权、代码签名证书（Windows Authenticode 与 Apple Developer ID / 公证均无账号或证书）。

## 测试

```bash
node tests/desktop-server.test.js   # 本机服务 227 项断言（静态/穿越/CSP/REST/MCP/代理/SSE/插件桥/限流/文件工具/更新 CI/app 完整性清单/fuses 校验）
node tests/phone-server.test.js     # 手机传文件 45 项断言（令牌校验、上传、取回、路径穿越、超限）
node tests/update-ui.test.js        # 更新界面状态机 109 项断言（含不支持自动升级的回落）
node tests/updater-desktop.test.js  # 桌面端自动更新 119 项断言（版本/形态/资产挑选/路径安全/本地 HTTP 下载与摘要校验/脚本生成/就绪握手）
node tests/mac-updater.test.js      # macOS 自动更新 64 项断言（macOS 形态/zip 资产/.app 路径反推/脚本生成/单引号转义/spawn）
node tests/linux-updater.test.js    # Linux 解压版自动更新 68 项断言（linuxdir 形态/tar.gz 资产/应用目录反推/脚本生成/单引号转义/spawn）
node tests/e2e/app-e2e.js           # Electron 页面端到端 48 项（需要先起 Electron，带 --remote-debugging-port=9333）
node tests/mac-swap-live.js         # macOS 更新替换助手真机测试（仅 macOS，CI 的 macOS job 会跑）
node tests/linux-swap-live.js       # Linux tar.gz 更新替换助手真机测试（仅 Linux，CI 的 Linux job 会跑）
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
| 检查更新 / 自动升级 | GitHub Releases + 下载 zip、解压、覆盖、失败回滚（C# 外壳） | 请求 GitHub Releases 比较版本并显示更新说明；Linux AppImage、Linux `.tar.gz` 解压版（安装目录与父目录可写时）、macOS 打包版（`.app` 目录可写时）、Windows Electron 安装版 / 便携版支持下载校验（sha256 + 大小）→ 后台助手替换或静默安装 → 自动重启；Linux 安装目录不可写 / macOS 应用目录不可写 / 开发模式回落为「打开发布页」手动下载 |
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
