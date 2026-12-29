# 知行台 · 本地 REST API 说明

v5.84 起，桌面版内置的本地服务除了给 AI 客户端用的 MCP，还多了一套普通的 HTTP JSON 接口（`/api/...`）。脚本、Windows 快捷指令、Python、curl 都能用。**数据落在同一份知行台里**——和手动点按钮、和 MCP 工具是同一条路径（页面里的 `ZxtApi`）。v5.85 把接口从 20 个补到 27 个（能删任务 / 日程 / 事项、改事项、取消打卡、看月度收支和倒数日），并自带命令行工具 `zxt`（见下文）；v5.86 再补到 **35 个**（日程可改、习惯和倒数日能增删改、`POST /api/batch` 批量完成 / 删除 / 改多条，任务还能改 `desc` / `links` / `steps`），`zxt` 也装进了 PATH 并支持 Tab 补全、过滤与新子命令；v5.89 给写接口加了限流（每秒 40 次、短时可连发 120 次，超了 429 + `Retry-After: 1`；读接口不限），设置页可以「换一个令牌」（旧的立刻 401）。

- 只监听 `127.0.0.1`，外网/局域网其他设备访问不到
- 令牌和 MCP 共用（存在本机数据目录的 `mcp-token.txt`，地址里也带着；设置 → AI 工具接入 →「换一个令牌」可随时换新，旧令牌立刻失效，`mcp-url.txt` 与 `zxt` 自动跟着换）
- 遵守「只读模式」：开了只读，所有写操作返回 403
- 写接口限流：REST 非 GET 请求与 MCP 写工具共用一个令牌桶（短时 120 次、每秒补 40 次），读接口不限
- 每次调用写进 `mcp-audit.jsonl` 审计（设置 → AI 工具接入 → 「最近调用」能看到，记为 `rest.<工具名>`）

## 地址与鉴权

在「设置 → AI 工具接入」的「本地 REST API」那一块能看到并复制：

```
http://127.0.0.1:8787/api?t=<令牌>
```

三种带令牌的方式任选其一：

| 方式 | 写法 |
| --- | --- |
| 查询参数 | `?t=<令牌>`（每个地址后面都要带） |
| Bearer 头 | `Authorization: Bearer <令牌>` |
| 自定义头 | `X-Zxt-Token: <令牌>` |

> 端口默认 8787；被占用时会顺延到 8788…8819。以设置页显示 / 数据目录 `mcp-url.txt` 里的实际地址为准。

## 返回约定

- **成功**：HTTP 200，响应体直接是数据 JSON（和对应 MCP 工具的结果结构完全一样）
- **失败**：HTTP 4xx / 5xx，响应体 `{"ok":false,"error":"原因"}`

| 状态码 | 什么时候 |
| --- | --- |
| 200 | 成功 |
| 400 | 请求体不是合法 JSON；业务校验没过（如 `title 不能为空`、`name 不能为空`、`amount 必须大于 0`、`id 不能为空`、`date 格式要 YYYY-MM-DD`、`start 格式要 HH:MM`、`没有要改的字段（…）`、`一次性最多 100 个 id`、`resource 只能是 tasks / events / notes / habits / countdowns`） |
| 401 | 没带令牌或令牌不对 |
| 403 | 只读模式开着，却调了写接口 |
| 404 | 路径不存在；或 `找不到任务：xxx` / `找不到日程：xxx` / `找不到事项：xxx` / `找不到习惯：xxx` / `找不到倒数日：xxx` |
| 405 | 路径对、方法不对（错误信息里会说这个接口支持什么方法） |
| 413 | 请求体超过 4 MB（`Content-Length` 大于 4194304 字节；`/api/*` 与 `/mcp` 都拦，在解析和分配缓冲之前就拒）：`{"ok":false,"error":"请求体太大（上限 4 MB）"}`；`/mcp` 回 JSON-RPC error（-32600）；恰好 4 MB 不拦 |
| 429 | 写得太频繁（每秒最多 40 次、短时可连发 120 次）：`{"ok":false,"error":"写操作太频繁…","retryAfter":1}` + `Retry-After: 1`；读接口不受影响 |
| 503 | 知行台窗口还没打开 / 页面还没准备好 |

