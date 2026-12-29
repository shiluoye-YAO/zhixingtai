# 发布：把源码里的 app/ 覆盖到安装版；失败自动回滚
# 用法：双击「发布到桌面版.cmd」，或 powershell -File tools\publish.ps1
param(
  [string]$Source,
  [string]$Target
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Source) { $Source = Join-Path $root 'app' }
if (-not $Target) { $Target = Join-Path $env:LOCALAPPDATA 'Programs\Zhixingtai\app' }
$backupDir = Join-Path $root '_backups'
$log = Join-Path $backupDir 'publish.log'

function Say($msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $msg
  Write-Host $line
}

if (-not (Test-Path (Join-Path $Source 'index.html'))) {
  Write-Host "[X] 源码目录不对：$Source 里没有 index.html" -ForegroundColor Red
  exit 1
}
if (-not (Test-Path (Join-Path $Target 'index.html'))) {
  Write-Host "[X] 安装目录不对：$Target 里没有 index.html" -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
Say "源码：$Source"
Say "目标：$Target"

# 1. 备份
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$zip = Join-Path $backupDir "app-$stamp.zip"
Say "备份安装版 → $zip"
Compress-Archive -Path (Join-Path $Target '*') -DestinationPath $zip -Force
$zipKB = [math]::Round((Get-Item $zip).Length / 1KB, 1)
Say "备份完成（$zipKB KB）"

# 只留最近 10 份
Get-ChildItem -LiteralPath $backupDir -Filter 'app-*.zip' | Sort-Object LastWriteTime -Descending |
  Select-Object -Skip 10 | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }

# 2. 复制（/E 覆盖同名，不删除目标里多出来的文件）
Say "复制源码 → 安装版"
& robocopy $Source $Target /E /NFL /NDL /NJH /NJS /NP | Out-Null
$rc = $LASTEXITCODE
if ($rc -ge 8) {
  Say "复制失败（robocopy 退出码 $rc），开始回滚"
  Get-ChildItem -LiteralPath $Target -Force | Remove-Item -Recurse -Force
  Expand-Archive -Path $zip -DestinationPath $Target -Force
  Say "已回滚到发布前的状态"
  exit 1
}

# 3. 校验：关键文件在不在、数量对不对
$srcCount = (Get-ChildItem -LiteralPath $Source -Recurse -File).Count
$dstCount = (Get-ChildItem -LiteralPath $Target -Recurse -File).Count
$need = @('index.html', 'js\app.js', 'js\error-guard.js', 'js\view-study.js', 'css\style.css')
$missing = $need | Where-Object { -not (Test-Path (Join-Path $Target $_)) }

if ($missing -or $dstCount -lt $srcCount) {
  Say "校验没过（缺少：$($missing -join ', ')；源码 $srcCount 个文件，目标 $dstCount 个），开始回滚"
  Get-ChildItem -LiteralPath $Target -Force | Remove-Item -Recurse -Force
  Expand-Archive -Path $zip -DestinationPath $Target -Force
  Say "已回滚到发布前的状态"
  exit 1
}

Say "校验通过：源码 $srcCount 个文件，目标 $dstCount 个文件"

