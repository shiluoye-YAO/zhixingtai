# 编译「知行台安装器.exe」：把应用打包成内嵌 zip（资源名 ZxtPayload.zip）再编译 WinForms 安装器
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File installer\build-installer.ps1
#       → 默认从安装目录 %LOCALAPPDATA%\Programs\Zhixingtai 取应用文件（排除 知行台安装器.exe）
#   powershell -NoProfile -ExecutionPolicy Bypass -File installer\build-installer.ps1 -SourceDir dist\stage-5.91
#   powershell -NoProfile -ExecutionPolicy Bypass -File installer\build-installer.ps1 -PayloadZip dist\zhixingtai-5.91-win-x64.zip
# 输出：installer\bin\知行台安装器.exe（同时复制一份到 dist\知行台安装器.exe）
param(
  [string]$SourceDir = '',
  [string]$PayloadZip = '',
  [string]$Out = '',
  [switch]$NoDistCopy
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$verFile = Join-Path $root 'VERSION'
$ver = if (Test-Path -LiteralPath $verFile) { (Get-Content -LiteralPath $verFile -Raw).Trim() } else { '0.0' }
if ($ver -notmatch '^\d+\.\d+$') { throw ("VERSION 格式不对：" + $ver) }
if (-not $Out) { $Out = Join-Path $PSScriptRoot 'bin\知行台安装器.exe' }
$outDir = Split-Path -Parent $Out
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function Find-Csc {
  if ($env:ZXT_CSC -and (Test-Path -LiteralPath $env:ZXT_CSC)) { return $env:ZXT_CSC }
  $cands = @()
  if ($env:LOCALAPPDATA) {
    $cands += (Join-Path $env:LOCALAPPDATA 'Zhixingtai\tools\roslyn\csc.exe')
    $cands += (Join-Path $env:TEMP 'zxt-roslyn\csc.exe')
  }
  foreach ($c in $cands) { if (Test-Path -LiteralPath $c) { return $c } }
  $tmp = @(Get-ChildItem -LiteralPath (Join-Path $env:TEMP 'zxt-roslyn') -Filter 'csc.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName)
  if ($tmp.Count -gt 0) { return $tmp[0] }
  return $null
}
$csc = Find-Csc
if (-not $csc) { throw '找不到 Roslyn 的 csc.exe：先跑一次 shell\build.ps1（会自动下载到 %LOCALAPPDATA%\Zhixingtai\tools\roslyn）。' }

$tmpDir = Join-Path $env:TEMP ('zxt-installer-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
try {
  if (-not $PayloadZip) {
    if (-not $SourceDir) {
      $SourceDir = Join-Path $env:LOCALAPPDATA 'Programs\Zhixingtai'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $SourceDir '知行台.exe'))) { throw ("应用目录不对（缺 知行台.exe）：" + $SourceDir) }
    if (-not (Test-Path -LiteralPath (Join-Path $SourceDir 'app\index.html'))) { throw ("应用目录不对（缺 app\index.html）：" + $SourceDir) }
    $PayloadZip = Join-Path $tmpDir 'payload.zip'
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $fs = [IO.File]::Open($PayloadZip, [IO.FileMode]::Create)
    $zip = New-Object IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create, $false, [Text.Encoding]::UTF8)
    try {
      $srcFull = [IO.Path]::GetFullPath($SourceDir).TrimEnd('\')
      $files = Get-ChildItem -LiteralPath $srcFull -Recurse -File | Where-Object {
        $_.Name -ne '知行台安装器.exe' -and $_.Name -notlike '*.log' -and $_.FullName -notmatch '\\_backups\\'
      }
      foreach ($f in $files) {
        $rel = $f.FullName.Substring($srcFull.Length + 1).Replace('\', '/')
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $rel, [IO.Compression.CompressionLevel]::Optimal)
      }
    } finally {
      $zip.Dispose()
      $fs.Dispose()
    }
    Write-Host ("已打包内嵌应用资源：{0}（{1} 个文件，{2:N1} KB）" -f $PayloadZip, (Get-ChildItem -LiteralPath $srcFull -Recurse -File | Where-Object { $_.Name -ne '知行台安装器.exe' -and $_.Name -notlike '*.log' -and $_.FullName -notmatch '\\_backups\\' }).Count, ((Get-Item $PayloadZip).Length / 1KB))
  } else {
    if (-not (Test-Path -LiteralPath $PayloadZip)) { throw ("找不到 zip：" + $PayloadZip) }
    $PayloadZip = (Resolve-Path -LiteralPath $PayloadZip).Path
    Write-Host ("直接使用已有 zip 作为内嵌资源：" + $PayloadZip)
  }

  $verParts = $ver.Split('.')
  $ver4 = "{0}.{1}.0.0" -f $verParts[0], $verParts[1]
  $infoFile = Join-Path $tmpDir 'VersionInfo.cs'
  $infoSrc = @"
using System.Reflection;
[assembly: AssemblyTitle("知行台安装程序")]
[assembly: AssemblyDescription("知行台安装器 / 卸载器")]
[assembly: AssemblyCompany("知行台")]
[assembly: AssemblyProduct("知行台")]
[assembly: AssemblyCopyright("本地自用")]
[assembly: AssemblyVersion("$ver4")]
[assembly: AssemblyFileVersion("$ver4")]
"@
  [IO.File]::WriteAllText($infoFile, $infoSrc, (New-Object Text.UTF8Encoding($false)))

  $mainCs = Join-Path $PSScriptRoot 'Installer.cs'
  $icon = Join-Path $root 'app.ico'
  $args = @('/nologo', '/codepage:65001', '/target:winexe', '/optimize+', ('/out:' + $Out),
    ('/resource:' + $PayloadZip + ',ZxtPayload.zip'),
    '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll',
    '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll')
  if (Test-Path -LiteralPath $icon) { $args += ('/win32icon:' + $icon) }
  $args += $mainCs
  $args += $infoFile
  if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Force }
  $outText = & $csc @args 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Out)) {
    throw ("安装器编译失败：`n" + $outText)
  }
  $item = Get-Item -LiteralPath $Out
  Write-Host ("[OK] 安装器已生成：{0}（{1:N1} KB）" -f $Out, ($item.Length / 1KB)) -ForegroundColor Green

  $zi = Join-Path $root 'dist'
  New-Item -ItemType Directory -Force -Path $zi | Out-Null
  $distOut = Join-Path $zi '知行台安装器.exe'
  if (-not $NoDistCopy -and ([IO.Path]::GetFullPath($Out) -ne [IO.Path]::GetFullPath($distOut))) {
    Copy-Item -LiteralPath $Out -Destination $distOut -Force
    Write-Host ("已复制到：" + $distOut)
  }
} finally {
  try { Remove-Item -LiteralPath $tmpDir -Recurse -Force } catch { }
}