响应头：`Content-Type: application/json; charset=utf-8`、`X-Zxt-Api: 1`、`X-Zxt-Version: 5.91`，并带 `Access-Control-Allow-Origin: *` 等 CORS 头（浏览器里从 `localhost` 页面或 `https://zhixingtai.app` 调也能通）。请求体上限 4 MB（v5.87 起），日常一条 JSON 几 KB，远远用不到。

## 限流与换令牌（v5.89）

- **写接口限流**：REST 的 `POST` / `PATCH` / `PUT` / `DELETE` 与 MCP 写工具共用一个令牌桶——短时可连发 **120 次**，之后每秒补 **40 次**。超了 REST 返回 HTTP **429** + `Retry-After: 1`，响应体 `{"ok":false,"error":"写操作太频繁：写接口每秒最多 40 次（短时可连发 120 次），稍后再试","retryAfter":1}`；MCP 写工具返回 `isError: true` 和同一句提示。`GET` 读接口和 MCP 读工具完全不受限。`GET /api` 的 `rateLimit` 字段：`writesPerSecond=40`、`writeBurst=120`、`scope`；`zxt` 碰到 429 会自动重试最多 3 次（累计约 1.4 秒）。
- **换一个令牌**：设置 → AI 工具接入 →「换一个令牌」→ 确认后立刻生成新的 48 位令牌并写回 `mcp-token.txt`、刷新 `mcp-url.txt`；旧的地址、旧令牌立刻 401（REST 和 MCP 都是）。已经接好的客户端重新复制弹窗里的新地址即可；`zxt` 每次运行都读 `mcp-url.txt`，不用改配置。

## 接口一览（35 个）

`GET /api` 返回机器可读的接口清单（含 `readOnly` 当前状态与 `rateLimit` 限流参数），`GET /api/openapi.json` 返回 OpenAPI 3.0 描述（20 条路径 / 33 个操作，非 GET 操作都标了 429），可直接导入 Postman、Apifox、Swagger Editor。

### 读

| 方法与路径 | 参数 | 说明 |
| --- | --- | --- |
| `GET /api/today` | — | 今天的日程、未完成任务、未完成事项、习惯打卡、今天记账 |
| `GET /api/week` | — | 未来 7 天的日程、截止任务和每天投入 |
| `GET /api/stats` | `days`（7–365，默认 30） | 完成率、逾期、专注分钟、课程分布、习惯、收支 |
| `GET /api/plan` | `horizon`（1–30）、`max_minutes` | 排期建议，**只计算不写入** |
| `GET /api/tasks` | `status`=todo/doing/done/all（默认 todo）、`course`、`due_before`（YYYY-MM-DD）、`limit`（1–200，默认 50） | 列任务 |
| `GET /api/tasks/{id}` | — | 取一条任务（含步骤进度、`desc`、`pomodoro`、`created`、`updatedAt`、`doneAt`） |
| `GET /api/events` | `from`、`to`（YYYY-MM-DD，默认今天起 7 天，最多 61 天） | 列日程；重复日程逐日展开，`series: true` 表示是周期展开出来的 |
| `GET /api/notes` | `include_done`（true/false/1/0）、`limit`（1–200） | 列事项，默认不含已完成 |
| `GET /api/habits` | — | 列习惯、今天是否打卡、连续天数 |
| `GET /api/money` | `month`（YYYY-MM，默认本月） | 月度收支：`month`、`out`、`in`、`net`、`budget`、`count`、`cats`（分类汇总）、`items`（最近 100 笔明细，带 `type` 与 `category`） |
| `GET /api/countdowns` | — | 倒数日：`total`、`countdowns`（含 `nextDate`、`days`、`yearly`、`lunarYearly`、`icon`、`note`） |
| `GET /api/search` | `q`（或 `query`）必填，`scope`=all/task/note/event，`limit`（1–100） | 在任务、事项、日程里搜 |
| `GET /api` | — | 接口清单（方法、路径、说明、`readOnly`） |
| `GET /api/openapi.json` | — | OpenAPI 3.0 描述 |

### 写

