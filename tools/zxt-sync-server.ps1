# 知行台 · 自建同步服务（最小 WebDAV，v5.92 安全加固）
#
# 给「设置 → 跨设备同步 · WebDAV」当私有同步盘用：不需要坚果云 / Nextcloud，也不经过第三方服务器。
# 只实现同步用到的 WebDAV 子集：OPTIONS / MKCOL / GET / HEAD / PUT / DELETE / PROPFIND；
# Basic 认证、ETag + If-Match 乐观锁、路径穿越拦截、请求体大小上限。
# v5.92 新增：可选 HTTPS（PFX 证书）、登录失败限速/临时锁定、多用户（按用户隔离数据目录）、
#   审计日志、安全响应头、URL 长度上限。
#
# 用法（Windows PowerShell 5.1 或 PowerShell 7 都可以）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\zxt-sync-server.ps1
#       → 默认监听 http://127.0.0.1:8788/，用户名 zxt，密码首次自动生成并保存到
#         %LOCALAPPDATA%\Zhixingtai\sync-server.json（再次启动自动复用）
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\zxt-sync-server.ps1 -Port 8788 -User zxt -Pass 你的密码
#   局域网给手机用：加 -Bind 0.0.0.0（需要防火墙放行端口；务必自己设强密码）
#   HTTPS：加 -TlsCertPath C:\zxt\sync.pfx -TlsCertPassword 证书密码（WebDAV 地址改填 https://…）
#   多用户：-Users "alice:密码1,bob:密码2"（每个用户只能看到 DataDir\users\<用户名>\ 下的数据）
#
# 知行台「跨设备同步」里填：
#   WebDAV 目录：http://127.0.0.1:8788/      同步文件夹：zhixingtai      用户名/密码：见启动输出
#   （数据默认存在 %LOCALAPPDATA%\Zhixingtai\sync-dav\，可直接备份或拷贝迁移）
param(
  [int]$Port = 8788,
  [string]$Bind = '127.0.0.1',
  [string]$User = 'zxt',
  [string]$Pass = '',
  [string]$Users = '',
  [string]$DataDir = '',
  [int]$MaxMB = 64,
  [string]$TlsCertPath = '',
  [string]$TlsCertPassword = '',
  [int]$MaxAuthFail = 10,
  [int]$AuthLockSeconds = 60,
  [string]$AuditFile = '',
  [int]$MaxUrlLength = 1024,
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
if (-not $AuditFile) { $AuditFile = Join-Path $appData 'sync-audit.log' }
try {
  $auditDir = Split-Path -Parent $AuditFile
  if ($auditDir -and -not [IO.Directory]::Exists($auditDir)) { [void][IO.Directory]::CreateDirectory($auditDir) }
} catch { }
if ($MaxAuthFail -lt 1) { $MaxAuthFail = 1 }
if ($AuthLockSeconds -lt 1) { $AuthLockSeconds = 1 }
if ($MaxUrlLength -lt 64) { $MaxUrlLength = 64 }

# ---- 账号与配置（v5.92 多用户） ----
$accounts = @{}
$multiUser = $false
if ($Users) {
  foreach ($pair in @($Users -split ',')) {
    $p = $pair.Trim()
    if (-not $p) { continue }
    $ci = $p.IndexOf(':')
    if ($ci -le 0 -or $ci -ge ($p.Length - 1)) { throw 'Users 格式应为 "用户名:密码,用户名:密码"' }
    $un = $p.Substring(0, $ci).Trim()
    $pw = $p.Substring($ci + 1)
    if ($un -notmatch '^[A-Za-z0-9_.-]{1,32}$' -or $un -eq '.' -or $un -eq '..') { throw '用户名只能包含字母、数字、_ . -，长度 1-32' }
    if ($pw.Length -lt 6) { throw '每个用户的密码至少 6 位' }
    $accounts[$un] = $pw
  }
  if ($accounts.Count -eq 0) { throw 'Users 里没有有效账号' }
  $multiUser = ($accounts.Count -gt 1)
} else {
  $cfgUsers = $null
  if (-not $Pass -and (Test-Path -LiteralPath $cfgPath)) {
    try {
      $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($cfg -and $cfg.users) {
        $cfgUsers = $cfg.users
        foreach ($prop in $cfgUsers.PSObject.Properties) {
          $accounts[[string]$prop.Name] = [string]$prop.Value
        }
        if (-not $PSBoundParameters.ContainsKey('Port') -and $cfg.port) { $Port = [int]$cfg.port }
      } elseif ($cfg -and $cfg.pass) {
        $Pass = [string]$cfg.pass
        if (-not $PSBoundParameters.ContainsKey('Port') -and $cfg.port) { $Port = [int]$cfg.port }
        if (-not $PSBoundParameters.ContainsKey('User') -and $cfg.user) { $User = [string]$cfg.user }
      }
    } catch { }
  }
  if ($accounts.Count -eq 0) {
    if (-not $Pass) {
      $Pass = [Guid]::NewGuid().ToString('N').Substring(0, 16)
      try {
        $obj = [ordered]@{ port = $Port; bind = $Bind; user = $User; pass = $Pass }
        [IO.File]::WriteAllText($cfgPath, ($obj | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
      } catch { }
    }
    $accounts[$User] = $Pass
  }
  $multiUser = ($accounts.Count -gt 1)
}

function Say([string]$msg) {
  if (-not $Quiet) { Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $msg) }
}

function Write-Audit([string]$ip, [string]$who, [string]$method, [string]$urlPath, [int]$status, [int64]$bytes) {
  try {
    $p = if ($urlPath) { $urlPath } else { '/' }
    if ($p.Length -gt 200) { $p = $p.Substring(0, 200) }
    $line = "{0}`t{1}`t{2}`t{3}`t{4}`t{5}`t{6}`r`n" -f (Get-Date -Format 'o'), $ip, $who, $method, ($p -replace "[`r`n`t]", ' '), $status, $bytes
    [IO.File]::AppendAllText($script:auditFile, $line, (New-Object Text.UTF8Encoding($false)))
  } catch { }
}

# ---- TLS 证书（可选，v5.92） ----
$script:tlsCert = $null
$scheme = 'http'
if ($TlsCertPath) {
  if (-not [IO.File]::Exists($TlsCertPath)) { throw ("TLS 证书文件不存在：" + $TlsCertPath) }
  try {
    $script:tlsCert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($TlsCertPath, $TlsCertPassword)
    $scheme = 'https'
  } catch {
    throw ("TLS 证书加载失败（.pfx/.p12 证书与密码要匹配）：" + $_.Exception.Message)
  }
}

# ---- 用户隔离目录 ----
$baseRoots = @{}
foreach ($un in $accounts.Keys) {
  if ($multiUser) {
    $safe = ($un -replace '[^A-Za-z0-9_.-]', '_')
    $ur = [IO.Path]::GetFullPath((Join-Path (Join-Path $rootNoSlash 'users') $safe))
    [void][IO.Directory]::CreateDirectory($ur)
    $baseRoots[$un] = $ur
  } else {
    $baseRoots[$un] = $rootNoSlash
  }
}

$script:auditFile = $AuditFile

function Get-Etag([byte[]]$bytes) {
  $sha = [System.Security.Cryptography.SHA1]::Create()
  try { $h = $sha.ComputeHash($bytes) } finally { $sha.Dispose() }
  return '"' + ([BitConverter]::ToString($h).Replace('-', '').ToLowerInvariant()) + '"'
}

function Get-FileEtag([string]$path) {
  if (-not [IO.File]::Exists($path)) { return '' }
  return Get-Etag ([IO.File]::ReadAllBytes($path))
}

function Resolve-Target([string]$urlPath, [string]$baseRoot) {
  $raw = $urlPath
  $q = $raw.IndexOf('?')
  if ($q -ge 0) { $raw = $raw.Substring(0, $q) }
  if ($raw.Length -gt $script:maxUrlLength) { return $null }
  try { $dec = [Uri]::UnescapeDataString($raw) } catch { return $null }
  if ($dec.IndexOf([char]0) -ge 0) { return $null }
  $dec = $dec.Replace('\', '/')
  $segs = @($dec.Split('/') | Where-Object { $_ -ne '' })
  foreach ($s in $segs) {
    if ($s -eq '.' -or $s -eq '..') { return $null }
    if ($s.IndexOf([char]0) -ge 0) { return $null }
  }
  $rel = ($segs -join '\')
  $baseSlash = $baseRoot.TrimEnd('\') + '\'
  try {
    $full = [IO.Path]::GetFullPath((Join-Path $baseRoot $rel))
  } catch { return $null }
  if (-not ($full -eq $baseRoot -or $full.StartsWith($baseSlash, [StringComparison]::OrdinalIgnoreCase))) { return $null }
  return @{ Full = $full; Rel = $rel; IsDir = [IO.Directory]::Exists($full); Exists = ([IO.File]::Exists($full) -or [IO.Directory]::Exists($full)) }
}

function Test-Auth([hashtable]$headers) {
  $a = $headers['authorization']
  if (-not $a) { return $null }
  if ($a -notmatch '^\s*Basic\s+(.+)$') { return $null }
  try { $txt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1].Trim())) } catch { return $null }
  $ci = $txt.IndexOf(':')
  if ($ci -le 0) { return $null }
  $un = $txt.Substring(0, $ci)
  $pw = $txt.Substring($ci + 1)
  if (-not $accounts.ContainsKey($un)) { return $null }
  if (-not ($accounts[$un] -ceq $pw)) { return $null }
  return $un
}

# ---- 登录失败限速 / 临时锁定（按客户端 IP） ----
$script:authFail = @{}
function Get-Auth-Lock([string]$ip) {
  $st = $script:authFail[$ip]
  if ($null -eq $st) { return 0 }
  if ($null -ne $st.LockedUntil -and [DateTime]::UtcNow -lt $st.LockedUntil) {
    return [int][Math]::Ceiling(($st.LockedUntil - [DateTime]::UtcNow).TotalSeconds)
  }
  if ($null -ne $st.LockedUntil -and [DateTime]::UtcNow -ge $st.LockedUntil) {
    [void]$script:authFail.Remove($ip)
  }
  return 0
}
function Add-Auth-Fail([string]$ip) {
  $st = $script:authFail[$ip]
  if ($null -eq $st) { $st = @{ Fail = 0; LockedUntil = $null }; $script:authFail[$ip] = $st }
  $st.Fail = [int]$st.Fail + 1
  if ($st.Fail -ge $script:maxAuthFail) {
    $st.LockedUntil = [DateTime]::UtcNow.AddSeconds($script:authLockSeconds)
    $st.Fail = 0
    return $true
  }
  return $false
}
function Reset-Auth-Fail([string]$ip) {
  if ($script:authFail.ContainsKey($ip)) { [void]$script:authFail.Remove($ip) }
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
  $hasK = $false
  if ($extra) { foreach ($k in $extra.Keys) { if ($k.ToLowerInvariant() -eq 'x-content-type-options') { $hasK = $true } } }
  if (-not $hasK) { [void]$sb.Append("X-Content-Type-Options: nosniff`r`n") }
  [void]$sb.Append("X-Frame-Options: DENY`r`n")
  [void]$sb.Append("Referrer-Policy: no-referrer`r`n")
  [void]$sb.Append("Cache-Control: no-store`r`n")
  if ($script:tlsCert) { [void]$sb.Append("Strict-Transport-Security: max-age=31536000`r`n") }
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

$script:maxAuthFail = $MaxAuthFail
$script:authLockSeconds = $AuthLockSeconds
$script:maxUrlLength = $MaxUrlLength

$ip = [System.Net.IPAddress]::Any
if ($Bind -ne '0.0.0.0' -and $Bind -ne '*') {
  $parsed = $null
  if ([System.Net.IPAddress]::TryParse($Bind, [ref]$parsed)) { $ip = $parsed }
  else { $ip = [System.Net.Dns]::GetHostAddresses($Bind)[0] }
}
$listener = New-Object System.Net.Sockets.TcpListener($ip, $Port)
$listener.Start()

Write-Host ''
Write-Host '  知行台 · 自建同步服务已启动（最小 WebDAV · v5.92 安全加固）'
$shown = if ($Bind -eq '0.0.0.0' -or $Bind -eq '*') { $scheme + '://<本机局域网 IP>:' + $Port + '/' } else { $scheme + '://' + $Bind + ':' + $Port + '/' }
Write-Host ("  地址：{0}    同步文件夹填：zhixingtai" -f $shown)
if ($accounts.Count -gt 1) {
  Write-Host ("  用户：{0} 个（多用户隔离：每个用户只能访问 DataDir\users\<用户名>\）" -f $accounts.Count)
  foreach ($un in $accounts.Keys) { Write-Host ("    - {0}：数据目录 {1}" -f $un, $baseRoots[$un]) }
} else {
  $onlyUser = @($accounts.Keys)[0]
  Write-Host ("  用户名：{0}    密码：{1}" -f $onlyUser, $accounts[$onlyUser])
}
Write-Host ("  数据目录：{0}" -f $rootNoSlash)
Write-Host ("  传输：{0}    登录限速：连续失败 {1} 次锁定 {2} 秒" -f $(if ($scheme -eq 'https') { 'HTTPS（TLS 1.2）' } else { 'HTTP（建议加 -TlsCertPath 启用 HTTPS）' }), $MaxAuthFail, $AuthLockSeconds)
Write-Host ("  审计日志：{0}" -f $AuditFile)
Write-Host ("  单文件上限：{0} MB    按 Ctrl+C 停止" -f $MaxMB)
Write-Host ''

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    $remoteIp = 'unknown'
    $who = '-'
    $method = ''
    $targetUrl = ''
    $finalStatus = 0
    $logSize = 0
    $sslStream = $null
    try {
      $ep = $client.Client.RemoteEndPoint
      if ($ep -is [System.Net.IPEndPoint]) { $remoteIp = $ep.Address.ToString() } else { $remoteIp = [string]$ep }
      $client.ReceiveTimeout = 15000
      $client.SendTimeout = 15000
      $netStream = $client.GetStream()
      if ($script:tlsCert) {
        $ssl = New-Object System.Net.Security.SslStream($netStream, $false)
        $ssl.AuthenticateAsServer($script:tlsCert, $false, [System.Security.Authentication.SslProtocols]::Tls12, $false)
        $sslStream = $ssl
        $stream = $ssl
      } else {
        $stream = $netStream
      }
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
      if ($targetUrl.Length -gt $MaxUrlLength) {
        Write-Response $stream 414 'URI Too Long' (Text-Bytes '{"error":"url too long"}') @{ 'Content-Type' = 'application/json' } ($method -eq 'HEAD')
        Write-Audit $remoteIp $who $method $targetUrl 414 0
        continue
      }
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
        } else {
          $lockLeft = Get-Auth-Lock $remoteIp
          if ($lockLeft -gt 0) {
            Write-Response $stream 429 'Too Many Requests' (Text-Bytes ('{"error":"too many failed logins","retryAfter":' + $lockLeft + '}')) @{
              'Content-Type' = 'application/json'; 'Retry-After' = [string]$lockLeft
            } ($method -eq 'HEAD')
            $status = 429
          } else {
            $who = Test-Auth $headers
            if (-not $who) {
              $locked = Add-Auth-Fail $remoteIp
              Write-Response $stream 401 'Unauthorized' (Text-Bytes '{"error":"unauthorized"}') @{
                'Content-Type' = 'application/json'; 'WWW-Authenticate' = 'Basic realm="Zhixingtai Sync"'
              } ($method -eq 'HEAD')
              $status = 401
              if ($locked) { Say ("登录失败次数过多，已临时锁定 IP：" + $remoteIp) }
            } else {
              Reset-Auth-Fail $remoteIp
              $reqRoot = $baseRoots[$who]
              $tgt = Resolve-Target $targetUrl $reqRoot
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
        }
      }
      if ($status -gt 0) {
        $finalStatus = $status
        $p = if ($targetUrl.Length -gt 120) { $targetUrl.Substring(0, 120) } else { $targetUrl }
        Say ("{0} {1} -> {2}{3}" -f $method, $p, $status, $(if ($logSize -gt 0) { ' (' + $logSize + ' B)' } else { '' }))
      }
    } catch {
      Say ("连接处理出错：" + $_.Exception.Message)
      if ($finalStatus -eq 0) { $finalStatus = 500 }
    } finally {
      try { if ($finalStatus -gt 0) { Write-Audit $remoteIp $who $method $targetUrl $finalStatus $logSize } } catch { }
      try { if ($sslStream) { $sslStream.Flush(); $sslStream.Dispose() } } catch { }
      try { $client.Close() } catch { }
    }
  }
} finally {
  try { $listener.Stop() } catch { }
}