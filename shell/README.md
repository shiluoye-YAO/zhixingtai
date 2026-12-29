# 桌面外壳源码（C# / .NET Framework 4.8 + WebView2）

`知行台.exe` 是知行台的 Windows 桌面外壳：一个 WinForms 窗口，里面用 WebView2 加载 `app/index.html`，同时内置一个本地 HTTP 服务（`LocalServer`）给页面转发模型请求、给手机端传文件（`PhoneServer`）、提供 MCP 服务等。

## 源码从哪来的

原来的 C# 源码在早期整理时丢了，仓库里只剩编译好的 `知行台.exe`（5.69.0.0）。这份目录是用 **ILSpy 反编译已安装的那份 exe** 回收出来的：

```
ilspycmd.exe -p -o shell <安装目录>\知行台.exe
```

反编译结果已按功能拆好文件名（`LocalServer.cs`、`MainForm.cs`、`PhoneServer.cs`、`Program.cs`、`ProxyBridge.cs`、`ShotOverlay.cs`、`AssemblyInfo.cs`），并用同样的编译器参数重新编译一份，跟原 exe 做类型/方法清单对比：只差在编译器生成的名字上，功能一致。

| 文件 | 内容 |
|---|---|
| `MainForm.cs` | 主窗口、托盘、快捷键、截屏浮层、窗口消息（约 52 KB，最大的一块） |
| `LocalServer.cs` | 本地 HTTP 服务：`/proxy` 转发模型请求、MCP 服务（Streamable HTTP + 审计 + 只读模式）、35 个 `/api/*` REST 接口、插件真沙箱桥 `/__plugin/sandbox.html` 与 `/__plugin/call`（随机 `PluginToken` + 宿主二次权限校验）、各类给页面用的本机能力 |
| `PhoneServer.cs` | 「手机传文件」的局域网服务（仅 Windows 桌面版提供） |
| `ShotOverlay.cs` | 截屏框选浮层 |
| `Program.cs` | 入口、单实例、启动参数 |
| `ProxyBridge.cs` | 极小，转调 `LocalServer` |
| `Updater.cs` | 检查更新 / 一键升级：`UpdateInfo` + `Updater.Check()`（GitHub Releases `releases/latest`，`ZHIXINGTAI_UPDATE_API` 可覆盖地址）、`DownloadAndStage()`（https / 回环校验、最多 6 跳、zip 安全检查、剥顶层目录、必须含 `知行台.exe` 与 `app/index.html`）、`LaunchApply()`（写 `apply-update.ps1`，等旧进程退出 → 备份 → robocopy 覆盖 → 失败自动回滚 → 重启；v5.92 起 robocopy `& 4` 也判失败、备份成功才用 `/MIR` 镜像回滚） |
| `AssemblyInfo.cs` | 版本号 `5.92.0.0`（界面右下角 `ZXT_VERSION` 取的是 主.次 = `5.92`） |
| `app.manifest` | 管理员权限、DPI 感知等 |
| `build.ps1` | 编译脚本（见下） |

## 怎么编译

需要：
- WebView2 DLL：优先用安装目录（`%LOCALAPPDATA%\Programs\Zhixingtai`）里的 `Microsoft.Web.WebView2.Core.dll` / `Microsoft.Web.WebView2.WinForms.dll`；v5.90 起找不到会自动从 NuGet flatcontainer 下最新 `Microsoft.Web.WebView2` nupkg 解到 `%LOCALAPPDATA%\Zhixingtai\tools\webview2`，所以没装过知行台的机器（CI / 新电脑）也能编；
- .NET Framework 4.x 自带的程序集（含 `System.IO.Compression.dll` / `System.IO.Compression.FileSystem.dll`，给 `Updater.cs` 解压 zip 用）+ `System.Speech`（GAC 里没有时 v5.90 起改查 Reference Assemblies 与 Framework 目录）；
- Roslyn 编译器：脚本依次找 `%LOCALAPPDATA%\Zhixingtai\tools\roslyn\csc.exe` → `%TEMP%\zxt-roslyn\x\tasks\net472\csc.exe` → 都没有就从 nuget 下载 `Microsoft.Net.Compilers.Toolset` 并解压到 `%LOCALAPPDATA%\Zhixingtai\tools\roslyn`（系统自带的 .NET 4.x `csc.exe` 只支持 C# 5，编不过文件级 namespace，所以必须 Roslyn）。

