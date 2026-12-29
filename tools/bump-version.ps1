# 版本号单一来源：改 VERSION 一个文件，网页层 ?v=、version.js、外壳版本、RestLab 断言全部跟着变
# 用法：powershell -File tools\bump-version.ps1            （读 VERSION）
#       powershell -File tools\bump-version.ps1 -Version 5.71
# v5.91 起自动同步：
#   VERSION / app\js\version.js / app 下所有 html/css/js 的 ?v=xxxx
#   shell\AssemblyInfo.cs（5.xx.0.0）
#   shell\LocalServer.cs（ApiVersion 与 MCP serverInfo.version）
#   tests\restlab\RestLab.cs（ver= / serverInfo.version / CurrentVersionText 断言）
# 仍需手动改的只有文档里的说明文字。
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

function Write-Utf8NoBom([string]$path, [string]$text) {
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
}

Write-Utf8NoBom $verFile $Version
$tag = $Version -replace '\.', ''
Write-Host "目标版本：$Version（页面缓存标记 ?v=$tag）"

# 网页层版本号单一来源：同步写进 app/js/version.js，界面右下角显示的就是它
$verJs = Join-Path $root 'app\js\version.js'
if (Test-Path -LiteralPath $verJs) {
  $vj = [System.IO.File]::ReadAllText($verJs)
  $vj2 = [regex]::Replace($vj, "window\.ZXT_WEB_VERSION\s*=\s*'[^']*'", "window.ZXT_WEB_VERSION = '$Version'")
  if ($vj2 -ne $vj) {
    Write-Utf8NoBom $verJs $vj2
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
    Write-Utf8NoBom $f.FullName $new
    Write-Host ("  {0}：{1} 处" -f $f.Name, $hits)
    $total += $hits
  }
}
Write-Host "[OK] 共更新 $total 处缓存标记" -ForegroundColor Green

# 外壳程序集版本：AssemblyVersion / AssemblyFileVersion → x.y.0.0
$asm = Join-Path $root 'shell\AssemblyInfo.cs'
if (Test-Path -LiteralPath $asm) {
  $a = [System.IO.File]::ReadAllText($asm)
  $a2 = [regex]::Replace($a, '(\[assembly:\s*Assembly(?:File)?Version\(")\d+(?:\.\d+){3}("\)\])', ('${1}' + $Version + '.0.0${2}'))
  if ($a2 -ne $a) { Write-Utf8NoBom $asm $a2; Write-Host "  shell\AssemblyInfo.cs：$Version.0.0" }
}

# 外壳本地服务版本：ApiVersion 常量 + MCP serverInfo.version 字面量
$ls = Join-Path $root 'shell\LocalServer.cs'
if (Test-Path -LiteralPath $ls) {
  $l = [System.IO.File]::ReadAllText($ls)
  $l2 = [regex]::Replace($l, '(ApiVersion\s*=\s*")\d+\.\d+(")', ('${1}' + $Version + '${2}'))
  $l2 = [regex]::Replace($l2, '\\"version\\":\\"\d+\.\d+\\"', ('\"version\":\"' + $Version + '\"'))
  if ($l2 -ne $l) { Write-Utf8NoBom $ls $l2; Write-Host "  shell\LocalServer.cs：ApiVersion / MCP serverInfo.version = $Version" }
}

# RestLab 断言：响应头 ver=、MCP version、Updater CurrentVersionText 断言与相邻说明
$lab = Join-Path $root 'tests\restlab\RestLab.cs'
if (Test-Path -LiteralPath $lab) {
  $r = [System.IO.File]::ReadAllText($lab)
  $r2 = [regex]::Replace($r, 'ver=\d+\.\d+', ('ver=' + $Version))
  $r2 = [regex]::Replace($r2, '\\"version\\":\\"\d+\.\d+\\"', ('\"version\":\"' + $Version + '\"'))
  $r2 = [regex]::Replace($r2, 'curVer == "\d+\.\d+"', ('curVer == "' + $Version + '"'))
  $r2 = [regex]::Replace($r2, '读程序集版本 = \d+\.\d+', ('读程序集版本 = ' + $Version))
  $r2 = [regex]::Replace($r2, 'Updater 类型存在（外壳 \d+\.\d+）', ('Updater 类型存在（外壳 ' + $Version + '）'))
  $r2 = [regex]::Replace($r2, '新 MCP 地址可用（版本 \d+\.\d+）', ('新 MCP 地址可用（版本 ' + $Version + '）'))
  if ($r2 -ne $r) { Write-Utf8NoBom $lab $r2; Write-Host "  tests\restlab\RestLab.cs：版本断言 = $Version" }
}

Write-Host "[OK] 版本号已同步到 VERSION / version.js / ?v= / AssemblyInfo / LocalServer / RestLab" -ForegroundColor Green
Write-Host "别忘了同步文档里的版本与数字：" -ForegroundColor Yellow
Write-Host "  README.md  使用说明-桌面版.md  更新日志-历史.md  REST接口说明.md  shell\README.md  优化方案.md"