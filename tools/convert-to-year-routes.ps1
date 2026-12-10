<#
  One-time conversion: routes that were set up day by day (each with a date) become routes for
  the school year (no date; each runs Monday to Friday on every school day).

    powershell -NoProfile -ExecutionPolicy Bypass -File tools\convert-to-year-routes.ps1

  Routes with the same name are one route. The newest day's copy becomes the year route.
  Where an older weekday had another driver or bus, that day gets a day change. Dispatch notes
  that differ from day to day become notes for their own day. Pre-trips, post-trips and rider
  marks are pointed at the new run ids (route id and date). Run it with the server stopped.
  Does nothing when no route has a date. Keep this file ASCII-only.
#>
param([string]$DataDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'data'))

$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'lib.ps1')

$routesFile = Join-Path $DataDir 'routes.json'
$changesFile = Join-Path $DataDir 'daychanges.json'
$routes = Read-JsonList $routesFile
$dated = @($routes | Where-Object { $_.date })
if ($dated.Count -eq 0) { Write-Host 'No dated routes: nothing to convert.'; return }

$isWeekday = { param([string]$Day) $d = [datetime]::ParseExact($Day, 'yyyy-MM-dd', $null); [int]$d.DayOfWeek -notin 0, 6 }
$plans = New-Object System.Collections.ArrayList
$changes = Read-JsonList $changesFile
$idMap = @{}   # old route id -> new run id
$taken = @{}
foreach ($r in $routes) { if (-not $r.date) { [void]$plans.Add($r); $taken[[string]$r.id] = $true } }
$stamp = Get-Stamp
$skipped = New-Object System.Collections.ArrayList

foreach ($group in ($dated | Group-Object name)) {
    $days = @($group.Group | Sort-Object date)
    $latest = $days[-1]
    do { $id = 'RT-' + (-join ((New-RandomBytes 3) | ForEach-Object { $_.ToString('X2') })) } while ($taken.ContainsKey($id))
    $taken[$id] = $true

    # notes that are the same every day stay on the route; otherwise each day keeps its own
    $noteSet = @($days | ForEach-Object { [string]$_.notes } | Select-Object -Unique)
    $planNotes = ''
    if ($noteSet.Count -eq 1) { $planNotes = $noteSet[0] }

    $plan = [ordered]@{}
    foreach ($p in $latest.PSObject.Properties) {
        if ($p.Name -in 'date', 'driverName') { continue }
        $plan[$p.Name] = $p.Value
    }
    $plan.id = $id
    $plan.notes = $planNotes
    [void]$plans.Add([pscustomobject]$plan)

    foreach ($r in $days) {
        $idMap[[string]$r.id] = '{0}-{1}' -f $id, ([string]$r.date -replace '-', '')
        $username = ''; $vehicle = ''; $note = ''
        if ($r.username -ne $latest.username) { $username = [string]$r.username }
        if ($r.vehicle -ne $latest.vehicle) { $vehicle = [string]$r.vehicle }
        if (-not $planNotes -and $r.notes) { $note = [string]$r.notes }
        if (-not ($username -or $vehicle -or $note)) { continue }
        if (-not (& $isWeekday ([string]$r.date))) {
            [void]$skipped.Add("$($r.name) on $($r.date) (a weekend, so no run): $(@($username, $vehicle, $note | Where-Object { $_ }) -join ' / ')")
            continue
        }
        [void]$changes.Add([pscustomobject][ordered]@{
            routeId = $id; date = [string]$r.date; username = $username; vehicle = $vehicle; note = $note
            by = 'Converted from day-by-day routes'; at = $stamp
        })
    }
    Write-Host ("{0}: {1} -> {2}" -f $group.Name, (@($days | ForEach-Object { $_.date }) -join ', '), $id)
}

Write-JsonFile $routesFile @($plans)
Write-JsonFile $changesFile @($changes | Sort-Object date, routeId)

foreach ($name in 'pretrips', 'posttrips', 'ridermarks') {
    $file = Join-Path $DataDir "$name.json"
    if (-not (Test-Path -LiteralPath $file)) { continue }
    $list = Read-JsonList $file
    $n = 0
    foreach ($item in $list) {
        $old = [string]$item.routeId
        if ($old -and $idMap.ContainsKey($old)) {
            $item | Add-Member -NotePropertyName routeId -NotePropertyValue $idMap[$old] -Force
            $n++
        }
    }
    Write-JsonFile $file $list
    Write-Host "$name.json: $n linked to the new run ids"
}
Write-Host "routes.json: $($plans.Count) year routes; daychanges.json: $($changes.Count) day changes"
foreach ($s in $skipped) { Write-Host "  not kept: $s" -ForegroundColor Yellow }
