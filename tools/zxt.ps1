# 知行台命令行 zxt —— 在终端里直接用知行台（v5.85 起，v5.86 扩充，v5.88 加 watch / import / export）
# 走的是桌面版内置的本地 REST API（只监听 127.0.0.1），和界面、MCP、AI 用的是同一份数据、同一个令牌。
# 地址和令牌自动从 %LOCALAPPDATA%\Zhixingtai\mcp-url.txt 读（知行台启动时写入，换端口不用改），
# 也可以用环境变量 ZXT_URL 覆盖（形如 http://127.0.0.1:8787/mcp?t=<令牌>）。
# 兼容 Windows PowerShell 5.1 与 PowerShell 7+。
#
# 用法：zxt <命令> [参数...]      （不带参数或 zxt help 看全部命令）

$ErrorActionPreference = 'Stop'
try {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [Console]::OutputEncoding = $utf8
  $OutputEncoding = $utf8
} catch { }

$script:opt = @{}
$script:pos = @()

function Show-Help {
  Write-Output @'
知行台命令行 zxt

用法：zxt <命令> [参数]

读：
  today                                    今天总览（日程 / 未完成任务 / 事项 / 习惯 / 今日收支）
  week                                     未来 7 天总览
  ls [--status open|todo|doing|done|all] [--course 课程] [--due-before 日期] [--due-after 日期]
     [--priority 高|中|低] [--overdue] [--due-within 天数] [--no-due] [--q 关键词]
     [--sort due|priority|est|title] [--limit N]
                                           列任务（默认 open：所有未完成的；todo 只看还没开始的）
  events [--from 日期] [--to 日期]          列日程（重复日程逐日展开，最多 61 天）
  notes [--all] [--limit N]                列事项（--all 才带已完成的）
  habits                                   列习惯、今天是否打卡、连续天数
  money [YYYY-MM] [--detail]               月度收支（默认本月；--detail 带明细）
  countdowns                               列倒数日
  plan [--horizon 天数] [--max 分钟]        排期建议（只计算，不写入）
  stats [--days N]                         最近 N 天统计（7–365，默认 30）
  search <关键词> [--scope all|task|note|event] [--limit N]
                                           在任务、事项、日程里搜
  api                                      看本地 REST API 接口清单
  api [方法] <路径> [JSON|@文件|-]          直接调 REST，例如：zxt api GET /tasks?status=todo
                                           带请求体时 JSON 里的引号容易被终端吃掉，推荐写进文件：zxt api POST /notes @body.json
                                           （也可用 - 表示从标准输入读）
  watch [--interval 秒] [--count N] [--no-clear]
                                           实时看板：每 N 秒（默认 15）刷新「今天总览 + 未完成任务」，Ctrl+C 退出；
                                           --count N 刷 N 次就退出（脚本 / 测试用），--no-clear 不切清屏
  export [--json] [--out 文件] [--from 日期] [--to 日期]
                                           导出数据快照：任务（含已完成）/ 事项（含已完成）/ 日程 / 习惯 / 倒数日 / 本月收支 / 最近 30 天统计；
                                           --json 输出一份 JSON（配 --out 写 UTF-8 无 BOM 文件，绕开 PowerShell 重定向的编码坑）；
                                           日程默认导出今天前 30 天到后 60 天，可用 --from / --to 改
  completion                               看 PowerShell 补全怎么装、怎么开

写：
  add <标题> [--due 日期] [--at HH:MM] [--est 分钟] [--priority 高|中|低] [--course 课程]
      [--repeat daily|weekdays|weekly|biweekly|monthly] [--until 日期] [--after 依赖任务id] [--prefer 偏好]
      [--desc 备注] [--steps "第一步;第二步"] [--links "https://…;https://…"]
                                           新建任务（打印新任务 id；--steps / --links 用分号隔开）
  edit <任务id> [--title 标题] [--due 日期] [--at HH:MM] [--est 分钟] [--priority 高|中|低] [--course 课程]
      [--status todo|doing|done] [--repeat …] [--until 日期] [--desc 备注] [--steps "…;…"] [--links "…;…"]
                                           改任务（只改传进来的字段；--steps 是整组替换）
  done <任务id> [更多id…]                   完成任务（重复任务会自动生成下一条；给多个 id 走批量）
  rm <任务id> [更多id…]                     删除任务（进回收站，可在知行台里恢复；给多个 id 走批量）
  event <标题> [--date 日期] [--start HH:MM] [--end HH:MM] [--place 地点] [--type 类型] [--note 备注]
                                           新建日程
  ev ls|add|edit|rm …                       日程全套：ev ls [--from] [--to]；ev add 标题 …；
                                           ev edit <id> [--title] [--date] [--start] [--end] [--place] [--type] [--note]；
                                           ev rm <id>
  note <标题> [--content 内容] [--due 日期] [--priority 高|中|低]
                                           新建事项
  habit [ls]                                列习惯
  habit add <名称> [--icon 图标] [--target 1-7] [--remind HH:MM]      新建习惯
  habit edit <id> [--name 名称] [--icon 图标] [--target 1-7] [--remind HH:MM]   改习惯
  habit rm <id>                             删除习惯（打卡记录一起进回收站）
  check <习惯id> [--date 日期]              给习惯打卡（默认今天）
  uncheck <习惯id> [--date 日期]            取消打卡
  cd [ls]                                   列倒数日
  cd add <名称> [--date 日期] [--icon 图标] [--note 备注] [--yearly] [--lunar]   新建倒数日
  cd edit <id> [--title 名称] [--date 日期] [--icon 图标] [--note 备注] [--yearly 0|1] [--lunar 0|1]   改倒数日
  cd rm <id>                                删除倒数日
  pay <金额> [--cat 分类] [--note 备注] [--date 日期]     记一笔支出
  earn <金额> [--cat 分类] [--note 备注] [--date 日期]    记一笔收入
  import <文件> [--dry-run] [--force] [--source json|csv]
                                           批量建任务：吃 export --json 导出的文件，或 CSV（表头：标题,截止,时间,预估,优先级,课程,描述,步骤,链接,重复）；
                                           同名任务默认跳过（--force 强制建），--dry-run 只预演不写入

  help                                     这份帮助

日期写 2026-12-31 这种；任务 / 习惯 / 事项 / 日程 / 倒数日的 id 在 today、ls、habits、events、countdowns 的输出里方括号内。
优先级写 高 / 中 / 低 或 0 / 1 / 2（0 最高）。
'@
}

function Get-ZxtCfg {
  $url = $env:ZXT_URL
  if (-not $url) {
    $file = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Zhixingtai\mcp-url.txt'
    if (-not (Test-Path -LiteralPath $file)) {
      throw "找不到本地服务地址（$file）—— 先打开知行台桌面版，它启动时会生成"
    }
    $url = (Get-Content -LiteralPath $file -Raw -Encoding UTF8).Trim()
  }
  if (-not $url) { throw '知行台本地服务地址是空的，重启知行台会重新生成' }
  $m = [regex]::Match($url, '[?&]t=([^&#\s]+)')
  if (-not $m.Success) { throw '地址里没有令牌（?t=...），以「设置 → AI 工具接入」显示的本地服务地址为准' }
  $u = [Uri]$url
  return @{ base = ($u.GetLeftPart([UriPartial]::Authority) + '/api'); token = $m.Groups[1].Value; host = $u.Authority }
}

function Invoke-Zxt([string]$Method, [string]$Path, $Body, [switch]$Raw) {
  $cfg = Get-ZxtCfg
  if (-not $Path) { $Path = '/' }
  if ($Path[0] -ne '/') { $Path = '/' + $Path }
  $p = @{
    Uri         = $cfg.base + $Path
    Method      = $Method
    Headers     = @{ Authorization = ('Bearer ' + $cfg.token) }
    UseBasicParsing = $true
    TimeoutSec  = 20
  }
  if ($null -ne $Body) {
    $text = $Body
    if (-not ($Body -is [string])) { $text = ($Body | ConvertTo-Json -Compress -Depth 8) }
    if ([string]$text -and ([string]$text).Trim().Length -gt 0) {
      $p['ContentType'] = 'application/json; charset=utf-8'
      $p['Body'] = [System.Text.Encoding]::UTF8.GetBytes([string]$text)
    }
  }
  for ($attempt = 0; $attempt -lt 4; $attempt++) {
  try {
    $resp = Invoke-WebRequest @p
    $respText = $resp.Content
    if ($respText -is [byte[]]) { $respText = [System.Text.Encoding]::UTF8.GetString($respText) }
    $respText = [string]$respText
    if ($Raw) { return $respText }
    if (-not $respText) { return $null }
    return ($respText | ConvertFrom-Json)
  }
  catch {
    $msg = ''
    try { if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $msg = [string]$_.ErrorDetails.Message } } catch { }
    if (-not $msg) {
      try {
        $rs = $_.Exception.Response.GetResponseStream()
        if ($rs) {
          $sr = New-Object System.IO.StreamReader($rs, [System.Text.Encoding]::UTF8)
          $msg = $sr.ReadToEnd()
          $sr.Close()
        }
      } catch { }
    }
    if ($msg) {
      try {
        $o = $msg | ConvertFrom-Json
        if ($o -and $o.error) { $msg = [string]$o.error }
      } catch { }
    }
    else { $msg = $_.Exception.Message }
    # v5.89：写接口限流 429 时等一会儿重试（最多重试 3 次，累计约 1.4 秒）
    $is429 = $false
    try { if ($_.Exception -and $_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 429) { $is429 = $true } } catch { }
    if (-not $is429) { try { if ([string]$_.ErrorDetails.Message -match '太频繁') { $is429 = $true } } catch { } }
    if ($is429 -and $attempt -lt 3) { Start-Sleep -Milliseconds (300 + 400 * $attempt); continue }
    if ($msg -match 'Unable to connect|actively refused|Connection refused|无法连接到远程服务器|No connection could be made') {
      $msg = "连不上知行台（$($cfg.host)）—— 桌面版开着吗？（地址取自 mcp-url.txt，重启知行台会刷新）"
    }
    elseif ($msg -match 'The remote server returned an error: \(503\)|\(503\)') {
      $msg = '知行台窗口还没打开好，等主界面出来再试（503）'
    }
    throw $msg
  }
  }
}

