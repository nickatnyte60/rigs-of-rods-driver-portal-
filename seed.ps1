<#
  Creates demo data in .\data the first time the server runs.
  Routes are for the whole school year: each runs Monday to Friday on every school day.
  There is no school calendar yet, so every weekday counts. The inspections, rider marks
  and notes for single days are dated around the day it runs. To regenerate, stop the
  server, delete the data folder, and start the server again.

  Demo sign-ins (for trying the portal; reset or remove them before real use):
    Username: mrivera   Password: Rivera#214     (driver: Bus 14, Route 14)
    Username: tcole     Password: Cole#187       (driver: Bus 7, Route 7, wheelchair lift)
    Username: dispatch  Password: Dispatch#100   (admin: Kim Lee, transportation office)
    Username: shop      Password: Shop#2026      (shop: Sam Ortiz, mechanic)

  Every stop is a street corner on the Bartlett map. Positions are Rigs of Rods
  coordinates in metres, used as they are: x is RoR x and y is RoR z.

  -Empty creates the data files with nothing in them (no demo accounts, routes or students),
  for a real start. Make the first admin with add-driver.ps1 -Role admin afterwards.
  -DataDir writes somewhere other than .\data.

  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [switch]$Empty,
    [string]$DataDir = (Join-Path $PSScriptRoot 'data')
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib.ps1')

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$DataFiles = 'users', 'routes', 'daychanges', 'pretrips', 'posttrips', 'workorders', 'fleet', 'students', 'ridermarks', 'trips'
if ($Empty) {
    foreach ($name in $DataFiles) {
        $file = Join-Path $DataDir "$name.json"
        if (Test-Path -LiteralPath $file) { throw "$file already exists. Nothing was changed." }
    }
    foreach ($name in $DataFiles) {
        Write-JsonFile (Join-Path $DataDir "$name.json") (New-Object System.Collections.ArrayList)
    }
    Write-Host "Empty data files written to $DataDir"
    return
}
$Today = (Get-Date).Date

# The next weekday after (Step 1) or before (Step -1) a day.
function Get-Weekday([datetime]$From, [int]$Step) {
    $d = $From
    do { $d = $d.AddDays($Step) } while ([int]$d.DayOfWeek -in 0, 6)
    return $d
}
$LastRunDay = Get-Weekday $Today -1                     # the last school day before today
$RunDay = $Today                                        # today, or Monday when it's the weekend
if ([int]$RunDay.DayOfWeek -in 0, 6) { $RunDay = Get-Weekday $Today 1 }
$NextRunDay = Get-Weekday $RunDay 1
$Checklist = Read-JsonList (Join-Path $PSScriptRoot 'config\checklist.json')

# ---------- drivers ----------
$users = New-Object System.Collections.ArrayList
$demoDrivers = @(
    @{ username = 'mrivera'; name = 'Maria Rivera'; employeeId = 'D-1042'; password = 'Rivera#214'; role = 'driver'; seniority = '2016-08-22' },
    @{ username = 'tcole';   name = 'Tom Cole';     employeeId = 'D-1187'; password = 'Cole#187'; role = 'driver'; seniority = '2012-08-20' }
)
$demoAdmin = @{ username = 'dispatch'; name = 'Kim Lee'; employeeId = 'A-0001'; password = 'Dispatch#100'; role = 'admin' }
$demoShop = @{ username = 'shop'; name = 'Sam Ortiz'; employeeId = 'S-0001'; password = 'Shop#2026'; role = 'shop' }
foreach ($d in ($demoDrivers + @($demoAdmin, $demoShop))) {
    $rec = New-PasswordRecord $d.password
    [void]$users.Add([ordered]@{
        username   = $d.username
        name       = $d.name
        employeeId = $d.employeeId
        role       = $d.role
        seniority  = [string]$d.seniority   # route bids go earliest first
        salt       = $rec.salt
        hash       = $rec.hash
        iterations = $rec.iterations
        createdAt  = Get-Stamp
    })
}

# ---------- places on the map ----------
$Lot   = [ordered]@{ name = 'Schools Transportation Office'; x = 8697.9; y = 4436.1 }
$Middle = @{
    name = 'Bartlett Intermediate School'; x = 4696.2; y = 4198.6
    am = 'Unload at the front loop. Wait for the duty teacher before opening the door.'
    pm = 'Students board at the front loop. Count riders before you leave.'
}
$High = @{
    name = 'Bartlett High School'; x = 8564.0; y = 4746.0
    am = 'Unload in the bus lane beside the gym.'
    pm = 'Board in the bus lane beside the gym. Leave after the 2:30 bell.'
}
$Dispatch = [ordered]@{ name = 'Transportation office'; phone = '555-0100' }