| 方法与路径 | 请求体（JSON） | 说明 |
| --- | --- | --- |
| `POST /api/tasks` | `title` 必填；`est`（5–480 分钟）、`due`、`dueTime`（HH:MM）、`course`、`priority`（0 高 / 1 中 / 2 低）、`prefer`、`after`（前置任务 id）、`repeat`（daily/weekdays/weekly/biweekly/monthly）、`repeatUntil`、`steps`（字符串数组或 `{title\|t, done}` 对象数组）、`desc`（≤2000 字）、`links`（≤6 条 http(s)） | 建任务，写完立刻触发自动排期与界面刷新 |
| `PATCH /api/tasks/{id}` | 只传要改的字段：`title`、`due`、`dueTime`、`est`、`priority`、`course`、`status`（todo/doing/done）、`repeat`、`repeatUntil`、`desc`（≤2000 字，传空清空）、`links`（数组或换行/分号分隔的字符串，只留 http(s)、去重、≤6 条）、`steps`（字符串数组 / `{title\|t, done}` 对象数组 / 换行字符串，≤50 步；对象显式给了 `done` 就按给的来，没给就沿用同名步骤原来的完成状态） | 改任务；`PUT` 等价；`title` 改空 400 |
| `POST /api/tasks/{id}/complete` | —（不需要请求体） | 完成任务；重复任务自动生成下一条，结果里 `next` 是下一条、`repeatStopped` 说明是否到截止日 |
| `DELETE /api/tasks/{id}` | — | 删任务（进回收站，可在知行台恢复）；返回 `{id, title, deleted:true}`，找不到 404 |
| `POST /api/events` | `title` 必填；`date`（默认今天）、`start`（默认 09:00）、`end`、`place`、`type`、`note` | 加日程 |
| `PATCH /api/events/{id}` | 只传要改的字段：`title`、`date`（YYYY-MM-DD）、`start` / `end`（HH:MM）、`place`、`type`（空回退 `其他`）、`note` | 改日程；自动排期生成的日程（`auto: true`）不能直接改（400，提示去改任务或先关掉自动排期）；标题改空 400、时间格式不对 400、空 patch 400、找不到 404 |
| `DELETE /api/events/{id}` | — | 删日程（进回收站）；找不到 404 |
| `POST /api/notes` | `title` 必填；`content`、`due`、`priority` | 记事项 |
| `PATCH /api/notes/{id}` | 只传要改的字段：`title`、`content`、`due`、`priority`（0 高 / 1 中 / 2 低）、`done`（布尔，字符串 `"true"`/`"false"` 也认）、`pinned`、`tags`（数组，或逗号/空白分隔的字符串，最多 12 个） | 改事项；`title` 改成空 400，找不到 404 |
| `DELETE /api/notes/{id}` | — | 删事项（进回收站）；找不到 404 |
| `POST /api/habits` | `name` 必填（截 20 字）；`icon`（默认 ✅）、`target`（1–7，默认 7）、`remind`（HH:MM，可空） | 新建习惯；返回带 `id`、`checked`、`streak` |
| `PATCH /api/habits/{id}` | 只传要改的字段：`name`、`icon`、`target`、`remind` | 改习惯；`name` 改空 400、空 patch 400、找不到 404 |
| `DELETE /api/habits/{id}` | — | 删习惯（连同打卡记录进回收站）；返回 `{id, name, deleted:true}`，找不到 404 |
| `POST /api/habits/{id}/check` | 可选 `date`（YYYY-MM-DD，默认今天） | 给习惯打卡（也可把 `date` 放查询参数） |
| `POST /api/habits/{id}/uncheck` | 可选 `date`（YYYY-MM-DD，默认今天） | 取消打卡（也可把 `date` 放查询参数）；找不到习惯 404 |
| `POST /api/countdowns` | `title` 必填（截 40 字）；`date`（默认今天）、`icon`（默认 📌）、`note`（≤200 字）、`yearly`、`lunarYearly` | 新建倒数日；返回带 `nextDate`、`days`、`yearly`、`lunarYearly` |
| `PATCH /api/countdowns/{id}` | 只传要改的字段：`title`、`date`、`icon`、`note`、`yearly`、`lunarYearly` | 改倒数日；`title` 改空 400、日期格式不对 400、空 patch 400、找不到 404 |
| `DELETE /api/countdowns/{id}` | — | 删倒数日（进回收站）；返回 `{id, title, deleted:true}`，找不到 404 |
| `POST /api/money` | `amount` 必填且 > 0；`type`=out/in（默认 out）、`category`、`note`、`date` | 记一笔收支 |
| `POST /api/batch` | `resource`=tasks/events/notes/habits/countdowns；`op`=complete（只支持 tasks）/delete/update；`ids`（1–100 个）；`op=update` 时 `patch` 必填（要改的字段，同各资源 PATCH） | 批量操作：逐条执行、单条失败不影响其它条，返回 `{resource, op, total, succeeded, failed:[{id, error}], items}`；未知 resource / op、`complete` 用在非 tasks、缺 ids、超过 100 个、`update` 没带 patch 都整体 400 |

