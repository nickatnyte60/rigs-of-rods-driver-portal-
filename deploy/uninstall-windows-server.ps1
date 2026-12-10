<#
  Undoes install-windows-server.ps1: stops and removes the three scheduled tasks and the two
  firewall rules. Leaves the portal folder, its data and backups alone.

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\uninstall-windows-server.ps1

  Run it in an administrator PowerShell.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
$ErrorActionPreference = 'Stop'
foreach ($t in 'Driver Portal', 'Driver Portal Caddy', 'Driver Portal Backup') {
    if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $t
        Unregister-ScheduledTask -TaskName $t -Confirm:$false
        Write-Host "Removed task '$t'"
    }
}
foreach ($p in 80, 443) {
    $ruleName = "Driver Portal TCP $p"
    if (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue) {
        Remove-NetFirewallRule -DisplayName $ruleName
        Write-Host "Removed firewall rule '$ruleName'"
    }
}
Write-Host 'Done. The portal folder and its data are still there.'