function Parse-Argv($tokens) {
  $i = 0
  while ($i -lt $tokens.Count) {
    $tk = [string]$tokens[$i]
    if ($tk -match '^--?([A-Za-z][A-Za-z0-9_-]*)(?:=(.*))?$') {
      $name = ($Matches[1].ToLowerInvariant()) -replace '-', '_'
      $val = $Matches[2]
      if ($null -ne $val -and "$val" -ne '') { $script:opt[$name] = [string]$val; $i += 1 }
      elseif ($i + 1 -lt $tokens.Count -and -not ([string]$tokens[$i + 1] -match '^--?[A-Za-z]')) { $script:opt[$name] = [string]$tokens[$i + 1]; $i += 2 }
      else { $script:opt[$name] = '1'; $i += 1 }
    }
    else {
      $script:pos += $tk
      $i += 1
    }
  }
}

function Opt([string]$name, [string]$def) {
  if ($script:opt.ContainsKey($name) -and [string]$script:opt[$name] -ne '') { return [string]$script:opt[$name] }
  return $def
}
function Has-Opt([string]$name) { return $script:opt.ContainsKey($name) }
function Arg([int]$i) {
  if ($script:pos.Count -gt $i) { return [string]$script:pos[$i] }
  return ''
}
function Q([string]$s) { return [Uri]::EscapeDataString([string]$s) }
function Money([double]$v) { return $v.ToString('0.##') }
function Pri([int]$p) {
  if ($p -eq 0) { return '高' }
  if ($p -eq 2) { return '低' }
  return '中'
}
function Parse-Pri([string]$v) {
  $s = ([string]$v).Trim().ToLowerInvariant()
  if ($s -eq '0' -or $s -eq '高' -or $s -eq 'high' -or $s -eq 'h') { return 0 }
  if ($s -eq '2' -or $s -eq '低' -or $s -eq 'low' -or $s -eq 'l') { return 2 }
  if ($s -eq '1' -or $s -eq '中' -or $s -eq 'mid' -or $s -eq 'medium' -or $s -eq 'm') { return 1 }
  throw ('优先级要写 高 / 中 / 低 或 0 / 1 / 2：' + $v)
}
function DayText($d) {
  if ($null -eq $d) { return '—' }
  $n = [int]$d
  if ($n -gt 0) { return ('还有 ' + $n + ' 天') }
  if ($n -eq 0) { return '就是今天' }
  return ('已过 ' + [math]::Abs($n) + ' 天')
}
function Rest-Ids {
  $ids = @()
  for ($i = 0; $i -lt $script:pos.Count; $i++) { $s = [string]$script:pos[$i]; if ($s) { $ids += $s } }
  return ,$ids
}

function Write-TaskLine($t) {
  $due = '无截止'
  if ($t.due) { $due = '截止 ' + $t.due }
  $at = ''
  if ($t.dueTime) { $at = ' ' + $t.dueTime }
  $st = ''
  if ($t.status -eq 'doing') { $st = '  [进行中]' }
  Write-Output ("  [{0}] {1}{2}  |  {3}  |  {4}{5}  |  {6} 分" -f $t.id, $t.title, $st, $t.course, $due, $at, $t.est)
}

# ---------------- 只读命令 ----------------

function Cmd-Today {
  $r = Invoke-Zxt 'GET' '/today'
  Write-Output ("今天 " + $r.date + "（" + $r.weekday + "）")
  $evs = @($r.events); $tasks = @($r.tasks); $notes = @($r.notes); $habits = @($r.habits)

  Write-Output ''
  Write-Output ("日程 " + $evs.Count + " 条")
  foreach ($e in $evs) {
    $pl = ''
    if ($e.place) { $pl = '  @' + $e.place }
    Write-Output ("  {0}-{1}  {2}{3}" -f $e.start, $e.end, $e.title, $pl)
  }
  if ($evs.Count -eq 0) { Write-Output '  （今天没有日程）' }

  Write-Output ''
  Write-Output ("未完成任务 " + $tasks.Count + " 条")
  foreach ($t in $tasks) { Write-TaskLine $t }
  if ($tasks.Count -eq 0) { Write-Output '  （都做完了）' }

  Write-Output ''
  Write-Output ("事项 " + $notes.Count + " 条")
  foreach ($n in $notes) {
    $due = ''
    if ($n.due) { $due = '  截止 ' + $n.due }
    Write-Output ("  [{0}] {1}{2}" -f $n.id, $n.title, $due)
  }
  if ($notes.Count -eq 0) { Write-Output '  （没有待办事项）' }

  Write-Output ''
  $checked = 0
  foreach ($h in $habits) { if ($h.checked) { $checked++ } }
  Write-Output ("习惯 " + $habits.Count + " 个（已打卡 " + $checked + "）")
  foreach ($h in $habits) {
    $mark = '未打卡'
    if ($h.checked) { $mark = '已打卡' }
    Write-Output ("  [{0}] {1}  {2}  |  连续 {3} 天" -f $h.id, $h.name, $mark, $h.streak)
  }
  if ($habits.Count -eq 0) { Write-Output '  （还没设习惯）' }

  Write-Output ''
  Write-Output ("今日收支：支出 " + (Money ([double]$r.money.out)) + " 元，收入 " + (Money ([double]$r.money.in)) + " 元（" + $r.money.count + " 笔）")
}

function Cmd-Week {
  $r = Invoke-Zxt 'GET' '/week'
  Write-Output ("未来 7 天 " + $r.from + " ~ " + $r.to + "  |  未完成任务 " + $r.openTasks + " 条  |  日程总时长 " + $r.totalMinutes + " 分钟")
  foreach ($d in @($r.days)) {
    $evs = @($d.events); $due = @($d.dueTasks)
    Write-Output ''
    Write-Output ("■ " + $d.weekday + "（" + $d.date + "）")
    foreach ($e in $evs) {
      $pl = ''
      if ($e.place) { $pl = '  @' + $e.place }
      Write-Output ("  {0}-{1}  {2}{3}" -f $e.start, $e.end, $e.title, $pl)
    }
    foreach ($t in $due) {
      Write-Output ("  到期任务 [" + $t.id + "] " + $t.title + "（" + $t.est + " 分）")
    }
    if ($evs.Count -eq 0 -and $due.Count -eq 0) { Write-Output '  （空）' }
  }
}

