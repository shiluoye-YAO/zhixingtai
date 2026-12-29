# 知行台（Zhixingtai）

> **使用限制**：本仓库公开仅供查看，保留所有权利；未经作者书面许可，不得使用、复制、修改或分发，仅供作者本人自用（详见 [LICENSE](LICENSE)）。

一个跑在自己电脑上的学习工作台：任务、日程、专注、记账、习惯、倒数日装在同一个窗口里，数据只存本机 `state.json`，不注册、不上传、断网也能用。当前网页层版本 **v5.97**（Windows 外壳同为 5.97；另有 Linux / macOS / Windows 通用的 Electron 跨平台桌面版）。

## 它解决什么问题

市面上的待办软件大多要联网、要账号，日程和任务还分在两个 App 里。知行台把「今天要做什么」和「这天几点到几点」放在一屏：任务按截止和紧急度排，日历自动把任务塞进空档，专注计时直接记到那条任务上。

## 主要功能

- **任务**：清单 / 看板 / 四象限三种布局；五种排序（截止、紧急度、时长、优先级）；子步骤、估时、重复、前置任务、相关链接、附件（课件/数据/模板，存在本机浏览器存储）；批量改期改课改优先级；CSV 导出
- **紧急度打分**：借 Taskwarrior 的 urgency 思路——逾期每天加分、临近截止加分、优先级加分、进行中加分、前置未完成扣分
- **四象限**：重要 = 优先级高，紧急 = 已逾期或 2 天内到期，改优先级或截止日卡片自动挪格
- **日程**：月 / 周视图、农历、任务截止红点、.ics 导入、CalDAV 双向同步、空档推荐、撞车提示
- **专注**：番茄计时、任务级计时、休息倒计时、时间台账补记、专注统计
- **一句话输入**：本地规则先解析（明天下午三点、下周四、20 号、2 小时、每周一），断网也能建任务日程；接了模型后可以改已有条目、拆步骤
- **投喂**：Word / PPT / Excel / PDF / 截图 / 视频 / .ics 丢进来自动拆成日程和任务，先本机 OCR 再交给模型
- **AI 接入**：36 个接口预设（豆包、DeepSeek、通义、Kimi、智谱、OpenRouter、Groq、Ollama 等 14 家国内入口 + 自定义），按「免费额度 → 已有额度 → 付费」顺序调用；只问答模式流式逐字输出（SSE），全权执行最多连做 3 轮工具调用、JSON 回错自动修一次
- **MCP**：内置 Streamable HTTP 服务，32 个工具（和 REST 的 35 个接口同一套能力，增删改、批量都能直接调）+ 7 个资源（今天 / 未完成任务 / 本周 / 统计 / 倒数日 / 习惯 / 本月收支）+ 5 个提示词（今天怎么安排 / 本周复盘 / 月度盘点 / 下周计划 / 考前倒计时冲刺），只读模式可开（20 个写工具会被拦下），外部调用写本机审计；设置页可一键「换一个令牌」（旧地址立刻失效），写工具与 REST 写接口共用限流
- **本地 REST API**：桌面版内置 `/api/*` 共 35 个接口（读今天 / 周 / 统计 / 任务 / 单条任务 / 日程 / 事项 / 习惯 / 月度收支 / 倒数日 / 搜索 / 排期建议，写任务、改任务、删任务、完成任务、加日程、改日程、删日程、记事项、改事项、删事项、习惯增删改、打卡、取消打卡、倒数日增删改、记账，外加 `POST /api/batch` 批量完成 / 删除 / 改多条；任务的 `POST` / `PATCH` 可带 `desc` / `steps` / `links`），带 `GET /api` 清单和 `GET /api/openapi.json`（20 条路径 / 33 个操作，可导入 Postman）；令牌与 MCP 共用，受只读模式约束，调用写同一份审计；`/api` 与 `/mcp` 请求体上限 4 MB，超了直接回 413 不去分配大缓冲；写接口限流（每秒 40 次、短时可连发 120 次，超了 429 + `Retry-After: 1`，读接口不限），令牌可在设置里一键换新。详见 `REST接口说明.md`
- **命令行工具 zxt**：`zxt.cmd`（仓库根目录与安装目录都有，内部 `tools/zxt.ps1`，PS 5.1 / 7 通用）——`zxt today` / `ls`（支持 `--priority` / `--overdue` / `--due-within` / `--q` / `--sort` 等过滤） / `add` / `edit` / `done` / `rm`（后两个支持多 id 批量） / `search` / `events` / `ev` / `notes` / `habits` / `habit` / `check` / `uncheck` / `money` / `pay` / `earn` / `countdowns` / `cd` / `plan` / `stats` / `watch`（实时看板：`--interval` 秒一刷，今天日程 + 未完成任务 + 习惯打卡 + 今日收支） / `export`（快照导出：任务 / 事项 / 日程 / 习惯 / 倒数日 / 本月收支 / 统计，`--json --out 文件` 写 UTF-8 快照） / `import`（从导出的 JSON 或 CSV 批量建任务：同名默认跳过、`--dry-run` 预演、`--force` 强建、有失败退出码 1） / `completion` / `api`；发布脚本把它装进用户 PATH，并在 PowerShell profile 写入补全钩子（`zxt <Tab>` 补全命令、参数和枚举值），地址令牌自动读，走本地 REST；碰到写接口 429 会自动等一会儿重试（最多 3 次）
- **记账 / 习惯 / 倒数日 / 回顾**：收支分类、固定支出、习惯打卡与连续天数、考试答辩倒计时、周回顾告诉你的估时偏紧还是偏松
- **完整备份包（.zxpack）**：设置 → 数据 → 「完整备份（含附件）」把整份状态 + 所有任务附件打成一个二进制包（8 字节魔数 `ZXTPACK1` + 4 字节小端元数据长度 + UTF-8 元数据 JSON + 附件字节区，元数据带 `format` / `version` / `createdAt` / 文件大小与偏移表）；备份时自动隐藏 API Key / 语音凭证 / CalDAV 密码并标注 `__keysHidden`；导入 / 合并时自动识别 `.zxpack` 与旧的 JSON，附件一并还原到本机 IndexedDB（导入和合并都算「有内容」）；只接受 `version <= 1` 的包，版本过高会明确提示先升级知行台，版本号缺失按 v1 兼容
- **搜索索引与统计缓存**：新增 `SearchIndex`（按 `DB.rev` 缓存的轻量倒排索引，覆盖任务 / 事项 / 收支 / 习惯 / 投喂记录 / 提醒 / 专注记录 / 模板 / 倒数日，日程排除自动排期项；`query(kind, kw, limit)` 支持 `limit=0` 不限），命令面板和全局搜索不再全量遍历；v5.91 起支持多关键词（空格 / 逗号 / 顿号 / 分号分隔，全部命中才返回）、权重排序（标题 > 正文 > 子序列模糊，完整短语和全词都在标题额外加权）和 `fuzzy` 子序列模糊匹配；统计页 `view-stats.js` 给时间 / 月报 / 峰时 / 周报加了一层按数据 revision 失效的缓存，重复打开不重算
- **页面级插件 API（用户脚本）与权限模型**：插件中心内置「用户脚本」面板与代码编辑器——写一段本地 JS 就能用 `Zxt.command(id,title,run,{icon,sub})` 给命令面板加命令（`user.<插件>.<命令>`）、`Zxt.on(事件,fn)` 监听 `task.created` / `task.done` / `event.created` / `note.created` / `habit.checked` / `focus.done` / `state.change` / `app.ready`、`Zxt.style(css)` 注入样式、`Zxt.call(工具,参数)` 调本地 API、`Zxt.storage.get/set/del/keys` 存每插件独立数据、`Zxt.toast/goto/log`；单个插件上限 40 个、代码 60 KB，出错自动撤销它的命令 / 钩子 / 样式并把错误记进 `zxt_plugin_errors_v1`（最多 40 条）。v5.91 起有 9 项细粒度权限（`command/hooks/style/notify/nav/storage/api.read/api.write/dom`）：默认不含写数据与 DOM，编辑器可逐项勾选；未授权写工具时 `Zxt.call` 直接拒绝并点明缺 `api.write`；脚本在严格模式下运行，未授权 `dom` 时 `document/window/globalThis/self/top/parent/frames/localStorage/sessionStorage/indexedDB/fetch/XMLHttpRequest/WebSocket/Function` 全部遮蔽为 `undefined`；卡片上显示权限并在含写数据/DOM 时给出高危提醒。v5.92 起改为**真沙箱**：插件代码放进 `sandbox="allow-scripts"` 的独立 iframe（`app/sandbox.html`）执行，没有同源权限、读不到主页面 DOM / localStorage；沙箱页 CSP 把网络锁死到本机 `/__plugin` 桥，需要返回值的能力（API、存储、DOM 代理）通过同步 XHR 回到主页面 `UserPlugins.bridge` 再做一次权限校验；主页面 CSP 已彻底移除 `'unsafe-eval'`。第三方插件无法绕过权限读数据或改页面
- **检查更新 / 一键升级（Windows 桌面版）**：设置页多了更新卡片——请求 GitHub Releases 最新版（可用环境变量 `ZHIXINGTAI_UPDATE_API` 改接口地址），比较版本号给出「已是最新 / 有新版本 + 更新说明 + 安装包大小」，v5.91 起更新说明支持 Markdown-lite 渲染（`#` 标题、`-` / `1.` 列表、`**粗体**`、`` `代码` ``、链接自动转义并带 `noopener noreferrer`）；一键升级会自动下载 zip（校验 https 或本机回环地址、最多 6 次跳转、跨域去掉令牌）、解压到 `%TEMP%\zxt-update\stage-<新版本>`（自动剥一层顶层目录、拒绝 `..` 路径、跳过 `__MACOSX` 与 `.DS_Store`、必须含根 `知行台.exe` 与 `app/index.html`、坏 zip 与过小文件明确报错）、生成 `apply-update.ps1` 等旧进程退出后 robocopy 覆盖（先备份、失败自动回滚、最多重试 20 次、结束重启，日志写 `update.log`）；令牌自动从环境变量 / 凭证管理器读取；v5.92 起升级脚本把 robocopy 的「部分复制失败」位（退出码 `& 4`）也当失败处理，备份成功才回滚且回滚用 `/MIR` 镜像还原（删掉新版本多出来的文件），备份不可用时跳过回滚并写日志，不会误删安装目录
- **安装器 / 卸载器**：`installer/Installer.cs` 是内嵌应用 payload 的 WinForms 单文件安装器（`知行台安装器.exe`）：图形界面可选目录、桌面/开始菜单快捷方式、装完启动；覆盖安装自动备份、失败回滚、不碰 `%LOCALAPPDATA%\Zhixingtai` 用户数据；写入 HKCU「应用和功能」卸载项；支持 `--uninstall [/quiet] [/purge-data]` 与静默安装 `--install [/quiet] [/target=目录] [/no-desktop] [/no-startmenu] [/launch]`。命令行安装/卸载另提供 `tools\install.ps1`、`tools\uninstall.ps1` 与根目录 `安装到本机.cmd`、`卸载知行台.cmd`
- **跨平台桌面版（v5.97，Linux / macOS / Windows）**：`desktop/` 是 Electron 45 外壳 + 纯 Node 本机服务（`server.js`），复用同一套 `app/` 网页层，不改业务代码——`desktop.js` 先认 WebView2 的 `window.chrome.webview`，没有就用 preload 的 `window.zxtNative`；`server.js` 与 `LocalServer.cs` 同协议提供静态资源、`/health`、`/proxy`（含 SSE 逐块转发）、`/fetch`、35 个 `/api/*`、`/mcp`（32 工具 / 7 资源 / 5 提示词）、`/mcp/config`、`/mcp/audit`、插件沙箱桥 `/__plugin` 与 `/__plugin/sandbox.html`，同样有令牌鉴权、只读模式、写限流、30 条 MCP 审计和 4 MB 请求体上限；`desktop/main.js` 提供窗口/托盘/全局快捷键/截屏/剪贴板/语音/同步目录/state.json 备份与 `safeStorage` 密钥保险箱，数据目录分别落在 Windows `%LOCALAPPDATA%\Zhixingtai`、macOS `~/Library/Application Support/Zhixingtai`、Linux `$XDG_DATA_HOME/Zhixingtai`（可用 `ZXT_DATA_DIR` 覆盖）。v5.93 起补齐跨平台文件能力：`/ocr` 调 `tesseract`（缺中文包退 `eng`，没装就自动走视觉模型）、`/image` 依次尝试 ImageMagick / Python Pillow / macOS `sips`、`/office` 用 `textutil` + LibreOffice（演示文稿转 PDF 再 `pdftotext`）、`/extract` 依次尝试 7-Zip / `unzip` / `tar`（与 Windows 版相同的 24 文件、单个 64MB、合计 96MB 与扩展名白名单上限），工具缺失时直接返回安装建议；`desktop/phone-server.js` 按同一协议提供局域网手机传文件（8791–8829、随机令牌、120MB 上限），启动后设置页和命令面板自动出现入口；讯飞听写填好凭证后跨平台可用，失败退浏览器语音识别。v5.94 起跨平台版支持**自动覆盖升级**（`desktop/updater.js`）：按平台与安装形态严格挑选资产（Linux AppImage / macOS zip / Windows Electron 安装版 nsis / Windows 便携版 portable），下载到 `.part` 边下边算 sha256 并核对大小与摘要，退出后由后台助手替换或静默安装再自动重启——Linux 助手先等旧进程退出、替换 AppImage 并 `chmod +x`，再用 `bash` 关闭继承的 3..1023 fd 后 `exec`（修掉旧实例 `--remote-debugging-port=9333` 监听 socket 被新实例继承的问题）；Windows 助手用「引导 PowerShell → `Start-Process` 独立隐藏 PowerShell」启动、主进程等助手 ready 握手后再退出（避开 detached PowerShell 不执行与父进程退出把助手带走两个真机坑），安装版走 `/S --updated --force-run`，便携版重试覆盖 exe 后重启；v5.96 起 macOS 也支持一键自动升级：按架构严格挑 `Zhixingtai-<版本>-mac-arm64.zip` / `-mac-x64.zip`，下载后由 bash 助手等旧进程退出，在 `.app` 同目录用 `ditto -x -k` 解压（无 ditto 回退 unzip）、`codesign --verify --deep --strict` 整包校验、把旧 `.app` 备份为 `.zxt-old` 再原子移入新包、`xattr` 去隔离并 `open -n` 重启，任一步失败自动从备份回滚并重新打开旧版；下载/校验/助手失败会清理临时文件并回报页面；v5.97 起 Linux `.tar.gz` 解压版也支持一键自动升级：应用目录及父目录可写时按 `Zhixingtai-<版本>-linux-x64.tar.gz` 严格匹配资产，下载校验后由 bash 助手等旧进程退出，在同级隐藏工作目录解压（兼容 electron-builder 的顶层目录前缀）、校验 `zhixingtai` 与 `resources/app.asar`、备份旧目录并移入新目录、再次校验后清理并用 `nohup bash -c ... exec` 重启（关 3..1023 fd），任一步失败自动回滚；Linux 安装目录不可写、macOS 应用目录不可写（例如直接从 DMG 运行）或开发模式自动回落为「打开发布页」手动下载。v5.95 起 macOS 构建改用 ad-hoc 签名（`mac.identity: "-"`），CI 构建后对 x64 与 arm64 的 `Zhixingtai.app` 执行 `codesign --verify --deep --strict` 并断言 `Signature=adhoc`（修掉 Apple Silicon 上未签名包可能无法启动的问题），并用 ditto 解包实际 zip 复验签名；仍没有 Apple 开发者签名与公证，首次打开需右键「打开」或 `xattr -dr com.apple.quarantine`。`package-lock.json` 已入库，CI 用 `npm ci`；`npm run dist:linux` 出 AppImage + tar.gz，`npm run dist:mac -- --x64 --arm64` 出 Intel/Apple Silicon 的 dmg + zip，`npm run dist:win` 出 Windows Electron setup + portable；v5.97 起开启 `electronFuses`（`onlyLoadAppFromAsar`、`enableEmbeddedAsarIntegrityValidation`、`runAsNode:false`、关闭 `NODE_OPTIONS` 与 `--inspect`）并在打包态启动前校验 `app/` 完整性清单（`desktop/integrity.js`，改文件 / 缺失 / 多文件都拒绝启动，`keys.local.js` 除外），详见 `desktop/README.md`
- **防篡改与使用限制（v5.97）**：仓库公开仅供查看，`LICENSE` 为保留所有权利（未经作者书面许可不得使用、复制、修改、分发，仅供作者自用）；仓库只有所有者一个协作者，已关闭 Issues / Wiki / Projects / Discussions；Windows 外壳在 `Program.Main` 加载页面前用编译进 exe 的 `AppIntegrity`（`shell/AppIntegrity.cs` + 构建时生成的 `AppIntegrity.g.cs`）校验 `app/` 全部文件摘要，Electron 打包版启动前用 `desktop/integrity.js` 校验随 asar 打包的 `desktop/app-integrity.json`，两边算法一致（逐文件 SHA-256 后汇总，排除 `app/js/keys.local.js`）；任一文件被改 / 删除 / 新增即拒绝启动；`shell/build.ps1` 与 `npm run dist:*` 自动重新生成清单，CI 的 `desktop-server.test.js` 会核对仓库清单与当前 `app/` 一致
pm run dist:* 自动重新生成清单，CI 的 desktop-server.test.js 会核对仓库清单与当前 pp/ 一致
- **自建同步服务与发布工具链**：`tools\zxt-sync-server.ps1` 是用 PowerShell + `TcpListener` 写的零依赖最小 WebDAV 服务（OPTIONS / Basic 认证 / MKCOL / GET / HEAD / PUT 带 `If-Match` / DELETE / PROPFIND，路径穿越与 64 MB 上限防护，默认只监听 `127.0.0.1:8788`，局域网给手机用加 `-Bind 0.0.0.0` 并设强密码），配合网页端云同步使用；`tools\gh-common.ps1`、`tools\push-api.ps1`（走 GitHub Git Data API 逐提交推送，免直连 git push）、`tools\release.ps1`（幂等创建/更新 Release 与安装包资产）、`tools\bump-version.ps1`（一次同步 VERSION / version.js / 页面 `?v=` / 外壳程序集与本地服务版本 / RestLab 版本断言）把发版流程全部收进仓库
- **数据自保**：本地快照、导出 / 导入备份、加密导出（.zxt）、**完整备份包 .zxpack（含附件）**、磁盘每日备份、回收站与全局撤销（Ctrl+Z）、清单体检（只读检查逾期堆积 / 估时偏差 / 重复录入）、附件与空间（看占用、清孤儿附件）、运行日志（页面报错不再白屏）

