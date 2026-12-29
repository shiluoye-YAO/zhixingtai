# 知行台 · 用 GitHub Git Data API 推送本地提交（不需要 git push 直连，适合网络受限/代理环境）
#
# 原理：先确认远程 main 等于本地跟踪的起点（默认 origin/main），再把本地多出来的每个提交原样重建：
#   逐文件上传 blob → 按本地 tree 建新 tree（校验 SHA 完全一致）→ 按原 message/author/committer/date 建 commit
#   （校验 SHA 与本地完全一致）→ 最后 PATCH refs/heads/main（非强制）。
# 任何一步 SHA 对不上就停下，不会把历史改坏。
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\push-api.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\push-api.ps1 -Repo shiluoye-YAO/zhixingtai
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\push-api.ps1 -Base <本地已有提交/分支>
# 常用参数：-Repo（默认 shiluoye-YAO/zhixingtai）、-Base（默认 origin/main）、-Git（git.exe 路径，默认自动找）、
#           -CredTarget（凭据管理器目标）、-DryRun（只核对远程状态和待推提交，不写任何东西）
param(
  [string]$Repo = 'shiluoye-YAO/zhixingtai',
  [string]$Base = 'origin/main',
  [string]$Git = '',
  [string]$CredTarget = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'gh-common.ps1')
if (-not $CredTarget) { $CredTarget = $script:ZxtGhCredTarget }

function Find-Git {
  param([string]$Hint)
  if ($Hint -and (Test-Path -LiteralPath $Hint)) { return $Hint }
  $cmd = Get-Command git -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  foreach ($p in @('C:\Program Files\Git\cmd\git.exe', 'C:\Program Files\Git\bin\git.exe', 'C:\Program Files (x86)\Git\cmd\git.exe')) {
    if (Test-Path -LiteralPath $p) { return $p }
  }
  throw '找不到 git.exe：用 -Git 指定路径，或安装 Git for Windows。'
}

$gitExe = Find-Git $Git
$repoRoot = Split-Path -Parent $PSScriptRoot
function Git-Text {
  param([string[]]$GitArgs)
  $out = & $gitExe -c http.proxy= -c https.proxy= -C $repoRoot @GitArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw ("git " + ($GitArgs -join ' ') + " 失败：" + ($out -join ' ')) }
  return (($out | Out-String).Trim())
}
function Get-GitBytes {
  param([string[]]$GitArgs)
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $gitExe
  if ($psi.PSObject.Properties.Name -contains 'ArgumentList') {
    $psi.ArgumentList.Add('-C'); $psi.ArgumentList.Add($repoRoot)
    foreach ($a in $GitArgs) { $psi.ArgumentList.Add($a) }
  } else {
    $parts = @('-c', 'http.proxy=', '-c', 'https.proxy=', '-C', ('"' + $repoRoot.Replace('"', '\"') + '"'))
    foreach ($a in $GitArgs) { $parts += ('"' + ([string]$a).Replace('"', '\"') + '"') }
    $psi.Arguments = ($parts -join ' ')
  }
  $psi.WorkingDirectory = $repoRoot
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  $ms = New-Object IO.MemoryStream
  $p.StandardOutput.BaseStream.CopyTo($ms)
  $err = $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  if ($p.ExitCode -ne 0) { throw ("git " + ($GitArgs -join ' ') + " 失败：" + $err) }
  return $ms.ToArray()
}

$tok = Get-ZxtGitHubToken -CredTarget $CredTarget
Write-Host ("令牌来源：" + $script:ZxtGhTokenSource)
$H = Get-ZxtGitHubHeaders -Token $tok -UserAgent 'zxt-push-api'
$api = "https://api.github.com/repos/$Repo"

$headSha = Git-Text @('rev-parse', 'HEAD')
$ref = Invoke-ZxtGitHub -Method 'GET' -Url ($api + '/git/ref/heads/main') -Headers $H
$remoteSha = [string]$ref.object.sha
Write-Host ("远程 main = " + $remoteSha)
Write-Host ("本地 HEAD = " + $headSha)
if ($remoteSha -eq $headSha) { Write-Host '远程已经与本地一致，没有需要推送的提交。'; exit 0 }