> 写接口的请求体必须是 JSON 对象，带 `Content-Type: application/json`。

## 不想自己拼 HTTP？用命令行工具 zxt（v5.85 起，v5.86 扩充，v5.88 加 watch / import / export，v5.89 起碰到 429 自动重试）

`zxt.cmd`（仓库根目录、安装目录 `%LOCALAPPDATA%\Programs\Zhixingtai\zxt.cmd` 都有）是一个薄封装：自动从 `mcp-url.txt` 读地址和令牌，走的就是上面这套 REST。Windows PowerShell 5.1 / 7 都能跑。v5.86 起发布脚本会把 `%LOCALAPPDATA%\Programs\Zhixingtai` 加进用户 `Path`（新开终端直接敲 `zxt` 就行），并在 PowerShell 的 profile 里写入受保护的补全加载块：`zxt <Tab>` 能补全命令、子命令、参数、枚举值和「今天 / 明天 / 后天」。

```bat
zxt today                                     :: 今天总览
zxt ls                                        :: 所有未完成任务（--status todo / doing / done / all 可选）
zxt ls --overdue --sort priority              :: 只看逾期，按优先级排
zxt ls --due-within 3 --priority 高 --q 论文  :: 3 天内截止、高优先、标题/备注含「论文」
zxt add "写实验报告" --due 2026-12-31 --est 90 --course 数据结构 --priority 0 --steps "查资料;写正文" --desc "先列提纲"
zxt edit tk_xxxx --due 2027-01-02 --priority 高 --links "https://example.com/a"
zxt done tk_xxxx                              :: 完成（重复任务自动生成下一条）；zxt done tk_a tk_b tk_c 批量完成
zxt rm tk_xxxx                                :: 删任务（进回收站）；zxt rm tk_a tk_b 批量删除
zxt search 实验报告 --scope task
zxt events --from 2026-12-29 --to 2027-01-04
zxt ev add 组会 --date 2027-01-05 --start 14:00 --end 15:30 --place A302
zxt ev edit ev_xxxx --start 15:00 --end 16:30 --place "2 教" --note "带 PPT"
zxt ev rm ev_xxxx
zxt note "借书" --content "图书馆三楼" --due 2027-01-03
zxt habits
zxt habit add 喝水 --icon 💧 --target 6 --remind 09:00
zxt habit edit hb_xxxx --target 7 --remind 08:30
zxt habit rm hb_xxxx
zxt check hb_xxxx                             :: 打卡；zxt uncheck hb_xxxx 取消打卡
zxt pay 12.5 --cat 餐饮 --note 午饭           :: 记支出；zxt earn 1000 --cat 生活费 记收入
zxt money --detail                            :: 本月收支（zxt money 2026-11 看指定月）
zxt countdowns
zxt cd add 考研 --date 2027-12-26 --icon 🎯 --note "初试" --yearly 0
zxt cd edit cd_xxxx --date 2027-12-25
zxt cd rm cd_xxxx
zxt plan --horizon 3 --max 240
zxt stats --days 7
zxt watch --interval 10                      :: 实时看板：每 10 秒刷新今天日程 + 未完成任务 + 习惯 + 今日收支（Ctrl+C 退出）
zxt export --json --out backup.json          :: 导出快照（任务/事项/日程/习惯/倒数日/收支/统计）到 UTF-8 文件
zxt export --json --from 2027-01-01 --to 2027-03-31   :: 日程窗口自己定（每段最多 61 天，自动拆段合并）
zxt import backup.json --dry-run             :: 预演批量建任务（不写入）
zxt import tasks.csv --force                 :: CSV 批量建任务（同名也建）
zxt completion                                :: 查看补全脚本
zxt api                                       :: 看接口清单
zxt api GET /countdowns                       :: 直接调任意 REST
zxt api POST /notes @body.json                :: 请求体写在文件里（终端会吃 JSON 引号，所以推荐 @文件；- 表示从标准输入读）
```