## 技术栈

| 层 | 用什么 |
| --- | --- |
| 界面 | 原生 HTML + CSS + JavaScript，无框架、无构建步骤，49 个脚本按顺序加载 |
| Windows 桌面外壳 | C# + WebView2，负责窗口、托盘、开机自启、截屏、语音、文件对话框、本地文件读写、本地代理（支持 SSE 流式）；源码在 `shell/`，用 `shell\build.ps1` 重新编译 |
| 跨平台桌面外壳（Linux / macOS / Windows） | Electron 45 + 纯 Node 本机服务（`desktop/main.js` / `preload.js` / `server.js` / `phone-server.js` / `mcp-stdio.js`），复用同一套 `app/`；`package.json` 里配了 electron-builder 的 Linux AppImage/tar.gz、macOS dmg/zip（x64+arm64）、Windows nsis/portable；依赖锁定在 `package-lock.json`，CI 用 `npm ci`；macOS 用 ad-hoc 签名（`mac.identity: "-"`），CI 校验 x64/arm64 的 `Signature=adhoc`，并用 ditto 解包实际 zip 复验签名、在 macOS runner 上真机跑更新替换助手（ditto 解压 / 替换 / 清理 / 坏包失败）；Linux 解压版 `linuxdir` 自动更新并在 Linux runner 上真机跑 `linux-swap-live.js`（tar 解压 / 替换 / 清理 / 坏包回滚）；开启 `electronFuses`（OnlyLoadAppFromAsar / EnableEmbeddedAsarIntegrityValidation / RunAsNode=false / 关闭 NODE_OPTIONS 与 --inspect），打包态启动前校验 `app/` 完整性清单 |
| 数据 | `localStorage`（键 `zhixingtai_state_v1`）+ 外壳侧的 `state.json`，两边按需同步 |
| 自检 | 应用内自检 134 项（设置 → 运行自检），外加 `tests/` 下 19 个 Node 单测（1344 项断言，含 `desktop-server.test.js` 227 项、`phone-server.test.js` 45 项、`update-ui.test.js` 109 项、`updater-desktop.test.js` 119 项、`mac-updater.test.js` 64 项、`linux-updater.test.js` 68 项）、`tests/restlab/RestLab.cs`（144 项本地服务反射集成测试，含检查更新 / 一键升级、多平台资产选择与失败回滚的本地桩服务用例）、Electron 页面端到端 `tests/e2e/app-e2e.js`（48 项，CDP 驱动真实页面）；一键全测 `tools\test-all.ps1`（21 项：19 个 Node 单测 + 外壳编译 + RestLab），GitHub Actions 在 Ubuntu 跑 Node 单测 + 打 Linux 桌面包、在 macOS 打 mac x64/arm64 包并校验 ad-hoc 签名与 zip 解包签名、真机跑更新替换助手脚本、在 Windows 跑全套（Node + 外壳编译 + RestLab） |

