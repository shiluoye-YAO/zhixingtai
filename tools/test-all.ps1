# 知行台 一键全测（v5.87 起）
#
# 跑三件事：
#   1) Node 单元测试：tests\*.test.js 全部 19 个（紧急度、四象限、健康检测、回收站包装、流式调用、全权多轮、本地 API、zxt 命令行、任务页分段渲染、完整备份包 .zxpack、搜索索引、页面插件 API、更新界面状态机、自建同步服务、跨平台本机服务、跨平台手机传文件、桌面端自动更新模块、macOS 自动更新模块、Linux 解压版自动更新模块），共 1344 项断言
#   2) 编译外壳（仅 Windows）：shell\build.ps1 → shell\bin\知行台.exe（找不到 WebView2 DLL 会自动从 nuget 下载，干净机器/CI 也能编）
#   3) RestLab 本地服务集成测试（仅 Windows）：反射起 LocalServer 真走 127.0.0.1 的 HTTP，
#      验 35 个 REST 接口、MCP 32 工具 / 7 资源 / 5 提示词、只读模式、4 MB 请求体 413 上限、写接口限流 429、换令牌、OpenAPI、审计，
#      以及 v5.90 检查更新/一键升级（本机 stub HTTP：拉 Release、下载解压、版本比较、路径穿越拦截、坏包/404 处理）
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\test-all.ps1
#       本机全套（要装好知行台：外壳编译要用安装目录里的 WebView2 DLL；zxt 命令行测试只在 Windows 上跑）
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\test-all.ps1 -SkipShell
#       只跑 Node 单测（GitHub Actions 的 CI 用这个；不需要装知行台、不需要 WebView2；Linux/macOS 上 zxt 测试会自己跳过）
#   pwsh -File tools\test-all.ps1 -SkipShell
#
# 退出码：全部通过 0；任何一项失败 1。
param(
  [switch]$SkipShell
)

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location -LiteralPath $root

$results = New-Object System.Collections.ArrayList
function Add-Result([string]$name, [bool]$ok, [string]$detail) {
  [void]$results.Add((New-Object psobject -Property @{ Name = $name; Ok = $ok; Detail = $detail; Sha = '' }))
  $tag = if ($ok) { 'PASS' } else { 'FAIL' }
  Write-Host ("[{0}] {1}  {2}" -f $tag, $name, $detail)
}

