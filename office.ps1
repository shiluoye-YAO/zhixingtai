param(
  [Parameter(Mandatory=$true)][string]$Path,
  [Parameter(Mandatory=$true)][string]$Out
)
$ErrorActionPreference = 'Stop'
$ext = [IO.Path]::GetExtension($Path).ToLowerInvariant()

function Read-Word([string]$prog) {
  $app = $null
  try {
    $app = New-Object -ComObject $prog
    try { $app.Visible = $false } catch { }
    try { $app.DisplayAlerts = 0 } catch { }
    $doc = $app.Documents.Open($Path, $false, $true)
    $t = [string]$doc.Content.Text
    try { $doc.Close(0) } catch { }
    return $t
  } finally {
    if ($app) { try { $app.Quit() } catch { } }
  }
}

function Read-Excel([string]$prog) {
  $app = $null
  try {
    $app = New-Object -ComObject $prog
    try { $app.Visible = $false } catch { }
    try { $app.DisplayAlerts = $false } catch { }
    $wb = $app.Workbooks.Open($Path, 0, $true)
    $parts = New-Object System.Collections.Generic.List[string]
    foreach ($ws in $wb.Worksheets) {
      $parts.Add('【' + [string]$ws.Name + '】')
      $used = $ws.UsedRange
      $rows = [int]$used.Rows.Count
      $cols = [int]$used.Columns.Count
      if ($rows -gt 1200) { $rows = 1200 }
      if ($cols -gt 50) { $cols = 50 }
      for ($r = 1; $r -le $rows; $r++) {
        $line = New-Object System.Collections.Generic.List[string]
        $any = $false
        for ($c = 1; $c -le $cols; $c++) {
          $v = ''
          try { $v = [string]$used.Cells.Item($r, $c).Text } catch { }
          if ($v -ne '') { $any = $true }
          $line.Add($v)
        }
        if ($any) { $parts.Add(($line -join "`t").TrimEnd()) }
      }
    }
    try { $wb.Close($false) } catch { }
    return ($parts -join "`n")
  } finally {
    if ($app) { try { $app.Quit() } catch { } }
  }
}

function Read-Ppt([string]$prog) {
  $app = $null
  try {
    $app = New-Object -ComObject $prog
    try { $app.Visible = $false } catch { }
    $pres = $app.Presentations.Open($Path, $true, $false, $false)
    $parts = New-Object System.Collections.Generic.List[string]
    $n = 0
    foreach ($slide in $pres.Slides) {
      $n++
      $parts.Add('【第 ' + $n + ' 页】')
      foreach ($shape in $slide.Shapes) {
        try {
          if ($shape.HasTextFrame -and $shape.TextFrame.HasText) {
            $t = [string]$shape.TextFrame.TextRange.Text
            if ($t.Trim() -ne '') { $parts.Add($t) }
          }
        } catch { }
      }
    }
    try { $pres.Close() } catch { }
    return ($parts -join "`n")
  } finally {
    if ($app) { try { $app.Quit() } catch { } }
  }
}

function Try-Readers([string[]]$progs, [string]$kind) {
  $last = ''
  foreach ($p in $progs) {
    try {
      if ($kind -eq 'word') { return (Read-Word $p) }
      if ($kind -eq 'excel') { return (Read-Excel $p) }
      if ($kind -eq 'ppt') { return (Read-Ppt $p) }
    } catch { $last = $_.Exception.Message }
  }
  throw $last
}

try {
  $text = ''
  if ($ext -eq '.doc' -or $ext -eq '.wps') {
    $text = Try-Readers @('Word.Application', 'KWps.Application') 'word'
  } elseif ($ext -eq '.xls' -or $ext -eq '.xlsb' -or $ext -eq '.et') {
    $text = Try-Readers @('Excel.Application', 'KET.Application') 'excel'
  } elseif ($ext -eq '.ppt' -or $ext -eq '.dps') {
    $text = Try-Readers @('PowerPoint.Application', 'KWpp.Application') 'ppt'
  } else {
    throw '不支持的旧格式'
  }
  $text = ($text -replace "`r`n", "`n") -replace "`r", "`n"
  if ($text.Trim() -eq '') { throw '文件里没读到文字' }
  Set-Content -LiteralPath $Out -Value $text -Encoding UTF8
} catch {
  Set-Content -LiteralPath $Out -Value ('ERR:' + $_.Exception.Message) -Encoding UTF8
}