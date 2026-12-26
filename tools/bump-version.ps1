# 版本号单一来源：改 VERSION 一个文件，其余 ?v= 全部跟着变
# 用法：powershell -File tools\bump-version.ps1            （读 VERSION）
#       powershell -File tools\bump-version.ps1 -Version 5.71
param([string]$Version)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$verFile = Join-Path $root 'VERSION'

if (-not $Version) {
  if (-not (Test-Path $verFile)) { Write-Host "[X] 找不到 VERSION 文件" -ForegroundColor Red; exit 1 }
  $Version = (Get-Content -LiteralPath $verFile -Raw).Trim()
}

if ($Version -notmatch '^\d+\.\d+$') {
  Write-Host "[X] 版本号要写成 5.70 这种两位格式：$Version" -ForegroundColor Red
  exit 1
}

[System.IO.File]::WriteAllText($verFile, $Version, (New-Object System.Text.UTF8Encoding($false)))
$tag = $Version -replace '\.', ''
Write-Host "目标版本：$Version（页面缓存标记 ?v=$tag）"

# 网页层版本号单一来源：同步写进 app/js/version.js，界面右下角显示的就是它
$verJs = Join-Path $root 'app\js\version.js'
if (Test-Path -LiteralPath $verJs) {
  $vj = [System.IO.File]::ReadAllText($verJs)
  $vj2 = [regex]::Replace($vj, "window\.ZXT_WEB_VERSION\s*=\s*'[^']*'", "window.ZXT_WEB_VERSION = '$Version'")
  if ($vj2 -ne $vj) {
    [System.IO.File]::WriteAllText($verJs, $vj2, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "  version.js：ZXT_WEB_VERSION = $Version"
  }
}

$app = Join-Path $root 'app'
$files = Get-ChildItem -LiteralPath $app -Recurse -File -Include *.html, *.css, *.js |
  Where-Object { $_.FullName -notmatch '\\vendor\\' -and $_.Name -notmatch 'min\.js$' }

$total = 0
foreach ($f in $files) {
  $c = Get-Content -LiteralPath $f.FullName -Raw -Encoding utf8
  if ($c -notmatch '\?v=\d+') { continue }
  $new = [regex]::Replace($c, '\?v=\d+', "?v=$tag")
  $hits = ([regex]::Matches($c, '\?v=\d+')).Count
  if ($new -ne $c) {
    [System.IO.File]::WriteAllText($f.FullName, $new, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host ("  {0}：{1} 处" -f $f.Name, $hits)
    $total += $hits
  }
}

Write-Host "[OK] 共更新 $total 处缓存标记" -ForegroundColor Green
Write-Host "别忘了同时改两份文档里的版本号：" -ForegroundColor Yellow
Write-Host "  使用说明-桌面版.md  更新日志-历史.md"