## 目录结构

```
app/            网页层，直接就是安装目录里被加载的那份
  index.html    入口，串行加载 49 个脚本
  css/          样式（四套主题：纸月 / 玻璃 / 墨色 / 纯净）
  js/           视图、存储、解析、MCP、桌面桥接
tools/          发版脚本（bump-version.ps1 / publish.ps1 / rollback.ps1 / push-api.ps1 / release.ps1 / gh-common.ps1）+ 命令行工具 zxt.ps1 + PowerShell 补全 zxt-completion.ps1 + 一键全测 test-all.ps1 + 自建 WebDAV 同步服务 zxt-sync-server.ps1 + install.ps1 / uninstall.ps1
installer/      安装器 / 卸载器源码 Installer.cs 与构建脚本 build-installer.ps1（产物 installer\bin\知行台安装器.exe）
desktop/        跨平台桌面版：Electron 主进程 main.js / preload.js / 纯 Node 本机服务 server.js / 手机传文件 phone-server.js / 自动更新模块 updater.js / stdio 桥 mcp-stdio.js / README.md / 图标
package.json    跨平台桌面版 electron-builder 配置与脚本（dist:linux / dist:mac / dist:win）
package-lock.json  跨平台桌面版依赖锁（CI 用 npm ci）
zxt.cmd         命令行入口：zxt today / add / done / money …（等价 powershell -File tools\zxt.ps1）
shell/          C# 桌面外壳源码（ILSpy 反编译已装 exe 回收）+ build.ps1 / README.md
tests/          Node 单测 19 个（紧急度、四象限、清单体检、回收站包装、流式输出、全权执行多轮、本地 API、zxt 命令行、任务页分段渲染、完整备份包、搜索索引、页面插件 API、更新界面状态机、自建同步服务、跨平台本机服务、跨平台手机传文件、桌面端自动更新模块、macOS 自动更新模块、Linux 解压版自动更新模块）+ restlab/RestLab.cs（本地服务反射集成测试）+ e2e/（真机 UI 端到端脚本）+ mac-swap-live.js（CI 在 macOS 上跑的更新替换助手真机测试）+ linux-swap-live.js（CI 在 Linux 上跑的 tar.gz 更新替换助手真机测试）
.github/        CI 工作流（ci.yml：Ubuntu 跑 Node 单测 + Linux 桌面包；macOS 打 x64/arm64 桌面包并校验 ad-hoc 签名；Windows 跑 tools\test-all.ps1 全套——Node + 外壳编译 + RestLab；打 v* 标签时自动把 Linux/macOS 包传到 GitHub Release）
使用说明-桌面版.md   面向使用者的完整说明
REST接口说明.md      本地 REST API 的完整参考（鉴权、返回约定、35 个接口、zxt 命令行、例子）
更新日志-历史.md     从 v1.50 到 v5.97 的逐版记录
```