# Street corners in pickup order (morning). Afternoon runs visit them in reverse.
$route14Corners = @(
    @{ name = 'Camp Ave & Gateway Rd';          x = 5663.5; y = 3741.5; riders = 3; notes = '' },
    @{ name = 'Camp Ave & Old Cove Rd';         x = 5141.2; y = 4015.8; riders = 4; notes = '' },
    @{ name = 'Atwater Ln & Old Cove Rd';       x = 4925.8; y = 3787.8; riders = 2; notes = 'An adult must meet the bus in the afternoon for one rider. See the roster.' },
    @{ name = 'Old Cove Rd & Simonds Ave';      x = 4845.5; y = 3722.5; riders = 5; notes = '' },
    @{ name = 'Gildersleeve Ave & Simonds Ave'; x = 4797.5; y = 3799.5; riders = 3; notes = 'Students wait by the mailboxes on the corner.' },
    @{ name = 'Atwater Ln & Gildersleeve Ave';  x = 4835.8; y = 3889.8; riders = 4; notes = 'Narrow street. Load on the right side only.' },
    @{ name = 'Gildersleeve Ave & Thayer Ave';  x = 5075.1; y = 4394.0; riders = 3; notes = '' }
)
$route7Corners = @(
    @{ name = 'Elm St & Rae Ave';         x = 8434.8; y = 5557.8; riders = 4; notes = '' },
    @{ name = 'Birch St & Elm St';        x = 8263.5; y = 5539.5; riders = 3; notes = '' },
    @{ name = 'Elm St & Pine St';         x = 7948.1; y = 5237.9; riders = 5; notes = '' },
    @{ name = 'Oak Ave & Pine St';        x = 8086.0; y = 5094.9; riders = 2; notes = '' },
    @{ name = 'Spring St & Pine St';      x = 8221.8; y = 4954.0; riders = 1; notes = 'Wheelchair rider. Deploy the lift and use all four tie-downs.' },
    @{ name = 'Grove St & Pine St';       x = 8326.5; y = 4844.5; riders = 4; notes = '' },
    @{ name = 'N. Harmon Ave & North St'; x = 8551.2; y = 4858.8; riders = 3; notes = '' }
)

function New-Stop([string]$Type, [string]$Name, [double]$X, [double]$Y, [string]$Time, [int]$Riders, [string]$Notes) {
    return [ordered]@{ seq = 0; type = $Type; name = $Name; time = $Time; riders = $Riders; notes = $Notes; x = $X; y = $Y }
}

function Get-PathMiles($Points) {
    $m = 0.0
    for ($i = 1; $i -lt $Points.Count; $i++) {
        $m += [math]::Sqrt([math]::Pow($Points[$i].x - $Points[$i - 1].x, 2) + [math]::Pow($Points[$i].y - $Points[$i - 1].y, 2))
    }
    return [math]::Round($m * 1.3 / 1609.344, 1)   # streets are longer than a straight line
}

# A route for the school year. AM: lot -> pickups -> school. PM: school -> drop-offs -> lot.
function New-BusRoute([string]$Username, [string]$Run, [int]$Number, $Lot, $School, $Corners,
                      [string[]]$Times, [string]$SchoolTime, [string]$Report, [string]$Depart, [string]$End, [string]$Notes) {
    $stops = New-Object System.Collections.ArrayList
    $schoolStop = New-Stop 'School' $School.name $School.x $School.y $SchoolTime 0 $(if ($Run -eq 'AM') { $School.am } else { $School.pm })
    if ($Run -eq 'AM') {
        for ($i = 0; $i -lt $Corners.Count; $i++) {
            $c = $Corners[$i]
            [void]$stops.Add((New-Stop 'Pickup' $c.name $c.x $c.y $Times[$i] $c.riders $c.notes))
        }
        [void]$stops.Add($schoolStop)
        $path = @($Lot) + @($stops)
    } else {
        [void]$stops.Add($schoolStop)
        for ($i = $Corners.Count - 1; $i -ge 0; $i--) {
            $c = $Corners[$i]
            [void]$stops.Add((New-Stop 'Drop-off' $c.name $c.x $c.y $Times[$Corners.Count - 1 - $i] $c.riders $c.notes))
        }
        $path = @($stops) + @($Lot)
    }
    for ($i = 0; $i -lt $stops.Count; $i++) { $stops[$i].seq = $i + 1 }

    return [ordered]@{
        id         = 'RT-{0}{1}' -f $Number, $Run      # a day's run of it is RT-14AM-20260908
        username   = $Username
        name       = "Route $Number $Run"
        run        = $Run
        vehicle    = "Bus $Number"
        school     = $School.name
        reportTime = $Report
        departTime = $Depart
        endTime    = $End
        estMiles   = Get-PathMiles $path
        depot      = $Lot
        dispatcher = $Dispatch
        notes      = $Notes
        stops      = @($stops)
    }
}