function Find-Node {
  if ($env:ZXT_NODE -and (Test-Path -LiteralPath $env:ZXT_NODE)) { return $env:ZXT_NODE }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  $cands = @()
  if ($env:ProgramFiles) { $cands += (Join-Path $env:ProgramFiles 'nodejs\node.exe') }
  if (${env:ProgramFiles(x86)}) { $cands += (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe') }
  if ($env:LOCALAPPDATA) {
    $cands += (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
    $rt = Join-Path $env:LOCALAPPDATA 'Doubao\User Data\sandbox_runtime\bases'
    if (Test-Path -LiteralPath $rt) {
      $hit = @(Get-ChildItem -LiteralPath $rt -Filter 'node.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName)
      if ($hit.Count -gt 0) { $cands += $hit[0] }
    }
  }
  foreach ($c in $cands) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  return $null
}

# ---------- 1/3 Node 单元测试 ----------
Write-Host ''
Write-Host '== 1/3 Node 单元测试 =='
$node = Find-Node
if (-not $node) {
  Add-Result 'node 可用' $false '找不到 node.exe（装 Node.js，或设环境变量 ZXT_NODE 指向 node.exe）'
} else {
  Write-Host "  node: $node"
  $testDir = Join-Path $root 'tests'
  $tests = @(Get-ChildItem -LiteralPath $testDir -Filter '*.test.js' -File | Sort-Object Name)
  if ($tests.Count -eq 0) {
    Add-Result 'tests\*.test.js' $false 'tests 目录里没找到测试文件'
  } else {
    foreach ($t in $tests) {
      $out = & $node $t.FullName 2>&1 | Out-String
      $code = $LASTEXITCODE
      $lines = @($out.Trim() -split "`r?`n" | Where-Object { $_.Trim() -ne '' })
      $last = if ($lines.Count -gt 0) { $lines[$lines.Count - 1].Trim() } else { '（没有输出）' }
      if ($code -ne 0 -and $lines.Count -gt 1) { $last = (@($lines | Select-Object -Last 3) -join ' | ') }
      Add-Result ("Node · " + $t.Name) ($code -eq 0) $last
    }
  }
}

# ---------- 2/3 外壳编译 + 3/3 RestLab ----------
$isWin = ($env:OS -eq 'Windows_NT')
if ($SkipShell) {
  Write-Host ''
  Write-Host '== 2/3 外壳编译：已用 -SkipShell 跳过 =='
  Write-Host '== 3/3 RestLab：已用 -SkipShell 跳过（CI 模式）=='
} elseif (-not $isWin) {
  Write-Host ''
  Write-Host '== 2/3 外壳编译：不是 Windows，跳过 =='
  Write-Host '== 3/3 RestLab：不是 Windows，跳过 =='
} else {
  Write-Host ''
  Write-Host '== 2/3 编译外壳（shell\build.ps1）=='
  $exe = Join-Path $root 'shell\bin\知行台.exe'
  $buildOk = $false
  $buildDetail = ''
  try {
    $buildOut = & (Join-Path $root 'shell\build.ps1') 2>&1 | Out-String
    $buildOk = Test-Path -LiteralPath $exe
    $bLines = @($buildOut.Trim() -split "`r?`n" | Where-Object { $_.Trim() -ne '' })
    $buildDetail = if ($bLines.Count -gt 0) { $bLines[$bLines.Count - 1].Trim() } else { '' }
  } catch {
    $buildOk = $false
    $buildDetail = [string]$_.Exception.Message
  }
  Add-Result '外壳编译' $buildOk $buildDetail

  Write-Host '== 3/3 RestLab（本地服务反射集成测试）=='
  if (-not $buildOk) {
    Add-Result 'RestLab' $false '外壳没编译出来，先修上面的编译错误'
  } else {
    $csc = Join-Path $env:LOCALAPPDATA 'Zhixingtai\tools\roslyn\csc.exe'
    if (-not (Test-Path -LiteralPath $csc)) {
      $alt = @(Get-ChildItem -LiteralPath (Join-Path $env:TEMP 'zxt-roslyn') -Filter 'csc.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName)
      if ($alt.Count -gt 0) { $csc = $alt[0] }
    }
    if (-not (Test-Path -LiteralPath $csc)) {
      Add-Result 'RestLab' $false "找不到 Roslyn 编译器 csc.exe（$csc）；先单独跑一次 shell\build.ps1 会自动下载"
    } else {
      $labDir = Join-Path $env:TEMP 'zxt-restlab'
      New-Item -ItemType Directory -Force -Path $labDir | Out-Null
      $labExe = Join-Path $labDir 'RestLab.exe'
      if (Test-Path -LiteralPath $labExe) { Remove-Item -LiteralPath $labExe -Force }
      $src = Join-Path $root 'tests\restlab\RestLab.cs'
      $cscOut = & $csc '/nologo' '/codepage:65001' '/target:exe' ("/out:" + $labExe) ("/r:" + $exe) '/r:System.dll' '/r:System.Core.dll' '/r:System.Web.Extensions.dll' '/r:System.IO.Compression.dll' '/r:System.IO.Compression.FileSystem.dll' $src 2>&1 | Out-String
      $cscCode = $LASTEXITCODE
      if ($cscCode -ne 0 -or -not (Test-Path -LiteralPath $labExe)) {
        Add-Result 'RestLab 编译' $false ($cscOut.Trim() -replace "`r?`n", ' | ')
      } else {
        Push-Location -LiteralPath $labDir
        try {
          $runOut = & $labExe $exe 2>&1 | Out-String
          $runCode = $LASTEXITCODE
        } finally {
          Pop-Location
        }
        $passN = ([regex]::Matches($runOut, '(?m)^PASS ')).Count
        $failN = ([regex]::Matches($runOut, '(?m)^FAIL ')).Count
        $fails = @($runOut -split "`r?`n" | Where-Object { $_ -like 'FAIL *' } | Select-Object -First 5)
        $detail = "$passN 项通过 / $failN 项失败"
        if ($fails.Count -gt 0) { $detail += "；" + ($fails -join '；') }
        Add-Result 'RestLab（35 REST + MCP 32 工具/7 资源/5 提示词 + 413 + OpenAPI + 审计 + 检查更新/升级）' ($runCode -eq 0 -and $failN -eq 0 -and $passN -gt 0) $detail
      }
    }
  }
}

# ---------- 汇总 ----------
$total = $results.Count
$failed = @($results | Where-Object { -not $_.Ok })
Write-Host ''
Write-Host ("== 汇总：共 {0} 项，通过 {1}，失败 {2} ==" -f $total, ($total - $failed.Count), $failed.Count)
if ($failed.Count -gt 0) {
  foreach ($f in $failed) { Write-Host ("  FAIL  {0}  {1}" -f $f.Name, $f.Detail) }
  exit 1
}
exit 0