```powershell
# 只编译：产物在 shell\bin\知行台.exe，不动安装目录
powershell -NoProfile -ExecutionPolicy Bypass -File shell\build.ps1

# 编译并覆盖安装目录（会先关掉正在运行的知行台）
powershell -NoProfile -ExecutionPolicy Bypass -File shell\build.ps1 -Deploy
```

编译参数在 `build.ps1` 里：`/target:winexe /platform:x64 /optimize+ /langversion:latest /unsafe+`，图标用仓库根的 `app.ico`，清单用 `shell\app.manifest`。有本机代码签名证书（指纹 `61B179A6…`）时会自动签名，没有就跳过。

## 改了什么（5.91）

外壳本身只同步版本号（`AssemblyInfo` 5.91.0.0、`LocalServer.cs` 的 `ApiVersion` 与 MCP `serverInfo.version` 5.91），没有改功能逻辑；本轮主要变化在网页层（插件权限模型 + CSP 允许本地脚本执行、更新说明 Markdown、搜索增强、`.zxpack` 版本边界）、安装器 `installer/Installer.cs`、以及仓库工具链 / 真机 E2E 脚本。详见根目录 `更新日志-历史.md` 的 v5.91 条目。

验证：`tools/test-all.ps1` 全套 16 项全过（14 个 Node 测试 756 项断言 + 外壳编译 + RestLab 129 项）；真机 SelfTest 124 项、真机 UI E2E 41 项全过；安装器 CLI 静默安装/重装/卸载 14 项全过；安装版已部署 5.91，Release `v5.91` 附 `zhixingtai-5.91-win-x64.zip` 与 `知行台安装器.exe`。

## 改了什么（5.90）

外壳这轮动了四处（`Updater.cs` 新增，`MainForm.cs`、`LocalServer.cs`、`build.ps1` 修改）：

