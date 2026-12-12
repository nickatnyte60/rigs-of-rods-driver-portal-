<#
  Zips the portal for copying to a server: DriverPortal.zip in the portal folder.

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\make-package.ps1 [-IncludeData] [-Out path]

  Without -IncludeData the server starts fresh (use -Empty when installing, or it creates the
  demo data). With -IncludeData your current people, routes, students, buses and inspections go
  with it. Stop the portal first so nothing is half-written.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [switch]$IncludeData,
    [string]$Out
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $root 'DriverPortal.zip' }

$items = @('public', 'config', 'tools', 'deploy', 'server.ps1', 'lib.ps1', 'seed.ps1', 'add-driver.ps1', 'start.cmd', 'README.md')
if ($IncludeData) { $items += 'data' }
$paths = foreach ($i in $items) {
    $p = Join-Path $root $i
    if (Test-Path -LiteralPath $p) { $p } else { Write-Host "Skipping $i (not found)" -ForegroundColor Yellow }
}
# Which build this is: the date it was zipped and the commit it came from, on one line in
# version.txt beside server.ps1. The server reads it and shows it on Portal settings, so you can
# tell at a glance which copy a server is running.
$build = Get-Date -Format 'yyyy-MM-dd HH:mm'
$rev = ''
$keep = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    $rev = ([string](& git -C $root rev-parse --short HEAD 2>$null)).Trim()
    if ($LASTEXITCODE -ne 0) { $rev = '' }
} catch { $rev = '' } finally { $ErrorActionPreference = $keep }
if ($rev) { $build = "$build  $rev" }

$stampDir = Join-Path ([IO.Path]::GetTempPath()) ('DriverPortal-' + [guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Force -Path $stampDir | Out-Null
    $versionFile = Join-Path $stampDir 'version.txt'
    [IO.File]::WriteAllText($versionFile, $build + "`r`n")
    Compress-Archive -Path (@($paths) + $versionFile) -DestinationPath $Out -Force
} finally {
    Remove-Item -LiteralPath $stampDir -Recurse -Force -ErrorAction SilentlyContinue
}
$size = (Get-Item -LiteralPath $Out).Length / 1MB
Write-Host ("Wrote {0} ({1:N1} MB){2}" -f $Out, $size, $(if ($IncludeData) { ', with your data' } else { ', without data' }))
Write-Host "Build $build"