$am14 = @('06:52', '06:56', '07:00', '07:04', '07:08', '07:12', '07:16')
$pm14 = @('14:52', '14:56', '15:00', '15:04', '15:08', '15:12', '15:16')
$am7  = @('06:40', '06:44', '06:48', '06:51', '06:57', '07:00', '07:05')
$pm7  = @('14:45', '14:50', '14:54', '15:00', '15:03', '15:07', '15:11')

$routes = New-Object System.Collections.ArrayList
[void]$routes.Add((New-BusRoute 'mrivera' 'AM' 14 $Lot $Middle $route14Corners $am14 '07:30' '06:30' '06:40' '07:45' 'Count riders as they board. The intermediate school checks the count at the front loop.'))
[void]$routes.Add((New-BusRoute 'mrivera' 'PM' 14 $Lot $Middle $route14Corners $pm14 '14:40' '14:15' '14:25' '15:35' ''))
[void]$routes.Add((New-BusRoute 'tcole'   'AM' 7  $Lot $High   $route7Corners  $am7  '07:20' '06:15' '06:25' '07:40' ''))
[void]$routes.Add((New-BusRoute 'tcole'   'PM' 7  $Lot $High   $route7Corners  $pm7  '14:30' '14:05' '14:15' '15:35' ''))

# One day's run of a route: the route with that date, under its run id.
function Get-SeedRun([string]$User, [string]$Run, [datetime]$Day) {
    $r = $routes | Where-Object { $_.username -eq $User -and $_.run -eq $Run } | Select-Object -First 1
    $copy = [ordered]@{}
    foreach ($k in $r.Keys) { $copy[$k] = $r[$k] }
    $copy.id = '{0}-{1}' -f $r.id, $Day.ToString('yyyyMMdd')
    $copy.date = $Day.ToString('yyyy-MM-dd')
    return $copy
}

# ---------- notes for single days (the routes stay the same) ----------
function New-DayNote([string]$RouteId, [datetime]$Day, [string]$Note) {
    return [ordered]@{ routeId = $RouteId; date = $Day.ToString('yyyy-MM-dd'); username = ''; vehicle = ''; note = $Note; by = 'Kim Lee'; at = Get-Stamp $Today.AddHours(-10) }
}
$dayChanges = @(
    (New-DayNote 'RT-14AM' $RunDay 'Old Cove Rd is being repaved at Simonds Ave. Reach Gildersleeve Ave & Simonds Ave from Atwater Ln.'),
    (New-DayNote 'RT-7AM' $RunDay 'The wheelchair rider at Spring St & Pine St is back this week. Check the lift during your pre-trip.'),
    (New-DayNote 'RT-14AM' $NextRunDay 'Picture day at the intermediate school. Drop off at the side entrance.'),
    (New-DayNote 'RT-7PM' $NextRunDay 'Fire drill at the high school at 2:15 PM. Dismissal may run 10 minutes late.')
)

# ---------- the last school day's pre-trips (so history isn't empty) ----------
function New-SeedPretrip($Driver, $Route, [bool]$HasLift, [int]$Hour, [int]$Minute, [int]$Odometer,
                         [string]$DefectId, [string]$DefectNote, [string]$Remarks) {
    $items = New-Object System.Collections.ArrayList
    $defects = 0
    foreach ($section in $Checklist) {
        foreach ($item in $section.items) {
            $status = 'ok'; $note = ''
            if ($section.optional -and -not $HasLift) { $status = 'na' }
            if ($item.id -eq $DefectId) { $status = 'defect'; $note = $DefectNote; $defects++ }
            [void]$items.Add([ordered]@{ id = $item.id; section = $section.title; label = $item.label; status = $status; note = $note })
        }
    }
    $when = $LastRunDay.AddHours($Hour).AddMinutes($Minute)
    return [ordered]@{
        id            = 'PT-{0}-{1}' -f $when.ToString('yyMMdd'), $Driver.employeeId.Replace('D-', '')
        username      = $Driver.username
        driverName    = $Driver.name
        date          = $when.ToString('yyyy-MM-dd')
        submittedAt   = Get-Stamp $when
        routeId       = $Route.id
        vehicle       = $Route.vehicle
        trailer       = ''
        odometer      = $Odometer
        items         = @($items)
        defectCount   = $defects
        safeToOperate = $true
        remarks       = $Remarks
        signature     = $Driver.name
        certified     = $true
    }
}

