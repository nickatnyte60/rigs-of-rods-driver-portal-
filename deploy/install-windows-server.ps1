<#
  Sets up the Driver Portal on a Windows Server (a VPS). Run it once on the server, in an
  administrator PowerShell, from the portal folder (for example C:\DriverPortal):

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\install-windows-server.ps1 -Domain portal.example.com

  Options
    -Domain      the address people will use; its DNS A record must point at this server
    -Empty       start with no demo data (only if there is no data folder yet); asks you to
                 create the first admin account
    -Email       an email address for Let's Encrypt certificate notices (optional)
    -Port        the local port the portal listens on (default 8080; never opened to the internet)
    -DryRun      print what it would do without changing anything

  What it does
    1. With -Empty: creates empty data files and your admin account.
    2. Writes deploy\Caddyfile: Caddy serves https://<Domain>, gets and renews the certificate,
       and passes requests to the portal on localhost.
    3. Registers three scheduled tasks that run as SYSTEM:
         Driver Portal         the portal, started at boot and restarted if it stops (log: logs\server.log)
         Driver Portal Caddy   Caddy, the same way
         Driver Portal Backup  zips the data folder every night at 2:00 into backups\ (keeps 30)
    4. Opens TCP ports 80 and 443 in Windows Firewall.
    5. Starts everything and checks the portal answers.

  Before running it: put caddy.exe (Windows amd64, from https://caddyserver.com/download) in
  the deploy folder. To undo: deploy\uninstall-windows-server.ps1.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [Parameter(Mandatory = $true)][string]$Domain,
    [switch]$Empty,
    [string]$Email,
    [int]$Port = 8080,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$deploy = $PSScriptRoot
$caddyExe = Join-Path $deploy 'caddy.exe'
$caddyFile = Join-Path $deploy 'Caddyfile'
$dataDir = Join-Path $root 'data'
$logFile = Join-Path $root 'logs\server.log'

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

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin -and -not $DryRun) { throw 'Run this in an administrator PowerShell (right-click PowerShell, Run as administrator).' }

if (-not (Test-Path -LiteralPath $caddyExe)) {
    $msg = "caddy.exe is missing. Download Caddy for Windows amd64 from https://caddyserver.com/download and save it as $caddyExe"
    if ($DryRun) { Write-Host "[dry run] $msg" -ForegroundColor Yellow } else { throw $msg }
}

$hasData = Test-Path -LiteralPath (Join-Path $dataDir 'users.json')
if ($Empty -and $hasData) { throw "There is already data in $dataDir, so -Empty would do nothing. Leave out -Empty to keep it." }

Write-Host ''
Write-Host "Setting up the Driver Portal at https://$Domain" -ForegroundColor Green
Write-Host "  portal folder: $root"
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

$caddyLog = (Join-Path $root 'logs\caddy.log') -replace '\\', '/'
$emailLine = if ($Email) { "    email $Email`r`n" } else { '' }
$caddyText = @"
# Written by install-windows-server.ps1. Caddy gets and renews the HTTPS certificate
# for $Domain and passes requests to the Driver Portal on this machine.
{
${emailLine}    log {
        output file "$caddyLog"
    }
}

$Domain {
    header Strict-Transport-Security "max-age=31536000"
    reverse_proxy localhost:$Port {
        # the portal only answers requests addressed to localhost
        header_up Host localhost:$Port
    }
}
"@
Step "Write $caddyFile" {
    New-Item -ItemType Directory -Force -Path (Join-Path $root 'logs') | Out-Null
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

foreach ($t in 'Driver Portal', 'Driver Portal Caddy') {
    if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) {
        Step "Stop the running '$t' task" { Stop-ScheduledTask -TaskName $t }
    }
}
Step "Register task 'Driver Portal' (starts at boot): powershell $portalArgs" {
    Register-PortalTask 'Driver Portal' $ps $portalArgs (New-ScheduledTaskTrigger -AtStartup) $true
}
Step "Register task 'Driver Portal Caddy' (starts at boot): caddy $caddyArgs" {
    Register-PortalTask 'Driver Portal Caddy' $caddyExe $caddyArgs (New-ScheduledTaskTrigger -AtStartup) $true
}
Step "Register task 'Driver Portal Backup' (every night at 2:00)" {
    Register-PortalTask 'Driver Portal Backup' $ps $backupArgs (New-ScheduledTaskTrigger -Daily -At '2:00') $false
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

Step 'Start the portal and Caddy' {
    Start-ScheduledTask -TaskName 'Driver Portal'
    Start-ScheduledTask -TaskName 'Driver Portal Caddy'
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
  Restart the portal:  Stop-ScheduledTask 'Driver Portal'; Start-ScheduledTask 'Driver Portal'
  Portal log:          Get-Content '$logFile' -Tail 50
  Caddy log:           Get-Content '$(Join-Path $root 'logs\caddy.log')' -Tail 50
  Back up right now:   Start-ScheduledTask 'Driver Portal Backup'
"@
