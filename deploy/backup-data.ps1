<#
  Zips the portal's data folder (people, routes, inspections, work orders, buses, students)
  into backups\data-yyyy-MM-dd-HHmm.zip and keeps the newest 30.

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\backup-data.ps1 [-Keep 30]

  install-windows-server.ps1 runs it every night at 2:00. To restore: stop the portal, unzip a
  backup over the data folder, start the portal.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param([int]$Keep = 30)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$data = Join-Path $root 'data'
$backups = Join-Path $root 'backups'
if (-not (Test-Path -LiteralPath $data)) { throw "No data folder at $data" }
New-Item -ItemType Directory -Force -Path $backups | Out-Null

$zip = Join-Path $backups ('data-{0}.zip' -f (Get-Date -Format 'yyyy-MM-dd-HHmm'))
Compress-Archive -Path (Join-Path $data '*') -DestinationPath $zip -Force
Write-Host "Backed up to $zip"

Get-ChildItem -LiteralPath $backups -Filter 'data-*.zip' | Sort-Object Name -Descending | Select-Object -Skip $Keep |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -Confirm:$false; Write-Host "Removed old backup $($_.Name)" }