- **检查更新 / 一键升级**：`Updater.cs`（新）——`UpdateInfo` 数据类 + 静态 `Updater`：`CurrentVersionText()` 读程序集 Version 得 `5.90`；`Check()` 请求 `ApiBase()+"/releases/latest"`（`ApiBase()` 默认 `https://api.github.com/repos/shiluoye-YAO/zhixingtai`，环境变量 `ZHIXINGTAI_UPDATE_API` 可覆盖），解析 `tag_name` / `name` / `body` / `published_at` / `html_url` / `assets`，优先选名字含版本号的 `.zip`；404 无令牌给私有仓库提示、401/403 给令牌提示；`DownloadAndStage(info, progress)` 走 https 或本机回环地址（`ValidateUrl`）、手动跟 3xx 最多 6 跳并跨 host 去令牌、下载进度 0–78，`FileInfo.Length < 100` 报太小、`ZipFile.OpenRead` 失败报「安装包不是有效的 zip」，解压到 `%TEMP%\zxt-update\stage-<版本>`（进度 80–99，支持剥一层顶层目录，拒绝 `..` / `.` / 空段 / 含 `:` 的路径，跳过 `__MACOSX` 与 `.DS_Store`，必须含根 `知行台.exe` 与 `app/index.html` 否则报缺少）；`LaunchApply(stage, newVersion)` 写 UTF-8 BOM 的 `apply-update.ps1` 并用隐藏窗口 `powershell.exe` 启动（等旧进程最多 30 秒、备份到 `%TEMP%\zxt-update\backup-旧版本-时间戳`、`robocopy /E /IS /IT /R:2 /W:1` 覆盖、失败重试 20 次、失败 robocopy 回滚、finally 重启 exe、日志写数据目录 `update.log`）；令牌依次从 `ZHIXINGTAI_GITHUB_TOKEN`、`GITHUB_TOKEN`、`DataDir\github-token.txt`、凭据管理器读
- **MainForm 消息通道**：加字段 `lastUpdateInfo` / `updateBusy`；switch 新增 `case "updatecheck"` 与 `case "updatedownload"`——Interlocked 防重入、后台线程执行，`PostToPage("update-status|…")`（`!` 前缀为错误）、`"update-result|" + Updater.ToJson(info)`、`"update-progress|pct|text"`、`"update-applying|ver"`；下载成功调 `LaunchApply` 后 `Thread.Sleep(450)` 再在 `BeginInvoke` 里 `reallyExit = true; Close()`
- **build.ps1 兜底下载**：安装目录没有 WebView2 DLL 时从 NuGet flatcontainer 先取 `index.json` 最新版本再下 nupkg 解到 `%LOCALAPPDATA%\Zhixingtai\tools\webview2`（找不到 `lib\net462` 时按 `net4` 递归找 Core DLL，Loader 取 `win-x64`）；`System.Speech` 找不到时再查 `Reference Assemblies\Microsoft\Framework\.NETFramework` 与 `$fw` 目录；`csc` 加 `/r:System.IO.Compression.dll`、`/r:System.IO.Compression.FileSystem.dll` 并把 `Updater.cs` 编进去
- **版本号**：`ApiVersion` 5.89 → 5.90，MCP `initialize` 的 `serverInfo.version` 5.89 → 5.90，`AssemblyInfo` 5.90.0.0；REST 仍 35 接口，MCP 仍 32 工具 / 7 资源 / 5 提示词

验证：`tools/test-all.ps1` 全套 15 项全过——13 个 Node 测试 631 项断言（新增 `fullpack.test.js` 64 项、`search-index.test.js` 62 项、`userplugins.test.js` 119 项、`update-ui.test.js` 80 项）+ 外壳编译（`shell\bin\知行台.exe` 301 KB 已签名）+ `tests/restlab/RestLab.cs` 96 → 129 项（`TestUpdater()` 本机 `TcpListener` 桩 HTTP：版本比较 / `ParseVersionText` / `Check` 有新版本 / 同版本 / 404 / 无 zip 资产 / 非 https / 路径穿越 / 缺 exe / 坏 zip / 资产 404 / `DownloadAndStage` 平铺包与带一层目录的包 / 进度到 100 校验通过）；真机 REST 端到端 129 项全过（版本号断言 5.90）、真机自检 124 项全过；安装版已部署 5.90 并创建 GitHub Release `v5.90`（附 `zhixingtai-5.90-win-x64.zip` 安装包资产），真机设置页「检查更新」实测通过。

## 改了什么（5.89）

外壳这轮动了三处（`LocalServer.cs`、`MainForm.cs`、`Program.cs`）：

- **换令牌**：`LocalServer.RotateToken()` 生成新 48 位令牌，写 `mcp-token.txt`、刷新 `mcp-url.txt`、更新 `McpUrl` 属性（`LoadMcpToken` 抽出 `NewMcpToken()` 复用）；`MainForm` 新增 `public LocalServer Server;` 字段（`Program.cs` 把本地服务交给它）并处理页面消息 `mcprotate`：换完把新的 MCP / 审计 / 配置地址用 `mcprotated|…` 回传，失败回 `mcprotated|!原因`。页面侧 `desktop.js` 收到后更新 `window.ZXT_MCP_URL` / `ZXT_MCP_AUDIT` / `ZXT_MCP_CONFIG`，设置页 AI 工具接入多了「换一个令牌」按钮（确认 → 换新 → 弹窗重开显示新地址）
- **写接口限流**：`LocalServer` 加实例级令牌桶 `AllowWrite()`（容量 120、每秒补 40）：REST 非 GET 在只读检查后扣令牌，不够回 `429 Too Many Requests` + `Retry-After: 1` + `{"ok":false,"error":"写操作太频繁…","retryAfter":1}`；MCP `tools/call` 的写工具同样扣令牌，不够回 `isError`；GET 与 MCP 读工具不受限。`GET /api` 加 `rateLimit` 字段，OpenAPI 非 GET 操作补 429 响应
- **版本号**：`ApiVersion` 5.88 → 5.89，MCP `initialize` 的 `serverInfo.version` 5.88 → 5.89，`AssemblyInfo` 5.89.0.0；REST 仍 35 接口，MCP 仍 32 工具 / 7 资源 / 5 提示词

