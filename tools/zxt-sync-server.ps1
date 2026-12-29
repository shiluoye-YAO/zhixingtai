# 知行台 · 自建同步服务（最小 WebDAV，v5.91）
#
# 给「设置 → 跨设备同步 · WebDAV」当私有同步盘用：不需要坚果云 / Nextcloud，也不经过第三方服务器。
# 只实现同步用到的 WebDAV 子集：OPTIONS / MKCOL / GET / HEAD / PUT / DELETE / PROPFIND；
# Basic 认证、ETag + If-Match 乐观锁（两台设备同时写不会互相覆盖）、路径穿越拦截、请求体大小上限。
#
# 用法（Windows PowerShell 5.1 或 PowerShell 7 都可以）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\zxt-sync-server.ps1
#       → 默认监听 http://127.0.0.1:8788/，用户名 zxt，密码首次自动生成并保存到
#         %LOCALAPPDATA%\Zhixingtai\sync-server.json（再次启动自动复用）
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\zxt-sync-server.ps1 -Port 8788 -User zxt -Pass 你的密码
#   局域网给手机用：加 -Bind 0.0.0.0（需要防火墙放行端口；务必自己设强密码）
#
# 知行台「跨设备同步」里填：
#   WebDAV 目录：http://127.0.0.1:8788/      同步文件夹：zhixingtai      用户名/密码：见启动输出
#   （数据默认存在 %LOCALAPPDATA%\Zhixingtai\sync-dav\，可直接备份或拷贝迁移）
param(
  [int]$Port = 8788,
  [string]$Bind = '127.0.0.1',
  [string]$User = 'zxt',
  [string]$Pass = '',
  [string]$DataDir = '',
  [int]$MaxMB = 64,
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$appData = Join-Path $env:LOCALAPPDATA 'Zhixingtai'
if (-not $DataDir) { $DataDir = Join-Path $appData 'sync-dav' }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$DataDir = [IO.Path]::GetFullPath($DataDir).TrimEnd('\') + '\'
$rootNoSlash = $DataDir.TrimEnd('\')
$maxBytes = [int64]$MaxMB * 1024 * 1024
$cfgPath = Join-Path $appData 'sync-server.json'

if (-not $Pass) {
  if (Test-Path -LiteralPath $cfgPath) {
    try {
      $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($cfg -and $cfg.pass) {
        $Pass = [string]$cfg.pass
        if (-not $PSBoundParameters.ContainsKey('Port') -and $cfg.port) { $Port = [int]$cfg.port }
        if (-not $PSBoundParameters.ContainsKey('User') -and $cfg.user) { $User = [string]$cfg.user }
      }
    } catch { }
  }
  if (-not $Pass) {
    $Pass = [Guid]::NewGuid().ToString('N').Substring(0, 16)
    try {
      $obj = [ordered]@{ port = $Port; bind = $Bind; user = $User; pass = $Pass }
      [IO.File]::WriteAllText($cfgPath, ($obj | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    } catch { }
  }
}

function Say([string]$msg) {
  if (-not $Quiet) { Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $msg) }
}

function Get-Etag([byte[]]$bytes) {
  $sha = [System.Security.Cryptography.SHA1]::Create()
  try { $h = $sha.ComputeHash($bytes) } finally { $sha.Dispose() }
  return '"' + ([BitConverter]::ToString($h).Replace('-', '').ToLowerInvariant()) + '"'
}

function Get-FileEtag([string]$path) {
  if (-not [IO.File]::Exists($path)) { return '' }
  return Get-Etag ([IO.File]::ReadAllBytes($path))
}

function Resolve-Target([string]$urlPath) {
  $raw = $urlPath
  $q = $raw.IndexOf('?')
  if ($q -ge 0) { $raw = $raw.Substring(0, $q) }
  try { $dec = [Uri]::UnescapeDataString($raw) } catch { return $null }
  if ($dec.IndexOf([char]0) -ge 0) { return $null }
  $dec = $dec.Replace('\', '/')
  $segs = @($dec.Split('/') | Where-Object { $_ -ne '' })
  foreach ($s in $segs) { if ($s -eq '.' -or $s -eq '..') { return $null } }
  $rel = ($segs -join '\')
  try {
    $full = [IO.Path]::GetFullPath((Join-Path $rootNoSlash $rel))
  } catch { return $null }
  if (-not ($full -eq $rootNoSlash -or $full.StartsWith($DataDir, [StringComparison]::OrdinalIgnoreCase))) { return $null }
  return @{ Full = $full; Rel = $rel; IsDir = [IO.Directory]::Exists($full); Exists = ([IO.File]::Exists($full) -or [IO.Directory]::Exists($full)) }
}

function Test-Auth([hashtable]$headers) {
  $a = $headers['authorization']
  if (-not $a) { return $false }
  if ($a -notmatch '^\s*Basic\s+(.+)$') { return $false }
  try { $txt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1].Trim())) } catch { return $false }
  return ($txt -ceq ($User + ':' + $Pass))
}

function Write-Response([IO.Stream]$stream, [int]$code, [string]$reason, [byte[]]$body, [hashtable]$extra, [bool]$headOnly) {
  if ($null -eq $body) { $body = [byte[]]@() }
  $sb = New-Object Text.StringBuilder
  [void]$sb.Append("HTTP/1.1 $code $reason`r`n")
  [void]$sb.Append("Content-Length: " + $body.Length + "`r`n")
  [void]$sb.Append("Connection: close`r`n")
  [void]$sb.Append("Access-Control-Allow-Origin: *`r`n")
  [void]$sb.Append("Access-Control-Allow-Methods: OPTIONS, GET, HEAD, PUT, MKCOL, DELETE, PROPFIND`r`n")
  [void]$sb.Append("Access-Control-Allow-Headers: Authorization, Content-Type, If-Match, Depth`r`n")
  [void]$sb.Append("Access-Control-Expose-Headers: ETag, X-Zxt-ETag, Content-Length`r`n")
  if ($extra) {
    foreach ($k in $extra.Keys) { [void]$sb.Append("${k}: $($extra[$k])`r`n") }
  }
  [void]$sb.Append("`r`n")
  $hb = [Text.Encoding]::ASCII.GetBytes($sb.ToString())
  $stream.Write($hb, 0, $hb.Length)
  if (-not $headOnly -and $code -ne 204 -and $code -ne 304 -and $body.Length -gt 0) {
    $stream.Write($body, 0, $body.Length)
  }
  $stream.Flush()
}

function Text-Bytes([string]$s) { return [Text.Encoding]::UTF8.GetBytes($s) }

function Xml-Escape([string]$s) {
  if ($null -eq $s) { return '' }
  return $s.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;').Replace('"', '&quot;')
}

function Find-HeaderEnd([byte[]]$arr) {
  for ($i = 0; $i -le $arr.Length - 4; $i++) {
    if ($arr[$i] -eq 13 -and $arr[$i + 1] -eq 10 -and $arr[$i + 2] -eq 13 -and $arr[$i + 3] -eq 10) { return $i }
  }
  return -1
}

$ip = [System.Net.IPAddress]::Any
if ($Bind -ne '0.0.0.0' -and $Bind -ne '*') {
  $parsed = $null
  if ([System.Net.IPAddress]::TryParse($Bind, [ref]$parsed)) { $ip = $parsed }
  else { $ip = [System.Net.Dns]::GetHostAddresses($Bind)[0] }
}
$listener = New-Object System.Net.Sockets.TcpListener($ip, $Port)
$listener.Start()

Write-Host ''
Write-Host '  知行台 · 自建同步服务已启动（最小 WebDAV）'
$shown = if ($Bind -eq '0.0.0.0' -or $Bind -eq '*') { 'http://<本机局域网 IP>:' + $Port + '/' } else { 'http://' + $Bind + ':' + $Port + '/' }
Write-Host ("  地址：{0}    同步文件夹填：zhixingtai" -f $shown)
Write-Host ("  用户名：{0}    密码：{1}" -f $User, $Pass)
Write-Host ("  数据目录：{0}" -f $rootNoSlash)
Write-Host ("  单文件上限：{0} MB    按 Ctrl+C 停止" -f $MaxMB)
Write-Host ''

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 15000
      $client.SendTimeout = 15000
      $stream = $client.GetStream()
      $ms = New-Object IO.MemoryStream
      $buf = New-Object byte[] 16384
      $headerEnd = -1
      $arr = $null
      while ($headerEnd -lt 0) {
        $n = $stream.Read($buf, 0, $buf.Length)
        if ($n -le 0) { break }
        $ms.Write($buf, 0, $n)
        if ($ms.Length -gt 65536) { break }
        $arr = $ms.ToArray()
        $headerEnd = Find-HeaderEnd $arr
      }
      if ($headerEnd -lt 0 -or $null -eq $arr) { $client.Close(); continue }
      $headText = [Text.Encoding]::UTF8.GetString($arr, 0, $headerEnd)
      $lines = @($headText -split "`r`n")
      if ($lines.Count -lt 1) { $client.Close(); continue }
      $reqParts = @($lines[0].Trim() -split '\s+')
      if ($reqParts.Count -lt 2) { $client.Close(); continue }
      $method = $reqParts[0].ToUpperInvariant()
      $targetUrl = $reqParts[1]
      $headers = @{}
      for ($li = 1; $li -lt $lines.Count; $li++) {
        $line = $lines[$li]
        $ci = $line.IndexOf(':')
        if ($ci -le 0) { continue }
        $hn = $line.Substring(0, $ci).Trim().ToLowerInvariant()
        $headers[$hn] = $line.Substring($ci + 1).Trim()
      }
      $cl = 0
      if ($headers.ContainsKey('content-length')) { [void][int64]::TryParse($headers['content-length'], [ref]$cl) }
      if ($cl -lt 0) { $cl = 0 }
      $status = 0
      $logSize = 0
      if ($cl -gt $maxBytes) {
        Write-Response $stream 413 'Payload Too Large' (Text-Bytes '{"error":"payload too large"}') @{ 'Content-Type' = 'application/json' } ($method -eq 'HEAD')
        $status = 413
      } else {
        $bodyStart = $headerEnd + 4
        $have = $arr.Length - $bodyStart
        $bodyMs = New-Object IO.MemoryStream
        if ($have -gt 0) { $take = [Math]::Min($have, $cl); if ($take -gt 0) { $bodyMs.Write($arr, $bodyStart, $take) } }
        $short = $false
        while ($bodyMs.Length -lt $cl) {
          $need = [int][Math]::Min([int64]$buf.Length, $cl - $bodyMs.Length)
          $n = $stream.Read($buf, 0, $need)
          if ($n -le 0) { $short = $true; break }
          $bodyMs.Write($buf, 0, $n)
        }
        $body = $bodyMs.ToArray()
        if ($short) {
          Write-Response $stream 400 'Bad Request' (Text-Bytes '{"error":"incomplete body"}') @{ 'Content-Type' = 'application/json' } $false
          $status = 400
        } elseif ($method -eq 'OPTIONS') {
          Write-Response $stream 204 'No Content' $null @{
            'DAV' = '1'; 'MS-Author-Via' = 'DAV'; 'Allow' = 'OPTIONS, GET, HEAD, PUT, MKCOL, DELETE, PROPFIND'; 'Accept-Ranges' = 'none'
          } $false
          $status = 204
        } elseif (-not (Test-Auth $headers)) {
          Write-Response $stream 401 'Unauthorized' (Text-Bytes '{"error":"unauthorized"}') @{
            'Content-Type' = 'application/json'; 'WWW-Authenticate' = 'Basic realm="Zhixingtai Sync"'
          } ($method -eq 'HEAD')
          $status = 401
        } else {
          $tgt = Resolve-Target $targetUrl
          if ($null -eq $tgt) {
            Write-Response $stream 400 'Bad Request' (Text-Bytes '{"error":"bad path"}') @{ 'Content-Type' = 'application/json' } ($method -eq 'HEAD')
            $status = 400
          } elseif ($method -eq 'MKCOL') {
            if ($tgt.Exists) {
              Write-Response $stream 405 'Method Not Allowed' (Text-Bytes '{"error":"already exists"}') @{ 'Content-Type' = 'application/json' } $false
              $status = 405
            } else {
              $parent = Split-Path -Parent $tgt.Full
              if (-not [IO.Directory]::Exists($parent)) {
                Write-Response $stream 409 'Conflict' (Text-Bytes '{"error":"parent missing"}') @{ 'Content-Type' = 'application/json' } $false
                $status = 409
              } else {
                [void][IO.Directory]::CreateDirectory($tgt.Full)
                Write-Response $stream 201 'Created' $null @{} $false
                $status = 201
              }
            }
          } elseif ($method -eq 'GET' -or $method -eq 'HEAD') {
            if (-not $tgt.Exists -or $tgt.IsDir) {
              Write-Response $stream 404 'Not Found' (Text-Bytes '{"error":"not found"}') @{ 'Content-Type' = 'application/json' } ($method -eq 'HEAD')
              $status = 404
            } else {
              $bytes = [IO.File]::ReadAllBytes($tgt.Full)
              $etag = Get-Etag $bytes
              Write-Response $stream 200 'OK' $bytes @{
                'Content-Type' = 'application/json; charset=utf-8'; 'ETag' = $etag; 'X-Zxt-ETag' = $etag; 'Cache-Control' = 'no-store'
              } ($method -eq 'HEAD')
              $status = 200; $logSize = $bytes.Length
            }
          } elseif ($method -eq 'PUT') {
            $deny = $false
            if ($tgt.IsDir) {
              Write-Response $stream 405 'Method Not Allowed' (Text-Bytes '{"error":"is a directory"}') @{ 'Content-Type' = 'application/json' } $false
              $status = 405; $deny = $true
            }
            if (-not $deny) {
              $parent = Split-Path -Parent $tgt.Full
              if (-not [IO.Directory]::Exists($parent)) {
                Write-Response $stream 409 'Conflict' (Text-Bytes '{"error":"parent missing"}') @{ 'Content-Type' = 'application/json' } $false
                $status = 409; $deny = $true
              }
            }
            if (-not $deny -and $headers.ContainsKey('if-match')) {
              $want = $headers['if-match'].Trim()
              $cur = Get-FileEtag $tgt.Full
              $okMatch = $false
              if ($want -eq '*') { $okMatch = ($cur -ne '') }
              else {
                foreach ($cand in @($want -split ',')) {
                  $cv = $cand.Trim()
                  if ($cv.StartsWith('W/')) { $cv = $cv.Substring(2) }
                  if ($cur -ne '' -and $cv -ceq $cur) { $okMatch = $true }
                }
              }
              if (-not $okMatch) {
                Write-Response $stream 412 'Precondition Failed' (Text-Bytes '{"error":"etag mismatch"}') @{ 'Content-Type' = 'application/json'; 'ETag' = $cur } $false
                $status = 412; $deny = $true
              }
            }
            if (-not $deny) {
              $existed = [IO.File]::Exists($tgt.Full)
              $tmp = $tgt.Full + '.tmp-' + [Guid]::NewGuid().ToString('N')
              [IO.File]::WriteAllBytes($tmp, $body)
              if ($existed) { [IO.File]::Delete($tgt.Full) }
              [IO.File]::Move($tmp, $tgt.Full)
              $etag = Get-Etag $body
              if ($existed) {
                Write-Response $stream 204 'No Content' $null @{ 'ETag' = $etag; 'X-Zxt-ETag' = $etag } $false
                $status = 204
              } else {
                Write-Response $stream 201 'Created' $null @{ 'ETag' = $etag; 'X-Zxt-ETag' = $etag } $false
                $status = 201
              }
              $logSize = $body.Length
            }
          } elseif ($method -eq 'DELETE') {
            if (-not $tgt.Exists) {
              Write-Response $stream 404 'Not Found' (Text-Bytes '{"error":"not found"}') @{ 'Content-Type' = 'application/json' } $false
              $status = 404
            } elseif ($tgt.IsDir) {
              if (@([IO.Directory]::GetFileSystemEntries($tgt.Full)).Count -gt 0) {
                Write-Response $stream 409 'Conflict' (Text-Bytes '{"error":"directory not empty"}') @{ 'Content-Type' = 'application/json' } $false
                $status = 409
              } else {
                [IO.Directory]::Delete($tgt.Full)
                Write-Response $stream 204 'No Content' $null @{} $false
                $status = 204
              }
            } else {
              [IO.File]::Delete($tgt.Full)
              Write-Response $stream 204 'No Content' $null @{} $false
              $status = 204
            }
          } elseif ($method -eq 'PROPFIND') {
            if (-not $tgt.Exists) {
              Write-Response $stream 404 'Not Found' (Text-Bytes '{"error":"not found"}') @{ 'Content-Type' = 'application/json' } $false
              $status = 404
            } else {
              $depth = '1'
              if ($headers.ContainsKey('depth')) { $depth = $headers['depth'] }
              $relSlash = if ($tgt.Rel) { $tgt.Rel.Replace('\', '/') } else { '' }
              $baseHref = '/' + $relSlash
              if ($baseHref -ne '/' -and -not $baseHref.EndsWith('/')) { $baseHref += '/' }
              $items = New-Object System.Collections.ArrayList
              if ($tgt.IsDir) {
                [void]$items.Add(@{ Href = $baseHref; Dir = $true; Len = 0; Etag = '' })
                if ($depth -ne '0') {
                  foreach ($d in @([IO.Directory]::GetDirectories($tgt.Full) | Sort-Object)) {
                    [void]$items.Add(@{ Href = $baseHref + [Uri]::EscapeDataString([IO.Path]::GetFileName($d)) + '/'; Dir = $true; Len = 0; Etag = '' })
                  }
                  foreach ($f in @([IO.Directory]::GetFiles($tgt.Full) | Sort-Object)) {
                    if ([IO.Path]::GetFileName($f).Contains('.tmp-')) { continue }
                    $fi = New-Object IO.FileInfo($f)
                    [void]$items.Add(@{ Href = $baseHref + [Uri]::EscapeDataString($fi.Name); Dir = $false; Len = $fi.Length; Etag = Get-FileEtag $f })
                  }
                }
              } else {
                $fi = New-Object IO.FileInfo($tgt.Full)
                [void]$items.Add(@{ Href = $baseHref.TrimEnd('/'); Dir = $false; Len = $fi.Length; Etag = Get-FileEtag $tgt.Full })
              }
              $x = New-Object Text.StringBuilder
              [void]$x.Append('<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">')
              foreach ($it in $items) {
                [void]$x.Append('<D:response><D:href>' + (Xml-Escape $it.Href) + '</D:href><D:propstat><D:prop>')
                [void]$x.Append('<D:displayname>' + (Xml-Escape ([Uri]::UnescapeDataString(($it.Href.TrimEnd('/') -split '/')[-1]))) + '</D:displayname>')
                if ($it.Dir) { [void]$x.Append('<D:resourcetype><D:collection/></D:resourcetype>') }
                else {
                  [void]$x.Append('<D:resourcetype/><D:getcontentlength>' + $it.Len + '</D:getcontentlength><D:getetag>' + (Xml-Escape $it.Etag) + '</D:getetag>')
                }
                [void]$x.Append('</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>')
              }
              [void]$x.Append('</D:multistatus>')
              Write-Response $stream 207 'Multi-Status' (Text-Bytes $x.ToString()) @{ 'Content-Type' = 'application/xml; charset=utf-8'; 'DAV' = '1' } $false
              $status = 207
            }
          } else {
            Write-Response $stream 405 'Method Not Allowed' (Text-Bytes '{"error":"method not allowed"}') @{ 'Content-Type' = 'application/json'; 'Allow' = 'OPTIONS, GET, HEAD, PUT, MKCOL, DELETE, PROPFIND' } $false
            $status = 405
          }
        }
      }
      if ($status -gt 0) {
        $p = if ($targetUrl.Length -gt 120) { $targetUrl.Substring(0, 120) } else { $targetUrl }
        Say ("{0} {1} -> {2}{3}" -f $method, $p, $status, $(if ($logSize -gt 0) { ' (' + $logSize + ' B)' } else { '' }))
      }
    } catch {
      Say ("连接处理出错：" + $_.Exception.Message)
    } finally {
      try { $client.Close() } catch { }
    }
  }
} finally {
  try { $listener.Stop() } catch { }
}