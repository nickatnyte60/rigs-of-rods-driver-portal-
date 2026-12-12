<#
  Sets up the Driver Portal on a Windows Server (a VPS). Run it once on the server, in an
  administrator PowerShell, from the portal folder (for example C:\DriverPortal):

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\install-windows-server.ps1 -Domain portal.example.com

  Options
    -Domain      the address people will use; its DNS A record must point at this server
    -Name        a name for this portal, when a server runs more than one (see "more than one")
    -Empty       start with no demo data (only if there is no data folder yet); asks you to
                 create the first admin account
    -Email       an email address for Let's Encrypt certificate notices (optional)
    -Port        the local port the portal listens on (never opened to the internet; by default
                 8080, or the next free one when another portal already has it)
    -DryRun      print what it would do without changing anything

  What it does
    1. With -Empty: creates empty data files and your admin account.
    2. Puts this portal's block in the Caddyfile, so Caddy serves https://<Domain>, gets and
       renews the certificate, and passes requests to the portal on localhost. The file is
       deploy\Caddyfile in the folder of whichever portal was installed first.
    3. Registers scheduled tasks that run as SYSTEM. Without -Name they are:
         Driver Portal         the portal, started at boot and restarted if it stops (log: logs\server.log)
         Driver Portal Backup  zips the data folder every night at 2:00 into backups\ (keeps 30)
       With -Name Northside they are 'Driver Portal Northside' and 'Driver Portal Northside
       Backup'. One more, 'Driver Portal Caddy', is registered by whichever portal is installed
       first and shared by the rest.
    4. Opens TCP ports 80 and 443 in Windows Firewall.
    5. Starts everything and checks the portal answers.

  More than one portal on a server
    One Caddy holds the certificates and ports 80 and 443; behind it, any number of portals, each
    its own folder with its own data, on its own port and its own domain. Give every portal after
    the first a -Name: its tasks are named after it ('Driver Portal Northside'), and its block in
    the one Caddyfile is marked with the same name, so installing one leaves the others alone.
    deploy\new-portal.ps1 makes the folder and runs this script in one go.

  Before running it: put caddy.exe (Windows amd64, from https://caddyserver.com/download) in
  the deploy folder of the first portal. Portals after it share that Caddy and need no copy of
  their own. To undo one: deploy\uninstall-windows-server.ps1 -Name <its name>.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [Parameter(Mandatory = $true)][string]$Domain,
    [string]$Name,
    [switch]$Empty,
    [string]$Email,
    [int]$Port = 0,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'portal-common.ps1')
$root = Split-Path -Parent $PSScriptRoot
$deploy = $PSScriptRoot
$caddyExe = Join-Path $deploy 'caddy.exe'
$caddyFile = Join-Path $deploy 'Caddyfile'
$dataDir = Join-Path $root 'data'
$logFile = Join-Path $root 'logs\server.log'
$label = Get-PortalLabel $Name
$caddyTaskName = 'Driver Portal Caddy'      # one Caddy a server, whatever portals sit behind it

function Step([string]$Text, [scriptblock]$Do) {
    if ($DryRun) { Write-Host "[dry run] $Text" -ForegroundColor Cyan; return }
    Write-Host "- $Text"
    & $Do
}

# ---------------------------------------------------------------- checks

$Domain = $Domain.Trim().ToLowerInvariant()
if ($Domain -notmatch '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$') {
    throw "'$Domain' doesn't look like a domain name. Use something like portal.example.com (no https://)."
}
if ($Email -and $Email -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { throw "'$Email' doesn't look like an email address." }
if (-not (Test-Path -LiteralPath (Join-Path $root 'server.ps1'))) { throw "server.ps1 isn't in $root. Run this from the portal folder's deploy folder." }
Test-PortalName $Name

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin -and -not $DryRun) { throw 'Run this in an administrator PowerShell (right-click PowerShell, Run as administrator).' }

# --------- the portals already on this server

