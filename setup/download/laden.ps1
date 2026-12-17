$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$commit = '5df36a6cb8e52cf0b695f49652bafad3b257cf1d'
$hash   = '5684914DB82B23C88A7ADB54C98BAF7D163DE259F0A2DF2C9C143D674A7BB0B8'
$base   = "https://raw.githubusercontent.com/rerichjonas10-create/Game/$commit/setup/APEX-HORIZON-Setup.exe.part"
$out    = $args[0]
$fs = [IO.File]::Create($out)
try {
  $buf = New-Object byte[] 1048576
  foreach ($i in 0..3) {
    $req = [Net.HttpWebRequest]::Create($base + $i)
    $req.UserAgent = 'APEX-HORIZON-Download'
    $res = $req.GetResponse()
    $len = $res.ContentLength
    $s = $res.GetResponseStream()
    $got = 0; $next = 25
    Write-Output ("Teil {0} von 4 wird geladen ..." -f ($i + 1))
    while (($n = $s.Read($buf, 0, $buf.Length)) -gt 0) {
      $fs.Write($buf, 0, $n); $got += $n
      if ($len -gt 0 -and ($got * 100 / $len) -ge $next) {
        Write-Output ("   Teil {0}: {1} %" -f ($i + 1), $next); $next += 25
      }
    }
    $s.Close(); $res.Close()
  }
} finally { $fs.Close() }
Write-Output 'Download wird geprueft ...'
if ((Get-FileHash $out -Algorithm SHA256).Hash -ne $hash) { Write-Output 'FEHLER: Download beschaedigt.'; exit 2 }
Write-Output 'Download in Ordnung.'
exit 0
