# 知行台 · GitHub API 公共函数（tools\push-api.ps1 / tools\release.ps1 共用）
# 令牌来源优先级：环境变量 ZHIXINGTAI_GITHUB_TOKEN / GITHUB_TOKEN → %LOCALAPPDATA%\Zhixingtai\github-token.txt
#               → Windows 凭据管理器「GitHub - https://api.github.com/shiluoye-YAO」
# 兼容 Windows PowerShell 5.1 与 PowerShell 7。

$script:ZxtGhTokenCache = $null
$script:ZxtGhTokenSource = ''

function Get-ZxtGitHubToken {
  param(
    [string]$CredTarget = 'GitHub - https://api.github.com/shiluoye-YAO',
    [switch]$ForceRefresh
  )
  if (-not $ForceRefresh -and $script:ZxtGhTokenCache) { return $script:ZxtGhTokenCache }
  foreach ($n in @('ZHIXINGTAI_GITHUB_TOKEN', 'GITHUB_TOKEN')) {
    $v = [Environment]::GetEnvironmentVariable($n)
    if ($v -and $v.Trim()) { $script:ZxtGhTokenCache = $v.Trim(); $script:ZxtGhTokenSource = 'env:' + $n; return $script:ZxtGhTokenCache }
  }
  $file = Join-Path $env:LOCALAPPDATA 'Zhixingtai\github-token.txt'
  if (Test-Path -LiteralPath $file) {
    try {
      $v = (Get-Content -LiteralPath $file -Raw -ErrorAction Stop).Trim()
      if ($v) { $script:ZxtGhTokenCache = $v; $script:ZxtGhTokenSource = 'file:' + $file; return $script:ZxtGhTokenCache }
    } catch { }
  }
  if (-not ('ZxtGhCred' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ZxtGhCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredReadW(string target, int type, int flags, out IntPtr cred);
  [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr cred);
  public static string Read(string target) {
    IntPtr p;
    if (!CredReadW(target, 1, 0, out p)) return null;
    var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
    var b = new byte[c.CredentialBlobSize];
    Marshal.Copy(c.CredentialBlob, b, 0, c.CredentialBlobSize);
    CredFree(p);
    return System.Text.Encoding.UTF8.GetString(b).Trim('\0', ' ', '\r', '\n');
  }
}
'@
  }
  try {
    $t = [ZxtGhCred]::Read($CredTarget)
    if ($t) { $script:ZxtGhTokenCache = $t; $script:ZxtGhTokenSource = 'cred:' + $CredTarget; return $script:ZxtGhTokenCache }
  } catch { }
  throw '找不到 GitHub 令牌：设环境变量 ZHIXINGTAI_GITHUB_TOKEN / GITHUB_TOKEN，或写到 %LOCALAPPDATA%\Zhixingtai\github-token.txt，或在凭据管理器里保存目标「' + $CredTarget + '」。'
}

function Get-ZxtGitHubHeaders {
  param([string]$Token, [string]$UserAgent = 'zxt-tools')
  return @{ Authorization = "Bearer $Token"; 'User-Agent' = $UserAgent; Accept = 'application/vnd.github+json' }
}

function Get-ZxtGitHubErrorText {
  param($ErrorRecord)
  try {
    $resp = $ErrorRecord.Exception.Response
    if ($null -eq $resp) { return '' }
    $sr = New-Object IO.StreamReader($resp.GetResponseStream())
    return $sr.ReadToEnd()
  } catch { return '' }
}

function Invoke-ZxtGitHub {
  param(
    [Parameter(Mandatory = $true)][string]$Method,
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][hashtable]$Headers,
    $Body = $null,
    [string]$ContentType = 'application/json; charset=utf-8',
    [int]$TimeoutSec = 90
  )
  $params = @{ Method = $Method; Uri = $Url; Headers = $Headers; TimeoutSec = $TimeoutSec; UseBasicParsing = $true }
  if ($null -ne $Body) {
    if ($Body -is [string] -or $Body -is [byte[]]) { $params['Body'] = $Body }
    else {
      $json = ConvertTo-Json -InputObject $Body -Depth 20 -Compress
      $params['Body'] = [Text.Encoding]::UTF8.GetBytes($json)
    }
    $params['ContentType'] = $ContentType
  }
  try {
    return Invoke-RestMethod @params
  } catch {
    $detail = Get-ZxtGitHubErrorText $_
    if ($detail) { throw ("GitHub API 失败（" + $Method + " " + $Url + "）：" + $_.Exception.Message + " :: " + $detail) }
    throw
  }
}

# 默认仓库与凭据目标（可用参数覆盖）
$script:ZxtGhRepo = 'shiluoye-YAO/zhixingtai'
$script:ZxtGhCredTarget = 'GitHub - https://api.github.com/shiluoye-YAO'