# Each portal's task holds the folder it runs from and the port it listens on, so the tasks are
# the list of what is here. 'Driver Portal Caddy' and the backup tasks are not portals.
$others = @()
foreach ($t in @(Get-ScheduledTask -TaskName 'Driver Portal*' -ErrorAction SilentlyContinue)) {
    if ($t.TaskName -eq $caddyTaskName -or $t.TaskName -like '* Backup') { continue }
    $arguments = ($t.Actions | ForEach-Object { [string]$_.Arguments }) -join ' '
    if ($arguments -notmatch '-File\s+"?([^"]+server\.ps1)"?') { continue }
    $folder = Split-Path -Parent $Matches[1]
    $taskPort = 0
    if ($arguments -match '-Port\s+(\d+)') { $taskPort = [int]$Matches[1] }
    $others += [pscustomobject]@{ Name = $t.TaskName; Folder = $folder; Port = $taskPort }
}
$mine = @($others | Where-Object { $_.Name -eq $label })
$others = @($others | Where-Object { $_.Name -ne $label })

if ($mine -and $mine[0].Folder -and -not ($mine[0].Folder.TrimEnd('\') -eq $root.TrimEnd('\'))) {
    throw ("A portal called '$label' already runs from $($mine[0].Folder), not this folder. " +
        'Give this one a different -Name, or uninstall that one first.')
}
foreach ($o in $others) {
    if ($o.Folder -and $o.Folder.TrimEnd('\') -eq $root.TrimEnd('\')) {
        throw "This folder is already installed as '$($o.Name)'. Run the uninstaller for that name first, or use -Name '$($o.Name -replace '^Driver Portal ?', '')'."
    }
}

# --------- which Caddy, and which Caddyfile

# The first portal installed brings Caddy with it and owns the Caddyfile; the rest add their own
# block to that same file, wherever it is.
$caddyTask = Get-ScheduledTask -TaskName $caddyTaskName -ErrorAction SilentlyContinue
$ownsCaddy = -not $caddyTask
if ($caddyTask) {
    $caddyArgsNow = ($caddyTask.Actions | ForEach-Object { [string]$_.Arguments }) -join ' '
    if ($caddyArgsNow -match '--config\s+"?([^"]+Caddyfile)"?') { $caddyFile = $Matches[1] }
    $caddyExe = ([string](@($caddyTask.Actions | ForEach-Object { [string]$_.Execute })[0])).Trim('"')
}
if ($ownsCaddy -and -not (Test-Path -LiteralPath $caddyExe)) {
    $msg = "caddy.exe is missing. Download Caddy for Windows amd64 from https://caddyserver.com/download and save it as $caddyExe"
    if ($DryRun) { Write-Host "[dry run] $msg" -ForegroundColor Yellow } else { throw $msg }
}

# --------- the port

if ($Port -le 0) {
    $Port = if ($mine -and $mine[0].Port -gt 0) { $mine[0].Port } else { 8080 }
    $taken = @($others | ForEach-Object { $_.Port })
    while ($taken -contains $Port) { $Port++ }
}
foreach ($o in $others) {
    if ($o.Port -eq $Port) { throw "Port $Port is already taken by '$($o.Name)'. Pick another with -Port." }
}

$hasData = Test-Path -LiteralPath (Join-Path $dataDir 'users.json')
if ($Empty -and $hasData) { throw "There is already data in $dataDir, so -Empty would do nothing. Leave out -Empty to keep it." }

Write-Host ''
Write-Host "Setting up '$label' at https://$Domain" -ForegroundColor Green
Write-Host "  portal folder: $root"
Write-Host "  local port:    $Port"
Write-Host "  Caddyfile:     $caddyFile$(if ($ownsCaddy) { ' (new)' } else { ' (shared with the portals already here)' })"
foreach ($o in $others) { Write-Host "  also on this server: '$($o.Name)' on port $($o.Port)" }
Write-Host ''

# ---------------------------------------------------------------- 1. data

if ($Empty) {
    Step "Create empty data files in $dataDir" {
        & (Join-Path $root 'seed.ps1') -Empty
    }
    Step 'Create the first admin account' {
        $user = (Read-Host 'Admin username (letters, numbers, dot, dash)').Trim()
        $name = (Read-Host 'Admin full name').Trim()
        & (Join-Path $root 'add-driver.ps1') -Username $user -Name $name -Role admin
    }
} elseif (-not $hasData) {
    Write-Host '- No data folder yet: the portal will create the demo data (with demo accounts) on first start.' -ForegroundColor Yellow
    Write-Host '  Remove the demo accounts on the People page before you share the address.' -ForegroundColor Yellow
}

# ---------------------------------------------------------------- 2. Caddyfile

# The file starts out with the settings Caddy reads once - where to log, who to tell about
# certificates - and then a block for each portal on the server. Installing a portal touches
# only its own block, so the ones already here keep running.
$existing = ''
if (Test-Path -LiteralPath $caddyFile) { $existing = [IO.File]::ReadAllText($caddyFile) }
if (-not $existing.Trim()) {
    $caddyLog = (Join-Path $root 'logs\caddy.log') -replace '\\', '/'
    $emailLine = if ($Email) { "    email $Email`r`n" } else { '' }
    $existing = @"
# Written by install-windows-server.ps1. Caddy gets and renews the HTTPS certificates and passes
# each domain to its own portal on this machine. One block a portal, between its two markers:
# the installer rewrites only the block of the portal it is installing.
{
${emailLine}    log {
        output file "$caddyLog"
    }
}
"@
}
$serving = Get-CaddySiteDomains $existing
foreach ($other in $serving.Keys) {
    if ($other -ne $label -and $serving[$other] -eq $Domain) {
        throw "'$other' already serves $Domain on this server. Give this portal its own domain."
    }
}
$caddyText = Set-CaddySite $existing $label (New-CaddySiteBlock $Domain $Port)
# Caddy writes its log in the folder of the portal that set Caddy up, which isn't always this one.
# The Caddyfile says where.
$caddyLogPath = Join-Path $root 'logs\caddy.log'
if ($caddyText -match '(?m)^\s*output file "([^"]+)"') { $caddyLogPath = $Matches[1] -replace '/', '\' }
Step "Put this portal's block in $caddyFile" {
    New-Item -ItemType Directory -Force -Path (Join-Path $root 'logs') | Out-Null
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $caddyFile) | Out-Null
    [IO.File]::WriteAllText($caddyFile, $caddyText, (New-Object Text.UTF8Encoding($false)))
}
if ($DryRun) { Write-Host ''; Write-Host $caddyText -ForegroundColor DarkGray }

# ---------------------------------------------------------------- 3. scheduled tasks

function Register-PortalTask([string]$Name, [string]$Exe, [string]$Arguments, $Trigger, [bool]$KeepRunning) {
    $action = New-ScheduledTaskAction -Execute $Exe -Argument $Arguments -WorkingDirectory $root
    if ($KeepRunning) {
        # no time limit, and restart every minute if it stops
        $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
    } else {
        $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    }
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $Name -Action $action -Trigger $Trigger -Settings $settings -Principal $principal -Force | Out-Null
}

$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$portalArgs = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $root 'server.ps1')`" -Port $Port -LogFile `"$logFile`""
$caddyArgs = "run --config `"$caddyFile`" --adapter caddyfile"
$backupArgs = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $deploy 'backup-data.ps1')`""

# Only this portal's own task is stopped. The portals already on this server keep running, and
# so does the Caddy in front of them.
if (Get-ScheduledTask -TaskName $label -ErrorAction SilentlyContinue) {
    Step "Stop the running '$label' task" { Stop-ScheduledTask -TaskName $label }
}
Step "Register task '$label' (starts at boot): powershell $portalArgs" {
    Register-PortalTask $label $ps $portalArgs (New-ScheduledTaskTrigger -AtStartup) $true
}
Step "Register task '$label Backup' (every night at 2:00)" {
    Register-PortalTask "$label Backup" $ps $backupArgs (New-ScheduledTaskTrigger -Daily -At '2:00') $false
}
if ($ownsCaddy) {
    Step "Stop any running '$caddyTaskName' task" {
        if (Get-ScheduledTask -TaskName $caddyTaskName -ErrorAction SilentlyContinue) {
            Stop-ScheduledTask -TaskName $caddyTaskName
        }
    }
    Step "Register task '$caddyTaskName' (starts at boot): caddy $caddyArgs" {
        Register-PortalTask $caddyTaskName $caddyExe $caddyArgs (New-ScheduledTaskTrigger -AtStartup) $true
    }
} else {
    # Caddy is already running for the portals here. A reload hands it the new Caddyfile without
    # dropping their requests; if it won't take one, the task gets restarted instead, which costs
    # them a second or two.
    Step 'Hand the new Caddyfile to the Caddy already running' {
        $code = 1
        $keep = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            & $caddyExe reload --config $caddyFile --adapter caddyfile 2>&1 | ForEach-Object { Write-Host "  $_" }
            $code = $LASTEXITCODE
        } catch {
            Write-Host "  $($_.Exception.Message)" -ForegroundColor DarkGray
        } finally { $ErrorActionPreference = $keep }
        if ($code -ne 0) {
            Write-Host '  Reload turned it down. Restarting Caddy instead.' -ForegroundColor Yellow
            Stop-ScheduledTask -TaskName $caddyTaskName
            Start-Sleep -Seconds 2
            Start-ScheduledTask -TaskName $caddyTaskName
        }
    }
}

# ---------------------------------------------------------------- 4. firewall

foreach ($p in 80, 443) {
    $ruleName = "Driver Portal TCP $p"
    if (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue) {
        Write-Host "- Firewall rule '$ruleName' already exists"
    } else {
        Step "Open TCP port $p in Windows Firewall" {
            New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $p -Action Allow | Out-Null
        }
    }
}

# ---------------------------------------------------------------- 5. start and check

Step "Start '$label'$(if ($ownsCaddy) { ' and Caddy' })" {
    Start-ScheduledTask -TaskName $label
    if ($ownsCaddy) { Start-ScheduledTask -TaskName $caddyTaskName }
}

if ($DryRun) {
    Write-Host ''
    Write-Host 'Dry run finished. Nothing was changed.' -ForegroundColor Green
    return
}

Write-Host '- Waiting for the portal to answer...'
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
    Start-Sleep -Seconds 2
    try {
        $r = Invoke-WebRequest "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 5
        $ok = $r.StatusCode -eq 200
    } catch { }
}

Write-Host ''
if ($ok) {
    Write-Host 'The portal is running.' -ForegroundColor Green
} else {
    Write-Host "The portal didn't answer yet. Check $logFile" -ForegroundColor Yellow
}
Write-Host @"

Next:
  1. Make sure your domain's A record points at this server's public IP address.
  2. Make sure your hosting provider's firewall (security group / network rules) allows
     inbound TCP 80 and 443.
  3. Open https://$Domain . The first visit can take a minute while Caddy gets the certificate.

Useful commands (administrator PowerShell):
  Restart this portal: Stop-ScheduledTask '$label'; Start-ScheduledTask '$label'
  Portal log:          Get-Content '$logFile' -Tail 50
  Caddy log:           Get-Content '$caddyLogPath' -Tail 50
  Back up right now:   Start-ScheduledTask '$label Backup'
  Add another portal:  $(Join-Path $deploy 'new-portal.ps1') -Name <short name> -Domain <its domain>
  Remove this portal:  $(Join-Path $deploy 'uninstall-windows-server.ps1')$(if ($Name) { " -Name '$Name'" })
"@
