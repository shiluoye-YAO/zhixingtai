# 知行台 zxt 的 PowerShell 参数补全（Windows PowerShell 5.1 与 PowerShell 7+ 通用）
# 由 tools\publish.ps1 复制到安装目录，并在 $PROFILE 里加一段受保护的 dot-source；也可以手动 . 这个文件临时启用。
# 想关掉：删掉 $PROFILE 里 # >>> zxt 命令补全（知行台）>>> 到 # <<< zxt 命令补全（知行台）<<< 之间的内容。
# 支持：子命令、各命令的 --参数、枚举参数的值、日期参数（今天 / 明天 / 后天）、api 的方法名；v5.88 起含 watch / import / export。

$script:ZxtC = @('today', 'week', 'ls', 'add', 'edit', 'done', 'rm', 'search', 'events', 'event', 'ev', 'notes', 'note', 'habits', 'habit', 'check', 'uncheck', 'money', 'pay', 'spend', 'earn', 'countdowns', 'cd', 'plan', 'stats', 'watch', 'export', 'import', 'api', 'completion', 'help')

$script:ZxtFlags = @{
  'ls'         = @('--status', '--course', '--due-before', '--due-after', '--priority', '--overdue', '--due-within', '--no-due', '--q', '--sort', '--limit')
  'list'       = @('--status', '--course', '--due-before', '--due-after', '--priority', '--overdue', '--due-within', '--no-due', '--q', '--sort', '--limit')
  'add'        = @('--due', '--at', '--est', '--priority', '--course', '--repeat', '--until', '--after', '--prefer', '--desc', '--steps', '--links')
  'edit'       = @('--title', '--due', '--at', '--est', '--priority', '--course', '--status', '--repeat', '--until', '--after', '--prefer', '--desc', '--steps', '--links')
  'search'     = @('--scope', '--limit')
  'events'     = @('--from', '--to')
  'event'      = @('--date', '--start', '--end', '--place', '--type', '--note')
  'ev.ls'      = @('--from', '--to')
  'ev.add'     = @('--date', '--start', '--end', '--place', '--type', '--note')
  'ev.edit'    = @('--title', '--date', '--start', '--end', '--place', '--type', '--note')
  'notes'      = @('--all', '--limit')
  'note'       = @('--content', '--due', '--priority')
  'check'      = @('--date')
  'uncheck'    = @('--date')
  'money'      = @('--detail')
  'pay'        = @('--cat', '--note', '--date')
  'spend'      = @('--cat', '--note', '--date')
  'earn'       = @('--cat', '--note', '--date')
  'plan'       = @('--horizon', '--max')
  'stats'      = @('--days')
  'habit.add'  = @('--icon', '--target', '--remind')
  'habit.edit' = @('--name', '--icon', '--target', '--remind')
  'cd.add'     = @('--date', '--icon', '--note', '--yearly', '--lunar')
  'cd.edit'    = @('--title', '--date', '--icon', '--note', '--yearly', '--lunar')
  'watch'      = @('--interval', '--count', '--no-clear')
  'export'     = @('--json', '--out', '--from', '--to')
  'import'     = @('--dry-run', '--force', '--source')
}

$script:ZxtSubs = @{
  'ev'    = @('ls', 'add', 'edit', 'rm')
  'habit' = @('ls', 'add', 'edit', 'rm')
  'cd'    = @('ls', 'add', 'edit', 'rm')
}

$script:ZxtVals = @{
  '--status'   = @('open', 'todo', 'doing', 'done', 'all')
  '--priority' = @('高', '中', '低')
  '--sort'     = @('due', 'priority', 'est', 'title')
  '--scope'    = @('all', 'task', 'note', 'event')
  '--repeat'   = @('daily', 'weekdays', 'weekly', 'biweekly', 'monthly')
  '--type'     = @('课程', '作业', '考试', '会议', '活动', '其他')
  '--yearly'   = @('1', '0')
  '--lunar'    = @('1', '0')
  '--target'   = @('7', '5', '3', '1')
  '--source'   = @('json', 'csv')
}

$script:ZxtDates = @('--due', '--date', '--from', '--to', '--until', '--due-before', '--due-after')

$script:ZxtCompleter = {
  param($wordToComplete, $commandAst, $cursorPosition)
  if (-not $script:ZxtC) { return }
  $w = [string]$wordToComplete
  $els = @()
  foreach ($e in $commandAst.CommandElements) { $els += [string]$e.Extent.Text }
  $rest = @()
  if ($els.Count -gt 1) { for ($i = 1; $i -lt $els.Count; $i++) { $rest += $els[$i] } }
  if ($rest.Count -gt 0 -and $w -and $rest[$rest.Count - 1] -eq $w) {
    if ($rest.Count -eq 1) { $rest = @() } else { $rest = @($rest[0..($rest.Count - 2)]) }
  }
  $cmd = ''
  $sub = ''
  if ($rest.Count -ge 1 -and -not ([string]$rest[0]).StartsWith('-')) { $cmd = ([string]$rest[0]).ToLowerInvariant() }
  if ($rest.Count -ge 2 -and $script:ZxtSubs.ContainsKey($cmd) -and -not ([string]$rest[1]).StartsWith('-')) { $sub = ([string]$rest[1]).ToLowerInvariant() }
  $prev = ''
  if ($rest.Count -ge 1) { $prev = ([string]$rest[$rest.Count - 1]).ToLowerInvariant() }

  $cands = @()
  if (-not $cmd) {
    $cands = $script:ZxtC
  }
  elseif ($cmd -eq 'api') {
    if ($rest.Count -le 1 -and -not $w.StartsWith('-')) { $cands = @('GET', 'POST', 'PATCH', 'DELETE', 'PUT') }
  }
  elseif ($script:ZxtSubs.ContainsKey($cmd) -and -not $sub -and $rest.Count -le 1) {
    if ($w.StartsWith('-')) { $cands = $script:ZxtFlags[$cmd] } else { $cands = $script:ZxtSubs[$cmd] }
  }
  elseif ($prev -and $script:ZxtVals.ContainsKey($prev)) {
    $cands = $script:ZxtVals[$prev]
  }
  elseif ($prev -and ($script:ZxtDates -contains $prev)) {
    $d0 = Get-Date
    $cands = @($d0.ToString('yyyy-MM-dd'), $d0.Date.AddDays(1).ToString('yyyy-MM-dd'), $d0.Date.AddDays(2).ToString('yyyy-MM-dd'))
  }
  else {
    $key = $cmd
    if ($sub) { $key = $cmd + '.' + $sub }
    $fl = $script:ZxtFlags[$key]
    if ($fl -and $w.StartsWith('-')) { $cands = $fl }
  }

  $out = @()
  foreach ($c in $cands) {
    if ($c -and ([string]$c) -like ($w + '*')) { $out += [string]$c }
  }
  $out | Select-Object -Unique | ForEach-Object {
    New-Object System.Management.Automation.CompletionResult($_, $_, 'ParameterValue', $_)
  }
}

if (Get-Command Register-ArgumentCompleter -ErrorAction SilentlyContinue) {
  try { Register-ArgumentCompleter -Native -CommandName @('zxt', 'zxt.cmd', 'zxt.ps1') -ScriptBlock $script:ZxtCompleter } catch { }
}