function Cmd-Ls {
  $status = (Opt 'status' 'open').ToLowerInvariant()
  $queryStatus = $status
  $isOpen = $false
  if ($status -eq 'open' -or $status -eq 'undone' -or $status -eq '未完成') { $queryStatus = 'all'; $isOpen = $true }
  $course = Opt 'course' ''
  $db = Opt 'due_before' ''
  $da = Opt 'due_after' ''
  $limitText = Opt 'limit' ''
  $priText = Opt 'priority' ''
  $dw = Opt 'due_within' ''
  $qText = Opt 'q' ''
  if (-not $qText) { $qText = Opt 'keyword' '' }
  $sortBy = (Opt 'sort' '').ToLowerInvariant()
  $hasClientFilter = $false
  if ($priText -or $da -or $dw -or $qText -or $sortBy -or (Has-Opt 'overdue') -or (Has-Opt 'no_due')) { $hasClientFilter = $true }

  $query = '?status=' + (Q $queryStatus)
  if ($course) { $query += '&course=' + (Q $course) }
  if ($db) { $query += '&due_before=' + (Q $db) }
  if ($limitText) { $query += '&limit=' + (Q $limitText) }
  elseif ($hasClientFilter) { $query += '&limit=200' }
  $r = Invoke-Zxt 'GET' ('/tasks' + $query)
  $rows = @($r.tasks)
  if ($isOpen) { $rows = @($rows | Where-Object { $_.status -ne 'done' }) }

  $notes = @()
  if ($priText) {
    $want = Parse-Pri $priText
    $rows = @($rows | Where-Object { [int]$_.priority -eq $want })
    $notes += ('优先级 ' + (Pri $want))
  }
  if ($da) { $rows = @($rows | Where-Object { $_.due -and [string]$_.due -ge $da }); $notes += ('截止不早于 ' + $da) }
  if ($dw) {
    $n = 0
    if (-not [int]::TryParse([string]$dw, [ref]$n)) { throw ('--due-within 要写天数：' + $dw) }
    $today0 = Get-Date -Format 'yyyy-MM-dd'
    $until0 = (Get-Date).Date.AddDays($n).ToString('yyyy-MM-dd')
    $rows = @($rows | Where-Object { $_.due -and [string]$_.due -ge $today0 -and [string]$_.due -le $until0 })
    $notes += ($n.ToString() + ' 天内到期')
  }
  if (Has-Opt 'overdue') {
    $today1 = Get-Date -Format 'yyyy-MM-dd'
    $rows = @($rows | Where-Object { $_.due -and [string]$_.due -lt $today1 })
    $notes += '已逾期'
  }
  if (Has-Opt 'no_due') { $rows = @($rows | Where-Object { -not $_.due }); $notes += '没设截止' }
  if ($qText) {
    $needle = $qText.ToLowerInvariant()
    $rows = @($rows | Where-Object { (([string]$_.title + ' ' + [string]$_.course).ToLowerInvariant()).IndexOf($needle) -ge 0 })
    $notes += ('含「' + $qText + '」')
  }
  if ($sortBy -eq 'priority') { $rows = @($rows | Sort-Object -Property @{ Expression = { [int]$_.priority } }, @{ Expression = { [string]$_.due } }) }
  elseif ($sortBy -eq 'est') { $rows = @($rows | Sort-Object -Property @{ Expression = { [int]$_.est } }) }
  elseif ($sortBy -eq 'title') { $rows = @($rows | Sort-Object -Property @{ Expression = { [string]$_.title } }) }
  elseif ($sortBy -and $sortBy -ne 'due') { throw ('--sort 只能是 due / priority / est / title：' + $sortBy) }

  $head = 'status=' + $status
  if ($notes.Count -gt 0) { $head += '，' + ($notes -join '，') }
  if ($sortBy) { $head += '，按 ' + $sortBy + ' 排' }
  Write-Output ("任务 " + $rows.Count + " 条（" + $head + "）")
  foreach ($t in $rows) { Write-TaskLine $t }
  if ($rows.Count -eq 0) { Write-Output '  （没有符合条件的任务）' }
}

function Cmd-Search {
  $kw = Arg 0
  if (-not $kw) { throw '缺关键词：zxt search 实验报告 [--scope task]' }
  $q = '?q=' + (Q $kw)
  $scope = Opt 'scope' ''
  if ($scope) { $q += '&scope=' + (Q $scope) }
  $limit = Opt 'limit' ''
  if ($limit) { $q += '&limit=' + (Q $limit) }
  $r = Invoke-Zxt 'GET' ('/search' + $q)
  Write-Output ("搜索「" + $r.query + "」找到 " + $r.total + " 条（任务 " + $r.counts.task + " / 事项 " + $r.counts.note + " / 日程 " + $r.counts.event + "）")
  foreach ($x in @($r.results)) {
    $dt = ''
    if ($x.date) { $dt = '  ' + $x.date }
    Write-Output ("  [" + $x.type + "] [" + $x.id + "] " + $x.title + $dt)
    if ($x.snippet) { Write-Output ("      " + $x.snippet) }
  }
  if (@($r.results).Count -eq 0) { Write-Output '  （没搜到）' }
}

function Cmd-Events {
  $q = ''
  $from = Opt 'from' ''
  $to = Opt 'to' ''
  if ($from) { $q += '&from=' + (Q $from) }
  if ($to) { $q += '&to=' + (Q $to) }
  if ($q) { $q = '?' + $q.Substring(1) }
  $r = Invoke-Zxt 'GET' ('/events' + $q)
  $rows = @($r.events)
  Write-Output ("日程 " + $r.total + " 条（" + $r.from + " ~ " + $r.to + "）")
  foreach ($e in $rows) {
    $pl = ''
    if ($e.place) { $pl = '  @' + $e.place }
    $sj = ''
    if ($e.series) { $sj = '  [重复]' }
    Write-Output ("  [{0}] {1}  {2}-{3}  {4}{5}{6}" -f $e.id, $e.date, $e.start, $e.end, $e.title, $pl, $sj)
  }
  if ($rows.Count -eq 0) { Write-Output '  （这段时间没有日程）' }
}

function Cmd-Notes {
  $q = '?limit=' + (Q (Opt 'limit' '50'))
  if ((Has-Opt 'all') -or (Has-Opt 'include_done')) { $q += '&include_done=true' }
  $r = Invoke-Zxt 'GET' ('/notes' + $q)
  $rows = @($r.notes)
  Write-Output ("事项 " + $r.total + " 条（显示 " + $rows.Count + " 条）")
  foreach ($n in $rows) {
    $box = '[ ]'
    if ($n.done) { $box = '[x]' }
    $due = ''
    if ($n.due) { $due = '  截止 ' + $n.due }
    $tags = ''
    if (@($n.tags).Count -gt 0) { $tags = '  #' + (@($n.tags) -join ' #') }
    Write-Output ("  {0} [{1}] {2}{3}{4}" -f $box, $n.id, $n.title, $due, $tags)
  }
  if ($rows.Count -eq 0) { Write-Output '  （没有事项）' }
}

function Cmd-Habits {
  $r = Invoke-Zxt 'GET' '/habits'
  $rows = @($r.habits)
  Write-Output ("习惯 " + $rows.Count + " 个（" + $r.date + "）")
  foreach ($h in $rows) {
    $mark = '未打卡'
    if ($h.checked) { $mark = '已打卡' }
    Write-Output ("  [{0}] {1}  {2}  |  连续 {3} 天  |  目标 {4} 天/周" -f $h.id, $h.name, $mark, $h.streak, $h.target)
  }
  if ($rows.Count -eq 0) { Write-Output '  （还没设习惯）' }
}

function Cmd-Money {
  $month = Arg 0
  if (-not $month) { $month = Opt 'month' '' }
  $q = ''
  if ($month) { $q = '?month=' + (Q $month) }
  $r = Invoke-Zxt 'GET' ('/money' + $q)
  Write-Output ($r.month + " 收支")
  Write-Output ("  支出 " + (Money ([double]$r.out)) + " 元  |  收入 " + (Money ([double]$r.in)) + " 元  |  净额 " + (Money ([double]$r.net)) + " 元  |  共 " + $r.count + " 笔")
  if ([double]$r.budget -gt 0) {
    $pct = [math]::Round([double]$r.out / [double]$r.budget * 100, 1)
    $left = [double]$r.budget - [double]$r.out
    Write-Output ("  预算 " + (Money ([double]$r.budget)) + " 元，已用 " + $pct + "%，还剩 " + (Money $left) + " 元")
  }
  $cats = @($r.cats)
  if ($cats.Count -gt 0) {
    $parts = @()
    foreach ($c in $cats) { $parts += ($c.cat + ' ' + (Money ([double]$c.sum))) }
    Write-Output ("  分类：" + ($parts -join '  |  '))
  }
  if (Has-Opt 'detail') {
    Write-Output '  明细：'
    foreach ($m in @($r.items)) {
      $tp = '支出'
      if ($m.type -eq 'in') { $tp = '收入' }
      $note = ''
      if ($m.note) { $note = '  ' + $m.note }
      Write-Output ("    {0}  {1}  {2} 元  {3}{4}" -f $m.date, $tp, (Money ([double]$m.amount)), $m.category, $note)
    }
    if (@($r.items).Count -eq 0) { Write-Output '    （这个月还没记账）' }
  }
}

function Cmd-Countdowns {
  $r = Invoke-Zxt 'GET' '/countdowns'
  $rows = @($r.countdowns)
  Write-Output ("倒数日 " + $r.total + " 个（" + $r.date + "）")
  foreach ($c in $rows) {
    $d = '—'
    if ($null -ne $c.days) { $d = [string]$c.days + ' 天' }
    $yr = ''
    if ($c.yearly) { $yr = '  [每年]' }
    Write-Output ("  [{0}] {1} {2}  {3}  还有 {4}{5}" -f $c.id, $c.icon, $c.title, $c.nextDate, $d, $yr)
  }
  if ($rows.Count -eq 0) { Write-Output '  （还没设倒数日）' }
}

