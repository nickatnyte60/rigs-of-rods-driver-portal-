<#
  Undoes install-windows-server.ps1 for one portal: stops and removes that portal's scheduled
  tasks and takes its block out of the Caddyfile. The portal folder, its data and its backups are
  left alone, and so are the other portals on the server.

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\uninstall-windows-server.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\uninstall-windows-server.ps1 -Name Northside

  Options
    -Name   the portal to remove, the same name it was installed with. Leave it out for the one
            installed without a name, whose tasks are plain 'Driver Portal'.
    -All    also remove Caddy's task and the firewall rules, whatever other portals are left.
    -DryRun print what it would do and change nothing

  Caddy and the firewall rules belong to the whole server, so they are removed only once the last
  portal is gone (or with -All). While others are still here, Caddy is handed the shortened
  Caddyfile so it stops answering for the removed domain.
  Run it in an administrator PowerShell.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [string]$Name,
    [switch]$All,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'portal-common.ps1')

$deploy = $PSScriptRoot
$root = Split-Path -Parent $PSScriptRoot
$caddyTaskName = 'Driver Portal Caddy'
Test-PortalName $Name
$label = Get-PortalLabel $Name

function Step([string]$Text, [scriptblock]$Do) {
    if ($DryRun) { Write-Host "[dry run] $Text" -ForegroundColor Cyan; return }
    Write-Host "- $Text"
    & $Do
}

# ---------------------------------------------------------------- this portal's tasks

$found = $false
foreach ($t in $label, "$label Backup") {
    if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) {
        $found = $true
        Step "Remove task '$t'" {
            Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue
            Unregister-ScheduledTask -TaskName $t -Confirm:$false
        }
    }
}
if (-not $found) {
    Write-Host "No task called '$label' on this server." -ForegroundColor Yellow
    $others = @(Get-ScheduledTask -TaskName 'Driver Portal*' -ErrorAction SilentlyContinue |
        Where-Object { $_.TaskName -ne $caddyTaskName -and $_.TaskName -notlike '* Backup' })
    if ($others.Count) {
        Write-Host "  The portals installed here are: $(($others | ForEach-Object { "'$($_.TaskName)'" }) -join ', ')." -ForegroundColor Yellow
        Write-Host '  Pass the right -Name (the part after "Driver Portal").' -ForegroundColor Yellow
    }
}

# ---------------------------------------------------------------- the Caddyfile

# Caddy's config is one file for the whole server, wherever the first portal put it. The task
# says which file; without a task, this folder's own copy is the best guess.
$caddyTask = Get-ScheduledTask -TaskName $caddyTaskName -ErrorAction SilentlyContinue
$caddyFile = Join-Path $deploy 'Caddyfile'
$caddyExe = Join-Path $deploy 'caddy.exe'
if ($caddyTask) {
    $a = ($caddyTask.Actions | ForEach-Object { [string]$_.Arguments }) -join ' '
    if ($a -match '--config\s+"?([^"]+Caddyfile)"?') { $caddyFile = $Matches[1] }
    $exe = @($caddyTask.Actions | ForEach-Object { [string]$_.Execute })[0]
    if ($exe) { $caddyExe = $exe.Trim('"') }
}

$left = @()
if (Test-Path -LiteralPath $caddyFile) {
    $text = [IO.File]::ReadAllText($caddyFile)
    if ((Get-CaddySiteLabels $text) -contains $label) {
        $shorter = Remove-CaddySite $text $label
        Step "Take '$label' out of $caddyFile" {
            [IO.File]::WriteAllText($caddyFile, $shorter, (New-Object Text.UTF8Encoding($false)))
        }
        $text = $shorter
    } else {
        Write-Host "- $caddyFile has no block for '$label'"
    }
    $left = @(Get-CaddySiteLabels $text)
} else {
    Write-Host "- No Caddyfile at $caddyFile" -ForegroundColor Yellow
}

# ---------------------------------------------------------------- Caddy and the firewall

# Other portals left? Then Caddy and the ports it listens on are still in use. This portal's own
# task is left out of the count by name as well as by having just been removed, so that a dry run
# counts what a real run would leave.
$otherPortals = @(Get-ScheduledTask -TaskName 'Driver Portal*' -ErrorAction SilentlyContinue |
    Where-Object { $_.TaskName -ne $caddyTaskName -and $_.TaskName -ne $label -and $_.TaskName -notlike '* Backup' })
$lastOne = -not $otherPortals.Count -and -not $left.Count

if ($All -or $lastOne) {
    if ($caddyTask) {
        Step "Remove task '$caddyTaskName'" {
            Stop-ScheduledTask -TaskName $caddyTaskName -ErrorAction SilentlyContinue
            Unregister-ScheduledTask -TaskName $caddyTaskName -Confirm:$false
        }
    }
    foreach ($p in 80, 443) {
        $ruleName = "Driver Portal TCP $p"
        if (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue) {
            Step "Remove firewall rule '$ruleName'" { Remove-NetFirewallRule -DisplayName $ruleName }
        }
    }
} elseif ($caddyTask) {
    Step 'Hand the shortened Caddyfile to Caddy' {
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
    Write-Host ''
    Write-Host "Caddy and the firewall rules were left in place: $($otherPortals.Count) portal$(if ($otherPortals.Count -ne 1) { 's' }) still here." -ForegroundColor Yellow
}

Write-Host ''
if ($DryRun) {
    Write-Host 'Dry run finished. Nothing was changed.' -ForegroundColor Green
} else {
    Write-Host "Done. $root and its data are still there." -ForegroundColor Green
}