$pretrips = @(
    (New-SeedPretrip $demoDrivers[0] (Get-SeedRun 'mrivera' 'AM' $LastRunDay) $false 6 12 48215 'cab-crossview' 'Right crossview mirror was loose. Shop tightened it before the AM run.' 'Mirror fixed by the shop, work order 5512.'),
    (New-SeedPretrip $demoDrivers[1] (Get-SeedRun 'tcole' 'AM' $LastRunDay) $true 5 58 61402 '' '' '')
)

# ---------- the last school day's post-trips (one after every run) ----------
$PostChecklist = Read-JsonList (Join-Path $PSScriptRoot 'config\posttrip.json')

function New-SeedPosttrip($Driver, $Route, [bool]$HasLift, [string]$CheckedAt, [int]$Odometer, [string]$Fuel,
                          [string]$LostItems, [string]$DefectId, [string]$DefectNote) {
    $items = New-Object System.Collections.ArrayList
    $defects = 0
    foreach ($section in $PostChecklist) {
        foreach ($item in $section.items) {
            $status = 'ok'; $note = ''
            if ($section.optional -and -not $HasLift) { $status = 'na' }
            if ($item.id -eq $DefectId) { $status = 'defect'; $note = $DefectNote; $defects++ }
            [void]$items.Add([ordered]@{ id = $item.id; section = $section.title; label = $item.label; status = $status; note = $note })
        }
    }
    $hm = $CheckedAt.Split(':')
    $when = [datetime]::ParseExact($Route.date, 'yyyy-MM-dd', $null).AddHours([int]$hm[0]).AddMinutes([int]$hm[1] + 3)
    return [ordered]@{
        id            = 'PO-{0}-{1}{2}' -f $when.ToString('yyMMdd'), $Driver.employeeId.Replace('D-', ''), $Route.run
        username      = $Driver.username
        driverName    = $Driver.name
        date          = $Route.date
        submittedAt   = Get-Stamp $when
        routeId       = $Route.id
        vehicle       = $Route.vehicle
        trailer       = ''
        odometer      = $Odometer
        items         = @($items)
        defectCount   = $defects
        safeToOperate = $true
        remarks       = ''
        signature     = $Driver.name
        certified     = $true
        routeName     = $Route.name
        childCheck    = $true
        childCheckAt  = $CheckedAt
        fuel          = $Fuel
        lostItems     = $LostItems
    }
}

$posttrips = @(
    (New-SeedPosttrip $demoDrivers[0] (Get-SeedRun 'mrivera' 'AM' $LastRunDay) $false '07:41' 48224 '3/4' 'Blue lunch box under seat 9. Turned in to the office.' '' ''),
    (New-SeedPosttrip $demoDrivers[0] (Get-SeedRun 'mrivera' 'PM' $LastRunDay) $false '15:38' 48233 '1/2' '' '' ''),
    (New-SeedPosttrip $demoDrivers[1] (Get-SeedRun 'tcole' 'AM' $LastRunDay) $true '07:36' 61409 '3/4' '' '' ''),
    (New-SeedPosttrip $demoDrivers[1] (Get-SeedRun 'tcole' 'PM' $LastRunDay) $true '15:39' 61417 '1/2' '' 'rn-door' 'Entrance door slow to close in the cold. Reported to the shop.')
)

