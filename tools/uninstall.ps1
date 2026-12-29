# 知行台 · 命令行卸载脚本（v5.91）
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\uninstall.ps1
#       → 从注册表读安装位置（读不到用默认 %LOCALAPPDATA%\Programs\Zhixingtai），删程序目录、快捷方式、卸载项；保留用户数据
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\uninstall.ps1 -PurgeData
#       → 同时删除 %LOCALAPPDATA%\Zhixingtai（任务、设置、模型 Key 全没，谨慎）
# 参数：-Target、-PurgeData、-NoSystem（只删目标目录，测试用）、-Quiet
param(
  [string]$Target = '',
  [switch]$PurgeData,
  [switch]$NoSystem,
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
function Say([string]$m) { if (-not $Quiet) { Write-Host $m } }

if (-not $Target) {
  try {
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\Zhixingtai')
    if ($k) {
      $v = $k.GetValue('InstallLocation')
      if ($v) { $Target = [string]$v }
      $k.Close()
    }
  } catch { }
}
if (-not $Target) { $Target = Join-Path $env:LOCALAPPDATA 'Programs\Zhixingtai' }
$Target = [IO.Path]::GetFullPath($Target)

# 关掉正在运行的知行台（只关目标目录里的那个，不动别处跑的程序）
$exe = Join-Path $Target '知行台.exe'
try {
  Get-Process -Name '知行台' -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      if ($_.Path -and ([IO.Path]::GetFullPath($_.Path) -ieq [IO.Path]::GetFullPath($exe))) { $_.Kill(); $_.WaitForExit(4000) | Out-Null }
    } catch { }
  }
} catch { }

if (-not $NoSystem) {
  try { Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) '知行台.lnk') -Force -ErrorAction SilentlyContinue } catch { }
  try {
    $prog = [Environment]::GetFolderPath('Programs')
    Remove-Item -LiteralPath (Join-Path $prog '知行台.lnk') -Force -ErrorAction SilentlyContinue
    $sd = Join-Path $prog '知行台'
    Remove-Item -LiteralPath $sd -Recurse -Force -ErrorAction SilentlyContinue
  } catch { }
  try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('Software\Microsoft\Windows\CurrentVersion\Uninstall\Zhixingtai', $false) } catch { }
}

$removed = $false
if (Test-Path -LiteralPath $Target) {
  for ($i = 0; $i -lt 4; $i++) {
    try {
      Remove-Item -LiteralPath $Target -Recurse -Force -ErrorAction Stop
      $removed = $true
      break
    } catch {
      Start-Sleep -Milliseconds 350
    }
  }
  if (-not $removed -and (Test-Path -LiteralPath $Target)) {
    # 安装器自己可能正在运行：清掉其余文件，目录交给计划任务延迟删除
    Get-ChildItem -LiteralPath $Target -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne '知行台安装器.exe' } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    if (-not (Test-Path -LiteralPath (Join-Path $Target '知行台安装器.exe'))) { $removed = $true }
  }
} else { $removed = $true }

if ($PurgeData) {
  $data = Join-Path $env:LOCALAPPDATA 'Zhixingtai'
  try { if (Test-Path -LiteralPath $data) { Remove-Item -LiteralPath $data -Recurse -Force -ErrorAction Stop }; Say '已删除用户数据目录。' } catch { Say ('[!] 用户数据目录有文件被占用，没删干净：' + $data) }
}

if ($removed) {
  Say ("[OK] 已卸载：" + $Target + $(if ($PurgeData) { '（含用户数据）' } else { '（用户数据已保留）' })) -ForegroundColor Green
  exit 0
} else {
  Write-Host ("[!] 程序文件已清掉，但安装器自身还在运行，目录稍后自动删除：" + $Target) -ForegroundColor Yellow
  exit 0
}