# 起点：优先用 -Base 指定的本地引用；没指定时用远程 main（本地不一定已有这个对象，需要先 fetch）
$baseSha = $null
try { $baseSha = Git-Text @('rev-parse', ($Base + '^{commit}')) } catch { $baseSha = $null }
if (-not $baseSha) {
  Write-Host ("本地找不到 " + $Base + "，尝试把远程 main 取回本地…")
  & $gitExe -c http.proxy= -c https.proxy= -C $repoRoot fetch --no-tags origin $remoteSha 2>&1 | Out-Null
  try { $baseSha = Git-Text @('cat-file', '-t', $remoteSha) | ForEach-Object { if ($_ -eq 'commit') { $remoteSha } } } catch { $baseSha = $null }
  if (-not $baseSha) {
    & $gitExe -c http.proxy= -c https.proxy= -C $repoRoot fetch --no-tags origin main 2>&1 | Out-Null
    try { $baseSha = Git-Text @('rev-parse', 'FETCH_HEAD^{commit}') } catch { $baseSha = $null }
  }
}
if (-not $baseSha) { throw ('找不到起点提交：' + $Base) }
if ($baseSha -ne $remoteSha) {
  # 允许本地原点是远程的祖先（即本地还没 fetch 到最新，但待推提交直接接在 base 上）
  $isAnc = $false
  try { & $gitExe -c http.proxy= -c https.proxy= -C $repoRoot merge-base --is-ancestor $baseSha $remoteSha; $isAnc = ($LASTEXITCODE -eq 0) } catch { $isAnc = $false }
  if (-not $isAnc) { throw ("远程 main（" + $remoteSha + "）与本地起点（" + $baseSha + "）分叉了，先同步再推") }
  $baseSha = $remoteSha
  try { & $gitExe -c http.proxy= -c https.proxy= -C $repoRoot cat-file -e ($remoteSha + '^{commit}') 2>$null } catch { }
}

