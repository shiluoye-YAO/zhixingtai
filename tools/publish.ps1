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

# 4. 顺手把命令行工具 zxt 带到安装目录（失败不影响发布）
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
} catch {
  Say "命令行工具没复制成功（不影响网页层）：$($_.Exception.Message)"
}
Say "发布成功。打开（或重启）知行台即可看到改动。"
"$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  OK  $zip  $srcCount files" | Add-Content -LiteralPath $log -Encoding utf8
exit 0