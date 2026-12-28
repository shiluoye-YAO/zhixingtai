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
$wv2core = Join-Path $inst 'Microsoft.Web.WebView2.Core.dll'
$wv2wf = Join-Path $inst 'Microsoft.Web.WebView2.WinForms.dll'
if (-not (Test-Path -LiteralPath $wv2core)) { throw "找不到 WebView2 DLL，需要先装好知行台：$inst" }
$speech = Get-ChildItem (Join-Path $env:WINDIR 'Microsoft.NET\assembly\GAC_MSIL\System.Speech') -Recurse -Filter 'System.Speech.dll' -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $speech) { throw '找不到 System.Speech.dll' }

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$exe = Join-Path $OutDir '知行台.exe'

# ---------- 3. 编译 ----------
Write-Host '[2/4] 编译 C# 外壳 …'
$cscArgs = @(
  '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output', '/langversion:latest', '/unsafe+',
  "/out:$exe",
  "/win32icon:$(Join-Path $root 'app.ico')",
  "/win32manifest:$(Join-Path $here 'app.manifest')",
  "/r:$fw\System.dll", "/r:$fw\System.Core.dll", "/r:$fw\System.Drawing.dll", "/r:$fw\System.Windows.Forms.dll",
  "/r:$fw\System.Security.dll", "/r:$fw\System.Web.Extensions.dll", "/r:$speech",
  "/r:$wv2core", "/r:$wv2wf",
  (Join-Path $here 'Program.cs'), (Join-Path $here 'MainForm.cs'), (Join-Path $here 'LocalServer.cs'),
  (Join-Path $here 'PhoneServer.cs'), (Join-Path $here 'ShotOverlay.cs'), (Join-Path $here 'ProxyBridge.cs'),
  (Join-Path $here 'AssemblyInfo.cs')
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