# 4. 顺手把命令行工具 zxt 带到安装目录，并装好 PATH 和 PowerShell 补全（失败不影响发布）
function Add-UserPath([string]$dir) {
  # 往 HKCU\Environment\Path 里加目录（幂等；保留原来的 REG_EXPAND_SZ 类型；写完广播 WM_SETTINGCHANGE）
  try {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    if (-not $key) { return $false }
    $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $norm = $dir.TrimEnd('\').ToLowerInvariant()
    foreach ($p in ($raw -split ';')) {
      if (-not $p -or -not $p.Trim()) { continue }
      $exp = [Environment]::ExpandEnvironmentVariables($p.Trim()).TrimEnd('\').ToLowerInvariant()
      if ($exp -eq $norm) { $key.Close(); return $false }
    }
    $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
    try { $kind = $key.GetValueKind('Path') } catch { }
    $new = $raw.TrimEnd(';')
    if ($new) { $new = $new + ';' + $dir } else { $new = $dir }
    $key.SetValue('Path', $new, $kind)
    $key.Close()
    try {
      if (-not ('Zxt.Native' -as [type])) {
        Add-Type -Namespace 'Zxt' -Name 'Native' -MemberDefinition '[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'
      }
      $res = [UIntPtr]::Zero
      [void][Zxt.Native]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 1000, [ref]$res)
    } catch { }
    return $true
  } catch {
    Say "PATH 没加成功（不影响发布）：$($_.Exception.Message)"
    return $false
  }
}
function Add-ProfileHook([string]$scriptPath) {
  # 在 PowerShell 5.1 和 7 的 CurrentUserAllHosts profile.ps1 里加一段受保护的 dot-source（幂等；已有标记就不动）
  $marker = '# >>> zxt 命令补全（知行台）>>>'
  $endMarker = '# <<< zxt 命令补全（知行台）<<<'
  $quoted = $scriptPath.Replace("'", "''")
  $block = @($marker, ('if (Test-Path -LiteralPath ''' + $quoted + ''') { . ''' + $quoted + ''' }'), $endMarker) -join "`r`n"
  $docs = [Environment]::GetFolderPath('MyDocuments')
  $profiles = @((Join-Path $docs 'PowerShell\profile.ps1'), (Join-Path $docs 'WindowsPowerShell\profile.ps1'))
  $changed = @()
  foreach ($pf in $profiles) {
    try {
      $dir = Split-Path -Parent $pf
      if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
      $text = ''
      if (Test-Path -LiteralPath $pf) { $text = [System.IO.File]::ReadAllText($pf, [System.Text.Encoding]::UTF8) }
      if ($text.IndexOf($marker) -ge 0) { continue }
      $add = $block + "`r`n"
      if ($text.Length -gt 0 -and -not $text.EndsWith("`n")) { $add = "`r`n" + $add }
      [System.IO.File]::WriteAllText($pf, $text + $add, (New-Object System.Text.UTF8Encoding($true)))
      $changed += $pf
    } catch {
      Say "补全钩子没写进 $pf（不影响发布）：$($_.Exception.Message)"
    }
  }
  return $changed
}
try {
  $installRoot = Split-Path -Parent $Target
  $cliSrc = Join-Path $root 'tools\zxt.ps1'
  $cmdSrc = Join-Path $root 'zxt.cmd'
  if ((Test-Path -LiteralPath $cliSrc) -and (Test-Path -LiteralPath $cmdSrc)) {
    $cliDir = Join-Path $installRoot 'tools'
    New-Item -ItemType Directory -Force -Path $cliDir | Out-Null
    Copy-Item -LiteralPath $cliSrc -Destination (Join-Path $cliDir 'zxt.ps1') -Force
    Copy-Item -LiteralPath $cmdSrc -Destination (Join-Path $installRoot 'zxt.cmd') -Force
    Say "命令行工具已更新：$(Join-Path $installRoot 'zxt.cmd')"
  }
  $compSrc = Join-Path $root 'tools\zxt-completion.ps1'
  $compDst = Join-Path $installRoot 'tools\zxt-completion.ps1'
  if (Test-Path -LiteralPath $compSrc) {
    Copy-Item -LiteralPath $compSrc -Destination $compDst -Force
    $added = Add-UserPath $installRoot
    if ($added) { Say "已把 $installRoot 加进用户 PATH（新开终端后任意目录可直接敲 zxt）" }
    else { Say "用户 PATH 里已有 $installRoot" }
    $hooks = @(Add-ProfileHook $compDst)
    if ($hooks.Count -gt 0) { Say ("已装 PowerShell 补全钩子：" + ($hooks -join '；')) }
    else { Say "PowerShell 补全钩子已在 profile 里" }
  }
} catch {
  Say "命令行工具 / 补全没装成功（不影响网页层）：$($_.Exception.Message)"
}
Say "发布成功。打开（或重启）知行台即可看到改动。"
"$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  OK  $zip  $srcCount files" | Add-Content -LiteralPath $log -Encoding utf8
exit 0