# ---------- the shop: work orders and buses ----------
function Get-SeedStamp([int]$DaysAgo, [string]$At) {
    $hm = $At.Split(':')
    return Get-Stamp ($Today.AddDays(-$DaysAgo).AddHours([int]$hm[0]).AddMinutes([int]$hm[1]))
}
function New-SeedOrder([string]$Id, [string]$Bus, [string]$Title, [string]$ItemId, [string]$Description, [string]$Priority,
                       [string]$Status, $Source, [string]$AssignedTo, [string]$CreatedAt, $Log) {
    $closed = ''; $closedBy = ''
    if ($Status -eq 'done') { $closed = $Log[-1].at; $closedBy = $Log[-1].by }
    return [ordered]@{
        id = $Id; bus = $Bus; title = $Title; itemId = $ItemId; description = $Description; priority = $Priority
        status = $Status; source = $Source; assignedTo = $AssignedTo; createdAt = $CreatedAt; updatedAt = $Log[-1].at
        closedAt = $closed; closedBy = $closedBy; log = @($Log)
    }
}
$mirrorAt = $pretrips[0].submittedAt
$doorAt = $posttrips[3].submittedAt
$workOrders = @(
    (New-SeedOrder 'WO-5512' 'Bus 14' "Driver's area: Crossview mirrors (see the front of the bus)" 'cab-crossview' 'Right crossview mirror was loose. Shop tightened it before the AM run.' 'normal' 'done' `
        ([ordered]@{ kind = 'pre'; id = $pretrips[0].id; by = 'Maria Rivera'; at = $mirrorAt }) 'Sam Ortiz' $mirrorAt @(
            [ordered]@{ at = $mirrorAt; by = 'Maria Rivera'; change = 'Opened'; note = 'Reported on a pre-trip' },
            [ordered]@{ at = (Get-SeedStamp 1 '06:20'); by = 'Sam Ortiz'; change = 'Status: Fixed'; note = 'Tightened the mirror bracket and re-aimed it. Checked from the driver seat.' })),
    (New-SeedOrder 'WO-5513' 'Bus 7' 'During the run: Entrance door worked' 'rn-door' 'Entrance door slow to close in the cold. Reported to the shop.' 'normal' 'open' `
        ([ordered]@{ kind = 'post'; id = $posttrips[3].id; by = 'Tom Cole'; at = $doorAt }) '' $doorAt @(
            [ordered]@{ at = $doorAt; by = 'Tom Cole'; change = 'Opened'; note = 'Reported on a post-trip' })),
    (New-SeedOrder 'WO-5514' 'Bus 7' '60,000-mile service: oil, filters, brake inspection' '' 'Due now (61,417 mi). Schedule for a day Bus 7 has no runs.' 'normal' 'open' `
        ([ordered]@{ kind = 'manual'; by = 'Sam Ortiz'; at = (Get-SeedStamp 2 '13:00') }) 'Sam Ortiz' (Get-SeedStamp 2 '13:00') @(
            [ordered]@{ at = (Get-SeedStamp 2 '13:00'); by = 'Sam Ortiz'; change = 'Opened'; note = 'Added by the shop' })),
    (New-SeedOrder 'WO-5515' 'Bus 22' 'Transmission slipping in 2nd and 3rd gear' '' 'Spare bus. Pulled from service after a road test.' 'urgent' 'parts' `
        ([ordered]@{ kind = 'manual'; by = 'Sam Ortiz'; at = (Get-SeedStamp 3 '10:15') }) 'Sam Ortiz' (Get-SeedStamp 3 '10:15') @(
            [ordered]@{ at = (Get-SeedStamp 3 '10:15'); by = 'Sam Ortiz'; change = 'Opened'; note = 'Added by the shop' },
            [ordered]@{ at = (Get-SeedStamp 3 '14:40'); by = 'Sam Ortiz'; change = 'Status: Waiting on parts'; note = 'Rebuilt transmission ordered. Supplier says about a week.' }))
)
$fleet = @(
    [ordered]@{ bus = 'Bus 7'; make = 'Thomas Built Buses'; model = 'Saf-T-Liner C2'; year = 2018; seats = 77; plate = 'BUS-007'; vin = 'DEMO00000000BUS07'; inService = $true; reason = ''; since = (Get-SeedStamp 30 '08:00'); by = 'Sam Ortiz' },
    [ordered]@{ bus = 'Bus 14'; make = 'Blue Bird'; model = 'Vision'; year = 2021; seats = 72; plate = 'BUS-014'; vin = 'DEMO00000000BUS14'; inService = $true; reason = ''; since = (Get-SeedStamp 1 '06:20'); by = 'Sam Ortiz' },
    [ordered]@{ bus = 'Bus 22'; make = 'IC Bus'; model = 'CE Series'; year = 2012; seats = 71; plate = 'BUS-022'; vin = 'DEMO00000000BUS22'; inService = $false; reason = 'Transmission slipping. Waiting on a rebuilt transmission.'; since = (Get-SeedStamp 3 '10:15'); by = 'Sam Ortiz' }
)