验证：9 个 Node 测试 306 项断言全过（新增 `tests/task-page.test.js` 31 项，含 zxt 命令行 82 项）；`tests/restlab/RestLab.cs` 81 → 96 项全过（限流 7 + 换令牌 8，initialize 5.89）；真机 REST 端到端 124 → 129 项全过；真机自检 119 → 124 项全过；安装版实测设置页「换一个令牌」全流程与 520 条任务分段渲染（`state.json` 未变）。

## 改了什么（5.88）

外壳只同步了版本号：`ApiVersion` 5.87 → `5.88`，MCP `initialize` 的 `serverInfo.version` 5.87 → `5.88`，`AssemblyInfo` 5.88.0.0（REST 路由、MCP 工具 / 资源 / 提示词都没动）。

功能改动在命令行工具 `tools/zxt.ps1`（`Cmd-Watch` / `Cmd-Export` / `Cmd-Import`）与 `tools/zxt-completion.ps1`：只调用现有 REST 接口，随 `tools/publish.ps1` 复制到安装目录。

验证：8 个 Node 测试 275 项断言全过（含 zxt 命令行 82 项）；`tests/restlab/RestLab.cs` 81 项全过（MCP initialize 5.88）；真机 REST 端到端 124 项全过；真机自检 119 项全过。

## 改了什么（5.87）

外壳这轮动了三处（`LocalServer.cs`）：

- **MCP 对齐 REST**：`Mcp` 的 `resources/list` 4 → 7（加 `zhixingtai://countdowns` / `zhixingtai://habits` / `zhixingtai://money`），`resources/read` 的 switch 加 3 条对应工具；`prompts/list` 3 → 5（加 `weekly_plan` / `exam_sprint`），`prompts/get` 加两条提示词并把标题映射改成 switch；`IsMcpWriteTool` 7 → 20（新增 delete_task、delete_event、update_note、delete_note、uncheck_habit、update_event、create_habit、update_habit、delete_habit、create_countdown、update_countdown、delete_countdown、batch）；`tools/list` 仍是把页面层 `__tools` 的结果原样包成 `{"tools":…}`，页面层 `app/js/api.js` 的 `tools` 数组从 15 个补到 32 个。
- **请求体 4 MB 上限**：`MaxApiBody = 4194304`；`Handle` 读完请求头、解析 `Content-Length` 后先判路径（`/api`、`/api/...`、`/mcp`）再判长度，超限直接 `Write(s, 413, "Payload Too Large", …)`（`/api` 回 `{"ok":false,"error":"请求体太大（上限 4 MB）"}`，`/mcp` 回 JSON-RPC error -32600），然后 Flush + `Shutdown(SocketShutdown.Send)` + 睡 120 ms 再返回，避免客户端还没读到响应就被 RST；发生在 `ReadBody` 分配缓冲之前，声明 100 MB 也不会去 new 100 MB。
- 版本号：`ApiVersion` 5.86 → `5.87`，MCP `initialize` 的 `serverInfo.version` 5.86 → `5.87`，`AssemblyInfo` 5.87.0.0。

验证：`tools/test-all.ps1` 全绿（Node 8 个测试 238 项断言 + 外壳编译 + `tests/restlab/RestLab.cs` 81 项断言：MCP initialize 5.87 / tools/list 32 / resources 7 / prompts 5 / 只读模式拦新写工具 / 413×3）；真机 REST 端到端 119 项全过；真机自检 119 项全过。

