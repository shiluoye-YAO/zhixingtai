# 知行台 · 命令行安装脚本（v5.91）
# 把 zip 或已解压目录安装到本机：可选建桌面/开始菜单快捷方式、写「应用和功能」卸载项；覆盖前自动备份，失败回滚。
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\install.ps1
#       → 自动选 dist 下最新的 zhixingtai-*-win-x64.zip，装到 %LOCALAPPDATA%\Programs\Zhixingtai
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\install.ps1 -Zip dist\zhixingtai-5.91-win-x64.zip -Launch
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\install.ps1 -SourceDir dist\stage-5.91 -Target D:\Apps\Zhixingtai -NoDesktop
# 参数：-Zip、-SourceDir、-Target、-NoDesktop、-NoStartMenu、-NoSystem（不写快捷方式和注册表，测试用）、-Launch、-Quiet
param(
  [string]$Zip = '',
  [string]$SourceDir = '',
  [string]$Target = '',
  [switch]$NoDesktop,
  [switch]$NoStartMenu,
  [switch]$NoSystem,
  [switch]$Launch,
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Target) { $Target = Join-Path $env:LOCALAPPDATA 'Programs\Zhixingtai' }
$Target = [IO.Path]::GetFullPath($Target)
function Say([string]$m) { if (-not $Quiet) { Write-Host $m } }

function Copy-Tree([string]$src, [string]$dst) {
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  foreach ($item in Get-ChildItem -LiteralPath $src -Force) {
    $to = Join-Path $dst $item.Name
    if ($item.PSIsContainer) { Copy-Tree $item.FullName $to }
    else { Copy-Item -LiteralPath $item.FullName -Destination $to -Force }
  }
}

function Stop-TargetApp([string]$tgt) {
  $exe = Join-Path $tgt '知行台.exe'
  try {
    Get-Process -Name '知行台' -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        if ($_.Path -and ([IO.Path]::GetFullPath($_.Path) -ieq [IO.Path]::GetFullPath($exe))) {
          $_.Kill(); $_.WaitForExit(4000) | Out-Null
        }
      } catch { }
    }
  } catch { }
}

function New-Shortcut([string]$lnk, [string]$exe, [string]$wd) {
  try {
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($lnk)
    $sc.TargetPath = $exe
    $sc.WorkingDirectory = $wd
    $sc.Description = '知行台'
    $icon = Join-Path $wd 'app.ico'
    $sc.IconLocation = ($(if (Test-Path -LiteralPath $icon) { $icon } else { $exe })) + ',0'
    $sc.Save()
  } catch { }
}

function Get-Ver([string]$dir) {
  $vf = Join-Path $dir 'VERSION'
  if (Test-Path -LiteralPath $vf) { return (Get-Content -LiteralPath $vf -Raw).Trim() }
  $vj = Join-Path $dir 'app\js\version.js'
  if (Test-Path -LiteralPath $vj) {
    $t = Get-Content -LiteralPath $vj -Raw -Encoding UTF8
    $m = [regex]::Match($t, "ZXT_WEB_VERSION\s*=\s*'([^']+)'")
    if ($m.Success) { return $m.Groups[1].Value }
  }
  return '0.0'
}

