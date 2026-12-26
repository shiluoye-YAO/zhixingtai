# 知行台 MCP stdio 桥接
# 给只支持“命令启动”的 MCP 客户端（如 Claude Desktop）用：
# 客户端把 JSON-RPC 写到 stdin，这里转给本机 127.0.0.1 的知行台 MCP 服务，再把结果写回 stdout。
# 地址和令牌从 %LOCALAPPDATA%\Zhixingtai\mcp-url.txt 读取，知行台换端口也不用改配置。
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [Console]::InputEncoding = $utf8
  [Console]::OutputEncoding = $utf8
  $OutputEncoding = $utf8
} catch { }

$urlFile = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Zhixingtai\mcp-url.txt'

function Write-JsonLine([string]$text) {
  [Console]::Out.WriteLine($text)
  [Console]::Out.Flush()
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ([String]::IsNullOrWhiteSpace($line)) { continue }

  try {
    if (-not (Test-Path -LiteralPath $urlFile)) { throw '知行台还没启动，先打开知行台再试' }
    $url = (Get-Content -LiteralPath $urlFile -Raw -Encoding UTF8).Trim()
    if (-not $url) { throw 'MCP 地址文件是空的，重启知行台会重新生成' }
    $resp = Invoke-WebRequest -Uri $url -Method Post -ContentType 'application/json; charset=utf-8' `
      -Body ([System.Text.Encoding]::UTF8.GetBytes($line)) -UseBasicParsing -TimeoutSec 30
    Write-JsonLine ([String]$resp.Content)
  }
  catch {
    $id = $null
    try {
      $obj = $line | ConvertFrom-Json
      if ($null -ne $obj.id) { $id = $obj.id }
    } catch { }
    $msg = $_.Exception.Message
    if ($msg.Length -gt 300) { $msg = $msg.Substring(0, 300) }
    $err = @{ jsonrpc = '2.0'; id = $id; error = @{ code = -32603; message = $msg } } | ConvertTo-Json -Compress -Depth 6
    Write-JsonLine $err
  }
}