function Cmd-Plan {
  $q = ''
  $hz = Opt 'horizon' ''
  if ($hz) { $q += '&horizon=' + (Q $hz) }
  $mx = Opt 'max' ''
  if ($mx) { $q += '&max_minutes=' + (Q $mx) }
  if ($q) { $q = '?' + $q.Substring(1) }
  $r = Invoke-Zxt 'GET' ('/plan' + $q)
  Write-Output ("排期建议（" + $r.from + " 起 " + $r.horizon + " 天，共 " + $r.totalMin + " 分钟）")
  foreach ($it in @($r.items)) {
    $c = ''
    if ($it.course) { $c = '  |  ' + $it.course }
    Write-Output ("  {0}  {1}-{2}  {3}  {4} 分{5}" -f $it.date, $it.start, $it.end, $it.title, $it.minutes, $c)
  }
  if (@($r.items).Count -eq 0) { Write-Output '  （没有要排的）' }
  $un = @($r.unscheduled)
  if ($un.Count -gt 0) {
    Write-Output ''
    Write-Output ("没排上 " + $un.Count + " 条：")
    foreach ($u in $un) { Write-Output ("  [{0}] {1}  {2} 分" -f $u.id, $u.title, $u.minutes) }
  }
  $cf = @($r.conflicts)
  if ($cf.Count -gt 0) {
    Write-Output ''
    Write-Output ("冲突 " + $cf.Count + " 处：")
    foreach ($x in $cf) { Write-Output ("  " + $x.date + "  " + $x.title + " 与 " + $x.with) }
  }
}

function Cmd-Stats {
  $days = Opt 'days' ''
  $q = ''
  if ($days) { $q = '?days=' + (Q $days) }
  $r = Invoke-Zxt 'GET' ('/stats' + $q)
  $t = $r.tasks
  $rate = '—'
  if ($null -ne $t.completionRate) { $rate = [string]$t.completionRate + '%' }
  Write-Output ("最近 " + $r.days + " 天（" + $r.from + " ~ " + $r.to + "）")
  Write-Output ("任务：共 " + $t.total + " 条，未完成 " + $t.open + " 条，本期完成 " + $t.doneInRange + " 条，逾期 " + $t.overdue + " 条，今天到期 " + $t.todayDue + " 条，按期完成率 " + $rate + "，专注 " + $t.focusMinutes + " 分钟")
  foreach ($c in @($r.byCourse)) {
    Write-Output ("  课程 " + $c.course + "：" + $c.count + " 条（未完成 " + $c.open + "，预计 " + $c.estMinutes + " 分）")
  }
  $h = $r.habits
  Write-Output ("习惯：" + $h.total + " 个，今天已打卡 " + $h.checkedToday + " 个，最长连续 " + $h.bestStreak + " 天")
  $m = $r.money
  Write-Output ("本月收支（" + $m.month + "）：支出 " + (Money ([double]$m.out)) + " 元，收入 " + (Money ([double]$m.in)) + " 元，" + $m.count + " 笔")
}

function Cmd-Api {
  $first = Arg 0
  $method = 'GET'
  $path = ''
  $body = $null
  if (-not $first) {
    $idx = Invoke-Zxt 'GET' '/'
    $ro = '关'
    if ($idx.readOnly) { $ro = '开' }
    $cfg = Get-ZxtCfg
    Write-Output ("知行台本地 REST API " + $idx.version + "（只读模式：" + $ro + "）")
    Write-Output ("地址：http://" + $cfg.host + "/api （地址后加 ?t=<令牌>，或请求头 Authorization: Bearer <令牌>）")
    $eps = @($idx.endpoints)
    Write-Output ("共 " + $eps.Count + " 个接口：")
    foreach ($e in $eps) { Write-Output ("  {0,-6}  {1,-26}  {2,-18}  {3}" -f $e.method, $e.path, $e.tool, $e.desc) }
    return
  }
  if ($first -match '^(?i)(get|post|put|patch|delete)$') {
    $method = $first.ToUpperInvariant()
    $path = Arg 1
    $body = Arg 2
  }
  else {
    $path = $first
    $body = Arg 1
  }
  if (-not $path) { throw '缺路径：zxt api GET /today' }
  $path = $path -replace '^https?://[^/]+', ''
  $path = $path -replace '^/api(?=/|$)', ''
  if (-not $path) { $path = '/' }
  if ($body -eq '-') {
    $body = [Console]::In.ReadToEnd()
  }
  elseif ($body -and $body.StartsWith('@')) {
    $bf = $body.Substring(1).Trim('"')
    if (-not (Test-Path -LiteralPath $bf)) { throw ('找不到请求体 JSON 文件：' + $bf) }
    $body = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $bf).Path, [System.Text.Encoding]::UTF8)
  }
  if (-not $body) { $body = $null }
  $raw = Invoke-Zxt $method $path $body -Raw
  Write-Output $raw
}

# ---------------- 写命令 ----------------

function Cmd-Add {
  $title = Arg 0
  if (-not $title) { throw '缺标题：zxt add 写实验报告 --due 2026-12-31 --est 90' }
  $body = @{ title = $title }
  if (Has-Opt 'due') { $body['due'] = Opt 'due' '' }
  if (Has-Opt 'at') { $body['dueTime'] = Opt 'at' '' }
  if (Has-Opt 'est') { $body['est'] = [int](Opt 'est' '30') }
  if (Has-Opt 'priority') { $body['priority'] = Parse-Pri (Opt 'priority' '1') }
  if (Has-Opt 'course') { $body['course'] = Opt 'course' '' }
  if (Has-Opt 'repeat') { $body['repeat'] = Opt 'repeat' '' }
  if (Has-Opt 'until') { $body['repeatUntil'] = Opt 'until' '' }
  if (Has-Opt 'after') { $body['after'] = Opt 'after' '' }
  if (Has-Opt 'prefer') { $body['prefer'] = Opt 'prefer' '' }
  if (Has-Opt 'desc') { $body['desc'] = Opt 'desc' '' }
  if (Has-Opt 'steps') {
    $steps = @()
    foreach ($s in ((Opt 'steps' '') -split '[;；\r\n]+')) { $t = $s.Trim(); if ($t) { $steps += @{ title = $t } } }
    $body['steps'] = $steps
  }
  if (Has-Opt 'links') {
    $links = @()
    foreach ($s in ((Opt 'links' '') -split '[;；\r\n]+')) { $t = $s.Trim(); if ($t) { $links += $t } }
    $body['links'] = $links
  }
  $r = Invoke-Zxt 'POST' '/tasks' $body
  $due = '无截止'
  if ($r.due) { $due = '截止 ' + $r.due }
  Write-Output ("已新建任务 [" + $r.id + "] " + $r.title + "  |  " + $r.course + "  |  " + $due + "  |  " + $r.est + " 分  |  优先级 " + (Pri ([int]$r.priority)))
}

function Cmd-Edit {
  $id = Arg 0
  if (-not $id) { throw '缺任务 id：zxt edit tk_xxx --due 2027-01-02 --est 45' }
  $body = @{}
  if (Has-Opt 'title') { $body['title'] = Opt 'title' '' }
  if (Has-Opt 'due') { $body['due'] = Opt 'due' '' }
  if (Has-Opt 'at') { $body['dueTime'] = Opt 'at' '' }
  if (Has-Opt 'est') { $body['est'] = [int](Opt 'est' '30') }
  if (Has-Opt 'priority') { $body['priority'] = Parse-Pri (Opt 'priority' '1') }
  if (Has-Opt 'course') { $body['course'] = Opt 'course' '' }
  if (Has-Opt 'status') { $body['status'] = Opt 'status' '' }
  if (Has-Opt 'repeat') { $body['repeat'] = Opt 'repeat' '' }
  if (Has-Opt 'until') { $body['repeatUntil'] = Opt 'until' '' }
  if (Has-Opt 'after') { $body['after'] = Opt 'after' '' }
  if (Has-Opt 'prefer') { $body['prefer'] = Opt 'prefer' '' }
  if (Has-Opt 'desc') { $body['desc'] = Opt 'desc' '' }
  if (Has-Opt 'steps') {
    $steps = @()
    foreach ($s in ((Opt 'steps' '') -split '[;；\r\n]+')) { $t = $s.Trim(); if ($t) { $steps += @{ title = $t } } }
    $body['steps'] = $steps
  }
  if (Has-Opt 'links') {
    $links = @()
    foreach ($s in ((Opt 'links' '') -split '[;；\r\n]+')) { $t = $s.Trim(); if ($t) { $links += $t } }
    $body['links'] = $links
  }
  if ($body.Count -eq 0) { throw '没有要改的字段：zxt edit tk_xxx --due 2027-01-02 [--est 45] [--priority 高] [--course 课程] [--status todo|doing|done] [--desc 备注] [--steps "第一步;第二步"] [--links "https://…"]' }
  $r = Invoke-Zxt 'PATCH' ('/tasks/' + (Q $id)) $body
  $due = '无截止'
  if ($r.due) { $due = '截止 ' + $r.due }
  Write-Output ("已修改任务 [" + $r.id + "] " + $r.title + "  |  " + $r.course + "  |  " + $due + "  |  " + $r.est + " 分  |  优先级 " + (Pri ([int]$r.priority)) + "  |  " + $r.status)
  $st = @($r.steps | ForEach-Object { $_.title })
  if ($st.Count -gt 0) { Write-Output ("  步骤 " + $st.Count + " 步：" + ($st -join ' / ')) }
  $lk = @($r.links)
  if ($lk.Count -gt 0) { Write-Output ("  相关链接 " + $lk.Count + " 条：" + ($lk -join '  ')) }
}