## 改了什么（5.86）

REST 路由再补 8 条，**27 → 35 个接口**（`LocalServer.cs`）：

- `RestRoutes[35]`：新增 `PATCH /api/events/{id}`→`update_event`、`POST /api/habits`→`create_habit`、`PATCH /api/habits/{id}`→`update_habit`、`DELETE /api/habits/{id}`→`delete_habit`、`POST /api/countdowns`→`create_countdown`、`PATCH /api/countdowns/{id}`→`update_countdown`、`DELETE /api/countdowns/{id}`→`delete_countdown`、`POST /api/batch`→`batch`；`update_task` 的说明补上 `desc`、`links`、`steps`。
- `RestApi` 分派：`events` 分支加 PATCH；`habits` 分支加 POST（新建）与 PATCH / DELETE `{id}`；`countdowns` 分支加 POST / PATCH / DELETE；新增 `batch` 分支（`POST /api/batch`，整包 body 传给页面 `batch` 处理）。
- OpenAPI 由路由表自动生成，path 从 17 条变成 20 条（33 个操作）；`ApiVersion` 与 MCP `serverInfo.version` 同步为 `5.86`；`AssemblyInfo` 5.86.0.0。
- 网页层 `app/js/api.js` 加 8 个 REST 专用处理（`update_event`、`create_habit`、`update_habit`、`delete_habit`、`create_countdown`、`update_countdown`、`delete_countdown`、`batch`），`normSteps` / `normLinks` 把 `steps` / `links` 规范化；`app/js/selftest.js` 112 → 118 项；`app/js/view-settings.js` 文案改 35。

验证：`%TEMP%\zxt-restlab\RestLab.cs` 60 项断言全过（索引 35 接口、8 条新路由、版本头 5.86、OpenAPI 20 路径 33 操作、v5.86 接口行为）；`tests/api-rest.test.js` 97 项断言全过；`tests/zxt-cli.test.js` 45 项断言全过；安装版真机端到端 99 项全过。

另：`tools/publish.ps1` 发布时把 `tools\zxt-completion.ps1` 复制到安装目录，并把安装目录追加进用户 `Path`、在两个 PowerShell profile 写入补全加载块（都幂等）。

## 改了什么（5.85）

REST 路由补全，**20 → 27 个接口**（`LocalServer.cs`）：

- `RestRoutes[27]`：新增 `DELETE /api/tasks/{id}`→`delete_task`、`DELETE /api/events/{id}`→`delete_event`、`PATCH /api/notes/{id}`→`update_note`、`DELETE /api/notes/{id}`→`delete_note`、`POST /api/habits/{id}/uncheck`→`uncheck_habit`、`GET /api/money?month=`→`money_month`、`GET /api/countdowns`→`list_countdowns`。
- `RestApi` 分派：`tasks`/`events`/`notes`/`habits` 分支各加对应的 DELETE / PATCH 子路由；`money` 分支改成 `GET`→`money_month`（`month` 查询参数）、`POST`→`add_money`；新增 `countdowns` 分支（GET）。
- OpenAPI 由路由表自动生成，path 从 13 条变成 17 条（25 个操作）；`ApiVersion` 与 MCP `serverInfo.version` 同步为 `5.85`；`AssemblyInfo` 5.85.0.0。
- 网页层 `app/js/api.js` 加 7 个 REST 专用处理（不在 MCP 15 个工具清单里）；`app/js/selftest.js` 110 → 112 项；`app/js/view-settings.js` 文案改 27。

验证：`%TEMP%\zxt-restlab\RestLab.cs` 43 项断言全过（索引 27 接口、7 条新路由、PATCH 合并 id、DELETE 后 404、DELETE /api/today → 405、OpenAPI 17 路径、版本头 5.85）；`tests/api-rest.test.js` 38 项断言全过；安装版真机端到端 55 项全过。

