# 回滚：把安装版恢复到某一份备份
# 用法：双击「回滚.cmd」恢复最近一次；或在命令行 tools\rollback.ps1 -Zip _backups\app-20260101-120000.zip
param(
  [string]$Zip,
  [string]$Target
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Target) { $Target = Join-Path $env:LOCALAPPDATA 'Programs\Zhixingtai\app' }
$backupDir = Join-Path $root '_backups'

if (-not (Test-Path $Target)) {
  Write-Host "[X] 安装目录不存在：$Target" -ForegroundColor Red
  exit 1
}

if (-not $Zip) {
  $Zip = Get-ChildItem -LiteralPath $backupDir -Filter 'app-*.zip' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}

if (-not $Zip -or -not (Test-Path $Zip)) {
  Write-Host "[X] 找不到可用的备份（$backupDir\app-*.zip）" -ForegroundColor Red
  exit 1
}

Write-Host "用这份备份恢复：$Zip"
Write-Host "正在清空安装版并恢复……"
Get-ChildItem -LiteralPath $Target -Force | Remove-Item -Recurse -Force
Expand-Archive -Path $Zip -DestinationPath $Target -Force

$n = (Get-ChildItem -LiteralPath $Target -Recurse -File).Count
Write-Host "[OK] 已恢复，共 $n 个文件。重启知行台生效。" -ForegroundColor Green
exit 0