function Cmd-Done {
  $ids = Rest-Ids
  if ($ids.Count -eq 0) { throw '缺任务 id：zxt done tk_xxx（可一次给多个：zxt done tk_1 tk_2）' }
  if ($ids.Count -eq 1) {
    $r = Invoke-Zxt 'POST' ('/tasks/' + (Q $ids[0]) + '/complete') $null
    Write-Output ("已完成 [" + $r.id + "] " + $r.title)
    if ($r.next) { Write-Output ("重复任务已生成下一条 [" + $r.next.id + "] " + $r.next.title + "，截止 " + $r.next.due) }
    if ($r.repeatStopped) { Write-Output $r.repeatStopped }
    return
  }
  $r = Invoke-Zxt 'POST' '/batch' @{ resource = 'tasks'; op = 'complete'; ids = $ids }
  foreach ($it in @($r.items)) {
    Write-Output ("已完成 [" + $it.id + "] " + $it.title)
    if ($it.next) { Write-Output ("  重复任务已生成下一条 [" + $it.next.id + "] " + $it.next.title + "，截止 " + $it.next.due) }
    if ($it.repeatStopped) { Write-Output ("  " + $it.repeatStopped) }
  }
  foreach ($f in @($r.failed)) { Write-Output ("  [没成] " + $f.id + "：" + $f.error) }
  Write-Output ("批量完成：" + $r.succeeded + " / " + $r.total + " 条成功")
  if (@($r.failed).Count -gt 0) { exit 1 }
}

function Cmd-Rm {
  $ids = Rest-Ids
  if ($ids.Count -eq 0) { throw '缺任务 id：zxt rm tk_xxx（可一次给多个：zxt rm tk_1 tk_2）' }
  if ($ids.Count -eq 1) {
    $r = Invoke-Zxt 'DELETE' ('/tasks/' + (Q $ids[0])) $null
    Write-Output ("已删除任务 [" + $r.id + "] " + $r.title + "（进回收站，可在知行台里恢复）")
    return
  }
  $r = Invoke-Zxt 'POST' '/batch' @{ resource = 'tasks'; op = 'delete'; ids = $ids }
  foreach ($it in @($r.items)) { Write-Output ("已删除任务 [" + $it.id + "] " + $it.title) }
  foreach ($f in @($r.failed)) { Write-Output ("  [没成] " + $f.id + "：" + $f.error) }
  Write-Output ("批量删除：" + $r.succeeded + " / " + $r.total + " 条成功")
  if (@($r.failed).Count -gt 0) { exit 1 }
}

function Cmd-EventAdd([int]$titleIndex) {
  $title = Arg $titleIndex
  if (-not $title) { throw '缺标题：zxt event 组会 --date 2026-12-30 --start 14:00 --end 16:00' }
  $body = @{ title = $title }
  if (Has-Opt 'date') { $body['date'] = Opt 'date' '' }
  if (Has-Opt 'start') { $body['start'] = Opt 'start' '' }
  if (Has-Opt 'end') { $body['end'] = Opt 'end' '' }
  if (Has-Opt 'place') { $body['place'] = Opt 'place' '' }
  if (Has-Opt 'type') { $body['type'] = Opt 'type' '' }
  if (Has-Opt 'note') { $body['note'] = Opt 'note' '' }
  $r = Invoke-Zxt 'POST' '/events' $body
  $pl = ''
  if ($r.place) { $pl = '  @' + $r.place }
  Write-Output ("已新建日程 [" + $r.id + "] " + $r.date + " " + $r.start + "-" + $r.end + " " + $r.title + $pl)
}
function Cmd-Event { Cmd-EventAdd 0 }

function Cmd-Ev {
  $sub = (Arg 0).ToLowerInvariant()
  if (-not $sub -or $sub -eq 'ls' -or $sub -eq 'list') { Cmd-Events; return }
  if ($sub -eq 'add' -or $sub -eq 'new') { Cmd-EventAdd 1; return }
  if ($sub -eq 'edit' -or $sub -eq 'set') {
    $id = Arg 1
    if (-not $id) { throw '缺日程 id：zxt ev edit ev_xxx --start 15:00' }
    $body = @{}
    if (Has-Opt 'title') { $body['title'] = Opt 'title' '' }
    if (Has-Opt 'date') { $body['date'] = Opt 'date' '' }
    if (Has-Opt 'start') { $body['start'] = Opt 'start' '' }
    if (Has-Opt 'end') { $body['end'] = Opt 'end' '' }
    if (Has-Opt 'place') { $body['place'] = Opt 'place' '' }
    if (Has-Opt 'type') { $body['type'] = Opt 'type' '' }
    if (Has-Opt 'note') { $body['note'] = Opt 'note' '' }
    if ($body.Count -eq 0) { throw '没有要改的字段：zxt ev edit ev_xxx --start 15:00 [--end 16:00] [--title 标题] [--date 日期] [--place 地点] [--type 类型] [--note 备注]' }
    $r = Invoke-Zxt 'PATCH' ('/events/' + (Q $id)) $body
    $pl = ''
    if ($r.place) { $pl = '  @' + $r.place }
    Write-Output ("已修改日程 [" + $r.id + "] " + $r.date + " " + $r.start + "-" + $r.end + " " + $r.title + $pl)
    return
  }
  if ($sub -eq 'rm' -or $sub -eq 'del' -or $sub -eq 'delete') {
    $id = Arg 1
    if (-not $id) { throw '缺日程 id：zxt ev rm ev_xxx' }
    $r = Invoke-Zxt 'DELETE' ('/events/' + (Q $id)) $null
    Write-Output ("已删除日程 [" + $r.id + "] " + $r.title + "（进回收站，可在知行台里恢复）")
    return
  }
  throw ('ev 的子命令只有 ls / add / edit / rm：' + $sub)
}

function Cmd-Note {
  $title = Arg 0
  if (-not $title) { throw '缺标题：zxt note 借书 --due 2027-01-03 --content 图书馆三楼' }
  $body = @{ title = $title }
  if (Has-Opt 'content') { $body['content'] = Opt 'content' '' }
  if (Has-Opt 'due') { $body['due'] = Opt 'due' '' }
  if (Has-Opt 'priority') { $body['priority'] = Parse-Pri (Opt 'priority' '1') }
  $r = Invoke-Zxt 'POST' '/notes' $body
  $due = ''
  if ($r.due) { $due = '，截止 ' + $r.due }
  Write-Output ("已新建事项 [" + $r.id + "] " + $r.title + $due)
}

function Cmd-Check([bool]$undo) {
  $id = Arg 0
  if (-not $id) {
    if ($undo) { throw '缺习惯 id：zxt uncheck hb_xxx' }
    throw '缺习惯 id：zxt check hb_xxx（id 在 habits / today 的输出里）'
  }
  $date = Opt 'date' ''
  $body = $null
  if ($date) { $body = @{ date = $date } }
  $act = 'check'
  if ($undo) { $act = 'uncheck' }
  $r = Invoke-Zxt 'POST' ('/habits/' + (Q $id) + '/' + $act) $body
  if ($r.checked) { Write-Output ("已打卡 [" + $r.id + "] " + $r.name + "，连续 " + $r.streak + " 天") }
  else { Write-Output ("已取消打卡 [" + $r.id + "] " + $r.name) }
}

function Cmd-MoneyAdd([string]$type) {
  $amountText = Arg 0
  if (-not $amountText) {
    if ($type -eq 'in') { throw '缺金额：zxt earn 1000 --cat 生活费' }
    throw '缺金额：zxt pay 12.5 --cat 餐饮 --note 午饭'
  }
  $amount = 0.0
  if (-not [double]::TryParse($amountText, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$amount)) {
    throw ('金额要写数字：' + $amountText)
  }
  if ($amount -le 0) { throw '金额必须大于 0' }
  $body = @{ amount = $amount; type = $type }
  if (Has-Opt 'cat') { $body['category'] = Opt 'cat' '' }
  if (Has-Opt 'note') { $body['note'] = Opt 'note' '' }
  if (Has-Opt 'date') { $body['date'] = Opt 'date' '' }
  $r = Invoke-Zxt 'POST' '/money' $body
  $label = '支出'
  if ($r.type -eq 'in') { $label = '收入' }
  Write-Output ("已记" + $label + " " + (Money ([double]$r.amount)) + " 元（" + $r.category + "，id " + $r.id + "）")
}

