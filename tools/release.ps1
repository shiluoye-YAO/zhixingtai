# 知行台 · 创建/更新 GitHub Release 并上传安装包 zip（幂等，可重复执行）
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\release.ps1
#       → 版本取 VERSION，zip 默认 dist\zhixingtai-<版本>-win-x64.zip，说明默认读 dist\release-notes-<tag>.md（没有就用 -Notes / 默认一句）
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\release.ps1 -Tag v5.91 -NotesFile 更新说明.md
# 常用参数：-Repo、-Title、-Zip、-NotesFile、-Notes、-ReplaceAsset（同名资产已存在时先删再传）、-CredTarget、-Draft
param(
  [string]$Tag = '',
  [string]$Title = '',
  [string]$Zip = '',
  [string]$NotesFile = '',
  [string]$Notes = '',
  [string]$Repo = 'shiluoye-YAO/zhixingtai',
  [string]$CredTarget = '',
  [switch]$ReplaceAsset,
  [switch]$Draft
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'gh-common.ps1')
if (-not $CredTarget) { $CredTarget = $script:ZxtGhCredTarget }
$repoRoot = Split-Path -Parent $PSScriptRoot
$verFile = Join-Path $repoRoot 'VERSION'
$ver = if (Test-Path -LiteralPath $verFile) { (Get-Content -LiteralPath $verFile -Raw).Trim() } else { '' }
if (-not $Tag) {
  if (-not $ver) { throw '没传 -Tag，也读不到 VERSION 文件' }
  $Tag = 'v' + $ver
}
$tagVer = $Tag.TrimStart('v', 'V')
if (-not $Title) { $Title = "知行台 $Tag" }
if (-not $Zip) { $Zip = Join-Path $repoRoot ("dist\zhixingtai-" + $tagVer + "-win-x64.zip") }
if (-not (Test-Path -LiteralPath $Zip)) { throw ("安装包不存在：" + $Zip) }
$zipInfo = Get-Item -LiteralPath $Zip
if ($zipInfo.Length -lt 100) { throw ("安装包太小（" + $zipInfo.Length + " 字节），拒绝上传：" + $Zip) }

$bodyText = ''
if ($Notes) { $bodyText = $Notes }
elseif ($NotesFile -and (Test-Path -LiteralPath $NotesFile)) { $bodyText = [IO.File]::ReadAllText($NotesFile, [Text.Encoding]::UTF8) }
else {
  $autoNotes = Join-Path $repoRoot ("dist\release-notes-" + $Tag + ".md")
  if (Test-Path -LiteralPath $autoNotes) { $bodyText = [IO.File]::ReadAllText($autoNotes, [Text.Encoding]::UTF8) }
  else { $bodyText = "知行台 $Tag" }
}
if (-not $bodyText.Trim()) { $bodyText = "知行台 $Tag" }

$tok = Get-ZxtGitHubToken -CredTarget $CredTarget
Write-Host ("令牌来源：" + $script:ZxtGhTokenSource)
$H = Get-ZxtGitHubHeaders -Token $tok -UserAgent 'zxt-release'
$api = "https://api.github.com/repos/$Repo"

$rel = $null
try {
  $rel = Invoke-ZxtGitHub -Method 'GET' -Url ("$api/releases/tags/" + [uri]::EscapeDataString($Tag)) -Headers $H -TimeoutSec 30
  Write-Host ("Release 已存在：id=" + $rel.id)
} catch {
  $status = $null
  try { $status = $_.Exception.Response.StatusCode.value__ } catch { }
  if ($status -ne 404) { throw }
}
if (-not $rel) {
  $payload = @{ tag_name = $Tag; name = $Title; body = $bodyText; draft = [bool]$Draft; prerelease = $false; make_latest = 'true' }
  $rel = Invoke-ZxtGitHub -Method 'POST' -Url "$api/releases" -Headers $H -Body $payload -TimeoutSec 60
  Write-Host ("Release 已创建：id=" + $rel.id + " url=" + $rel.html_url)
} else {
  $patch = @{ name = $Title; body = $bodyText }
  $rel = Invoke-ZxtGitHub -Method 'PATCH' -Url ("$api/releases/" + $rel.id) -Headers $H -Body $patch -TimeoutSec 60
  Write-Host ("Release 说明/标题已同步：id=" + $rel.id)
}

$assetName = [IO.Path]::GetFileName($Zip)
$existing = @($rel.assets) | Where-Object { $_.name -eq $assetName } | Select-Object -First 1
if ($existing -and $ReplaceAsset) {
  Write-Host ("删除同名旧资产：" + $existing.name + "（id=" + $existing.id + "）")
  Invoke-ZxtGitHub -Method 'DELETE' -Url ($api + '/releases/assets/' + $existing.id) -Headers $H | Out-Null
  $existing = $null
}
if ($existing) {
  Write-Host ("资产已存在，跳过上传：" + $existing.name + " size=" + $existing.size + " state=" + $existing.state)
  if ([int64]$existing.size -ne [int64]$zipInfo.Length) {
    Write-Host ("[!] 本地 zip 大小（" + $zipInfo.Length + "）与线上资产（" + $existing.size + "）不同；要覆盖请加 -ReplaceAsset") -ForegroundColor Yellow
  }
} else {
  $uploadBase = ($rel.upload_url -replace '\{.*$', '')
  $uploadUrl = $uploadBase + '?name=' + [uri]::EscapeDataString($assetName)
  $AH = Get-ZxtGitHubHeaders -Token $tok -UserAgent 'zxt-release'
  try {
    $up = Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $AH -ContentType 'application/zip' -InFile $Zip -TimeoutSec 900 -UseBasicParsing
  } catch {
    $detail = Get-ZxtGitHubErrorText $_
    throw ("上传资产失败：" + $_.Exception.Message + " " + $detail)
  }
  Write-Host ("资产已上传：" + $up.name + " size=" + $up.size + " state=" + $up.state + " url=" + $up.browser_download_url)
}
$rel2 = Invoke-ZxtGitHub -Method 'GET' -Url ("$api/releases/tags/" + [uri]::EscapeDataString($Tag)) -Headers $H -TimeoutSec 30
$assetsText = (@($rel2.assets) | ForEach-Object { $_.name + ':' + $_.size + ':' + $_.state }) -join ', '
Write-Host ("TAG=" + $rel2.tag_name + " | URL=" + $rel2.html_url + " | assets=" + $assetsText)
exit 0