# ---------- the rider roster: students on each route line ----------
# Made-up names. Each stop gets as many students as its rider count.
$firstNames = @('Ava', 'Liam', 'Mia', 'Noah', 'Emma', 'Owen', 'Chloe', 'Eli', 'Grace', 'Caleb', 'Lily', 'Mason', 'Zoe', 'Ethan',
    'Nora', 'Lucas', 'Ruby', 'Isaac', 'Hazel', 'Leo', 'Ivy', 'Wyatt', 'Stella', 'Henry', 'Aria', 'Jack', 'Layla', 'Levi',
    'Clara', 'Miles', 'Eva', 'Theo', 'Piper', 'Gavin', 'Maya', 'Cole', 'Elena', 'Ryan', 'Sadie', 'Dylan', 'Quinn', 'Sofia',
    'Jonah', 'Tessa', 'Adrian', 'Willa')
$lastNames = @('Thompson', 'Garcia', 'Nguyen', 'Patel', 'Brooks', 'Kim', 'Reyes', 'Foster', 'Hughes', 'Ortega', 'Bennett',
    'Lopez', 'Walsh', 'Park', 'Russo', 'Mendez', 'Carter', 'Diaz', 'Morales', 'Price', 'Sullivan', 'Chen', 'Ramirez')
$guardianNames = @('Erin', 'Marco', 'Linh', 'Priya', 'Dana', 'Joon', 'Rosa', 'Mark', 'Beth', 'Luis', 'Kara', 'Pete', 'Anne', 'Sam')

$students = New-Object System.Collections.ArrayList
$n = 0
foreach ($plan in @(
    @{ line = 'Route 14'; corners = $route14Corners; school = $Middle.name; grades = @('6', '7', '8') },
    @{ line = 'Route 7';  corners = $route7Corners;  school = $High.name;   grades = @('9', '10', '11', '12') }
)) {
    foreach ($c in $plan.corners) {
        for ($k = 0; $k -lt $c.riders; $k++) {
            $last = $lastNames[($n * 7) % $lastNames.Count]
            $notes = ''; $needsAdult = $false; $wheelchair = $false
            if ($c.name -eq 'Garfield St & Van Buren St' -and $k -eq 0) { $needsAdult = $true; $notes = 'IEP: a parent or grandparent must meet the bus in the afternoon.' }
            if ($c.name -eq 'Spring St & Pine St') { $wheelchair = $true; $notes = 'Uses a wheelchair. Lift at the front of the stop.' }
            if ($c.name -eq 'Hayes St & Tyler St' -and $k -eq 1) { $notes = 'Peanut allergy. No food on the bus.' }
            $studentName = $firstNames[$n % $firstNames.Count] + ' ' + $last
            $guardianName = $guardianNames[$n % $guardianNames.Count] + ' ' + $last
            $grade = $plan.grades[$n % $plan.grades.Count]
            [void]$students.Add([ordered]@{
                id         = 'ST-' + (1001 + $n)
                name       = $studentName
                grade      = $grade
                school     = $plan.school
                line       = $plan.line
                stop       = $c.name
                guardian   = $guardianName
                phone      = '555-' + (110 + $n).ToString('D4')
                notes      = $notes
                needsAdult = $needsAdult
                wheelchair = $wheelchair
            })
            $n++
        }
    }
}

# The last school day's morning runs: everyone rode except one absent student on each.
$riderMarks = New-Object System.Collections.ArrayList
foreach ($r in @((Get-SeedRun 'mrivera' 'AM' $LastRunDay), (Get-SeedRun 'tcole' 'AM' $LastRunDay))) {
    $line = $r.name -replace '\s+(AM|PM)$', ''
    $driverName = ($demoDrivers | Where-Object { $_.username -eq $r.username }).name
    $i = 0
    foreach ($s in @($students | Where-Object { $_.line -eq $line })) {
        $stop = $r.stops | Where-Object { $_.name -eq $s.stop } | Select-Object -First 1
        $status = 'rode'
        if ($i -eq 3) { $status = 'absent' }
        $at = $r.date + 'T' + $stop.time + ':00' + (Get-Date).ToString('zzz')
        [void]$riderMarks.Add([ordered]@{ routeId = $r.id; studentId = $s.id; status = $status; at = $at; by = $driverName })
        $i++
    }
}