function Cmd-Habit {
  $sub = (Arg 0).ToLowerInvariant()
  if (-not $sub -or $sub -eq 'ls' -or $sub -eq 'list') { Cmd-Habits; return }
  if ($sub -eq 'add' -or $sub -eq 'new') {
    $name = Arg 1
    if (-not $name) { throw '缺习惯名称：zxt habit add 早起 --target 5 --remind 07:00' }
    $body = @{ name = $name }
    if (Has-Opt 'icon') { $body['icon'] = Opt 'icon' '' }
    if (Has-Opt 'target') { $body['target'] = [int](Opt 'target' '7') }
    if (Has-Opt 'remind') { $body['remind'] = Opt 'remind' '' }
    $r = Invoke-Zxt 'POST' '/habits' $body
    $rm = ''
    if ($r.remind) { $rm = '，提醒 ' + $r.remind }
    Write-Output ("已新建习惯 [" + $r.id + "] " + $r.icon + " " + $r.name + "，目标 " + $r.target + " 天/周" + $rm)
    return
  }
  if ($sub -eq 'edit' -or $sub -eq 'set') {
    $id = Arg 1
    if (-not $id) { throw '缺习惯 id：zxt habit edit hb_xxx --name 早睡 --target 6' }
    $body = @{}
    if (Has-Opt 'name') { $body['name'] = Opt 'name' '' }
    if (Has-Opt 'icon') { $body['icon'] = Opt 'icon' '' }
    if (Has-Opt 'target') { $body['target'] = [int](Opt 'target' '7') }
    if (Has-Opt 'remind') { $body['remind'] = Opt 'remind' '' }
    if ($body.Count -eq 0) { throw '没有要改的字段：zxt habit edit hb_xxx [--name 名称] [--icon 图标] [--target 1-7] [--remind HH:MM]' }
    $r = Invoke-Zxt 'PATCH' ('/habits/' + (Q $id)) $body
    $rm = ''
    if ($r.remind) { $rm = '，提醒 ' + $r.remind }
    Write-Output ("已修改习惯 [" + $r.id + "] " + $r.icon + " " + $r.name + "，目标 " + $r.target + " 天/周" + $rm)
    return
  }
  if ($sub -eq 'rm' -or $sub -eq 'del' -or $sub -eq 'delete') {
    $id = Arg 1
    if (-not $id) { throw '缺习惯 id：zxt habit rm hb_xxx' }
    $r = Invoke-Zxt 'DELETE' ('/habits/' + (Q $id)) $null
    Write-Output ("已删除习惯 [" + $r.id + "] " + $r.name + "（打卡记录一起进回收站，可在知行台里恢复）")
    return
  }
  throw ('habit 的子命令只有 ls / add / edit / rm：' + $sub)
}

function Cmd-Cd {
  $sub = (Arg 0).ToLowerInvariant()
  if (-not $sub -or $sub -eq 'ls' -or $sub -eq 'list') { Cmd-Countdowns; return }
  if ($sub -eq 'add' -or $sub -eq 'new') {
    $title = Arg 1
    if (-not $title) { throw '缺倒数日名称：zxt cd add 考研初试 --date 2027-12-20' }
    $body = @{ title = $title }
    if (Has-Opt 'date') { $body['date'] = Opt 'date' '' }
    if (Has-Opt 'icon') { $body['icon'] = Opt 'icon' '' }
    if (Has-Opt 'note') { $body['note'] = Opt 'note' '' }
    if (Has-Opt 'yearly') { $body['yearly'] = Opt 'yearly' '1' }
    if (Has-Opt 'lunar') { $body['lunarYearly'] = Opt 'lunar' '1' }
    $r = Invoke-Zxt 'POST' '/countdowns' $body
    Write-Output ("已新建倒数日 [" + $r.id + "] " + $r.icon + " " + $r.title + "  " + $r.date + "（" + (DayText $r.days) + "）")
    return
  }
  if ($sub -eq 'edit' -or $sub -eq 'set') {
    $id = Arg 1
    if (-not $id) { throw '缺倒数日 id：zxt cd edit cd_xxx --date 2027-01-12' }
    $body = @{}
    if (Has-Opt 'title') { $body['title'] = Opt 'title' '' }
    if (Has-Opt 'date') { $body['date'] = Opt 'date' '' }
    if (Has-Opt 'icon') { $body['icon'] = Opt 'icon' '' }
    if (Has-Opt 'note') { $body['note'] = Opt 'note' '' }
    if (Has-Opt 'yearly') { $body['yearly'] = Opt 'yearly' '1' }
    if (Has-Opt 'lunar') { $body['lunarYearly'] = Opt 'lunar' '1' }
    if ($body.Count -eq 0) { throw '没有要改的字段：zxt cd edit cd_xxx [--title 名称] [--date 日期] [--icon 图标] [--note 备注] [--yearly 0|1] [--lunar 0|1]' }
    $r = Invoke-Zxt 'PATCH' ('/countdowns/' + (Q $id)) $body
    Write-Output ("已修改倒数日 [" + $r.id + "] " + $r.icon + " " + $r.title + "  " + $r.date + "（" + (DayText $r.days) + "）")
    return
  }
  if ($sub -eq 'rm' -or $sub -eq 'del' -or $sub -eq 'delete') {
    $id = Arg 1
    if (-not $id) { throw '缺倒数日 id：zxt cd rm cd_xxx' }
    $r = Invoke-Zxt 'DELETE' ('/countdowns/' + (Q $id)) $null
    Write-Output ("已删除倒数日 [" + $r.id + "] " + $r.title + "（进回收站，可在知行台里恢复）")
    return
  }
  throw ('cd 的子命令只有 add / edit / rm（不带就是列出）：' + $sub)
}

# ---------------- v5.88：实时看板 / 导出 / 导入 ----------------

function Cmd-Watch {
  $intervalText = Opt 'interval' '15'
  $interval = 0
  if (-not [int]::TryParse($intervalText, [ref]$interval) -or $interval -lt 1) { throw ('--interval 要写正整数秒：' + $intervalText) }
  $count = 0
  if (Has-Opt 'count') {
    $countText = Opt 'count' ''
    if (-not [int]::TryParse($countText, [ref]$count) -or $count -lt 1) { throw ('--count 要写正整数：' + $countText) }
  }
  $noClear = Has-Opt 'no_clear'
  $tick = 0
  while ($true) {
    $tick++
    $today0 = Invoke-Zxt 'GET' '/today'
    $tasksAll = Invoke-Zxt 'GET' '/tasks?status=all&limit=200'
    $open = @(@($tasksAll.tasks) | Where-Object { $_ -and $_.status -ne 'done' })
    $open = @($open | Sort-Object -Property @{ Expression = { if ($_.due) { [string]$_.due } else { '9999-12-31' } } }, @{ Expression = { [int]$_.priority } })
    if (-not $noClear -and -not [Console]::IsOutputRedirected) {
      try { [Console]::Clear() } catch { }
    }
    Write-Output ("知行台 · 实时看板   " + (Get-Date -Format 'HH:mm:ss') + "   每 " + $interval + " 秒刷新（Ctrl+C 退出）")
    Write-Output '────────────────────────────────────────────'
    Write-Output ("今天 " + $today0.date + "（" + $today0.weekday + "）  |  日程 " + @($today0.events).Count + " 条  |  今天到期/未完成 " + @($today0.tasks).Count + " 条")
    foreach ($e in @($today0.events)) {
      $pl = ''
      if ($e.place) { $pl = '  @' + $e.place }
      Write-Output ("  {0}-{1}  {2}{3}" -f $e.start, $e.end, $e.title, $pl)
    }
    Write-Output ("未完成任务 " + $open.Count + " 条：")
    foreach ($t in $open) { Write-TaskLine $t }
    if ($open.Count -eq 0) { Write-Output '  （都做完了）' }
    $hs = @($today0.habits)
    $checked = 0
    foreach ($h in $hs) { if ($h.checked) { $checked++ } }
    $mo = $today0.money
    $outV = 0.0; $inV = 0.0
    if ($mo) { $outV = [double]$mo.out; $inV = [double]$mo.in }
    Write-Output ("习惯 " + $hs.Count + " 个（已打卡 " + $checked + "）  |  今日收支：支出 " + (Money $outV) + " 元 / 收入 " + (Money $inV) + " 元")
    if ($count -gt 0 -and $tick -ge $count) { break }
    Start-Sleep -Seconds $interval
  }
}

function Parse-ZxtDay([string]$text, [string]$flagName) {
  try { return [datetime]::ParseExact($text, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture) }
  catch { throw ($flagName + ' 要写 YYYY-MM-DD 这种日期：' + $text) }
}

function Get-ZxtEventRange([string]$fromDay, [string]$toDay) {
  $cur = Parse-ZxtDay $fromDay '--from'
  $end0 = Parse-ZxtDay $toDay '--to'
  if ($cur -gt $end0) { throw ('--from 不能晚于 --to：' + $fromDay + ' > ' + $toDay) }
  $all = @()
  while ($cur -le $end0) {
    $chunkEnd = $cur.AddDays(60)
    if ($chunkEnd -gt $end0) { $chunkEnd = $end0 }
    $q = '?from=' + (Q $cur.ToString('yyyy-MM-dd')) + '&to=' + (Q $chunkEnd.ToString('yyyy-MM-dd'))
    $r = Invoke-Zxt 'GET' ('/events' + $q)
    foreach ($e in @($r.events)) { if ($e) { $all += $e } }
    $cur = $chunkEnd.AddDays(1)
  }
  return $all
}