$commits = @(& $gitExe -c http.proxy= -c https.proxy= -C $repoRoot rev-list --reverse ($baseSha + '..HEAD') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($commits.Count -eq 0) { throw '本地没有比远程更新的提交（HEAD 是远程的祖先？）' }
Write-Host ("待推送 " + $commits.Count + " 个提交：" + ($commits -join ', '))

if ($DryRun) {
  foreach ($sha in $commits) {
    $msg = Git-Text @('log', '-1', '--pretty=%s', $sha)
    Write-Host ("  [DryRun] " + $sha.Substring(0, 7) + " " + $msg)
  }
  Write-Host '[DryRun] 未写入任何内容。'
  exit 0
}

$prev = $baseSha
$idx = 0
foreach ($sha in $commits) {
  $idx++
  $rawBytes = Get-GitBytes @('cat-file', 'commit', $sha)
  $raw = [Text.Encoding]::UTF8.GetString($rawBytes)
  $sep = $raw.IndexOf("`n`n")
  if ($sep -lt 0) { throw ("读不出提交内容：" + $sha) }
  $head = $raw.Substring(0, $sep)
  $msg = $raw.Substring($sep + 2)
  $headLines = @($head -split "`n")
  $treeSha = (($headLines | Where-Object { $_ -like 'tree *' }) -replace '^tree ', '').Trim()
  $authLine = (($headLines | Where-Object { $_ -like 'author *' }) | Select-Object -First 1)
  $m = [regex]::Match($authLine, '^author (.+) <([^>]+)> (\d+) ([+-]\d{4})$')
  if (-not $m.Success) { throw ("提交作者行解析失败：" + $sha + " :: " + $authLine) }
  $aName = $m.Groups[1].Value; $aMail = $m.Groups[2].Value
  $aTs = [long]$m.Groups[3].Value; $aTz = $m.Groups[4].Value
  $offH = [int]$aTz.Substring(1, 2); $offM = [int]$aTz.Substring(3, 2)
  $sign = if ($aTz.StartsWith('-')) { -1 } else { 1 }
  $off = New-Object TimeSpan(($offH * $sign), ($offM * $sign), 0)
  $dateIso = [DateTimeOffset]::FromUnixTimeSeconds($aTs).ToOffset($off).ToString('yyyy-MM-ddTHH:mm:sszzz')
  Write-Host ("--- [" + $idx + "/" + $commits.Count + "] " + $sha.Substring(0, 7) + " tree=" + $treeSha.Substring(0, 7) + " msgLen=" + $msg.Length)

  $nsBytes = Get-GitBytes @('diff-tree', '--no-commit-id', '--name-status', '-r', '-z', $prev, $sha)
  $nsTxt = [Text.Encoding]::UTF8.GetString($nsBytes)
  $tokens = @($nsTxt.Split([char]0) | Where-Object { $_ -ne '' })
  $entries = @()
  for ($i = 0; $i -lt $tokens.Count; $i += 2) {
    $st = $tokens[$i]
    if ($i + 1 -ge $tokens.Count) { break }
    $path = $tokens[$i + 1]
    if ($st.StartsWith('D')) {
      $modeDeleted = '100644'
      $lsD = & $gitExe -c http.proxy= -c https.proxy= -C $repoRoot ls-tree $prev -- $path
      if ($lsD -match '^(\d+) blob') { $modeDeleted = $Matches[1] }
      $entries += @{ path = $path; mode = $modeDeleted; type = 'blob'; sha = $null }
      Write-Host ('  delete ' + $path)
      continue
    }
    $blobBytes = Get-GitBytes @('cat-file', 'blob', ($sha + ':' + $path))
    $b64 = [Convert]::ToBase64String($blobBytes)
    $blob = Invoke-ZxtGitHub -Method 'POST' -Url ($api + '/git/blobs') -Headers $H -Body @{ content = $b64; encoding = 'base64' }
    $localBlob = Git-Text @('rev-parse', ($sha + ':' + $path))
    $mode = '100644'
    $ls = & $gitExe -c http.proxy= -c https.proxy= -C $repoRoot ls-tree $sha -- $path
    if ($ls -match '^(\d+) blob') { $mode = $Matches[1] }
    $entries += @{ path = $path; mode = $mode; type = 'blob'; sha = $blob.sha }
    $same = ($blob.sha -eq $localBlob)
    Write-Host ('  blob ' + $path + ' -> ' + $blob.sha.Substring(0, 10) + ' same=' + $same)
    if (-not $same) { throw ('blob SHA 不一致：' + $path) }
  }
  $baseTree = Git-Text @('rev-parse', ($prev + '^{tree}'))
  $treeBody = @{ base_tree = $baseTree; tree = $entries }
  $tree = Invoke-ZxtGitHub -Method 'POST' -Url ($api + '/git/trees') -Headers $H -Body $treeBody
  Write-Host ('  tree ' + $tree.sha + ' same=' + ($tree.sha -eq $treeSha))
  if ($tree.sha -ne $treeSha) { throw ('树不一致：' + $tree.sha + ' vs ' + $treeSha + '（检查是否文件模式/删除文件处理有差异）') }
  $person = @{ name = $aName; email = $aMail; date = $dateIso }
  $nc = Invoke-ZxtGitHub -Method 'POST' -Url ($api + '/git/commits') -Headers $H -Body @{ message = $msg; tree = $tree.sha; parents = @($prev); author = $person; committer = $person }
  Write-Host ('  commit ' + $nc.sha + ' local=' + $sha + ' SAME=' + ($nc.sha -eq $sha))
  if ($nc.sha -ne $sha) { throw ('提交 SHA 不一致：' + $nc.sha + ' vs ' + $sha + '（author/committer 日期或换行可能不同）') }
  $prev = $sha
}
$upd = Invoke-ZxtGitHub -Method 'PATCH' -Url ($api + '/git/refs/heads/main') -Headers $H -Body @{ sha = $prev; force = $false }
Write-Host ('远程 main 已更新：' + $upd.object.sha)
try { & $gitExe -C $repoRoot update-ref refs/remotes/origin/main $prev } catch { }
Write-Host '推送完成。'
exit 0