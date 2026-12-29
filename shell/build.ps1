# 知行台桌面外壳 构建脚本（C# / .NET Framework 4.x + WebView2 WinForms）
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File shell\build.ps1
#       只编译，产物在 shell\bin\知行台.exe
#   powershell -NoProfile -ExecutionPolicy Bypass -File shell\build.ps1 -Deploy
#       编完直接覆盖安装目录里的 知行台.exe（会先关掉正在跑的知行台）
#
# 编译器：Roslyn csc（Microsoft.Net.Compilers.Toolset 包里的 tasks\net472\csc.exe）。
#   源码用的是新版 C# 写法（文件级 namespace），系统自带的 .NET 4.x csc 编不过。
#   依次找：%LOCALAPPDATA%\Zhixingtai\tools\roslyn\csc.exe → %TEMP%\zxt-roslyn\... → 都没有就从 nuget 下载。
# 引用：.NET Framework 4.x 自带程序集 + System.Speech（GAC）+ 安装目录里的 WebView2 DLL。
param(
  [switch]$Deploy,
  [string]$OutDir
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
if (-not $OutDir) { $OutDir = Join-Path $here 'bin' }

$fw = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$inst = Join-Path $env:LOCALAPPDATA 'Programs\Zhixingtai'

# ---------- 1. Roslyn 编译器 ----------
$roslynPersist = Join-Path $env:LOCALAPPDATA 'Zhixingtai\tools\roslyn\csc.exe'
$csc = @(
  $roslynPersist,
  (Join-Path $env:TEMP 'zxt-roslyn\x\tasks\net472\csc.exe')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

if (-not $csc) {
  Write-Host '[1/4] 本机没有 Roslyn 编译器，从 nuget 下载 Microsoft.Net.Compilers.Toolset …'
  $dir = Join-Path $env:LOCALAPPDATA 'Zhixingtai\tools\roslyn'
  $zip = Join-Path $env:TEMP 'zxt-roslyn-toolset.zip'
  Invoke-WebRequest 'https://www.nuget.org/api/v2/package/Microsoft.Net.Compilers.Toolset' -OutFile $zip -UseBasicParsing
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $tmp = Join-Path $env:TEMP ('zxt-roslyn-' + [guid]::NewGuid().ToString('N').Substring(0, 6))
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $tmp)
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Copy-Item (Join-Path $tmp 'tasks\net472\*') $dir -Recurse -Force
  $csc = Join-Path $dir 'csc.exe'
}
if (-not (Test-Path -LiteralPath $csc)) { throw '找不到 csc.exe' }
Write-Host "[1/4] 编译器：$csc"

# ---------- 2. 引用 ----------
# v5.90：WebView2 DLL 不只认安装目录，找不到就从 nuget 下 Microsoft.Web.WebView2 解到本机缓存，
# 这样没装过知行台的干净机器（CI、新电脑）也能直接编译外壳。
$wv2core = Join-Path $inst 'Microsoft.Web.WebView2.Core.dll'
$wv2wf = Join-Path $inst 'Microsoft.Web.WebView2.WinForms.dll'
if (-not (Test-Path -LiteralPath $wv2core) -or -not (Test-Path -LiteralPath $wv2wf)) {
  $wvCache = Join-Path $env:LOCALAPPDATA 'Zhixingtai\tools\webview2'
  $wv2core = Join-Path $wvCache 'Microsoft.Web.WebView2.Core.dll'
  $wv2wf = Join-Path $wvCache 'Microsoft.Web.WebView2.WinForms.dll'
  if (-not (Test-Path -LiteralPath $wv2core) -or -not (Test-Path -LiteralPath $wv2wf)) {
    Write-Host '[1/4] 本机没有 WebView2 DLL，从 nuget 下载 Microsoft.Web.WebView2 …'
    $wvPkg = (Invoke-WebRequest 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/index.json' -UseBasicParsing).Content | ConvertFrom-Json
    $wvVer = $wvPkg.versions[$wvPkg.versions.Count - 1]
    $wvZip = Join-Path $env:TEMP 'zxt-webview2.zip'
    Invoke-WebRequest ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{0}/microsoft.web.webview2.{0}.nupkg" -f $wvVer) -OutFile $wvZip -UseBasicParsing
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $wvTmp = Join-Path $env:TEMP ('zxt-wv2-' + [guid]::NewGuid().ToString('N').Substring(0, 6))
    [IO.Compression.ZipFile]::ExtractToDirectory($wvZip, $wvTmp)
    New-Item -ItemType Directory -Force -Path $wvCache | Out-Null
    $wvLib = Join-Path $wvTmp 'lib\net462'
    if (-not (Test-Path -LiteralPath (Join-Path $wvLib 'Microsoft.Web.WebView2.Core.dll'))) {
      $hit = Get-ChildItem $wvTmp -Recurse -Filter 'Microsoft.Web.WebView2.Core.dll' | Where-Object { $_.FullName -match 'net4' } | Select-Object -First 1
      if ($hit) { $wvLib = $hit.DirectoryName }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $wvLib 'Microsoft.Web.WebView2.Core.dll'))) { throw 'WebView2 包里找不到 Microsoft.Web.WebView2.Core.dll' }
    Copy-Item -LiteralPath (Join-Path $wvLib 'Microsoft.Web.WebView2.Core.dll') -Destination $wvCache -Force
    Copy-Item -LiteralPath (Join-Path $wvLib 'Microsoft.Web.WebView2.WinForms.dll') -Destination $wvCache -Force
    $wvLoader = Get-ChildItem $wvTmp -Recurse -Filter 'WebView2Loader.dll' | Where-Object { $_.FullName -match 'win-x64' } | Select-Object -First 1
    if ($wvLoader) { Copy-Item -LiteralPath $wvLoader.FullName -Destination $wvCache -Force }
    Remove-Item -LiteralPath $wvTmp -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "[1/4] 已缓存 WebView2 $wvVer 到 $wvCache"
  }
}
$speech = Get-ChildItem (Join-Path $env:WINDIR 'Microsoft.NET\assembly\GAC_MSIL\System.Speech') -Recurse -Filter 'System.Speech.dll' -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $speech) {
  # CI（windows-latest）或只装了 Build Tools 的机器：GAC 里可能没有，改找 Reference Assemblies / Framework 目录
  $speechCands = @(
    (Get-ChildItem 'C:\Program Files (x86)\Reference Assemblies\Microsoft\Framework\.NETFramework' -Directory -ErrorAction SilentlyContinue |
      Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'System.Speech.dll' }),
    (Join-Path $fw 'System.Speech.dll'),
    (Join-Path $fw 'WPF\System.Speech.dll')
  ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
  if ($speechCands) { $speech = @($speechCands)[0] }
}
if (-not $speech) { throw '找不到 System.Speech.dll' }

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$exe = Join-Path $OutDir '知行台.exe'