function Cmd-Export {
  $now = Get-Date
  $from = Opt 'from' ''
  if (-not $from) { $from = $now.AddDays(-30).ToString('yyyy-MM-dd') }
  $to = Opt 'to' ''
  if (-not $to) { $to = $now.AddDays(60).ToString('yyyy-MM-dd') }
  $tasksR = Invoke-Zxt 'GET' '/tasks?status=all&limit=1000'
  $notesR = Invoke-Zxt 'GET' '/notes?include_done=true&limit=1000'
  $events = @(Get-ZxtEventRange $from $to)
  $habitsR = Invoke-Zxt 'GET' '/habits'
  $cdR = Invoke-Zxt 'GET' '/countdowns'
  $moneyR = Invoke-Zxt 'GET' '/money'
  $statsR = Invoke-Zxt 'GET' '/stats?days=30'
  $tasks = @($tasksR.tasks); $notes = @($notesR.notes); $habits = @($habitsR.habits); $cds = @($cdR.countdowns)
  if (-not (Has-Opt 'json')) {
    Write-Output '知行台数据快照'
    Write-Output ("  任务 " + $tasks.Count + " 条（含已完成）  |  事项 " + $notes.Count + " 条（含已完成）  |  日程 " + $events.Count + " 条（" + $from + " ~ " + $to + "）")
    Write-Output ("  习惯 " + $habits.Count + " 个  |  倒数日 " + $cds.Count + " 个  |  本月收支 " + ([string]$moneyR.month) + "：支出 " + (Money ([double]$moneyR.out)) + " / 收入 " + (Money ([double]$moneyR.in)) + "（" + $moneyR.count + " 笔）")
    Write-Output '  加 --json 输出 JSON；配 --out 文件 写成 UTF-8 文件（推荐，绕开 PowerShell 重定向的编码问题）'
    return
  }
  $bundle = [ordered]@{
    app        = 'zhixingtai'
    exportedAt = $now.ToString('yyyy-MM-ddTHH:mm:ssK')
    eventsFrom = $from
    eventsTo   = $to
    statsDays  = 30
    tasks      = $tasks
    notes      = $notes
    events     = $events
    habits     = $habits
    countdowns = $cds
    money      = $moneyR
    stats      = $statsR
  }
  $json = ConvertTo-Json -InputObject $bundle -Depth 12
  $out = Opt 'out' ''
  if ($out) {
    $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($out)
    $dir = Split-Path -Parent $full
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [System.IO.File]::WriteAllText($full, $json, (New-Object System.Text.UTF8Encoding($false)))
    Write-Output ("已导出 JSON → " + $full + "（任务 " + $tasks.Count + " / 事项 " + $notes.Count + " / 日程 " + $events.Count + " / 习惯 " + $habits.Count + " / 倒数日 " + $cds.Count + "）")
    return
  }
  Write-Output $json
}

function ConvertFrom-ZxtCsv([string]$text) {
  $rows = New-Object System.Collections.ArrayList
  $field = New-Object System.Text.StringBuilder
  $row = New-Object System.Collections.ArrayList
  $inQuote = $false
  $n = $text.Length
  for ($i = 0; $i -lt $n; $i++) {
    $ch = $text[$i]
    if ($inQuote) {
      if ($ch -eq '"') {
        if (($i + 1) -lt $n -and $text[$i + 1] -eq '"') { [void]$field.Append('"'); $i++ }
        else { $inQuote = $false }
      }
      else { [void]$field.Append($ch) }
    }
    else {
      if ($ch -eq '"') { $inQuote = $true }
      elseif ($ch -eq ',') { [void]$row.Add($field.ToString()); [void]$field.Clear() }
      elseif ($ch -eq "`r") { }
      elseif ($ch -eq "`n") {
        [void]$row.Add($field.ToString()); [void]$field.Clear()
        if ($row.Count -gt 1 -or [string]$row[0] -ne '') { [void]$rows.Add($row.ToArray()) }
        $row.Clear()
      }
      else { [void]$field.Append($ch) }
    }
  }
  if ($field.Length -gt 0 -or $row.Count -gt 0) {
    [void]$row.Add($field.ToString())
    if ($row.Count -gt 1 -or [string]$row[0] -ne '') { [void]$rows.Add($row.ToArray()) }
  }
  return ,$rows
}

function Get-ZxtCsvKey([string]$h) {
  $k = $h.Trim().ToLowerInvariant()
  switch ($k) {
    '标题' { return 'title' }
    '任务' { return 'title' }
    'title' { return 'title' }
    'name' { return 'title' }
    '截止' { return 'due' }
    '截止日期' { return 'due' }
    'due' { return 'due' }
    '时间' { return 'dueTime' }
    '截止时刻' { return 'dueTime' }
    'duetime' { return 'dueTime' }
    'due_time' { return 'dueTime' }
    'at' { return 'dueTime' }
    '预估' { return 'est' }
    '预计时长' { return 'est' }
    '时长' { return 'est' }
    '分钟' { return 'est' }
    'est' { return 'est' }
    '优先级' { return 'priority' }
    'priority' { return 'priority' }
    'pri' { return 'priority' }
    '课程' { return 'course' }
    '项目' { return 'course' }
    'course' { return 'course' }
    '描述' { return 'desc' }
    '备注' { return 'desc' }
    'desc' { return 'desc' }
    'description' { return 'desc' }
    'note' { return 'desc' }
    '步骤' { return 'steps' }
    'steps' { return 'steps' }
    '链接' { return 'links' }
    'links' { return 'links' }
    '重复' { return 'repeat' }
    'repeat' { return 'repeat' }
    default { return '' }
  }
}

