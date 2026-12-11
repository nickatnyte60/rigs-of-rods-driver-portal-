<#
  Stamps the map tiles so browsers fetch new ones as soon as they change.

    powershell -NoProfile -ExecutionPolicy Bypass -File tools\stamp-tiles.ps1

  Run it again whenever the map tiles in public\map\t change. It writes
    public\map\tiles.json   "tiles": a fingerprint of every tile (names and contents)
  The map asks for tiles with ?v=<fingerprint>, and browsers keep tiles for a day,
  so a new fingerprint makes them load the new tiles straight away.

  Route lines need no build step: they follow the road centrelines in public\map\bartlett.json.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$mapDir = Join-Path (Join-Path $root 'public') 'map'
$tileDir = Join-Path $mapDir 't'

# Build the list as '/0/0_0.png=<hash>' lines, sorted the same way everywhere,
# so the same tiles always give the same fingerprint.
$files = @(Get-ChildItem $tileDir -Recurse -File -Filter *.png)
$sums = @($files | ForEach-Object { ($_.FullName.Substring($tileDir.Length) -replace '\\', '/') + '=' + (Get-FileHash $_.FullName -Algorithm SHA256).Hash })
[Array]::Sort([string[]]$sums, [StringComparer]::Ordinal)
$sha = [Security.Cryptography.SHA256]::Create()
$print = -join ($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($sums -join "`n"))[0..5] | ForEach-Object { $_.ToString('x2') })

$info = [ordered]@{
    tiles = $print
    count = $files.Count
    built = (Get-Date).ToString('yyyy-MM-dd')
}
[IO.File]::WriteAllText((Join-Path $mapDir 'tiles.json'), (ConvertTo-Json $info), (New-Object Text.UTF8Encoding($false)))
Write-Host ("Stamped {0} map tiles: {1}" -f $files.Count, $print)