# ---------- extra trips ----------
# A game that needs two drivers (Tom signed up; it overlaps his PM run), a field trip next week
# that no one has taken yet, and a past trip Maria drove.
function New-SeedTrip([string]$Id, [string]$Title, [string]$Destination, [string]$Pickup, [datetime]$Day,
                      [string]$Report, [string]$Depart, [string]$Back, [int]$Drivers, [string]$ClosesAt, [string]$Notes, $Signups) {
    return [ordered]@{
        id = $Id; title = $Title; destination = $Destination; pickup = $Pickup; date = $Day.ToString('yyyy-MM-dd')
        reportTime = $Report; departTime = $Depart; returnTime = $Back; drivers = $Drivers; closesAt = $ClosesAt; notes = $Notes
        status = 'open'; createdAt = Get-Stamp $Today.AddDays(-2).AddHours(10); createdBy = 'Kim Lee'; signups = @($Signups)
    }
}
$gameDay = Get-Weekday $RunDay 2
$trips = @(
    (New-SeedTrip 'TR-5A1B2C' 'BHS Varsity Basketball' 'Lewiston High School, 156 East Ave' 'Bartlett High School, gym door' $gameDay `
        '14:30' '15:00' '21:30' 2 (Get-Stamp $gameDay.AddDays(-1).AddHours(15)) 'Two buses. Park by the gym and wait for the coach after the game.' `
        @([ordered]@{ username = 'tcole'; at = Get-Stamp $Today.AddDays(-1).AddHours(16); by = '' })),
    (New-SeedTrip 'TR-6D3E4F' 'Grade 4 field trip' 'Maine State Museum, Augusta' 'Bartlett Intermediate School, front loop' (Get-Weekday $RunDay 5) `
        '08:30' '09:00' '13:30' 1 '' 'Bus with a lift: one student uses a wheelchair.' @()),
    (New-SeedTrip 'TR-7A8B9C' 'Chess club tournament' 'Gardiner Area High School' 'Bartlett High School, front loop' (Get-Weekday $LastRunDay -2) `
        '08:00' '08:30' '14:00' 1 '' '' @([ordered]@{ username = 'mrivera'; at = Get-Stamp $Today.AddDays(-9).AddHours(9); by = '' }))
)

# ---------- buses by school ----------
# Every bus goes to the high school except 22; the other schools list theirs, with the drivers.
# (No file is the same as an empty board, so -Empty doesn't write one.)
$schoolBuses = [ordered]@{
    schools = @(
        [ordered]@{ name = 'Bartlett High School'; all = $true; except = @('22'); cells = @() },
        [ordered]@{ name = 'Bartlett Intermediate School'; all = $false; except = @(); cells = @('7 Tom', '14 Maria') },
        [ordered]@{ name = 'Bartlett Primary School'; all = $false; except = @(); cells = @('14 Maria', '22') }
    )
    rev = 1; updatedAt = Get-SeedStamp 5 '15:10'; updatedBy = 'Kim Lee'
}

# ---------- the bus lot ----------
# The two rows painted for buses behind the Schools Transportation Office. Bus 22, out of service,
# has no spot yet.
$backRow = @('') * 20
$backRow[2] = 'Bus 7'
$backRow[3] = 'Bus 14'
$lot = [ordered]@{
    rows = @(
        [ordered]@{ name = 'Back row'; first = '1'; spots = $backRow },
        [ordered]@{ name = 'Front row'; first = '21'; spots = @('') * 10 }
    )
    rev = 1; updatedAt = Get-SeedStamp 5 '15:20'; updatedBy = 'Kim Lee'
}