$tmpRoot = Join-Path $env:TEMP ('zxt-cli-install-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmpRoot | Out-Null
$backupDir = Join-Path $tmpRoot 'backup'
$installed = $false
try {
  $src = ''
  if ($Zip) {
    if (-not (Test-Path -LiteralPath $Zip)) { throw ("找不到 zip：" + $Zip) }
    $ext = Join-Path $tmpRoot 'unpack'
    Say ("解压安装包：" + (Resolve-Path -LiteralPath $Zip).Path)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path -LiteralPath $Zip).Path, $ext)
    if (Test-Path -LiteralPath (Join-Path $ext '知行台.exe')) { $src = $ext }
    else {
      $sub = @(Get-ChildItem -LiteralPath $ext -Directory | Select-Object -First 1 -ExpandProperty FullName)
      if ($sub.Count -gt 0 -and (Test-Path -LiteralPath (Join-Path $sub[0] '知行台.exe'))) { $src = $sub[0] }
    }
  } elseif ($SourceDir) {
    if (-not (Test-Path -LiteralPath $SourceDir)) { throw ("找不到目录：" + $SourceDir) }
    $src = (Resolve-Path -LiteralPath $SourceDir).Path
  } else {
    $zips = @(Get-ChildItem -LiteralPath (Join-Path $root 'dist') -Filter 'zhixingtai-*-win-x64.zip' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
    if ($zips.Count -eq 0) { throw 'dist 里没有 zhixingtai-*-win-x64.zip：用 -Zip 或 -SourceDir 指定安装来源。' }
    $Zip = $zips[0].FullName
    $ext = Join-Path $tmpRoot 'unpack'
    Say ("解压安装包：" + $Zip)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($Zip, $ext)
    if (Test-Path -LiteralPath (Join-Path $ext '知行台.exe')) { $src = $ext }
  }
  if (-not $src -or -not (Test-Path -LiteralPath (Join-Path $src '知行台.exe')) -or -not (Test-Path -LiteralPath (Join-Path $src 'app\index.html'))) {
    throw '安装来源不完整：需要根目录有 知行台.exe 和 app\index.html'
  }
  $ver = Get-Ver $src
  Say ("开始安装 v$ver → $Target")

  Stop-TargetApp $Target
  $hadExisting = (Test-Path -LiteralPath $Target) -and (@(Get-ChildItem -LiteralPath $Target -Force).Count -gt 0)
  if ($hadExisting) {
    Say '备份现有安装目录…'
    Copy-Tree $Target $backupDir
  }
  try {
    New-Item -ItemType Directory -Force -Path $Target | Out-Null
    Copy-Tree $src $Target
    # 安装目录里没有自带安装器时，补一份本仓库编译好的
    $destInst = Join-Path $Target '知行台安装器.exe'
    if (-not (Test-Path -LiteralPath $destInst)) {
      foreach ($cand in @((Join-Path $root 'installer\bin\知行台安装器.exe'), (Join-Path $root 'dist\知行台安装器.exe'))) {
        if (Test-Path -LiteralPath $cand) { Copy-Item -LiteralPath $cand -Destination $destInst -Force; break }
      }
    }
    if (-not $NoSystem) {
      if (-not $NoDesktop) {
        New-Shortcut (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) '知行台.lnk') (Join-Path $Target '知行台.exe') $Target
      }
      if (-not $NoStartMenu) {
        $sd = Join-Path ([Environment]::GetFolderPath('Programs')) '知行台'
        New-Item -ItemType Directory -Force -Path $sd | Out-Null
        New-Shortcut (Join-Path $sd '知行台.lnk') (Join-Path $Target '知行台.exe') $Target
      }
      $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\Zhixingtai')
      if ($k) {
        try {
          $k.SetValue('DisplayName', '知行台')
          $k.SetValue('DisplayVersion', $ver)
          $k.SetValue('Publisher', '知行台')
          $k.SetValue('InstallLocation', $Target)
          $k.SetValue('DisplayIcon', (Join-Path $Target 'app.ico') + ',0')
          $k.SetValue('UninstallString', '"' + (Join-Path $Target '知行台安装器.exe') + '" --uninstall')
          $k.SetValue('QuietUninstallString', '"' + (Join-Path $Target '知行台安装器.exe') + '" --uninstall /quiet')
          $k.SetValue('NoModify', 1, [Microsoft.Win32.RegistryValueKind]::DWord)
          $k.SetValue('NoRepair', 1, [Microsoft.Win32.RegistryValueKind]::DWord)
        } finally { $k.Close() }
      }
    }
    $installed = $true
  } catch {
    if ($hadExisting -and (Test-Path -LiteralPath $backupDir)) {
      Write-Host '[!] 安装失败，正在回滚…' -ForegroundColor Yellow
      try {
        if (Test-Path -LiteralPath $Target) { Get-ChildItem -LiteralPath $Target -Force | Remove-Item -Recurse -Force }
        Copy-Tree $backupDir $Target
      } catch { }
    }
    throw
  }
  Say ("[OK] 已安装 v$ver 到 $Target（$((Get-ChildItem -LiteralPath $Target -Recurse -File).Count) 个文件）") -ForegroundColor Green
  if ($Launch) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = Join-Path $Target '知行台.exe'
    $psi.WorkingDirectory = $Target
    $psi.UseShellExecute = $true
    [void][System.Diagnostics.Process]::Start($psi)
    Say '已启动知行台。'
  }
  exit 0
} catch {
  Write-Host ("[X] 安装失败：" + $_.Exception.Message) -ForegroundColor Red
  exit 1
} finally {
  try { if (Test-Path -LiteralPath $tmpRoot) { Remove-Item -LiteralPath $tmpRoot -Recurse -Force } } catch { }
}