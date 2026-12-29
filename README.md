# 知行台（Zhixingtai）

一个跑在自己电脑上的学习工作台：任务、日程、专注、记账、习惯、倒数日装在同一个窗口里，数据只存本机 `state.json`，不注册、不上传、断网也能用。当前网页层版本 **v5.89**（外壳同为 5.89）。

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
- **数据自保**：本地快照、导出 / 导入备份、加密导出（.zxt）、磁盘每日备份、回收站与全局撤销（Ctrl+Z）、清单体检（只读检查逾期堆积 / 估时偏差 / 重复录入）、附件与空间（看占用、清孤儿附件）、运行日志（页面报错不再白屏）

## 技术栈

| 层 | 用什么 |
| --- | --- |
| 界面 | 原生 HTML + CSS + JavaScript，无框架、无构建步骤，41 个脚本按顺序加载 |
| 桌面外壳 | C# + WebView2，负责窗口、托盘、开机自启、截屏、语音、文件对话框、本地文件读写、本地代理（支持 SSE 流式）；源码在 `shell/`，用 `shell\build.ps1` 重新编译 |
| 数据 | `localStorage`（键 `zhixingtai_state_v1`）+ 外壳侧的 `state.json`，两边按需同步 |
| 自检 | 应用内自检 124 项（设置 → 运行自检），外加 `tests/` 下 9 个 Node 单测（306 项断言）、`tests/restlab/RestLab.cs`（96 项本地服务反射集成测试）；一键全测 `tools\test-all.ps1`，GitHub Actions 在 Ubuntu 和 Windows 上各跑一遍 |

## 目录结构

```
app/            网页层，直接就是安装目录里被加载的那份
  index.html    入口，串行加载 41 个脚本
  css/          样式（四套主题：纸月 / 玻璃 / 墨色 / 纯净）
  js/           视图、存储、解析、MCP、桌面桥接
tools/          发版脚本（bump-version.ps1 / publish.ps1 / rollback.ps1）+ 命令行工具 zxt.ps1 + PowerShell 补全 zxt-completion.ps1 + 一键全测 test-all.ps1
zxt.cmd         命令行入口：zxt today / add / done / money …（等价 powershell -File tools\zxt.ps1）
shell/          C# 桌面外壳源码（ILSpy 反编译已装 exe 回收）+ build.ps1 / README.md
tests/          Node 单测 9 个（紧急度、四象限、清单体检、回收站包装、流式输出、全权执行多轮、本地 API、zxt 命令行、任务页分段渲染）+ restlab/RestLab.cs（本地服务反射集成测试）
.github/        CI 工作流（ci.yml：Ubuntu + Windows 各跑一遍 Node 单测）
使用说明-桌面版.md   面向使用者的完整说明
REST接口说明.md      本地 REST API 的完整参考（鉴权、返回约定、35 个接口、zxt 命令行、例子）
更新日志-历史.md     从 v1.50 到 v5.89 的逐版记录
```

## 怎么跑

桌面版是装好的 exe（`知行台.exe` + `app/`）。改完网页层后：

```powershell
# 1. 升版本号（改 index.html 里 46 处 ?v=缓存标记）
powershell -File tools\bump-version.ps1 -Version 5.89

# 2. 备份安装版并覆盖，校验文件数，失败自动回滚
powershell -File tools\publish.ps1

# 3. 改了 shell/*.cs 时重新编译外壳并覆盖（不改外壳可跳过）
powershell -File shell\build.ps1 -Deploy

# 4. 出问题一键回到上一版
powershell -File tools\rollback.ps1
```

一键全测：`powershell -File tools\test-all.ps1` 会依次跑 9 个 Node 单测 → 重新编译外壳 → RestLab 96 项本地服务集成测试（需要本机装过知行台，编译要用安装目录里的 WebView2 DLL）；加 `-SkipShell` 只跑 Node 单测（CI 就这么跑，不需要装知行台）。

也可以直接用浏览器打开 `app/index.html`（`desktop.js` 里有 `window.chrome?.webview` 判空回退），只是托盘、截屏、语音这些外壳能力会缺失。

## 开发原则

1. **不堆功能**：对标过 Super Productivity、Taskwarrior、Vikunja、tududi，功能已经饱和，补的是工程底座（错误兜底、发版回滚、单测、自检）
2. **数据不出本机**：只有主动用 AI 功能时，相关文字才发给你选的那家服务商
3. **改动可回退**：每次发版先备份安装版，应用内改动都能 Ctrl+Z