全部命令和参数见 `zxt help`。`zxt ls` 的过滤参数：`--status`、`--course`、`--due-before`、`--due-after`、`--due-within N`（N 天内到期）、`--overdue`、`--no-due`、`--q/--keyword 关键词`、`--priority 高|中|低（或 0|1|2）`、`--sort due|priority|est|title`、`--limit N`。退出码：0 成功、1 请求或参数错误（stderr 打印原因）、2 不认识的命令。地址也可用环境变量 `ZXT_URL` 覆盖（形如 `http://127.0.0.1:8787/mcp?t=<令牌>`）。v5.88 新增：`watch [--interval 秒] [--count N] [--no-clear]`（实时看板）、`export [--json] [--out 文件] [--from 日期] [--to 日期]`（导出快照 JSON，`--out` 写 UTF-8 无 BOM 文件）、`import <文件> [--dry-run] [--force] [--source json|csv]`（从导出的 JSON 或 CSV 批量建任务，CSV 表头认中文：标题 / 截止 / 时间 / 预估 / 优先级 / 课程 / 描述 / 步骤 / 链接 / 重复；同名默认跳过，有失败退出码 1）。

> 如果是自己写脚本调用，直接看下面的例子；`zxt api` 也能当 curl 的替代品调试接口。

## 例子

### PowerShell（最稳，推荐）

```powershell
$t = '把设置页里 ?t= 后面那串令牌粘到这里'
$base = 'http://127.0.0.1:8787/api'
$h = @{ Authorization = "Bearer $t" }
$json = 'application/json; charset=utf-8'

# 看接口清单 / 读今天 / 列未完成任务
(Invoke-RestMethod "$base" -Headers $h).endpoints.Count
(Invoke-RestMethod "$base/today" -Headers $h).counts
(Invoke-RestMethod "$base/tasks?status=todo&limit=10" -Headers $h).tasks | Select-Object title, due, est

# 建一个任务
$body = '{"title":"写实验报告","due":"2026-12-31","est":90,"priority":1}'
$task = Invoke-RestMethod "$base/tasks" -Method Post -Headers $h -ContentType $json -Body $body
$task.id

# 改它的截止日
Invoke-RestMethod "$base/tasks/$($task.id)" -Method Patch -Headers $h -ContentType $json -Body '{"due":"2027-01-02"}'

# 改描述 / 步骤 / 链接
Invoke-RestMethod "$base/tasks/$($task.id)" -Method Patch -Headers $h -ContentType $json -Body '{"desc":"先列提纲","steps":["查资料","写正文"],"links":["https://example.com/a"]}'

# 完成它
Invoke-RestMethod "$base/tasks/$($task.id)/complete" -Method Post -Headers $h

# 改日程 / 新建习惯 / 新建倒数日
Invoke-RestMethod "$base/events/$($ev.id)" -Method Patch -Headers $h -ContentType $json -Body '{"start":"15:00","end":"16:30","place":"2 教"}'
Invoke-RestMethod "$base/habits" -Method Post -Headers $h -ContentType $json -Body '{"name":"喝水","icon":"💧","target":6,"remind":"09:00"}'
Invoke-RestMethod "$base/countdowns" -Method Post -Headers $h -ContentType $json -Body '{"title":"考研","date":"2027-12-26","icon":"🎯"}'

# 批量完成 / 批量改优先级 / 批量删除
Invoke-RestMethod "$base/batch" -Method Post -Headers $h -ContentType $json -Body '{"resource":"tasks","op":"complete","ids":["tk_1","tk_2","tk_3"]}'
Invoke-RestMethod "$base/batch" -Method Post -Headers $h -ContentType $json -Body '{"resource":"tasks","op":"update","ids":["tk_1","tk_2"],"patch":{"priority":0}}'
Invoke-RestMethod "$base/batch" -Method Post -Headers $h -ContentType $json -Body '{"resource":"tasks","op":"delete","ids":["tk_1","tk_2"]}'

# 列一周日程（重复日程会展开）
(Invoke-RestMethod "$base/events?from=2026-12-29&to=2027-01-04" -Headers $h).total
```