# ---------- the driver handbook ----------
# Starter text, so the Handbook page isn't empty in the demo. The first section says so, because
# dispatch is meant to replace all of it with the garage's own rules.
# (No file is the same as an empty handbook, so -Empty doesn't write one.)
$handbook = [ordered]@{
    sections = @(
        [ordered]@{ id = 'HB-A1B2C3'; title = 'About this handbook'
            body = @'
This is starter text that came with the portal's demo data. It is not your garage's policy.

Dispatch can change every section on this page: open People, then Employee Handbook. Write your own rules, phone numbers and forms here, and delete anything you don't use.

When you change the handbook, drivers are asked to read it again.
'@ },
        [ordered]@{ id = 'HB-B2C3D4'; title = 'Who to call'
            body = @'
- Dispatch, 5:00 AM to 5:00 PM: (207) 555-0100
- Dispatch after hours: (207) 555-0101
- Garage and shop: (207) 555-0120
- Emergencies: 911 first, then dispatch

Call dispatch, not the school, when you are running late. They tell the school.
'@ },
        [ordered]@{ id = 'HB-C3D4E5'; title = 'Calling in sick or late'
            body = @'
Call dispatch as early as you can, and no later than 4:30 AM for a morning run. Leave a message if nobody picks up: say your name, your route and whether you expect to be in for the afternoon.

Don't text a mechanic or another driver and expect it to be passed on. Dispatch has to hear it from you so they can find a sub.
'@ },
        [ordered]@{ id = 'HB-D4E5F6'; title = 'Before you pull out'
            body = @'
1. Do your pre-trip on the Pre-trip page and sign it. It is the record that the bus was checked.
2. Write a note on anything you mark as a defect. The shop sees it as a work order right away.
3. If anything makes the bus unsafe, answer "not safe". That takes the bus out of service and tells the shop and dispatch.
4. Check the Home page for notes about your route for the day: a spare bus, a sub, a changed stop.
'@ },
        [ordered]@{ id = 'HB-E5F6A7'; title = 'Students on the bus'
            body = @'
- Stay in your seat while the bus is moving, and keep the aisle clear.
- Nothing out of the windows, no eating, no fighting, no language you wouldn't use in a classroom.
- Students get on and off at their own stop only. A change needs a note from a guardian and dispatch's OK.
- Mark riders on and off on the Roster page. It is how we answer a parent who calls.

Write up anything serious while it is fresh and hand it to dispatch the same day.
'@ },
        [ordered]@{ id = 'HB-F6A7B8'; title = 'Railroad crossings'
            body = @'
Stop at every crossing, whether or not it has lights or gates.

1. Stop between 15 and 50 feet from the nearest rail.
2. Turn off anything noisy, open the service door and the driver's window, look and listen both ways.
3. Close the door and cross in a gear that gets you over without shifting.
4. Never stop on the tracks, and never start across unless you can clear the far rail.

If the bus stalls on the tracks, get everyone off and well away from the crossing first, then call 911 and dispatch.
'@ },
        [ordered]@{ id = 'HB-A7B8C9'; title = 'Breakdowns and accidents'
            body = @'
1. Pull over where it is safe, set the brake, put the hazards on and protect the scene.
2. Call dispatch. For an accident, or anyone hurt, call 911 first.
3. Keep the students on the bus unless it is unsafe to stay on it.
4. Don't discuss blame with anyone at the scene. Write down what happened as soon as you can.

Dispatch sends a spare bus and tells the schools.
'@ },
        [ordered]@{ id = 'HB-B8C9DA'; title = 'Snow days and early release'
            body = @'
Listen for the call by 5:00 AM. Dispatch also rings drivers whose runs change.

On a two-hour delay every run starts two hours later and the afternoon runs stay as they are. On an early release, dispatch tells you the new afternoon times the night before when they can.

Drive to the conditions. If a road is too bad to be on, turn around and call dispatch rather than risk it.
'@ }
    )
    rev = 1; updatedAt = Get-SeedStamp 5 '14:20'; updatedBy = 'Kim Lee'
}
# Tom has read it; Maria hasn't, so the demo shows both sides.
$handbookRead = @(
    [ordered]@{ username = 'tcole'; rev = 1; at = Get-SeedStamp 4 '06:05' }
)

Write-JsonFile (Join-Path $DataDir 'users.json') $users
Write-JsonFile (Join-Path $DataDir 'schoolbuses.json') $schoolBuses
Write-JsonFile (Join-Path $DataDir 'lot.json') $lot
Write-JsonFile (Join-Path $DataDir 'handbook.json') $handbook
Write-JsonFile (Join-Path $DataDir 'handbook-read.json') $handbookRead
Write-JsonFile (Join-Path $DataDir 'trips.json') $trips
# one request for time off waiting for dispatch, two weeks out
$timeOff = @(
    [ordered]@{
        id = 'TO-5E6F7A'; kind = 'timeoff'; username = 'mrivera'; from = $Today.AddDays(14).ToString('yyyy-MM-dd'); to = $Today.AddDays(16).ToString('yyyy-MM-dd')
        part = ''; reason = 'Vacation'; note = ''; status = 'waiting'; at = Get-SeedStamp 1 '16:10'; by = ''; decidedAt = ''; decidedBy = ''; reply = ''
        cancelledAt = ''; cancelledBy = ''; fills = @()
    }
)
Write-JsonFile (Join-Path $DataDir 'timeoff.json') $timeOff
Write-JsonFile (Join-Path $DataDir 'students.json') $students
Write-JsonFile (Join-Path $DataDir 'ridermarks.json') $riderMarks
Write-JsonFile (Join-Path $DataDir 'workorders.json') $workOrders
Write-JsonFile (Join-Path $DataDir 'fleet.json') $fleet
Write-JsonFile (Join-Path $DataDir 'routes.json') $routes
Write-JsonFile (Join-Path $DataDir 'daychanges.json') $dayChanges
Write-JsonFile (Join-Path $DataDir 'pretrips.json') $pretrips
Write-JsonFile (Join-Path $DataDir 'posttrips.json') $posttrips
Write-Host "Demo data written to $DataDir"