function Cmd-Import {
  $file = Arg 0
  if (-not $file) { throw '缺文件：zxt import tasks.json [--dry-run] [--force] [--source json|csv]' }
  $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($file)
  if (-not (Test-Path -LiteralPath $full)) { throw ('找不到要导入的文件：' + $file) }
  $source = (Opt 'source' '').ToLowerInvariant()
  if (-not $source) {
    $low = $full.ToLowerInvariant()
    if ($low.EndsWith('.csv')) { $source = 'csv' } else { $source = 'json' }
  }
  if ($source -ne 'json' -and $source -ne 'csv') { throw ('--source 只能是 json 或 csv：' + $source) }
  $text = [System.IO.File]::ReadAllText($full, [System.Text.Encoding]::UTF8)
  if ($text.Length -gt 0 -and $text[0] -eq [char]0xFEFF) { $text = $text.Substring(1) }
  if (-not $text.Trim()) { throw ('文件是空的：' + $file) }

  $items = @()
  if ($source -eq 'json') {
    $parsed = $null
    try { $parsed = $text | ConvertFrom-Json } catch { throw ('不是合法的 JSON：' + $file + '（' + $_.Exception.Message + '）') }
    $rawTasks = $null
    if ($parsed -is [System.Array]) { $rawTasks = $parsed }
    elseif ($parsed -and ($parsed.PSObject.Properties.Name -contains 'tasks')) { $rawTasks = @($parsed.tasks) }
    elseif ($parsed -and ($parsed.PSObject.Properties.Name -contains 'title')) { $rawTasks = @($parsed) }
    else { throw 'JSON 里没有 tasks 数组（也不是单个任务对象）：要 zxt export --json 导出的文件，或 [{"title":"…"}, …]' }
    $idx = 0
    foreach ($t in @($rawTasks)) {
      $idx++
      $h = @{}
      if ($t) { foreach ($p in $t.PSObject.Properties) { $h[$p.Name] = $p.Value } }
      $items += @{ n = $idx; raw = $h }
    }
  }
  else {
    $rows = ConvertFrom-ZxtCsv $text
    if ($rows.Count -lt 1) { throw ('CSV 是空的：' + $file) }
    $headerRaw = @($rows[0])
    $map = @()
    foreach ($h in $headerRaw) { $map += (Get-ZxtCsvKey ([string]$h)) }
    if ($map -notcontains 'title') { throw 'CSV 表头里要有「标题」这一列（也认 title）；其它列：截止 / 时间 / 预估 / 优先级 / 课程 / 描述 / 步骤 / 链接 / 重复' }
    for ($ri = 1; $ri -lt $rows.Count; $ri++) {
      $cells = @($rows[$ri])
      $h = @{}
      for ($ci = 0; $ci -lt $map.Count; $ci++) {
        if (-not $map[$ci]) { continue }
        $v = ''
        if ($ci -lt $cells.Count) { $v = [string]$cells[$ci] }
        if ($v.Trim() -ne '') { $h[$map[$ci]] = $v.Trim() }
      }
      $items += @{ n = ($ri + 1); raw = $h }
    }
  }

  $skipTitles = @{}
  if (-not (Has-Opt 'force')) {
    $exist = Invoke-Zxt 'GET' '/tasks?status=all&limit=1000'
    foreach ($t in @($exist.tasks)) {
      if ($t -and $t.title) { $k = ([string]$t.title).Trim().ToLowerInvariant(); if ($k) { $skipTitles[$k] = $true } }
    }
  }
  $dry = Has-Opt 'dry_run'
  $created = 0; $skipped = 0; $failed = 0
  $total = $items.Count
  $outLines = New-Object System.Collections.ArrayList
  foreach ($it in $items) {
    $raw = $it['raw']; $n = $it['n']
    $body = @{}
    $title = ''
    if ($raw.ContainsKey('title') -and $null -ne $raw['title']) { $title = ([string]$raw['title']).Trim() }
    if ($title) { $body['title'] = $title }
    if ($raw.ContainsKey('due') -and [string]$raw['due']) { $body['due'] = ([string]$raw['due']).Trim() }
    $timeVal = ''
    if ($raw.ContainsKey('dueTime') -and [string]$raw['dueTime']) { $timeVal = ([string]$raw['dueTime']).Trim() }
    elseif ($raw.ContainsKey('due_time') -and [string]$raw['due_time']) { $timeVal = ([string]$raw['due_time']).Trim() }
    elseif ($raw.ContainsKey('at') -and [string]$raw['at']) { $timeVal = ([string]$raw['at']).Trim() }
    if ($timeVal) { $body['dueTime'] = $timeVal }
    if (-not $title) {
      [void]$outLines.Add('  [没成] 第 ' + $n + ' 条：标题不能为空')
      $failed++; continue
    }
    if ($raw.ContainsKey('est') -and [string]$raw['est'] -ne '') {
      $estN = 0
      if (-not [int]::TryParse([string]$raw['est'], [ref]$estN) -or $estN -lt 1) {
        [void]$outLines.Add('  [没成] 第 ' + $n + ' 条「' + $title + '」：est 要写正整数分钟（' + [string]$raw['est'] + '）')
        $failed++; continue
      }
      $body['est'] = $estN
    }
    if ($raw.ContainsKey('priority') -and [string]$raw['priority'] -ne '') {
      try {
        $pv = $raw['priority']
        if ($pv -is [string]) { $body['priority'] = Parse-Pri $pv }
        else { $body['priority'] = [int]$pv }
      } catch {
        [void]$outLines.Add('  [没成] 第 ' + $n + ' 条「' + $title + '」：' + $_.Exception.Message)
        $failed++; continue
      }
    }
    if ($raw.ContainsKey('course') -and [string]$raw['course']) { $body['course'] = ([string]$raw['course']).Trim() }
    if ($raw.ContainsKey('repeat') -and [string]$raw['repeat']) { $body['repeat'] = ([string]$raw['repeat']).Trim() }
    if ($raw.ContainsKey('repeatUntil') -and [string]$raw['repeatUntil']) { $body['repeatUntil'] = ([string]$raw['repeatUntil']).Trim() }
    if ($raw.ContainsKey('after') -and [string]$raw['after']) { $body['after'] = ([string]$raw['after']).Trim() }
    if ($raw.ContainsKey('prefer') -and [string]$raw['prefer']) { $body['prefer'] = ([string]$raw['prefer']).Trim() }
    if ($raw.ContainsKey('desc') -and $null -ne $raw['desc']) { $body['desc'] = [string]$raw['desc'] }
    if ($raw.ContainsKey('steps') -and $null -ne $raw['steps']) {
      if ($raw['steps'] -is [string]) {
        $steps = @()
        foreach ($s in ([string]$raw['steps'] -split '[;；\r\n]+')) { $t2 = $s.Trim(); if ($t2) { $steps += $t2 } }
        if ($steps.Count -gt 0) { $body['steps'] = $steps }
      }
      else { $body['steps'] = @($raw['steps']) }
    }
    if ($raw.ContainsKey('links') -and $null -ne $raw['links']) {
      if ($raw['links'] -is [string]) {
        $links = @()
        foreach ($s in ([string]$raw['links'] -split '[;；\r\n]+')) { $t2 = $s.Trim(); if ($t2) { $links += $t2 } }
        if ($links.Count -gt 0) { $body['links'] = $links }
      }
      else { $body['links'] = @($raw['links']) }
    }
    $key = $title.ToLowerInvariant()
    if ($skipTitles.ContainsKey($key)) {
      [void]$outLines.Add('  [跳过] 同名任务已存在：' + $title + '（要硬建加 --force）')
      $skipped++; continue
    }
    if ($dry) {
      [void]$outLines.Add('  [将新建] ' + $title + '  |  ' + [string]$body['course'] + '  |  ' + [string]$body['due'])
      $created++
      $skipTitles[$key] = $true
      continue
    }
    try {
      $r = Invoke-Zxt 'POST' '/tasks' $body
      [void]$outLines.Add('  [已新建] [' + $r.id + '] ' + $r.title)
      $created++
      $skipTitles[$key] = $true
    } catch {
      [void]$outLines.Add('  [没成] 第 ' + $n + ' 条「' + $title + '」：' + $_.Exception.Message)
      $failed++
    }
  }
  foreach ($line in $outLines) { Write-Output $line }
  if ($dry) {
    Write-Output ('预演（没有写入）：将新建 ' + $created + ' 条 / 同名跳过 ' + $skipped + ' 条 / 校验失败 ' + $failed + ' 条（共 ' + $total + ' 条）')
  } else {
    Write-Output ('导入完成：新建 ' + $created + ' 条 / 跳过 ' + $skipped + ' 条 / 失败 ' + $failed + ' 条（共 ' + $total + ' 条）')
  }
  if ($failed -gt 0) { exit 1 }
}
function Cmd-Completion {
  $cands = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Zhixingtai\tools\zxt-completion.ps1'),
    (Join-Path (Split-Path -Parent $PSScriptRoot) 'tools\zxt-completion.ps1')
  )
  $found = $null
  foreach ($p in $cands) { if ($p -and (Test-Path -LiteralPath $p)) { $found = $p; break } }
  Write-Output 'zxt 的 PowerShell 参数补全：'
  Write-Output '  tools\publish.ps1 发布时会把补全脚本复制到安装目录，并在 $PROFILE 里加一段受保护的 dot-source，新开终端就能用 Tab 补全。'
  if ($found) {
    Write-Output ('  补全脚本：' + $found)
    Write-Output '  想在当前窗口立刻启用（或没走发布脚本时手动装）：'
    Write-Output ('    . "' + $found + '"')
  }
  else { Write-Output '  没找到 zxt-completion.ps1：运行一次 tools\publish.ps1 会带到安装目录。' }
  Write-Output '  能补：子命令、各命令的 --参数、--status / --priority / --scope / --repeat / --sort / --type / --source 的取值、日期参数给今天和明天。'
  Write-Output '  不想用：删掉 $PROFILE 里 # >>> zxt 命令补全 到 # <<< zxt 命令补全 那几行即可。'
}

# ---------------- 入口 ----------------

$argv = @($args)
$cmd = 'help'
if ($argv.Count -gt 0) { $cmd = ([string]$argv[0]).ToLowerInvariant() }
if ($argv.Count -gt 1) {
  $rest = @()
  for ($i = 1; $i -lt $argv.Count; $i++) { $rest += [string]$argv[$i] }
  Parse-Argv $rest
}

try {
  switch ($cmd) {
    'help' { Show-Help }
    '-h' { Show-Help }
    '--help' { Show-Help }
    '/?' { Show-Help }
    'today' { Cmd-Today }
    'week' { Cmd-Week }
    'ls' { Cmd-Ls }
    'list' { Cmd-Ls }
    'add' { Cmd-Add }
    'edit' { Cmd-Edit }
    'done' { Cmd-Done }
    'rm' { Cmd-Rm }
    'del' { Cmd-Rm }
    'search' { Cmd-Search }
    'events' { Cmd-Events }
    'event' { Cmd-Event }
    'ev' { Cmd-Ev }
    'notes' { Cmd-Notes }
    'note' { Cmd-Note }
    'habits' { Cmd-Habits }
    'habit' { Cmd-Habit }
    'check' { Cmd-Check $false }
    'uncheck' { Cmd-Check $true }
    'money' { Cmd-Money }
    'pay' { Cmd-MoneyAdd 'out' }
    'spend' { Cmd-MoneyAdd 'out' }
    'earn' { Cmd-MoneyAdd 'in' }
    'countdowns' { Cmd-Countdowns }
    'cd' { Cmd-Cd }
    'plan' { Cmd-Plan }
    'stats' { Cmd-Stats }
    'watch' { Cmd-Watch }
    'export' { Cmd-Export }
    'import' { Cmd-Import }
    'api' { Cmd-Api }
    'completion' { Cmd-Completion }
    default {
      Write-Output ("不认识的命令：" + $cmd)
      Write-Output ''
      Show-Help
      exit 2
    }
  }
  exit 0
}
catch {
  [Console]::Error.WriteLine('[X] ' + $_.Exception.Message)
  exit 1
}