# ---------- 3. 编译 ----------
Write-Host '[2/4] 编译 C# 外壳 …'
# v5.97：先生成 app/ 完整性常量（排除 app/js/keys.local.js），编译进外壳
node (Join-Path $root 'tools\gen-app-integrity.js') --cs (Join-Path $here 'AppIntegrity.g.cs')
if ($LASTEXITCODE -ne 0) { throw '生成 app 完整性清单失败' }
$cscArgs = @(
  '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output', '/langversion:latest', '/unsafe+',
  "/out:$exe",
  "/win32icon:$(Join-Path $root 'app.ico')",
  "/win32manifest:$(Join-Path $here 'app.manifest')",
  "/r:$fw\System.dll", "/r:$fw\System.Core.dll", "/r:$fw\System.Drawing.dll", "/r:$fw\System.Windows.Forms.dll",
  "/r:$fw\System.Security.dll", "/r:$fw\System.Web.Extensions.dll", "/r:$fw\System.IO.Compression.dll", "/r:$fw\System.IO.Compression.FileSystem.dll", "/r:$speech",
  "/r:$wv2core", "/r:$wv2wf",
  (Join-Path $here 'Program.cs'), (Join-Path $here 'MainForm.cs'), (Join-Path $here 'LocalServer.cs'),
  (Join-Path $here 'PhoneServer.cs'), (Join-Path $here 'ShotOverlay.cs'), (Join-Path $here 'ProxyBridge.cs'),
  (Join-Path $here 'Updater.cs'), (Join-Path $here 'AppIntegrity.cs'), (Join-Path $here 'AppIntegrity.g.cs'), (Join-Path $here 'AssemblyInfo.cs')
)
& $csc @cscArgs
if ($LASTEXITCODE -ne 0) { throw "编译失败（exit $LASTEXITCODE）" }
$sz = [math]::Round((Get-Item -LiteralPath $exe).Length / 1KB, 1)
Write-Host "  已生成：$exe（$sz KB）"

# ---------- 4. 签名（有本机证书就签，没有跳过） ----------
Write-Host '[3/4] 签名 …'
$cert = Get-ChildItem Cert:\CurrentUser\My -ErrorAction SilentlyContinue |
  Where-Object { $_.Thumbprint -eq '61B179A614BEF44FFD82C9214BE818A417082BC1' } | Select-Object -First 1
if ($cert) {
  $sig = Get-AuthenticodeSignature -FilePath $exe
  if ($sig.Status -ne 'Valid') {
    try { Set-AuthenticodeSignature -FilePath $exe -Certificate $cert | Out-Null; Write-Host '  已用本机证书签名' }
    catch { Write-Host "  签名跳过：$($_.Exception.Message)" }
  } else { Write-Host '  签名有效' }
} else {
  Write-Host '  没有本机签名证书，跳过（安装时可能提示未知发布者）'
}

# ---------- 5. 部署 ----------
if ($Deploy) {
  Write-Host '[4/4] 覆盖安装目录 …'
  if (-not (Test-Path -LiteralPath (Join-Path $inst '知行台.exe'))) { throw "安装目录里没有 知行台.exe：$inst" }
  Get-Process 知行台 -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Milliseconds 600
  Copy-Item -LiteralPath $exe -Destination (Join-Path $inst '知行台.exe') -Force
  Write-Host "  已覆盖：$inst\知行台.exe"
} else {
  Write-Host '[4/4] 没加 -Deploy，只编译不覆盖安装目录'
}

Write-Host '完成'