## 怎么跑

桌面版是装好的 exe（`知行台.exe` + `app/`）。改完网页层后：

```powershell
# 1. 升版本号（改 index.html 里 50 处 ?v=缓存标记）
powershell -File tools\bump-version.ps1 -Version 5.97

# 2. 备份安装版并覆盖，校验文件数，失败自动回滚
powershell -File tools\publish.ps1

# 3. 改了 shell/*.cs 时重新编译外壳并覆盖（不改外壳可跳过）
powershell -File shell\build.ps1 -Deploy

# 4. 出问题一键回到上一版
powershell -File tools\rollback.ps1
```

一键全测：`powershell -File tools\test-all.ps1` 会依次跑 19 个 Node 单测（1344 项断言）→ 重新编译外壳（找不到 WebView2 DLL 或 System.Speech 时会自动从 NuGet 下载 / 查 Reference Assemblies，干净机器和 CI 也能编）→ RestLab 144 项本地服务集成测试，共 21 项；加 `-SkipShell` 只跑 Node 单测。真机 UI 端到端：带环境变量 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` 启动安装版后运行 `node tests\e2e\app-e2e.js`（48 项，测完关掉正常重开即可）。GitHub Actions 的 Windows 任务跑全套，Ubuntu 任务跑 Node 单测并打 Linux 桌面包，macOS 任务打 x64/arm64 桌面包、校验 ad-hoc 签名与 zip 解包签名、真机跑 `tests/mac-swap-live.js` 更新替换助手测试，打 `v*` 标签时自动上传 Linux/macOS 包到 Release。

跨平台桌面版（Linux / macOS，Windows 也可用）：装好 Node.js 22+ 后 `npm ci && npm start`；打包用 `npm run dist:linux`、`npm run dist:mac -- --x64 --arm64` 或 `npm run dist:win`，产物在 `dist/desktop/`。OCR / TIFF / 旧版 Office / 解压会调用系统命令行工具，没装工具时页面上直接给出安装建议并走降级路径；手机传文件自带局域网服务；v5.94 起 Linux AppImage、Windows Electron 安装版与便携版可一键下载校验并自动覆盖重启，v5.96 起 macOS 打包版（应用目录可写时）也可一键下载 zip、校验签名并替换 `.app` 自动重启，失败自动回滚；v5.97 起 Linux `.tar.gz` 解压版（应用目录与父目录可写时）可一键下载 tar.gz、解压校验并替换应用目录自动重启，失败自动回滚；Linux 安装目录不可写 / macOS 应用目录不可写（如从 DMG 直接运行）/ 开发模式回落为打开发布页；仓库已公开，检查更新与下载 Release 无需配置 GitHub 令牌。v5.95 起 macOS x64/arm64 由 CI 做 ad-hoc 签名并在打包后严格校验签名，v5.96 起 CI 还用 ditto 解包实际 zip 复验签名并在 macOS runner 跑更新替换助手真机测试；首次打开仍需右键「打开」或去隔离属性。工具清单、平台差异与数据目录见 `desktop/README.md`。

也可以直接用浏览器打开 `app/index.html`（`desktop.js` 里有 `window.chrome?.webview` 判空回退），只是托盘、截屏、语音这些外壳能力会缺失。

## 开发原则

1. **不堆功能**：对标过 Super Productivity、Taskwarrior、Vikunja、tududi，功能已经饱和，补的是工程底座（错误兜底、发版回滚、单测、自检）
2. **数据不出本机**：只有主动用 AI 功能时，相关文字才发给你选的那家服务商
3. **改动可回退**：每次发版先备份安装版，应用内改动都能 Ctrl+Z