> `Invoke-RestMethod` 直接把 JSON 转成对象；失败时会抛错，`$_.ErrorDetails.Message` 里就是 `{"ok":false,"error":"…"}`。

### curl（cmd.exe 里跑；PowerShell 里请用 `curl.exe` 且注意引号）

```bat
set T=把令牌粘到这里
curl.exe "http://127.0.0.1:8787/api/today?t=%T%"
curl.exe "http://127.0.0.1:8787/api/tasks?status=todo&limit=10&t=%T%"
curl.exe -X POST "http://127.0.0.1:8787/api/tasks?t=%T%" -H "Content-Type: application/json" -d "{\"title\":\"写实验报告\",\"due\":\"2026-12-31\",\"est\":90}"
curl.exe -X PATCH "http://127.0.0.1:8787/api/tasks/tk_xxxx?t=%T%" -H "Content-Type: application/json" -d "{\"due\":\"2027-01-02\"}"
curl.exe -X POST "http://127.0.0.1:8787/api/tasks/tk_xxxx/complete?t=%T%"
```

带请求头（地址里不出现令牌）：

```bat
curl.exe "http://127.0.0.1:8787/api/today" -H "Authorization: Bearer %T%"
```

### Python（只用标准库）

```python
import json, urllib.request

TOKEN = "令牌"
BASE = "http://127.0.0.1:8787/api"

def call(method, path, body=None):
    req = urllib.request.Request(
        BASE + path,
        method=method,
        data=None if body is None else json.dumps(body).encode("utf-8"),
        headers={"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print("失败", e.code, e.read().decode("utf-8"))
        raise

print(call("GET", "/today")["counts"])
print(call("POST", "/tasks", {"title": "背单词", "est": 30, "repeat": "daily"}))
```

## 和 MCP 怎么选

| 你是什么 | 用哪个 |
| --- | --- |
| Cherry Studio、Claude Desktop、Cursor 这类 AI 客户端 | MCP（`/mcp`，Streamable HTTP），32 个工具 + 7 个资源 + 5 个提示词 |
| 自己写脚本、快捷指令、curl、Python | REST（`/api/...`），或直接用 `zxt` 命令行 |
| 想用 Postman 点着试 | 先把 `GET /api/openapi.json`（带上令牌）保存成文件，再导入 |

两套东西共用同一个令牌、同一份「只读模式」开关和同一份调用审计；写接口的限流（120 突发 / 每秒 40）也是两边共用同一个桶，v5.89 起两边的令牌都能在设置里一键换新；v5.87 起 MCP 工具补到 32 个，原来只在 REST 里用的 17 个处理（`get_task`、`list_events`、`delete_task`、`delete_event`、`update_note`、`delete_note`、`uncheck_habit`、`money_month`、`list_countdowns`、`update_event`、`create_habit`、`update_habit`、`delete_habit`、`create_countdown`、`update_countdown`、`delete_countdown`、`batch`）也全部注册成 MCP 工具，AI 客户端能直接调；MCP 另有 7 个资源（today / tasks / week / stats / countdowns / habits / money）和 5 个提示词（daily_plan / weekly_review / monthly_review / weekly_plan / exam_sprint）。REST 独有的是 `GET /api` 索引和 `GET /api/openapi.json`。

## 注意

- 只在本机回环地址上监听，**不要**把端口转发到公网；令牌等于你知行台数据的钥匙。
- 带令牌的地址别贴到公开场合（和密码一样）。
- 端口被别的程序占用时会换到 8788+，请以「设置 → AI 工具接入」显示的地址为准（或读 `%LOCALAPPDATA%\Zhixingtai\mcp-url.txt`）。
- REST API 只在桌面版里有；用浏览器直接打开 `app/index.html` 的网页版不提供（没有本地服务）。