另：`tools/publish.ps1` 发布时会把 `zxt.cmd` 与 `tools/zxt.ps1` 复制到安装目录（失败只提示不中断）。

## 改了什么（5.84）

`LocalServer.cs` 增加 **本地 REST API**：`Handle()` 在 OPTIONS 之后把 `/api`、`/api/*` 全部交给 `RestApi(s, method, path, query, headers, body)`。

- 路由表 `RestRoutes[20]`：18 个资源端点 + `GET /api` 索引 + `GET /api/openapi.json`（OpenAPI 3.0.3，13 条 path）。
- 鉴权同 MCP：`?t=` / `Authorization: Bearer` / `X-Zxt-Token` 对比 `McpToken`，不对 401；只读模式（`McpReadOnly`）下非 GET 一律 403。
- 每个端点最终调用 `AppBridge(tool, argsJson)`，由页面 `window.ZxtApi.callSync(tool, args)` 执行——数据逻辑不在 C# 重复实现。`RestQ` 把 query/body 的参数按类型（串 / 整型 / 布尔）写进 args，未传的参数不写。
- REST 专用工具：`get_task`（单条任务详情）、`list_events`（按日期展开日程，含重复日程，最多 61 天），在 `app/js/api.js` 里注册；v5.85 时不计入 MCP 的 15 个工具（v5.87 起已注册成 MCP 工具，共 32 个）。
- 状态码：坏 JSON 400；`AppBridge` 业务失败 400（错误文本以「找不到」开头→404）；方法对但路径不匹配→405；未知路径→404；页面无响应→503。
- 响应头 `X-Zxt-Api: 1`、`X-Zxt-Version: 5.84`；每次调用 `AuditMcp("rest." + tool, ok, ms, err)` 写 `mcp-audit.jsonl`。
- MCP `initialize` 的 `serverInfo.version` 同步为 `5.84`。

验证：`%TEMP%\zxt-restlab\RestLab.cs`（反射创建 `LocalServer` + 假 `AppBridge` 走真 HTTP）34 项断言全过；网页层 `tests/api-rest.test.js` 14 项断言全过。

## 改了什么（5.83）

- **代理支持 SSE 流式输出**（`LocalServer.cs` 的 `ProxyUrl`）：原来不管响应是什么都先整段读进内存再写回去，流式会被憋成一整块。现在：
  - 判定流式请求：URL 带 `alt=sse` 或 `:streamGenerateContent`，或请求体里 `"stream": true`；
  - 流式请求关闭自动解压、带 `Accept-Encoding: identity`，超时放宽到 300 s / 读写 600 s；
  - 响应是 `text/event-stream` 或请求要流式时，回 `Transfer-Encoding: chunked` + `X-Zxt-Stream: 1`（保留全部 CORS 头），按 4 KB 块边读上游边 `Flush` 下去，最后写 `0\r\n\r\n` 结束块；
  - 普通 JSON 响应走原来的 `Write` 路径，行为不变；
  - 流已开头之后上游出错直接结束，不再往已开始的响应里写 502。
- **版本号 5.69.0.0 → 5.83.0.0**（`AssemblyInfo.cs`）；MCP `serverInfo.version` 同步改成 `5.83`。

改完用独立测试程序（反射加载 `知行台.exe` 里的 `LocalServer`，起一个真 TCP 假上游每 400 ms 吐一块）实测：请求后 380 ms 收到响应头与第一块，1.18 s 第三块，1.58 s 结束块；普通 JSON 仍是 `Content-Length` 非 chunked。

## 注意

- `shell\bin\` 是编译产物，不进仓库。
- 发布只会改安装目录的 `知行台.exe`，`app\` 网页层仍走 `tools\publish.ps1`。
- 改了 `LocalServer.cs` 这类文件后，重新 `build.ps1 -Deploy` 即可；改了网页层只需 `publish.ps1`，不用重编 exe。