<#
  Opens a second portal (or a third, or a tenth) on a server that already runs one. Run it in an
  administrator PowerShell from the folder of the portal already here:

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\new-portal.ps1 -Name Northside -Domain northside.example.com

  Options
    -Name     a short name for the new portal: letters, numbers, spaces and dashes. Its scheduled
              tasks are called 'Driver Portal <Name>', and its folder, unless you give -Path,
              sits next to this one as DriverPortal-<Name>.
    -Domain   the address people will use for it; its DNS A record must point at this server
    -Path     where to put it, if not next to this folder
    -Port     the local port it listens on (never opened to the internet). Left out, the
              installer takes the next free one after the portals already here.
    -Email    an email address for Let's Encrypt certificate notices (optional)
    -Demo     start it with the demo data and demo accounts. Without this it starts empty and
              asks you to make its first admin account.
    -DryRun   print what it would do and change nothing

  What it does
    1. Copies this portal's code into the new folder: the pages, the server, these scripts. It
       does not copy data, backups or logs, so the new portal starts with nothing in it, and it
       does not copy Caddy, because the new portal shares the one already running here.
    2. Runs the new folder's deploy\install-windows-server.ps1, which puts the new portal's block
       in the shared Caddyfile, registers its tasks and starts it.

  Nothing in this folder is changed, and the portals already running are not stopped. To undo the
  new one: deploy\uninstall-windows-server.ps1 -Name <Name>, from the new folder.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Domain,
    [string]$Path,
    [int]$Port = 0,
    [string]$Email,
    [switch]$Demo,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'portal-common.ps1')

$root = Split-Path -Parent $PSScriptRoot
$deploy = $PSScriptRoot
$caddyTaskName = 'Driver Portal Caddy'

# ---------------------------------------------------------------- checks

if (-not $Name.Trim()) {
    throw 'Give the new portal a -Name. Its tasks and its block in the Caddyfile are named after it, so it needs one to be told apart from the portal already here.'
}
Test-PortalName $Name
$label = Get-PortalLabel $Name

if (-not $Path) {
    $slug = ($Name.Trim() -replace '\s+', '-')
    $Path = Join-Path (Split-Path -Parent $root) "DriverPortal-$slug"
}
$Path = [IO.Path]::GetFullPath($Path)
if ($Path -eq $root) { throw 'The new portal needs its own folder. Give -Path a folder that is not this one.' }
if ($Path.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Don't put the new portal inside this one ($Path). Put it beside it, so backups and updates of one don't reach into the other."
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { throw 'Run this in an administrator PowerShell: registering scheduled tasks needs it.' }

if (Get-ScheduledTask -TaskName $label -ErrorAction SilentlyContinue) {
    throw "A portal called '$label' is already on this server. Pick another -Name, or run deploy\uninstall-windows-server.ps1 -Name '$Name' in its folder first."
}
if (Test-Path -LiteralPath (Join-Path $Path 'server.ps1')) {
    throw "$Path already holds a portal. Install that one in place: run its deploy\install-windows-server.ps1 -Name '$Name' -Domain $Domain."
}
if ((Test-Path -LiteralPath $Path) -and @(Get-ChildItem -LiteralPath $Path -Force).Count) {
    throw "$Path is not empty. Give -Path a new or empty folder."
}

# Caddy belongs to the portal that was installed first, and the new portal shares it. If no Caddy
# task is registered yet, there is nothing to share, so the new portal needs its own copy of
# caddy.exe and this one's gets copied along with the code.
$haveCaddyTask = [bool](Get-ScheduledTask -TaskName $caddyTaskName -ErrorAction SilentlyContinue)
if (-not $haveCaddyTask -and -not (Test-Path -LiteralPath (Join-Path $deploy 'caddy.exe'))) {
    throw "No '$caddyTaskName' task is registered and there is no caddy.exe in $deploy, so the new portal would have no way to serve HTTPS. Install this portal first, or put caddy.exe (Windows amd64, from https://caddyserver.com/download) in $deploy."
}

# ---------------------------------------------------------------- what gets copied

# Code, not content. A portal's own data, its backups and its logs stay with it; Caddy's binary
# and its Caddyfile belong to whichever portal set Caddy up.
$skipTop = @('data', 'backups', 'logs', '.git')
$skipRel = @('deploy\Caddyfile', 'DriverPortal.zip')
if ($haveCaddyTask) { $skipRel += 'deploy\caddy.exe' }

$files = New-Object System.Collections.Generic.List[object]
foreach ($f in @(Get-ChildItem -LiteralPath $root -Recurse -File -Force)) {
    $rel = $f.FullName.Substring($root.Length).TrimStart('\', '/')
    $top = ($rel -split '[\\/]')[0]
    if ($skipTop -contains $top) { continue }
    if ($skipRel -contains ($rel -replace '/', '\')) { continue }
    if ($f.Extension -eq '.log') { continue }
    $files.Add([pscustomobject]@{ From = $f.FullName; Rel = $rel; Size = $f.Length })
}
$mb = [math]::Round((($files | Measure-Object -Property Size -Sum).Sum) / 1MB, 1)

# A hashtable, because splatting an array would hand the installer '-Domain' as the domain: an
# array splat binds by position, only a hashtable binds by name.
$install = @{ Domain = $Domain; Name = $Name }
if (-not $Demo) { $install.Empty = $true }
if ($Port) { $install.Port = $Port }
if ($Email) { $install.Email = $Email }
$shown = "-Domain $Domain -Name '$Name'"
if (-not $Demo) { $shown += ' -Empty' }
if ($Port) { $shown += " -Port $Port" }
if ($Email) { $shown += " -Email $Email" }

Write-Host ''
Write-Host "New portal '$label'" -ForegroundColor Cyan
Write-Host "  Folder:   $Path"
Write-Host "  Domain:   https://$Domain"
Write-Host "  Port:     $(if ($Port) { $Port } else { 'the next free one after the portals already here' })"
Write-Host "  Data:     $(if ($Demo) { 'the demo data, with demo accounts' } else { 'empty, and it will ask you for the first admin account' })"
Write-Host "  Caddy:    $(if ($haveCaddyTask) { "shared with the portals already here (task '$caddyTaskName')" } else { "its own copy, from $deploy" })"
Write-Host "  Copying:  $($files.Count) files, $mb MB (no data, backups or logs)"
Write-Host ''

if ($DryRun) {
    Write-Host "Would copy the code, then run:" -ForegroundColor Cyan
    Write-Host "  $(Join-Path $Path 'deploy\install-windows-server.ps1') $shown" -ForegroundColor DarkGray
    Write-Host ''
    Write-Host 'Dry run finished. Nothing was changed.' -ForegroundColor Green
    return
}

# ---------------------------------------------------------------- copy

Write-Host "- Copying $($files.Count) files to $Path"
New-Item -ItemType Directory -Force -Path $Path | Out-Null
foreach ($f in $files) {
    $dest = Join-Path $Path $f.Rel
    $dir = Split-Path -Parent $dest
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    Copy-Item -LiteralPath $f.From -Destination $dest -Force
}
$copied = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force).Count
if ($copied -ne $files.Count) { throw "Copied $copied files but expected $($files.Count). Check $Path before going on." }
Write-Host "- Copied $copied files"

# ---------------------------------------------------------------- install

$installer = Join-Path $Path 'deploy\install-windows-server.ps1'
if (-not (Test-Path -LiteralPath $installer)) { throw "The copy has no $installer. Check this folder is a whole portal." }
Write-Host "- Running the new portal's installer: $shown"
Write-Host ''
& $installer @install
