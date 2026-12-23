<#
  Driver Portal - local web server.
  Runs on the Windows PowerShell 5.1 that ships with Windows; nothing to install.

    powershell -NoProfile -ExecutionPolicy Bypass -File server.ps1 [-Port 8080] [-Open] [-LogFile path]

  -LogFile appends everything the server prints to a file (for when it runs in the background
  on a server, with no window to read). On a public server, put it behind an HTTPS proxy such
  as Caddy (see deploy\install-windows-server.ps1); it only listens on localhost.

  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [int]$Port = 8080,
    [switch]$Open,
    [string]$LogFile
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib.ps1')

# An error the browser should see, with its HTTP status.
class ApiError : System.Exception {
    [int]$Status
    ApiError([int]$status, [string]$message) : base($message) { $this.Status = $status }
}

$PublicDir     = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'public'))
$DataDir       = Join-Path $PSScriptRoot 'data'
$UsersFile     = Join-Path $DataDir 'users.json'
$RoutesFile    = Join-Path $DataDir 'routes.json'
$PretripsFile  = Join-Path $DataDir 'pretrips.json'
$PosttripsFile = Join-Path $DataDir 'posttrips.json'
$ChecklistFile = Join-Path $PSScriptRoot 'config\checklist.json'
$PostChecklistFile = Join-Path $PSScriptRoot 'config\posttrip.json'

# The two kinds of inspection: before the day (pre) and after each run (post).
$InspectionKinds = @{
    pre  = @{ File = $PretripsFile;  Checklist = $ChecklistFile;     Prefix = 'PT' }
    post = @{ File = $PosttripsFile; Checklist = $PostChecklistFile; Prefix = 'PO' }
}
$FuelLevels = @('full', '3/4', '1/2', '1/4', 'low')

# The shop: repair work orders and which buses are in service.
$WorkOrdersFile = Join-Path $DataDir 'workorders.json'
$FleetFile      = Join-Path $DataDir 'fleet.json'
$WorkStatuses   = [ordered]@{ open = 'New'; working = 'In progress'; parts = 'Waiting on parts'; done = 'Fixed' }

# The rider roster: students on each route line, and who rode each run.
$StudentsFile   = Join-Path $DataDir 'students.json'
$RiderMarksFile = Join-Path $DataDir 'ridermarks.json'
$Grades         = @('PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12')

# Routes are set up once for the school year. Each route runs Monday to Friday on every school
# day of the calendar; a change for one day (a sub driver, a spare bus, a note) is a day change.
$CalendarFile   = Join-Path $DataDir 'calendar.json'
$DayChangesFile = Join-Path $DataDir 'daychanges.json'
$MaxSpanDays    = 400        # the most days one request can list

# Route bids: drivers rank the routes they want, and seniority decides (see "route bid" below).
$BidFile        = Join-Path $DataDir 'bid.json'
$BidHistoryFile = Join-Path $DataDir 'bid-history.json'
$MaxBidDays     = 120        # the longest bidding can stay open

# Extra trips (field trips, games): dispatch posts them and drivers sign up (see "trips" below).
$TripsFile      = Join-Path $DataDir 'trips.json'
$MaxTripDrivers = 20         # the most drivers one trip can need
$MaxTripSignups = 50         # drivers on a trip and on its standby list together
$MaxTripBuses   = 20         # the most buses one trip can have
$MaxTripRiders  = 2000       # the most passengers one trip can have

# The school buses board: which buses go to which school (see "school buses board" below).
$SchoolBusesFile = Join-Path $DataDir 'schoolbuses.json'
$MaxBoardSchools = 20
# Time off requests and call-outs (see "time off and call-outs" below).
$TimeOffFile     = Join-Path $DataDir 'timeoff.json'
$MaxTimeOffDays  = 60        # the longest one request can be
$CallOutDays     = 7         # how many days ahead still counts as calling out
# The bus lot: which bus parks in which spot (see "bus lot" below).
$LotFile         = Join-Path $DataDir 'lot.json'
$MaxLotRows      = 20
$MaxLotSpots     = 100       # spots in one row
$MaxBoardCells   = 100       # buses in one school's column

# The driver handbook: what dispatch writes and drivers read (see "driver handbook" below).
$HandbookFile     = Join-Path $DataDir 'handbook.json'
$HandbookReadFile = Join-Path $DataDir 'handbook-read.json'
$MaxHandbookSections = 30
$MaxHandbookBody     = 5000  # characters in one section

# What the portal calls itself: the name on every page and the logo beside it (see "branding").
$BrandingFile   = Join-Path $DataDir 'branding.json'
$DefaultBrand   = 'Driver Portal'
$MaxBrandName   = 60
$MaxBrandLogo   = 140000     # characters of data: URL, so about 100 KB of PNG

# Which copy of the portal this is (see "build"). version.txt is written into the zip by
# deploy\make-package.ps1; a checkout has no such file and calls itself development.
$VersionFile = Join-Path $PSScriptRoot 'version.txt'
$StartedAt   = Get-Date

$SessionHours    = 12        # one shift
$MaxFailedLogins = 5
$LockoutMinutes  = 5
$MaxBodyBytes    = 262144

$Sessions      = @{}         # token -> @{ Username; Expires }
$LoginFailures = @{}         # username -> @{ Fails; LockedUntil }

$MimeTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.js'   = 'text/javascript; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
    '.ico'  = 'image/x-icon'
    '.json' = 'application/json; charset=utf-8'
}
$Csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

# ---------------------------------------------------------------- responses

function Send-Bytes($Res, [int]$Status, [string]$ContentType, [byte[]]$Bytes) {
    $Res.StatusCode = $Status
    $Res.ContentType = $ContentType
    $Res.ContentLength64 = $Bytes.Length
    $Res.OutputStream.Write($Bytes, 0, $Bytes.Length)
}

function Send-Json($Res, [int]$Status, $Value) {
    $json = ConvertTo-Json -InputObject $Value -Depth 20 -Compress
    Send-Bytes $Res $Status 'application/json; charset=utf-8' ($Utf8NoBom.GetBytes($json))
}

function Send-Error($Res, [int]$Status, [string]$Message) {
    Send-Json $Res $Status ([ordered]@{ error = $Message })
}

function Stop-Request([int]$Status, [string]$Message) {
    throw [ApiError]::new($Status, $Message)
}

# ---------------------------------------------------------------- input

function Read-JsonBody($Req) {
    if ($Req.ContentLength64 -gt $MaxBodyBytes) { Stop-Request 413 'That request is too large.' }
    $type = [string]$Req.ContentType
    if (-not $type.StartsWith('application/json', [StringComparison]::OrdinalIgnoreCase)) {
        Stop-Request 415 'Expected a JSON request.'
    }
    $reader = New-Object System.IO.StreamReader($Req.InputStream, [System.Text.Encoding]::UTF8)
    try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() }
    if ($text.Length -gt $MaxBodyBytes) { Stop-Request 413 'That request is too large.' }
    try { $body = ConvertFrom-Json $text } catch { Stop-Request 400 'The request was not valid JSON.' }
    if ($null -eq $body) { Stop-Request 400 'The request was empty.' }
    return $body
}

# Trims, strips control characters and caps the length. Always returns a string.
function Get-CleanText($Value, [int]$MaxLength) {
    if ($null -eq $Value) { return '' }
    $s = [regex]::Replace(([string]$Value).Trim(), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '')
    if ($s.Length -gt $MaxLength) { $s = $s.Substring(0, $MaxLength) }
    return $s
}

# ---------------------------------------------------------------- users and sessions

function Find-User([string]$Username) {
    if (-not $Username) { return $null }
    foreach ($u in (Read-JsonList $UsersFile)) {
        if ($u.username -eq $Username) { return $u }
    }
    return $null
}

# driver: their own routes and inspections; shop: work orders and buses; admin: everything
function Get-Role($User) {
    if ($User -and $User.role -in 'admin', 'shop') { return [string]$User.role }
    return 'driver'
}

function Get-PublicUser($User) {
    return [ordered]@{
        username   = $User.username
        name       = $User.name
        employeeId = $User.employeeId
        role       = Get-Role $User
        today      = (Get-Date).ToString('yyyy-MM-dd')
    }
}

# Signs a user out everywhere except, optionally, the session making this request.
function Remove-UserSessions([string]$Username, [string]$KeepToken) {
    foreach ($key in @($Sessions.Keys)) {
        if ($Sessions[$key].Username -eq $Username -and $key -ne $KeepToken) { $Sessions.Remove($key) }
    }
}

function Get-SessionToken($Req) {
    $cookie = $Req.Cookies['dp_session']
    if ($null -eq $cookie) { return $null }
    return $cookie.Value
}

function Get-SessionUser($Req) {
    $token = Get-SessionToken $Req
    if (-not $token -or -not $Sessions.ContainsKey($token)) { return $null }
    $session = $Sessions[$token]
    if ($session.Expires -lt (Get-Date)) { $Sessions.Remove($token); return $null }
    return Find-User $session.Username
}

# Behind an HTTPS proxy (Caddy) the browser uses HTTPS even though this server speaks plain
# HTTP on localhost; the proxy says so in X-Forwarded-Proto. Then the cookie is marked Secure,
# so browsers never send it over plain HTTP. Only local programs can reach this server.
function Get-CookieFlags($Req) {
    $flags = 'Path=/; HttpOnly; SameSite=Strict'
    if ([string]$Req.Headers['X-Forwarded-Proto'] -eq 'https') { $flags += '; Secure' }
    return $flags
}

function Invoke-Login($Req, $Res) {
    $body = Read-JsonBody $Req
    $username = (Get-CleanText $body.username 64).ToLowerInvariant()
    $password = [string]$body.password
    if (-not $username -or -not $password) { Stop-Request 400 'Enter your username and password.' }

    $now = Get-Date
    $failure = $LoginFailures[$username]
    if ($failure -and $failure.LockedUntil -gt $now) {
        $minutes = [math]::Ceiling(($failure.LockedUntil - $now).TotalMinutes)
        Stop-Request 429 "Too many failed attempts. Try again in $minutes min."
    }

    $user = Find-User $username
    if ($user) {
        $ok = Test-Password $password $user
    } else {
        [void](Test-Password $password $DummyUser)   # same work either way, so timing doesn't reveal usernames
        $ok = $false
    }

    if (-not $ok) {
        if (-not $failure) {
            $failure = @{ Fails = 0; LockedUntil = [datetime]::MinValue }
            $LoginFailures[$username] = $failure
        }
        $failure.Fails++
        if ($failure.Fails -ge $MaxFailedLogins) {
            $failure.LockedUntil = $now.AddMinutes($LockoutMinutes)
            $failure.Fails = 0
        }
        Stop-Request 401 'Incorrect username or password.'
    }

    $LoginFailures.Remove($username)
    foreach ($key in @($Sessions.Keys)) {
        if ($Sessions[$key].Expires -lt $now) { $Sessions.Remove($key) }
    }
    $token = New-Token
    $Sessions[$token] = @{ Username = $user.username; Expires = $now.AddHours($SessionHours) }
    $Res.AppendHeader('Set-Cookie', "dp_session=$token; $(Get-CookieFlags $Req); Max-Age=$($SessionHours * 3600)")
    Send-Json $Res 200 (Get-PublicUser $user)
}

function Invoke-Logout($Req, $Res) {
    $token = Get-SessionToken $Req
    if ($token) { $Sessions.Remove($token) }
    $Res.AppendHeader('Set-Cookie', "dp_session=; $(Get-CookieFlags $Req); Max-Age=0")
    Send-Json $Res 200 ([ordered]@{ ok = $true })
}

# ---------------------------------------------------------------- routes

# A driver's runs from a week back to two weeks ahead (after day changes: a sub sees the runs
# they cover, and the usual driver doesn't).
function Get-MyRuns($User) {
    $today = (Get-Date).Date
    return Get-Runs $today.AddDays(-7).ToString('yyyy-MM-dd') $today.AddDays(14).ToString('yyyy-MM-dd') ([string]$User.username)
}

# One of this driver's runs by its run id, or $null.
function Get-MyRun($User, [string]$RunId) {
    $run = Get-RunById $RunId
    if ($run -and $run.username -eq $User.username) { return $run }
    return $null
}

function Get-RouteSummary($Route) {
    # Stop count and riders cover the street stops, not the school itself.
    $stopCount = 0
    $riders = 0
    foreach ($s in (ConvertTo-List $Route.stops)) {
        if ($s.type -ne 'School') { $stopCount++; $riders += [int]$s.riders }
    }
    $depotName = ''
    if ($Route.depot) { $depotName = $Route.depot.name }
    return [pscustomobject][ordered]@{
        id         = $Route.id
        routeId    = $Route.routeId
        date       = $Route.date
        dayNote    = $Route.dayNote
        changed    = $Route.changed
        username   = $Route.username
        usual      = $Route.usual
        name       = $Route.name
        run        = $Route.run
        school     = $Route.school
        vehicle    = $Route.vehicle
        reportTime = $Route.reportTime
        departTime = $Route.departTime
        endTime    = $Route.endTime
        estMiles   = $Route.estMiles
        stopCount  = $stopCount
        riders     = $riders
        depotName  = $depotName
    }
}

# ---------------------------------------------------------------- inspections (pre-trip and post-trip)

function Get-MyInspections($User, [string]$Kind) {
    $all = Read-JsonList $InspectionKinds[$Kind].File
    return ,@($all | Where-Object { $_.username -eq $User.username } | Sort-Object submittedAt -Descending)
}

function Get-InspectionSummary($P) {
    $sum = [ordered]@{
        id            = $P.id
        date          = $P.date
        submittedAt   = $P.submittedAt
        routeId       = $P.routeId
        vehicle       = $P.vehicle
        trailer       = $P.trailer
        odometer      = $P.odometer
        defectCount   = $P.defectCount
        safeToOperate = $P.safeToOperate
    }
    if ($null -ne $P.childCheck) {
        $sum.routeName = $P.routeName
        $sum.childCheck = $P.childCheck
        $sum.childCheckAt = $P.childCheckAt
        $sum.fuel = $P.fuel
    }
    return [pscustomobject]$sum
}

function New-Inspection($Req, $User, [string]$Kind) {
    $body = Read-JsonBody $Req
    $now = Get-Date

    $vehicle = ConvertTo-BusName (Get-CleanText $body.vehicle 20)
    if (-not $vehicle) { Stop-Request 400 'Enter the bus number.' }
    $trailer = Get-CleanText $body.trailer 20

    $odometerText = (Get-CleanText $body.odometer 12) -replace '[,\s]', ''
    $odometer = 0
    if (-not [int]::TryParse($odometerText, [ref]$odometer) -or $odometer -lt 0 -or $odometer -gt 9999999) {
        Stop-Request 400 'Enter the odometer reading in whole miles.'
    }

    $answers = @{}
    foreach ($a in (ConvertTo-List $body.items)) {
        if ($null -ne $a -and $a.id) { $answers[[string]$a.id] = $a }
    }

    $items = New-Object System.Collections.ArrayList
    $defects = 0
    foreach ($section in (Read-JsonList $InspectionKinds[$Kind].Checklist)) {
        foreach ($item in $section.items) {
            $answer = $answers[[string]$item.id]
            $status = ''
            if ($answer) { $status = (Get-CleanText $answer.status 10).ToLowerInvariant() }
            if ($status -notin 'ok', 'defect', 'na') {
                Stop-Request 400 "Every item needs an answer. Missing: $($section.title) - $($item.label)."
            }
            $note = ''
            if ($status -eq 'defect') {
                $defects++
                $note = Get-CleanText $answer.note 500
                if (-not $note) { Stop-Request 400 "Describe the defect for: $($item.label)." }
            }
            [void]$items.Add([ordered]@{
                id = $item.id; section = $section.title; label = $item.label; status = $status; note = $note
            })
        }
    }

    if ($body.safeToOperate -isnot [bool]) { Stop-Request 400 'Answer whether the vehicle is safe to operate.' }
    if ($body.certify -ne $true) { Stop-Request 400 'Check the box to certify the inspection.' }
    $signature = Get-CleanText $body.signature 80
    if (-not $signature) { Stop-Request 400 'Type your full name to sign.' }

    # Link to one of this driver's runs only.
    $routeId = Get-CleanText $body.routeId 60
    $route = $null
    if ($routeId) {
        $route = Get-MyRun $User $routeId
        if (-not $route) { $routeId = '' }
    }

    $suffix = -join ((New-RandomBytes 2) | ForEach-Object { $_.ToString('X2') })
    $record = [ordered]@{
        id            = '{0}-{1}-{2}' -f $InspectionKinds[$Kind].Prefix, $now.ToString('yyMMdd'), $suffix
        username      = $User.username
        driverName    = $User.name
        date          = $now.ToString('yyyy-MM-dd')
        submittedAt   = Get-Stamp $now
        routeId       = $routeId
        vehicle       = $vehicle
        trailer       = $trailer
        odometer      = $odometer
        items         = @($items)
        defectCount   = $defects
        safeToOperate = [bool]$body.safeToOperate
        remarks       = Get-CleanText $body.remarks 1000
        signature     = $signature
        certified     = $true
    }

    if ($Kind -eq 'post') {
        # After every run: nobody left on the bus, fuel level, anything left behind.
        if ($body.childCheck -ne $true) { Stop-Request 400 'Confirm the child check: walk to the back of the bus and check every seat.' }
        $checkedAt = Get-TimeField $body.childCheckAt 'Child check time'
        if (-not $checkedAt) { $checkedAt = $now.ToString('HH:mm') }
        $fuel = (Get-CleanText $body.fuel 5).ToLowerInvariant()
        if ($fuel -notin $FuelLevels) { Stop-Request 400 'Pick the fuel level.' }
        $record.routeName = ''
        if ($route) { $record.routeName = [string]$route.name }
        $record.childCheck = $true
        $record.childCheckAt = $checkedAt
        $record.fuel = $fuel
        $record.lostItems = Get-CleanText $body.lostItems 300
    }

    $file = $InspectionKinds[$Kind].File
    $all = Read-JsonList $file
    [void]$all.Add($record)
    Write-JsonFile $file $all
    Add-InspectionWorkOrders $record $Kind $User   # defects go to the shop
    return $record
}

# ---------------------------------------------------------------- admin: drivers

$UsernamePattern = '^[a-z0-9._-]{2,32}$'

function Get-DriverInfo($User) {
    return [ordered]@{
        username   = $User.username
        name       = $User.name
        employeeId = $User.employeeId
        role       = Get-Role $User
        seniority  = [string]$User.seniority
        createdAt  = $User.createdAt
    }
}

# A driver's seniority date (route bids go in this order, the earliest first), or ''.
function Get-SeniorityField($Value) {
    $s = Get-CleanText $Value 10
    if ($s -and -not (ConvertTo-Day $s)) { Stop-Request 400 'The seniority date isn''t a date.' }
    return $s
}

function Get-RoleFromBody($Value) {
    $role = (Get-CleanText $Value 10).ToLowerInvariant()
    if (-not $role) { return 'driver' }
    if ($role -notin 'driver', 'shop', 'admin') { Stop-Request 400 'Role must be driver, shop or admin.' }
    return $role
}

function Assert-Password([string]$Password) {
    if ($Password.Length -lt 8) { Stop-Request 400 'Passwords need at least 8 characters.' }
    if ($Password.Length -gt 128) { Stop-Request 400 'That password is too long.' }
}

function New-Driver($Body) {
    $username = (Get-CleanText $Body.username 32).ToLowerInvariant()
    if ($username -notmatch $UsernamePattern) { Stop-Request 400 'Usernames are 2-32 letters, numbers, dots, dashes or underscores.' }
    if (Find-User $username) { Stop-Request 409 'That username is already taken.' }
    $name = Get-CleanText $Body.name 60
    if (-not $name) { Stop-Request 400 'Enter the person''s name.' }
    $password = [string]$Body.password
    Assert-Password $password
    $rec = New-PasswordRecord $password
    $record = [ordered]@{
        username   = $username
        name       = $name
        employeeId = Get-CleanText $Body.employeeId 20
        role       = Get-RoleFromBody $Body.role
        seniority  = Get-SeniorityField $Body.seniority
        salt       = $rec.salt
        hash       = $rec.hash
        iterations = $rec.iterations
        createdAt  = Get-Stamp
    }
    $users = Read-JsonList $UsersFile
    [void]$users.Add($record)
    Write-JsonFile $UsersFile $users
    return Get-DriverInfo ([pscustomobject]$record)
}

function Update-Driver([string]$Username, $Body, $Admin, [string]$Token) {
    $users = Read-JsonList $UsersFile
    $u = $null
    foreach ($x in $users) { if ($x.username -eq $Username) { $u = $x } }
    if ($null -eq $u) { Stop-Request 404 'No one has that username.' }

    $name = Get-CleanText $Body.name 60
    if ($null -ne $Body.name -and -not $name) { Stop-Request 400 'Enter the person''s name.' }
    if ($name) { $u | Add-Member -NotePropertyName name -NotePropertyValue $name -Force }
    if ($null -ne $Body.employeeId) { $u | Add-Member -NotePropertyName employeeId -NotePropertyValue (Get-CleanText $Body.employeeId 20) -Force }
    if ($null -ne $Body.seniority) { $u | Add-Member -NotePropertyName seniority -NotePropertyValue (Get-SeniorityField $Body.seniority) -Force }
    if ($null -ne $Body.role) {
        $role = Get-RoleFromBody $Body.role
        if ($u.username -eq $Admin.username -and $role -ne 'admin') { Stop-Request 400 'You can''t remove your own admin access.' }
        $u | Add-Member -NotePropertyName role -NotePropertyValue $role -Force
    }
    $password = [string]$Body.password
    if ($password) {
        Assert-Password $password
        $rec = New-PasswordRecord $password
        $u | Add-Member -NotePropertyName salt -NotePropertyValue $rec.salt -Force
        $u | Add-Member -NotePropertyName hash -NotePropertyValue $rec.hash -Force
        $u | Add-Member -NotePropertyName iterations -NotePropertyValue $rec.iterations -Force
        Remove-UserSessions $u.username $Token   # a new password signs them out elsewhere
    }
    Write-JsonFile $UsersFile $users
    return Get-DriverInfo $u
}

function Remove-Driver([string]$Username, $Admin) {
    if ($Username -eq $Admin.username) { Stop-Request 400 'You can''t remove your own account.' }
    $users = Read-JsonList $UsersFile
    $keep = New-Object System.Collections.ArrayList
    $found = $false
    foreach ($x in $users) { if ($x.username -eq $Username) { $found = $true } else { [void]$keep.Add($x) } }
    if (-not $found) { Stop-Request 404 'No one has that username.' }
    Write-JsonFile $UsersFile $keep
    Remove-UserSessions $Username ''
}

# ---------------------------------------------------------------- admin: routes

$TimePattern = '^([01]\d|2[0-3]):[0-5]\d$'
$DatePattern = '^\d{4}-\d{2}-\d{2}$'

function ConvertTo-Number($Value) {
    if ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal] -or $Value -is [single]) { return [double]$Value }
    if ($Value -is [string] -and $Value -match '^\s*-?\d+(\.\d+)?\s*$') { return [double]$Value }
    return $null
}

function Get-TimeField($Value, [string]$Label) {
    $t = Get-CleanText $Value 5
    if ($t -and $t -notmatch $TimePattern) { Stop-Request 400 "$Label must be a time like 06:45." }
    return $t
}

function Get-Point($Obj) {
    # map coordinates in metres (Rigs of Rods x and z on the Bartlett map), or $null when missing
    $x = ConvertTo-Number $Obj.x
    $y = ConvertTo-Number $Obj.y
    if ($null -eq $x -or $null -eq $y) { return $null }
    if ($x -lt 800 -or $x -gt 11850 -or $y -lt 300 -or $y -gt 14900) { Stop-Request 400 'A point is outside the map.' }
    return @([math]::Round($x, 1), [math]::Round($y, 1))
}

function ConvertTo-RouteRecord($Body, [string]$Id) {
    $username = (Get-CleanText $Body.username 32).ToLowerInvariant()
    $driver = Find-User $username
    if (-not $driver -or (Get-Role $driver) -ne 'driver') { Stop-Request 400 'Pick a driver.' }

    $run =(Get-CleanText $Body.run 2).ToUpperInvariant()
    if ($run -and $run -notin 'AM', 'PM') { Stop-Request 400 'Run must be AM or PM.' }
    $name = Get-CleanText $Body.name 60
    if (-not $name) { Stop-Request 400 'Give the route a name.' }
    $vehicle = Get-CleanText $Body.vehicle 20
    if (-not $vehicle) { Stop-Request 400 'Enter the bus number.' }

    $miles = ConvertTo-Number $Body.estMiles
    if ($null -eq $miles -or $miles -lt 0 -or $miles -gt 999) { $miles = 0 }

    $depot = $null
    if ($Body.depot) {
        $pt = Get-Point $Body.depot
        $depotName = Get-CleanText $Body.depot.name 80
        # a lot keeps its name while it waits to be placed on the map
        if ($depotName) {
            $depot = [ordered]@{ name = $depotName }
            if ($pt) { $depot.x = $pt[0]; $depot.y = $pt[1] }
        }
    }
    $dispatcher = $null
    if ($Body.dispatcher) {
        $dn = Get-CleanText $Body.dispatcher.name 60
        $dp = Get-CleanText $Body.dispatcher.phone 30
        if ($dn -or $dp) { $dispatcher = [ordered]@{ name = $dn; phone = $dp } }
    }

    $stops = New-Object System.Collections.ArrayList
    $rawStops = ConvertTo-List $Body.stops
    if ($rawStops.Count -gt 80) { Stop-Request 400 'A route can have at most 80 stops.' }
    foreach ($s in $rawStops) {
        if ($null -eq $s) { continue }
        $n = $stops.Count + 1
        $type = Get-CleanText $s.type 10
        $type = switch ($type) { 'pickup' { 'Pickup' } 'drop-off' { 'Drop-off' } 'school' { 'School' } default { $null } }
        if (-not $type) { Stop-Request 400 "Stop ${n}: pick Pickup, Drop-off or School." }
        $stopName = Get-CleanText $s.name 80
        if (-not $stopName) { Stop-Request 400 "Stop ${n} needs a name." }
        $riders = ConvertTo-Number $s.riders
        if ($null -eq $riders) { $riders = 0 }
        if ($riders -lt 0 -or $riders -gt 99) { Stop-Request 400 "Stop ${n}: riders must be 0 to 99." }
        $pt = Get-Point $s
        $stop = [ordered]@{
            seq    = $n
            type   = $type
            name   = $stopName
            time   = Get-TimeField $s.time "Stop $n time"
            riders = [int]$riders
            notes  = Get-CleanText $s.notes 300
        }
        # the house (or houses) the stop is for, as dispatch typed it; printed on the route sheet
        $house = Get-CleanText $s.house 60
        if ($house) { $stop.house = $house }
        if ($pt) { $stop.x = $pt[0]; $stop.y = $pt[1] }
        [void]$stops.Add($stop)
    }

    return [ordered]@{
        id         = $Id
        username   = $username
        name       = $name
        run        = $run
        vehicle    = $vehicle
        school     = Get-CleanText $Body.school 80
        reportTime = Get-TimeField $Body.reportTime 'Report time'
        departTime = Get-TimeField $Body.departTime 'Depart time'
        endTime    = Get-TimeField $Body.endTime 'Finish time'
        estMiles   = [math]::Round($miles, 1)
        depot      = $depot
        dispatcher = $dispatcher
        notes      = Get-CleanText $Body.notes 600
        stops      = @($stops)
    }
}

function Save-Route($Body, [string]$Id) {
    $all = Read-JsonList $RoutesFile
    $index = -1
    if ($Id) {
        for ($i = 0; $i -lt $all.Count; $i++) { if ($all[$i].id -eq $Id) { $index = $i } }
        if ($index -lt 0) { Stop-Request 404 'Route not found.' }
    } else {
        # RT- and 6 hex digits; a run of it on a day is that id and the date (RT-1A2B3C-20260908)
        $taken = @{}
        foreach ($r in $all) { $taken[[string]$r.id] = $true }
        do { $Id = 'RT-' + (-join ((New-RandomBytes 3) | ForEach-Object { $_.ToString('X2') })) } while ($taken.ContainsKey($Id))
    }
    $record = ConvertTo-RouteRecord $Body $Id
    if ($index -ge 0) { $all[$index] = $record } else { [void]$all.Add($record) }
    Write-JsonFile $RoutesFile $all
    return $record
}

# Deletes a route for the whole year, with its day changes. Past inspections and rider marks
# keep their run ids.
function Remove-Route([string]$Id) {
    $all = Read-JsonList $RoutesFile
    $keep = New-Object System.Collections.ArrayList
    $found = $false
    foreach ($r in $all) { if ($r.id -eq $Id) { $found = $true } else { [void]$keep.Add($r) } }
    if (-not $found) { Stop-Request 404 'Route not found.' }
    Write-JsonFile $RoutesFile $keep
    $changes = Read-JsonList $DayChangesFile
    $left = New-Object System.Collections.ArrayList
    foreach ($c in $changes) { if ($c.routeId -ne $Id) { [void]$left.Add($c) } }
    if ($left.Count -ne $changes.Count) { Write-JsonFile $DayChangesFile $left }
}

# ---------------------------------------------------------------- school calendar and runs

# "2026-09-08" -> that date, or $null when it isn't a real date.
function ConvertTo-Day($Value) {
    $s = [string]$Value
    $d = [datetime]::MinValue
    if ($s -match $DatePattern -and [datetime]::TryParseExact($s, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$d)) { return $d }
    return $null
}

# The school calendar: the year's first and last day, and the days with no school (holidays,
# breaks). Not set yet: every Monday to Friday is a school day.
function Get-Calendar {
    $cal = [ordered]@{ first = ''; last = ''; off = @() }
    if (-not (Test-Path -LiteralPath $CalendarFile)) { return $cal }
    $text = [System.IO.File]::ReadAllText($CalendarFile)
    if ([string]::IsNullOrWhiteSpace($text)) { return $cal }
    $c = ConvertFrom-Json $text
    if (ConvertTo-Day $c.first) { $cal.first = [string]$c.first }
    if (ConvertTo-Day $c.last) { $cal.last = [string]$c.last }
    $cal.off = @(foreach ($o in (ConvertTo-List $c.off)) {
        if ($o -and (ConvertTo-Day $o.from) -and (ConvertTo-Day $o.to)) {
            [ordered]@{ from = [string]$o.from; to = [string]$o.to; label = [string]$o.label }
        }
    })
    return $cal
}

# Checks and saves the calendar. { first, last, off: [{ from, to, label }] }
function Save-Calendar($Body) {
    $first = Get-CleanText $Body.first 10
    $last = Get-CleanText $Body.last 10
    if ($first -and -not (ConvertTo-Day $first)) { Stop-Request 400 'The first day of school isn''t a date.' }
    if ($last -and -not (ConvertTo-Day $last)) { Stop-Request 400 'The last day of school isn''t a date.' }
    if ($first -and $last) {
        if ($last -lt $first) { Stop-Request 400 'The last day of school is before the first.' }
        if (((ConvertTo-Day $last) - (ConvertTo-Day $first)).TotalDays -gt 366) { Stop-Request 400 'A school year can be at most a year long.' }
    }
    $rawOff = ConvertTo-List $Body.off
    if ($rawOff.Count -gt 100) { Stop-Request 400 'A calendar can have at most 100 days off.' }
    $off = New-Object System.Collections.ArrayList
    foreach ($o in $rawOff) {
        if ($null -eq $o) { continue }
        $label = Get-CleanText $o.label 60
        $from = Get-CleanText $o.from 10
        $to = Get-CleanText $o.to 10
        if (-not $from -and -not $to -and -not $label) { continue }   # an empty row
        $what = 'A day off'
        if ($label) { $what = $label }
        if (-not $to) { $to = $from }
        if (-not $from) { $from = $to }
        $fromDay = ConvertTo-Day $from
        $toDay = ConvertTo-Day $to
        if (-not $fromDay -or -not $toDay) { Stop-Request 400 "${what}: pick the date." }
        if ($to -lt $from) { Stop-Request 400 "${what}: the last day is before the first." }
        if (($toDay - $fromDay).TotalDays -gt 120) { Stop-Request 400 "${what}: a break can be at most 120 days." }
        [void]$off.Add([ordered]@{ from = $from; to = $to; label = $label })
    }
    $record = [ordered]@{ first = $first; last = $last; off = @($off | Sort-Object { $_.from }) }
    Write-JsonFile $CalendarFile $record
    return Get-CalendarInfo
}

# The calendar, with how many school days it has (when the first and last day are set).
function Get-CalendarInfo {
    $cal = Get-Calendar
    $cal.schoolDays = $null
    if ($cal.first -and $cal.last) { $cal.schoolDays = (Get-SchoolDays $cal.first $cal.last).Count }
    return $cal
}

# What Test-SchoolDay needs, read once: the year's bounds and every day off.
function Get-DayRules {
    $cal = Get-Calendar
    $off = @{}
    foreach ($o in $cal.off) {
        $d = ConvertTo-Day $o.from
        $end = ConvertTo-Day $o.to
        for ($i = 0; $d -le $end -and $i -lt 400; $i++) { $off[$d.ToString('yyyy-MM-dd')] = $o.label; $d = $d.AddDays(1) }
    }
    return @{ First = $cal.first; Last = $cal.last; Off = $off }
}

# A school day: Monday to Friday, inside the school year, and not a day off.
function Test-SchoolDay([string]$Day, $Rules) {
    $d = ConvertTo-Day $Day
    if ($null -eq $d) { return $false }
    if ([int]$d.DayOfWeek -in 0, 6) { return $false }
    if ($Rules.First -and $Day -lt $Rules.First) { return $false }
    if ($Rules.Last -and $Day -gt $Rules.Last) { return $false }
    return -not $Rules.Off.ContainsKey($Day)
}

# The school days from one date to another (both included, at most $MaxSpanDays days).
function Get-SchoolDays([string]$From, [string]$To) {
    $rules = Get-DayRules
    $days = New-Object System.Collections.ArrayList
    $d = ConvertTo-Day $From
    $end = ConvertTo-Day $To
    if ($null -eq $d -or $null -eq $end) { return ,$days }
    for ($i = 0; $d -le $end -and $i -lt $MaxSpanDays; $i++) {
        $s = $d.ToString('yyyy-MM-dd')
        if (Test-SchoolDay $s $rules) { [void]$days.Add($s) }
        $d = $d.AddDays(1)
    }
    return ,$days
}

# One day's run of a year route: the route with the date, under its own id, with that day's
# change (another driver, another bus, a note) applied. usual keeps the route's own driver and bus.
function New-Run($Plan, [string]$Day, $Change) {
    $run = [ordered]@{}
    foreach ($p in $Plan.PSObject.Properties) { $run[$p.Name] = $p.Value }
    $run.id = '{0}-{1}' -f $Plan.id, ($Day -replace '-', '')
    $run.routeId = [string]$Plan.id
    $run.date = $Day
    $run.usual = [ordered]@{ username = [string]$Plan.username; vehicle = [string]$Plan.vehicle }
    $run.dayNote = ''
    $run.changed = $false
    if ($Change) {
        if ($Change.username) { $run.username = [string]$Change.username; $run.changed = $true }
        if ($Change.vehicle) { $run.vehicle = [string]$Change.vehicle; $run.changed = $true }
        if ($Change.note) { $run.dayNote = [string]$Change.note }
        $run.changedBy = [string]$Change.by
        $run.changedAt = [string]$Change.at
    }
    return [pscustomobject]$run
}

# Every run from one date to another, by day and report time; only one driver's when given.
function Get-Runs([string]$From, [string]$To, [string]$Username) {
    $days = Get-SchoolDays $From $To
    $plans = Read-JsonList $RoutesFile
    $changes = @{}
    foreach ($c in (Read-JsonList $DayChangesFile)) { $changes['{0}|{1}' -f $c.routeId, $c.date] = $c }
    $runs = New-Object System.Collections.ArrayList
    foreach ($day in $days) {
        foreach ($p in $plans) {
            $change = $changes['{0}|{1}' -f $p.id, $day]
            $who = [string]$p.username
            if ($change -and $change.username) { $who = [string]$change.username }
            if ($Username -and $who -ne $Username) { continue }
            [void]$runs.Add((New-Run $p $day $change))
        }
    }
    return ,@($runs | Sort-Object date, reportTime, name)
}

# "RT-1A2B3C-20260908" -> @{ RouteId = 'RT-1A2B3C'; Day = '2026-09-08' }, or $null.
function Split-RunId([string]$RunId) {
    if ($RunId -notmatch '^(.+)-(\d{4})(\d{2})(\d{2})$') { return $null }
    $day = '{0}-{1}-{2}' -f $Matches[2], $Matches[3], $Matches[4]
    if (-not (ConvertTo-Day $day)) { return $null }
    return @{ RouteId = $Matches[1]; Day = $day }
}

# A run by its id: the route runs that day (a school day) - or $null.
function Get-RunById([string]$RunId) {
    $key = Split-RunId $RunId
    if (-not $key) { return $null }
    $plan = $null
    foreach ($p in (Read-JsonList $RoutesFile)) { if ($p.id -eq $key.RouteId) { $plan = $p } }
    if (-not $plan -or -not (Test-SchoolDay $key.Day (Get-DayRules))) { return $null }
    $change = $null
    foreach ($c in (Read-JsonList $DayChangesFile)) { if ($c.routeId -eq $key.RouteId -and $c.date -eq $key.Day) { $change = $c } }
    return New-Run $plan $key.Day $change
}

# Changes one day of a route: { username, vehicle, note }. Only the fields sent change; empty,
# or the route's own driver or bus, goes back to the usual. The year route stays as it is.
function Set-DayChange([string]$RunId, $Body, $Admin) {
    $run = Get-RunById $RunId
    if (-not $run) { Stop-Request 404 'That route doesn''t run that day.' }
    $sent = @($Body.PSObject.Properties.Name)
    $all = Read-JsonList $DayChangesFile
    $rec = $null
    $keep = New-Object System.Collections.ArrayList
    foreach ($c in $all) {
        if ($c.routeId -eq $run.routeId -and $c.date -eq $run.date) { $rec = $c } else { [void]$keep.Add($c) }
    }
    $username = ''; $vehicle = ''; $note = ''
    if ($rec) { $username = [string]$rec.username; $vehicle = [string]$rec.vehicle; $note = [string]$rec.note }

    if ($sent -contains 'username') {
        $username = (Get-CleanText $Body.username 32).ToLowerInvariant()
        if ($username -eq $run.usual.username) { $username = '' }
        if ($username) {
            $driver = Find-User $username
            if (-not $driver -or (Get-Role $driver) -ne 'driver') { Stop-Request 400 'Pick a driver.' }
        }
    }
    if ($sent -contains 'vehicle') {
        $vehicle = Get-CleanText $Body.vehicle 20
        if ($vehicle -eq $run.usual.vehicle) { $vehicle = '' }
    }
    if ($sent -contains 'note') { $note = Get-CleanText $Body.note 300 }

    $change = $null
    if ($username -or $vehicle -or $note) {
        $change = [pscustomobject][ordered]@{
            routeId = $run.routeId; date = $run.date; username = $username; vehicle = $vehicle; note = $note
            by = $Admin.name; at = Get-Stamp
        }
        [void]$keep.Add($change)
    }
    Write-JsonFile $DayChangesFile @($keep | Sort-Object date, routeId)
    $plan = $null
    foreach ($p in (Read-JsonList $RoutesFile)) { if ($p.id -eq $run.routeId) { $plan = $p } }
    $out = New-Run $plan $run.date $change
    $out | Add-Member -NotePropertyName driverName -NotePropertyValue (Get-DriverNames)[[string]$out.username] -Force
    return $out
}

function Get-DriverNames {
    $names = @{}
    foreach ($u in (Read-JsonList $UsersFile)) { $names[[string]$u.username] = [string]$u.name }
    return $names
}

# GET /api/admin/routes: the year routes. ?from=&to= lists the runs on those days instead
# (to defaults to 30 days after from).
function Get-AdminRoutes($Req) {
    $from = [string]$Req.QueryString['from']
    $to = [string]$Req.QueryString['to']
    $names = Get-DriverNames
    if (-not (ConvertTo-Day $from)) {
        $list = @((Read-JsonList $RoutesFile) | Sort-Object name, reportTime)
    } else {
        if (-not (ConvertTo-Day $to)) { $to = (ConvertTo-Day $from).AddDays(30).ToString('yyyy-MM-dd') }
        $list = Get-Runs $from $to ''
    }
    foreach ($r in $list) { $r | Add-Member -NotePropertyName driverName -NotePropertyValue $names[[string]$r.username] -Force }
    return ,$list
}

# ---------------------------------------------------------------- route bid

# A route bid gives out the routes for a school year (or a route that opened up). Dispatch opens
# it with the route lines up for bid and a closing time, and each driver ranks the lines they
# want. When bidding closes, in seniority order (the earliest seniority date first) each driver
# gets the highest line on their list that no one before them got. A line nobody won stays with
# its driver. Dispatch checks the results, can change any of them, and awards: each line's routes
# get their new driver. A line is a route with its other run ("Route 14 AM" and "Route 14 PM").
#
# bid.json: { id, title, createdAt, createdBy, closesAt, status: open|awarded,
#   lines: [{ line, routeIds }], picks: [{ username, lines, at }],
#   awards: [{ line, username, was, how: bid|kept|dispatch, rank }], order, awardedAt, awardedBy }
# Starting a new bid moves the last one to bid-history.json, and so does cancelling one.

function Get-Bid {
    if (-not (Test-Path -LiteralPath $BidFile)) { return $null }
    $text = [System.IO.File]::ReadAllText($BidFile)
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    return ConvertFrom-Json $text
}

function Add-BidHistory($Bid) {
    $history = Read-JsonList $BidHistoryFile
    [void]$history.Add($Bid)
    Write-JsonFile $BidHistoryFile $history
}

# "2027-01-08T15:00:00-05:00" (or "...Z") -> that moment, or $null.
function ConvertTo-Moment($Value) {
    $m = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse([string]$Value, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$m)) { return $m }
    return $null
}

# none (no bid yet), open (drivers can bid), closed (waiting for dispatch) or awarded.
function Get-BidState($Bid) {
    if (-not $Bid) { return 'none' }
    if ($Bid.status -eq 'awarded') { return 'awarded' }
    $closes = ConvertTo-Moment $Bid.closesAt
    if ($closes -and [DateTimeOffset]::Now -lt $closes) { return 'open' }
    return 'closed'
}

# When bidding closes, as the page sent it: later than now and at most $MaxBidDays away.
function Get-BidCloseTime($Value) {
    $closes = ConvertTo-Moment (Get-CleanText $Value 40)
    if (-not $closes) { Stop-Request 400 'Pick the day and time bidding closes.' }
    $now = [DateTimeOffset]::Now
    if ($closes -le $now) { Stop-Request 400 'Bidding has to close later than now.' }
    if ($closes -gt $now.AddDays($MaxBidDays)) { Stop-Request 400 "Bidding can stay open at most $MaxBidDays days." }
    return Get-Stamp $closes.LocalDateTime
}

# A JSON list of names as a list of strings (empty when missing).
function Get-Strings($Value) {
    $list = New-Object System.Collections.ArrayList
    foreach ($x in (ConvertTo-List $Value)) { if ($null -ne $x) { [void]$list.Add([string]$x) } }
    return ,$list
}

# Drivers in bid order: the earliest seniority date first, then those without one; the same
# date goes by name.
function Get-SeniorityList {
    $drivers = @(foreach ($u in (Read-JsonList $UsersFile)) { if ((Get-Role $u) -eq 'driver') { $u } })
    return ,@($drivers | Sort-Object @{ Expression = { if (ConvertTo-Day $_.seniority) { [string]$_.seniority } else { '9999' } } }, @{ Expression = { [string]$_.name } })
}

# Every route line now: line name -> its routes, by report time.
function Get-RouteLines {
    $lines = [ordered]@{}
    foreach ($r in @((Read-JsonList $RoutesFile) | Sort-Object reportTime)) {
        $line = Get-RouteLine $r
        if (-not $lines.Contains($line)) { $lines[$line] = New-Object System.Collections.ArrayList }
        [void]$lines[$line].Add($r)
    }
    return $lines
}

# One line for the pages: its runs and who drives it now.
function Get-LineInfo([string]$Line, $Routes, $Names) {
    $drivers = @($Routes | ForEach-Object { [string]$_.username } | Select-Object -Unique)
    return [ordered]@{
        line        = $Line
        runs        = @(foreach ($r in $Routes) { Get-RouteSummary $r })
        drivers     = $drivers
        driverNames = @(foreach ($d in $drivers) { if ($Names[$d]) { $Names[$d] } else { $d } })
    }
}

# The lines of a bid as they are now. A route deleted since is left out, and so is a line with
# none of its routes left.
function Get-BidLines($Bid) {
    $byId = @{}
    foreach ($r in (Read-JsonList $RoutesFile)) { $byId[[string]$r.id] = $r }
    $names = Get-DriverNames
    $out = New-Object System.Collections.ArrayList
    foreach ($l in (ConvertTo-List $Bid.lines)) {
        $routes = @(foreach ($id in (ConvertTo-List $l.routeIds)) { if ($byId.ContainsKey([string]$id)) { $byId[[string]$id] } })
        if (-not $routes.Count) { continue }
        [void]$out.Add((Get-LineInfo ([string]$l.line) @($routes | Sort-Object reportTime) $names))
    }
    return ,$out
}

# Who gets each line: line -> @{ username; how; rank }. In seniority order, each driver who bid
# gets the highest line on their list still open (how 'bid', rank its place on their list). A
# line no one won stays with its driver now (how 'kept') unless that driver won another line;
# otherwise no one has it yet (username '', how 'none') and dispatch picks.
function Get-BidResults($Bid, $Lines) {
    $open = @{}
    foreach ($l in $Lines) { $open[$l.line] = $true }
    $picks = @{}
    foreach ($p in (ConvertTo-List $Bid.picks)) { $picks[[string]$p.username] = $p }
    $results = @{}
    $won = @{}
    $isDriver = @{}
    foreach ($d in (Get-SeniorityList)) {
        $u = [string]$d.username
        $isDriver[$u] = $true
        if (-not $picks.ContainsKey($u)) { continue }
        $rank = 0
        foreach ($line in (Get-Strings $picks[$u].lines)) {
            $rank++
            if ($open.ContainsKey($line) -and -not $results.ContainsKey($line)) {
                $results[$line] = @{ username = $u; how = 'bid'; rank = $rank }
                $won[$u] = $line
                break
            }
        }
    }
    foreach ($l in $Lines) {
        if ($results.ContainsKey($l.line)) { continue }
        $keep = ''
        if ($l.drivers.Count -eq 1 -and $isDriver[$l.drivers[0]] -and -not $won.ContainsKey($l.drivers[0])) { $keep = $l.drivers[0] }
        $how = 'none'
        if ($keep) { $how = 'kept' }
        $results[$l.line] = @{ username = $keep; how = $how; rank = 0 }
    }
    return $results
}

# Everything dispatch sees: the bid, each line with its result (what bidding gives so far, or
# what was awarded), the drivers in seniority order with their lists, and every line there is
# now (to start the next bid).
function Get-AdminBid {
    $bid = Get-Bid
    $state = Get-BidState $bid
    $names = Get-DriverNames
    $seniority = Get-SeniorityList
    $all = Get-RouteLines
    $out = [ordered]@{
        state       = $state
        allLines    = @(foreach ($k in $all.Keys) { Get-LineInfo $k $all[$k] $names })
        driverCount = $seniority.Count
        noSeniority = @($seniority | Where-Object { -not (ConvertTo-Day $_.seniority) }).Count
    }
    if ($state -eq 'none') { return $out }
    foreach ($k in 'id', 'title', 'createdAt', 'createdBy', 'closesAt', 'awardedAt', 'awardedBy') { $out[$k] = [string]$bid.$k }

    $lines = Get-BidLines $bid
    if ($state -eq 'awarded') {
        $results = @{}
        foreach ($a in (ConvertTo-List $bid.awards)) {
            $results[[string]$a.line] = @{ username = [string]$a.username; how = [string]$a.how; rank = [int]$a.rank; was = (Get-Strings $a.was) }
        }
    } else {
        $results = Get-BidResults $bid $lines
    }
    $isDriver = @{}
    foreach ($d in $seniority) { $isDriver[[string]$d.username] = $true }
    $picks = @{}
    $bids = @{}
    $firsts = @{}
    foreach ($p in (ConvertTo-List $bid.picks)) {
        $u = [string]$p.username
        if (-not $isDriver.ContainsKey($u)) { continue }
        $picks[$u] = $p
        $i = 0
        foreach ($line in (Get-Strings $p.lines)) {
            $i++
            $bids[$line] = 1 + [int]$bids[$line]
            if ($i -eq 1) { $firsts[$line] = 1 + [int]$firsts[$line] }
        }
    }
    $gets = @{}
    foreach ($l in $lines) {
        $r = $results[$l.line]
        if (-not $r) { $r = @{ username = ''; how = 'none'; rank = 0 } }
        $l.bids = [int]$bids[$l.line]
        $l.firstChoice = [int]$firsts[$l.line]
        $l.result = [ordered]@{ username = $r.username; name = $names[$r.username]; how = $r.how; rank = $r.rank }
        if ($state -eq 'awarded') {
            $l.was = $r.was
            $l.wasNames = @(foreach ($w in $r.was) { if ($names[$w]) { $names[$w] } else { $w } })
        }
        if ($r.username) {
            if (-not $gets.ContainsKey($r.username)) { $gets[$r.username] = New-Object System.Collections.ArrayList }
            [void]$gets[$r.username].Add($l.line)
        }
    }
    $out.lines = @($lines)
    $out.bidders = $picks.Count
    $place = 0
    $out.drivers = @(foreach ($d in $seniority) {
        $place++
        $u = [string]$d.username
        $p = $picks[$u]
        $got = $gets[$u]
        if (-not $got) { $got = New-Object System.Collections.ArrayList }
        [ordered]@{
            place      = $place
            username   = $u
            name       = [string]$d.name
            employeeId = [string]$d.employeeId
            seniority  = [string]$d.seniority
            picks      = (Get-Strings $p.lines)
            at         = [string]$p.at
            gets       = $got
        }
    })
    return $out
}

# What a driver sees: the lines up for bid (and which they drive now), their list, their place
# in seniority order, and once awarded, who got each line.
function Get-DriverBid($User) {
    $bid = Get-Bid
    $state = Get-BidState $bid
    if ($state -eq 'none') { return [ordered]@{ state = 'none' } }
    $me = [string]$User.username
    $lines = Get-BidLines $bid
    foreach ($l in $lines) { $l.mine = ($l.drivers -contains $me) }
    $seniority = Get-SeniorityList
    $place = 0
    for ($i = 0; $i -lt $seniority.Count; $i++) { if ($seniority[$i].username -eq $me) { $place = $i + 1 } }
    $mine = $null
    foreach ($p in (ConvertTo-List $bid.picks)) { if ($p.username -eq $me) { $mine = $p } }
    $out = [ordered]@{
        state     = $state
        id        = [string]$bid.id
        title     = [string]$bid.title
        closesAt  = [string]$bid.closesAt
        awardedAt = [string]$bid.awardedAt
        lines     = @($lines)
        picks     = (Get-Strings $mine.lines)
        pickedAt  = [string]$mine.at
        place     = $place
        of        = $seniority.Count
        seniority = [string]$User.seniority
        results   = @()
    }
    if ($state -eq 'awarded') {
        $names = Get-DriverNames
        $out.results = @(foreach ($a in (ConvertTo-List $bid.awards)) {
            [ordered]@{ line = [string]$a.line; name = $names[[string]$a.username]; mine = ($a.username -eq $me); how = [string]$a.how; rank = [int]$a.rank }
        })
    }
    return $out
}

# A driver's list, best first: { lines: ["Route 7", "Route 14"] }. An empty list takes their
# bid back.
function Save-BidPicks($User, $Body) {
    if ((Get-Role $User) -ne 'driver') { Stop-Request 403 'Only drivers bid on routes.' }
    $bid = Get-Bid
    if ((Get-BidState $bid) -ne 'open') { Stop-Request 409 'Bidding is closed.' }
    if ($null -eq $Body.lines) { Stop-Request 400 'Send the routes you want, best first.' }
    $inBid = @{}
    foreach ($l in (Get-BidLines $bid)) { $inBid[$l.line] = $l.line }
    $raw = ConvertTo-List $Body.lines
    if ($raw.Count -gt 200) { Stop-Request 400 'That list is too long.' }
    $lines = New-Object System.Collections.ArrayList
    foreach ($x in $raw) {
        $line = Get-CleanText $x 60
        if (-not $line -or -not $inBid.ContainsKey($line)) { Stop-Request 400 "$line isn't up for bid." }
        $line = $inBid[$line]
        if (-not $lines.Contains($line)) { [void]$lines.Add($line) }
    }
    $picks = New-Object System.Collections.ArrayList
    foreach ($p in (ConvertTo-List $bid.picks)) { if ($p.username -ne $User.username) { [void]$picks.Add($p) } }
    if ($lines.Count) { [void]$picks.Add([ordered]@{ username = [string]$User.username; lines = @($lines); at = Get-Stamp }) }
    Set-Prop $bid 'picks' @($picks)
    Write-JsonFile $BidFile $bid
    return Get-DriverBid $User
}

# Opens a bid: { title, closesAt, lines: ["Route 7", ...] }.
function New-Bid($Body, $Admin) {
    $old = Get-Bid
    if ((Get-BidState $old) -in 'open', 'closed') { Stop-Request 409 'A route bid is already going. Award it or cancel it first.' }
    $title = Get-CleanText $Body.title 80
    if (-not $title) { Stop-Request 400 'Give the bid a name, like "2027-28 school year".' }
    $closes = Get-BidCloseTime $Body.closesAt
    $all = Get-RouteLines
    $lines = New-Object System.Collections.ArrayList
    $seen = @{}
    foreach ($x in (ConvertTo-List $Body.lines)) {
        $line = Get-CleanText $x 60
        if (-not $line -or -not $all.Contains($line)) { Stop-Request 400 "There's no route called $line." }
        if ($seen.ContainsKey($line)) { continue }
        $seen[$line] = $true
        $ids = @(foreach ($r in $all[$line]) { [string]$r.id })
        [void]$lines.Add([ordered]@{ line = $line; routeIds = $ids })
    }
    if (-not $lines.Count) { Stop-Request 400 'Pick at least one route to put up for bid.' }
    if ($old) { Add-BidHistory $old }
    $id = 'BID-' + (-join ((New-RandomBytes 3) | ForEach-Object { $_.ToString('X2') }))
    Write-JsonFile $BidFile ([ordered]@{
        id = $id; title = $title; createdAt = Get-Stamp; createdBy = [string]$Admin.name
        closesAt = $closes; status = 'open'; lines = @($lines); picks = @()
    })
    return Get-AdminBid
}

# Changes when bidding closes: { closesAt } (a closed bid opens again) or { close: true } (now).
function Set-BidClose($Body) {
    $bid = Get-Bid
    if ((Get-BidState $bid) -notin 'open', 'closed') { Stop-Request 409 'No route bid is going.' }
    if ($Body.close -eq $true) { $when = Get-Stamp } else { $when = Get-BidCloseTime $Body.closesAt }
    Set-Prop $bid 'closesAt' $when
    Write-JsonFile $BidFile $bid
    return Get-AdminBid
}

# Cancels a bid that hasn't been awarded. It's kept in bid-history.json; no route changes.
function Remove-Bid($Admin) {
    $bid = Get-Bid
    if ((Get-BidState $bid) -notin 'open', 'closed') { Stop-Request 409 'No route bid is going.' }
    Set-Prop $bid 'status' 'cancelled'
    Set-Prop $bid 'cancelledAt' (Get-Stamp)
    Set-Prop $bid 'cancelledBy' ([string]$Admin.name)
    Add-BidHistory $bid
    Remove-Item -LiteralPath $BidFile -Force
}

# Awards a closed bid: { awards: [{ line, username }] } are dispatch's changes to the results
# (a line left out gets its result). Each line's routes get their new driver from today on.
function Grant-BidAwards($Body, $Admin) {
    $bid = Get-Bid
    $state = Get-BidState $bid
    if ($state -eq 'open') { Stop-Request 409 'Close bidding before you award the routes.' }
    if ($state -ne 'closed') { Stop-Request 409 'No route bid is waiting to be awarded.' }
    $lines = Get-BidLines $bid
    if (-not $lines.Count) { Stop-Request 409 'None of the routes in this bid are left.' }
    $results = Get-BidResults $bid $lines
    $given = @{}
    foreach ($a in (ConvertTo-List $Body.awards)) {
        if ($a) { $given[(Get-CleanText $a.line 60)] = (Get-CleanText $a.username 32).ToLowerInvariant() }
    }
    $isDriver = @{}
    foreach ($d in (Get-SeniorityList)) { $isDriver[[string]$d.username] = $true }
    $awards = New-Object System.Collections.ArrayList
    $assign = @{}   # route id -> its new driver
    foreach ($l in $lines) {
        $auto = $results[$l.line]
        $u = $auto.username
        if ($given.ContainsKey($l.line)) { $u = $given[$l.line] }
        if (-not $u) { Stop-Request 400 "Pick a driver for $($l.line)." }
        if (-not $isDriver[$u]) { Stop-Request 400 "$($l.line): pick a driver." }
        $how = 'dispatch'
        $rank = 0
        if ($u -eq $auto.username) { $how = $auto.how; $rank = $auto.rank }
        [void]$awards.Add([ordered]@{ line = $l.line; username = $u; was = $l.drivers; how = $how; rank = $rank })
        foreach ($r in $l.runs) { $assign[[string]$r.id] = $u }
    }

    $routes = Read-JsonList $RoutesFile
    foreach ($r in $routes) { if ($assign.ContainsKey([string]$r.id)) { $r.username = $assign[[string]$r.id] } }
    Write-JsonFile $RoutesFile $routes

    # From today on, a day with the new driver down as the sub on their own route is a usual day.
    $today = (Get-Date).ToString('yyyy-MM-dd')
    $changes = Read-JsonList $DayChangesFile
    $keep = New-Object System.Collections.ArrayList
    $tidied = $false
    foreach ($c in $changes) {
        $id = [string]$c.routeId
        if ([string]$c.date -ge $today -and $c.username -and $assign.ContainsKey($id) -and $c.username -eq $assign[$id]) {
            $c.username = ''
            $tidied = $true
            if (-not $c.vehicle -and -not $c.note) { continue }
        }
        [void]$keep.Add($c)
    }
    if ($tidied) { Write-JsonFile $DayChangesFile $keep }

    Set-Prop $bid 'status' 'awarded'
    Set-Prop $bid 'awards' @($awards)
    Set-Prop $bid 'order' @(foreach ($d in (Get-SeniorityList)) { [string]$d.username })
    Set-Prop $bid 'awardedAt' (Get-Stamp)
    Set-Prop $bid 'awardedBy' ([string]$Admin.name)
    Write-JsonFile $BidFile $bid
    return Get-AdminBid
}

# ---------------------------------------------------------------- trips

# Extra trips: field trips, games and events. Dispatch posts a trip with how many drivers it
# needs, and drivers sign up on their Trips page. The first drivers to sign up drive it and the
# rest wait on standby in the order they signed up: when a driver drops out, the next one moves
# up. Sign-up closes when dispatch says (or when the trip leaves); after that only dispatch
# changes who drives. Dispatch can add, remove and reorder drivers at any time.
#
# trips.json: [{ id, title, destination, pickup, date, reportTime, departTime, returnTime,
#   drivers, passengers: 45 | null, buses: ["Bus 14"], spot: { x, y } | null, pickupSpot: { x, y } | null,
#   closesAt, notes, status: open|cancelled, createdAt, createdBy, updatedAt, updatedBy,
#   cancelledAt, cancelledBy, signups: [{ username, at, by }] }]
# signups is in order: the first `drivers` of them drive and the rest are on standby. by is
# empty when the driver signed up themselves, or the name of who in dispatch added them.
# buses are the ones dispatch put on the trip, by fleet name. They belong to the trip, not to a
# driver: who drives can change up to the day. spot is where the destination is on the Bartlett
# map and pickupSpot where the pick-up is, when dispatch has placed them.

# "06:45" -> 405 (minutes after midnight), or $null.
function ConvertTo-Minutes([string]$Hhmm) {
    if ($Hhmm -notmatch $TimePattern) { return $null }
    $p = $Hhmm.Split(':')
    return [int]$p[0] * 60 + [int]$p[1]
}

# When the trip leaves (local time), or $null.
function Get-TripStart($Trip) {
    $d = ConvertTo-Day $Trip.date
    $m = ConvertTo-Minutes ([string]$Trip.departTime)
    if ($null -eq $d -or $null -eq $m) { return $null }
    return $d.AddMinutes($m)
}

# When sign-up closes: the time dispatch set, or else when the trip leaves.
function Get-TripCloseTime($Trip) {
    $closes = ConvertTo-Moment $Trip.closesAt
    if ($closes) { return $closes.LocalDateTime }
    return Get-TripStart $Trip
}

# cancelled, past (its day is over), closed (sign-up has closed) or open.
function Get-TripState($Trip) {
    if ($Trip.status -eq 'cancelled') { return 'cancelled' }
    if ([string]$Trip.date -lt (Get-Date).ToString('yyyy-MM-dd')) { return 'past' }
    $closes = Get-TripCloseTime $Trip
    if ($closes -and (Get-Date) -ge $closes) { return 'closed' }
    return 'open'
}

# The part of its day a trip takes, in minutes: from reporting (or leaving) until it's back
# (or midnight, when the return time isn't known).
function Get-TripWindow($Trip) {
    $from = ConvertTo-Minutes ([string]$Trip.reportTime)
    if ($null -eq $from) { $from = ConvertTo-Minutes ([string]$Trip.departTime) }
    $to = ConvertTo-Minutes ([string]$Trip.returnTime)
    if ($null -eq $to) { $to = 24 * 60 }
    return @{ From = $from; To = $to }
}

function Test-TripSignedUp($Trip, [string]$Username) {
    foreach ($s in (ConvertTo-List $Trip.signups)) { if ($s.username -eq $Username) { return $true } }
    return $false
}

# What else a driver has while a trip is on: their runs that day (after day changes) and other
# trips they signed up for. Each is { kind: route|trip, name, from, to }. $Ctx.DayRuns keeps each
# day's runs once they're read. With -Bus it is what else that bus has, whoever drives it.
function Get-TripConflicts($Trip, [string]$Username, $Ctx, [string]$Bus) {
    $out = New-Object System.Collections.ArrayList
    $w = Get-TripWindow $Trip
    if ($null -eq $w.From) { return ,$out }
    $day = [string]$Trip.date
    if (-not $Ctx.DayRuns.ContainsKey($day)) { $Ctx.DayRuns[$day] = Get-Runs $day $day '' }
    foreach ($r in $Ctx.DayRuns[$day]) {
        if ($Bus) { if ((ConvertTo-BusName ([string]$r.vehicle)) -ne $Bus) { continue } }
        elseif ($r.username -ne $Username) { continue }
        $a = ConvertTo-Minutes ([string]$r.reportTime)
        if ($null -eq $a) { $a = ConvertTo-Minutes ([string]$r.departTime) }
        $b = ConvertTo-Minutes ([string]$r.endTime)
        if ($null -eq $a -or $null -eq $b) { continue }
        if ($a -lt $w.To -and $b -gt $w.From) {
            [void]$out.Add([ordered]@{ kind = 'route'; name = [string]$r.name; from = [string]$r.reportTime; to = [string]$r.endTime })
        }
    }
    if (-not $Bus) {
        if ($null -eq $Ctx.TimeOff) { $Ctx.TimeOff = @(Read-JsonList $TimeOffFile | ForEach-Object { $_ }) }
        foreach ($o in $Ctx.TimeOff) {
            if ($o.username -eq $Username -and (Test-OffTrip $o $Trip)) { [void]$out.Add([ordered]@{ kind = 'off'; name = 'time off'; from = ''; to = '' }); break }
        }
    }
    foreach ($t in $Ctx.All) {
        if ($t.id -eq $Trip.id -or $t.status -eq 'cancelled' -or [string]$t.date -ne $day) { continue }
        if ($Bus) { if ((Get-Strings $t.buses) -notcontains $Bus) { continue } }
        elseif (-not (Test-TripSignedUp $t $Username)) { continue }
        $o = Get-TripWindow $t
        if ($null -ne $o.From -and $o.From -lt $w.To -and $o.To -gt $w.From) {
            [void]$out.Add([ordered]@{ kind = 'trip'; name = [string]$t.title; from = [string]$t.departTime; to = [string]$t.returnTime })
        }
    }
    return ,$out
}

# What the trip pages need besides the trips: names, who's a driver, every trip (for conflicts).
function New-TripContext($All) {
    $names = @{}
    $isDriver = @{}
    foreach ($u in (Read-JsonList $UsersFile)) {
        $names[[string]$u.username] = [string]$u.name
        if ((Get-Role $u) -eq 'driver') { $isDriver[[string]$u.username] = $true }
    }
    return @{ Names = $names; IsDriver = $isDriver; All = $All; DayRuns = @{}; Fleet = $null; TimeOff = $null }
}

# One bus as dispatch sees it for a trip: is it in service, and what else it has on at the time.
# inFleet is false for a bus that was deleted after it was put on the trip.
function Get-TripBus($Trip, [string]$Bus, $Ctx) {
    if ($null -eq $Ctx.Fleet) {
        $Ctx.Fleet = [ordered]@{}
        foreach ($b in (Get-Fleet)) { $Ctx.Fleet[([string]$b.bus).ToLowerInvariant()] = $b }
    }
    $f = $Ctx.Fleet[$Bus.ToLowerInvariant()]
    $out = [ordered]@{ bus = $Bus; inFleet = ($null -ne $f); inService = $true; reason = ''; spare = $false; conflicts = @() }
    if ($f) {
        $out.bus = [string]$f.bus
        $out.inService = [bool]$f.inService
        if (-not $f.inService) { $out.reason = [string]$f.reason }
        $out.spare = ([string]$f.use -eq 'spare')
    }
    $c = Get-TripConflicts $Trip '' $Ctx $Bus
    $out.conflicts = @($c)
    return $out
}

# Every bus in the fleet, for a trip on this day at these times, for the trip form to pick from:
# ?date=&reportTime=&departTime=&returnTime=&id= (id is the trip being changed, so a bus isn't
# busy with the trip it's already on). With no day or time yet, no bus is busy.
function Get-TripBusChoices($Query) {
    $all = Read-JsonList $TripsFile
    $ctx = New-TripContext $all
    $date = Get-CleanText $Query['date'] 10
    $draft = [pscustomobject]@{
        id = Get-CleanText $Query['id'] 9; date = $date
        reportTime = Get-CleanText $Query['reportTime'] 5; departTime = Get-CleanText $Query['departTime'] 5
        returnTime = Get-CleanText $Query['returnTime'] 5
    }
    if (-not (ConvertTo-Day $date)) { $draft.reportTime = ''; $draft.departTime = '' }
    $list = @(foreach ($b in (Get-Fleet)) { Get-TripBus $draft ([string]$b.bus) $ctx })
    return [ordered]@{ buses = $list }
}

# A trip for the pages: its fields, state, when sign-up ends, and its sign-ups in order, each
# with whether they drive (the first `drivers`) or wait on standby. Someone who is no longer a
# driver is left out, so the next one moves up. Conflicts are worked out for upcoming trips:
# for everyone, or only for -Me.
function Get-TripInfo($Trip, $Ctx, [string]$Me) {
    $state = Get-TripState $Trip
    $need = [int]$Trip.drivers
    $out = [ordered]@{}
    foreach ($k in 'id', 'title', 'destination', 'pickup', 'date', 'reportTime', 'departTime', 'returnTime', 'closesAt', 'notes',
                   'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'cancelledAt', 'cancelledBy') { $out[$k] = [string]$Trip.$k }
    $out.drivers = $need
    $out.passengers = $null
    if ($Trip.passengers) { $out.passengers = [int]$Trip.passengers }
    foreach ($k in 'spot', 'pickupSpot') {
        $out[$k] = $null
        if ($Trip.$k) { $out[$k] = [ordered]@{ x = $Trip.$k.x; y = $Trip.$k.y } }
    }
    $out.state = $state
    $ends = Get-TripCloseTime $Trip
    $out.signupEnds = ''
    if ($ends) { $out.signupEnds = Get-Stamp $ends }
    $live = $state -in 'open', 'closed'
    $signups = New-Object System.Collections.ArrayList
    $place = 0
    foreach ($s in (ConvertTo-List $Trip.signups)) {
        $u = [string]$s.username
        if (-not $Ctx.IsDriver.ContainsKey($u)) { continue }
        $place++
        $conflicts = @()
        if ($live -and (-not $Me -or $u -eq $Me)) { $conflicts = Get-TripConflicts $Trip $u $Ctx }
        [void]$signups.Add([ordered]@{
            username = $u; name = $Ctx.Names[$u]; at = [string]$s.at; by = [string]$s.by
            place = $place; driving = ($place -le $need); conflicts = @($conflicts)
        })
    }
    $out.filled = [math]::Min($signups.Count, $need)
    $out.standby = [math]::Max(0, $signups.Count - $need)
    $out.signups = @($signups)
    $buses = Get-Strings $Trip.buses
    $out.buses = @($buses)
    # dispatch also gets how each bus stands, while the trip is still to come
    if (-not $Me) {
        $status = @()
        if ($live) { $status = @(foreach ($b in $buses) { Get-TripBus $Trip $b $Ctx }) }
        $out.busStatus = $status
    }
    return $out
}

# A trip as a driver sees it: who drives it (names only), and their own place: mine is driving,
# standby (standbyPlace says how many are ahead of them, plus one) or ''. conflicts are theirs.
function Get-DriverTripInfo($Trip, $Ctx, [string]$Me) {
    $info = Get-TripInfo $Trip $Ctx $Me
    $mine = $null
    foreach ($s in $info.signups) { if ($s.username -eq $Me) { $mine = $s } }
    $info.mine = ''
    $info.myAt = ''
    $info.standbyPlace = 0
    $info.conflicts = @()
    if ($mine) {
        $info.mine = 'standby'
        if ($mine.driving) { $info.mine = 'driving' }
        $info.myAt = $mine.at
        if (-not $mine.driving) { $info.standbyPlace = $mine.place - $info.drivers }
        $info.conflicts = $mine.conflicts
    } elseif ($info.state -eq 'open') {
        $c = Get-TripConflicts $Trip $Me $Ctx
        $info.conflicts = @($c)
    }
    $info.names = @(foreach ($s in $info.signups) { if ($s.driving) { $s.name } })
    $info.Remove('signups')
    return $info
}

# GET /api/trips: trips open for sign-up, trips the driver signed up for (upcoming, or cancelled
# and not over yet), and the ones they drove in the last 60 days.
function Get-DriverTrips($User) {
    $all = Read-JsonList $TripsFile
    $ctx = New-TripContext $all
    $me = [string]$User.username
    $today = (Get-Date).ToString('yyyy-MM-dd')
    $since = (Get-Date).Date.AddDays(-60).ToString('yyyy-MM-dd')
    $list = New-Object System.Collections.ArrayList
    foreach ($t in @($all | Sort-Object date, departTime)) {
        $signed = Test-TripSignedUp $t $me
        $show = switch (Get-TripState $t) {
            'open'      { $true }
            'closed'    { $signed }
            'cancelled' { $signed -and [string]$t.date -ge $today }
            default     { $signed -and [string]$t.date -ge $since }
        }
        if ($show) { [void]$list.Add((Get-DriverTripInfo $t $ctx $me)) }
    }
    return [ordered]@{ trips = @($list) }
}

function Find-Trip($All, [string]$Id) {
    foreach ($t in $All) { if ($t.id -eq $Id) { return $t } }
    Stop-Request 404 'That trip isn''t posted.'
}

# A driver signs up for a trip ($On) or drops out. Both only while sign-up is open.
function Set-TripSignup([string]$Id, $User, [bool]$On) {
    if ((Get-Role $User) -ne 'driver') { Stop-Request 403 'Only drivers sign up for trips.' }
    $all = Read-JsonList $TripsFile
    $trip = Find-Trip $all $Id
    $state = Get-TripState $trip
    if ($state -eq 'cancelled') { Stop-Request 409 'That trip was cancelled.' }
    if ($state -eq 'past') { Stop-Request 409 'That trip is over.' }
    $me = [string]$User.username
    $was = Test-TripSignedUp $trip $me
    if ($On -eq $was) { return Get-DriverTripInfo $trip (New-TripContext $all) $me }   # nothing to change
    if ($state -ne 'open') {
        if ($On) { Stop-Request 409 'Sign-up for this trip has closed. Call dispatch if you can drive it.' }
        Stop-Request 409 'Sign-up has closed, so you can''t drop out here. Call dispatch.'
    }
    $list = New-Object System.Collections.ArrayList
    foreach ($s in (ConvertTo-List $trip.signups)) { if ($s.username -ne $me) { [void]$list.Add($s) } }
    if ($On) {
        if ($list.Count -ge $MaxTripSignups) { Stop-Request 409 'This trip''s standby list is full.' }
        [void]$list.Add([ordered]@{ username = $me; at = Get-Stamp; by = '' })
    }
    Set-Prop $trip 'signups' @($list)
    Write-JsonFile $TripsFile $all
    return Get-DriverTripInfo $trip (New-TripContext $all) $me
}

# One of a trip's places on the map ($Key is spot or pickupSpot), from the page: { x, y }, or $null
# to take it off. A page that doesn't send it leaves the trip's own as it is.
function ConvertTo-TripSpot($Body, $Old, [string]$Key) {
    if (@($Body.PSObject.Properties.Name) -notcontains $Key) {
        if ($Old -and $Old.$Key) { return $Old.$Key }
        return $null
    }
    if (-not $Body.$Key) { return $null }
    $pt = Get-Point $Body.$Key
    if (-not $pt) { Stop-Request 400 'Place the trip on the map again.' }
    return [ordered]@{ x = $pt[0]; y = $pt[1] }
}

# Checks a trip from the page: { title, destination, pickup, date, reportTime, departTime,
# returnTime, drivers, passengers, buses, spot, pickupSpot, closesAt, notes }. $Old is the trip being changed, or
# $null for a new one. A page that doesn't send passengers or buses leaves the trip's own as they
# are; passengers of null or '' means the count isn't known.
function ConvertTo-TripFields($Body, $Old) {
    $title = Get-CleanText $Body.title 80
    if (-not $title) { Stop-Request 400 'Say who the trip is for, like "BHS Varsity Basketball".' }
    $destination = Get-CleanText $Body.destination 120
    if (-not $destination) { Stop-Request 400 'Enter where the trip goes.' }
    $date = Get-CleanText $Body.date 10
    $day = ConvertTo-Day $date
    if (-not $day) { Stop-Request 400 'Pick the day of the trip.' }
    $today = (Get-Date).Date
    if ($day -lt $today -and (-not $Old -or $date -ne [string]$Old.date)) { Stop-Request 400 'That day has already passed.' }
    if (($day - $today).TotalDays -gt $MaxSpanDays) { Stop-Request 400 "Trips can be posted at most $MaxSpanDays days ahead." }
    $report = Get-TimeField $Body.reportTime 'Report time'
    $depart = Get-TimeField $Body.departTime 'Leave time'
    if (-not $depart) { Stop-Request 400 'Enter when the trip leaves.' }
    $back = Get-TimeField $Body.returnTime 'Back time'
    if ($report -and $report -gt $depart) { Stop-Request 400 'Drivers report after the trip leaves. Check the times.' }
    if ($back -and $back -le $depart) { Stop-Request 400 'The trip gets back before it leaves. Check the times.' }
    $start = $day.AddMinutes((ConvertTo-Minutes $depart))
    if (-not $Old -and $start -le (Get-Date)) { Stop-Request 400 'That trip would have left already. Check the day and time.' }
    $n = ConvertTo-Number $Body.drivers
    if ($null -eq $n -or $n -ne [math]::Floor($n) -or $n -lt 1 -or $n -gt $MaxTripDrivers) { Stop-Request 400 "Drivers needed is a number from 1 to $MaxTripDrivers." }
    $passengers = $null
    if (@($Body.PSObject.Properties.Name) -notcontains 'passengers') {
        if ($Old -and $Old.passengers) { $passengers = [int]$Old.passengers }
    } elseif ($null -ne $Body.passengers -and [string]$Body.passengers -ne '') {
        $p = ConvertTo-Number $Body.passengers
        if ($null -eq $p -or $p -ne [math]::Floor($p) -or $p -lt 1 -or $p -gt $MaxTripRiders) { Stop-Request 400 "Passengers is a number from 1 to $MaxTripRiders. Leave it empty if you don't know yet." }
        $passengers = [int]$p
    }
    $buses = New-Object System.Collections.ArrayList
    $had = New-Object System.Collections.ArrayList
    if ($Old) { $had = Get-Strings $Old.buses }
    if ($null -eq $Body.buses) {
        $buses = $had
    } else {
        $fleet = @(Get-Fleet | ForEach-Object { $_ })
        foreach ($x in (ConvertTo-List $Body.buses)) {
            $bus = ConvertTo-BusName (Get-CleanText $x 20)
            if (-not $bus) { continue }
            $known = @($fleet | Where-Object { $_.bus -eq $bus })
            if ($known.Count) { $bus = [string]$known[0].bus }
            elseif ($had -notcontains $bus) { Stop-Request 400 "$bus isn't in the fleet." }
            if ($buses -notcontains $bus) { [void]$buses.Add($bus) }
        }
        if ($buses.Count -gt $MaxTripBuses) { Stop-Request 400 "A trip can have at most $MaxTripBuses buses." }
    }
    $closesAt = ''
    $rawClose = Get-CleanText $Body.closesAt 40
    if ($rawClose) {
        $c = ConvertTo-Moment $rawClose
        if (-not $c) { Stop-Request 400 'Pick the day and time sign-up closes.' }
        $closes = $c.LocalDateTime
        if ($closes -gt $start) { Stop-Request 400 'Sign-up has to close before the trip leaves.' }
        if (-not $Old -and $closes -le (Get-Date)) { Stop-Request 400 'Sign-up has to close later than now.' }
        $closesAt = Get-Stamp $closes
    }
    return [ordered]@{
        title = $title; destination = $destination; pickup = Get-CleanText $Body.pickup 120; date = $date
        reportTime = $report; departTime = $depart; returnTime = $back; drivers = [int]$n; passengers = $passengers
        buses = @($buses); spot = (ConvertTo-TripSpot $Body $Old 'spot'); pickupSpot = (ConvertTo-TripSpot $Body $Old 'pickupSpot')
        closesAt = $closesAt; notes = Get-CleanText $Body.notes 600
    }
}

# What dispatch sees for one trip: the trip with everyone's conflicts, and the drivers to add.
function Get-AdminTrip([string]$Id) {
    $all = Read-JsonList $TripsFile
    $trip = Find-Trip $all $Id
    $ctx = New-TripContext $all
    return [ordered]@{ trip = (Get-TripInfo $trip $ctx ''); drivers = (Get-TripDriverList $ctx) }
}

# Every driver, by name, for "Add a driver".
function Get-TripDriverList($Ctx) {
    $list = @(foreach ($u in $Ctx.IsDriver.Keys) { [ordered]@{ username = $u; name = $Ctx.Names[$u] } })
    return ,@($list | Sort-Object { $_.name })
}

# GET /api/admin/trips: every trip, the newest day first among past ones.
function Get-AdminTrips {
    $all = Read-JsonList $TripsFile
    $ctx = New-TripContext $all
    $list = @(foreach ($t in @($all | Sort-Object date, departTime)) { Get-TripInfo $t $ctx '' })
    return [ordered]@{ trips = $list; drivers = (Get-TripDriverList $ctx) }
}

# Posts a trip ($Id empty) or changes one.
function Save-Trip($Body, [string]$Id, $Admin) {
    $all = Read-JsonList $TripsFile
    if ($Id) {
        $trip = Find-Trip $all $Id
        if ($trip.status -eq 'cancelled') { Stop-Request 409 'This trip was cancelled. Put it back first to change it.' }
        $fields = ConvertTo-TripFields $Body $trip
        foreach ($k in @($fields.Keys)) { Set-Prop $trip $k $fields[$k] }
        Set-Prop $trip 'updatedAt' (Get-Stamp)
        Set-Prop $trip 'updatedBy' ([string]$Admin.name)
    } else {
        $fields = ConvertTo-TripFields $Body $null
        $taken = @{}
        foreach ($t in $all) { $taken[[string]$t.id] = $true }
        do { $Id = 'TR-' + (-join ((New-RandomBytes 3) | ForEach-Object { $_.ToString('X2') })) } while ($taken.ContainsKey($Id))
        $trip = [ordered]@{ id = $Id }
        foreach ($k in @($fields.Keys)) { $trip[$k] = $fields[$k] }
        $trip.status = 'open'
        $trip.createdAt = Get-Stamp
        $trip.createdBy = [string]$Admin.name
        $trip.signups = @()
        [void]$all.Add($trip)
    }
    Write-JsonFile $TripsFile $all
    return Get-AdminTrip $Id
}

# Dispatch sets who's on a trip, in order: { usernames: [...] }. The first `drivers` drive and
# the rest are on standby. Anyone already on the list keeps when they signed up.
function Set-TripSignups([string]$Id, $Body, $Admin) {
    $all = Read-JsonList $TripsFile
    $trip = Find-Trip $all $Id
    if ($trip.status -eq 'cancelled') { Stop-Request 409 'This trip was cancelled. Put it back first to change it.' }
    if ($null -eq $Body.usernames) { Stop-Request 400 'Send the drivers in order.' }
    $raw = ConvertTo-List $Body.usernames
    if ($raw.Count -gt $MaxTripSignups) { Stop-Request 400 "A trip can have at most $MaxTripSignups drivers and standbys." }
    $old = @{}
    foreach ($s in (ConvertTo-List $trip.signups)) { $old[[string]$s.username] = $s }
    $list = New-Object System.Collections.ArrayList
    $seen = @{}
    foreach ($x in $raw) {
        $u = (Get-CleanText $x 32).ToLowerInvariant()
        if ($seen.ContainsKey($u)) { continue }
        $seen[$u] = $true
        if ($old.ContainsKey($u)) { [void]$list.Add($old[$u]); continue }
        $d = Find-User $u
        if (-not $d -or (Get-Role $d) -ne 'driver') { Stop-Request 400 "$u isn't a driver." }
        [void]$list.Add([ordered]@{ username = $u; at = Get-Stamp; by = [string]$Admin.name })
    }
    Set-Prop $trip 'signups' @($list)
    Write-JsonFile $TripsFile $all
    return Get-AdminTrip $Id
}

# Cancels a trip ($Cancel) or puts a cancelled one back. Its sign-ups stay either way, so
# drivers who signed up see that it was cancelled.
function Set-TripCancelled([string]$Id, $Admin, [bool]$Cancel) {
    $all = Read-JsonList $TripsFile
    $trip = Find-Trip $all $Id
    if ($Cancel) {
        if ($trip.status -eq 'cancelled') { Stop-Request 409 'This trip is already cancelled.' }
        Set-Prop $trip 'status' 'cancelled'
        Set-Prop $trip 'cancelledAt' (Get-Stamp)
        Set-Prop $trip 'cancelledBy' ([string]$Admin.name)
    } else {
        if ($trip.status -ne 'cancelled') { Stop-Request 409 'This trip isn''t cancelled.' }
        if ([string]$trip.date -lt (Get-Date).ToString('yyyy-MM-dd')) { Stop-Request 409 'That trip''s day has passed.' }
        Set-Prop $trip 'status' 'open'
        Set-Prop $trip 'cancelledAt' ''
        Set-Prop $trip 'cancelledBy' ''
    }
    Write-JsonFile $TripsFile $all
    return Get-AdminTrip $Id
}

# ---------------------------------------------------------------- school buses board

# Which buses go to which school, laid out like a spreadsheet: a column for each school, and a
# bus in each cell with whoever drives it, as typed ("59 Matt"). A school can take every bus
# instead (all), apart from the buses on its except list ("51 does not go here").
#
# schoolbuses.json: { schools: [{ name, all, except: ["51"], cells: ["58", "59 Matt"] }],
#   rev, updatedAt, updatedBy }    rev goes up by one on every save

function Get-SchoolBoard {
    $board = [ordered]@{ schools = @(); rev = 0; updatedAt = ''; updatedBy = '' }
    if (-not (Test-Path -LiteralPath $SchoolBusesFile)) { return $board }
    $text = [System.IO.File]::ReadAllText($SchoolBusesFile)
    if ([string]::IsNullOrWhiteSpace($text)) { return $board }
    $b = ConvertFrom-Json $text
    $board.schools = @(foreach ($s in (ConvertTo-List $b.schools)) {
        if ($null -eq $s) { continue }
        $except = Get-Strings $s.except
        $cells = Get-Strings $s.cells
        [ordered]@{ name = [string]$s.name; all = ($s.all -eq $true); except = @($except); cells = @($cells) }
    })
    $board.rev = [int](ConvertTo-Number $b.rev)
    $board.updatedAt = [string]$b.updatedAt
    $board.updatedBy = [string]$b.updatedBy
    return $board
}

# Saves the whole board: { schools: [{ name, all, except, cells }], rev }. rev is the board's
# rev when the page loaded it (or last saved it), so two people can't overwrite each other.
# Empty cells are left out.
function Save-SchoolBoard($Body, $Admin) {
    $old = Get-SchoolBoard
    if ($null -ne $Body.rev -and [int](ConvertTo-Number $Body.rev) -ne $old.rev) {
        Stop-Request 409 'Someone else changed the board since you opened it. Reload the page to see their changes, then make yours again.'
    }
    $raw = ConvertTo-List $Body.schools
    if ($raw.Count -gt $MaxBoardSchools) { Stop-Request 400 "The board can have at most $MaxBoardSchools schools." }
    $names = @{}
    $schools = New-Object System.Collections.ArrayList
    foreach ($s in $raw) {
        if ($null -eq $s) { continue }
        $name = Get-CleanText $s.name 80
        if (-not $name) { Stop-Request 400 'Give every school a name.' }
        $key = $name.ToLowerInvariant()
        if ($names.ContainsKey($key)) { Stop-Request 400 "Two schools are both called $name." }
        $names[$key] = $true
        $all = ($s.all -eq $true)
        $cells = New-Object System.Collections.ArrayList
        $except = New-Object System.Collections.ArrayList
        if ($all) {
            foreach ($x in (ConvertTo-List $s.except)) {
                $t = Get-CleanText $x 20
                if ($t -and -not $except.Contains($t)) { [void]$except.Add($t) }
            }
            if ($except.Count -gt 50) { Stop-Request 400 "${name}: at most 50 buses can be left out." }
        } else {
            foreach ($c in (ConvertTo-List $s.cells)) {
                $t = Get-CleanText $c 60
                if ($t) { [void]$cells.Add($t) }
            }
            if ($cells.Count -gt $MaxBoardCells) { Stop-Request 400 "${name} has more than $MaxBoardCells buses." }
        }
        [void]$schools.Add([ordered]@{ name = $name; all = $all; except = @($except); cells = @($cells) })
    }
    Write-JsonFile $SchoolBusesFile ([ordered]@{ schools = @($schools); rev = $old.rev + 1; updatedAt = Get-Stamp; updatedBy = [string]$Admin.name })
    return Get-SchoolBoard
}

# ---------------------------------------------------------------- time off and call-outs

# Drivers ask for days off ahead of time, and dispatch approves or declines. A call-out is short
# notice ("I can't drive tomorrow"): it counts at once, with nothing to approve. Either way the
# runs left without a driver are listed for dispatch to give to someone else, which is a change for
# that day only (see Set-DayChange); the route keeps its usual driver.
#
# timeoff.json: [{ id, kind: timeoff|callout, username, from, to, part, reason, note,
#   status: waiting|approved|declined|cancelled, at, by, decidedAt, decidedBy, reply,
#   cancelledAt, cancelledBy, fills: [{ run, to }] }]
# part is AM or PM for half a day, or empty for all of it. by is who in dispatch put it in, or
# empty when the driver did. fills are the runs given to someone else from the Time off page, so
# they can go back if it is cancelled.

function Get-StampText($Value) {
    if ($Value -is [datetime]) { return Get-Stamp $Value }
    return [string]$Value
}

# Is this person off for a run on this day? $Run is AM, PM or empty (neither).
function Test-Off($Rec, [string]$Day, [string]$Run) {
    if ($Rec.status -ne 'approved' -or $Day -lt [string]$Rec.from -or $Day -gt [string]$Rec.to) { return $false }
    return (-not $Rec.part -or [string]$Rec.part -eq $Run)
}

# The same for a trip, by its times: a morning off counts against a trip that starts before noon.
function Test-OffTrip($Rec, $Trip) {
    $day = [string]$Trip.date
    if ($Rec.status -ne 'approved' -or $day -lt [string]$Rec.from -or $day -gt [string]$Rec.to) { return $false }
    if (-not $Rec.part) { return $true }
    $w = Get-TripWindow $Trip
    if ($Rec.part -eq 'AM') { return ($null -eq $w.From -or $w.From -lt 720) }
    return ($w.To -gt 720)
}

# Minutes a run keeps its driver busy: report time to finish time (two hours when that isn't set).
function Get-RunWindow($Run) {
    $a = ConvertTo-Minutes ([string]$Run.reportTime)
    if ($null -eq $a) { $a = ConvertTo-Minutes ([string]$Run.departTime) }
    if ($null -eq $a) { $a = 0 }
    $b = ConvertTo-Minutes ([string]$Run.endTime)
    if ($null -eq $b) { $b = $a + 120 }
    return @{ From = $a; To = $b }
}

# Everything the time off pages need, read once: the records (only people who are still drivers),
# every run on the days they touch from today to $Until, and who drives which trip. The runs here
# are small copies, filed by driver, because a long vacation in a big fleet is thousands of them.
# With $Only it reads just that driver's days and runs (theirs, or theirs with a sub on them).
function New-OffContext([string]$Until, [string]$Only) {
    $now = Get-Date
    $today = $now.ToString('yyyy-MM-dd')
    $ctx = @{ Today = $today; Now = $now.Hour * 60 + $now.Minute; Names = @{}; Drivers = @(); All = @(); OffOf = @{}; RunsOf = @{}; Busy = @{}; Trips = @() }
    foreach ($u in (Read-JsonList $UsersFile)) {
        if ((Get-Role $u) -eq 'driver') { $ctx.Names[[string]$u.username] = [string]$u.name }
    }
    $ctx.Drivers = @($ctx.Names.Keys | Sort-Object { $ctx.Names[$_] })
    $ctx.All = @((Read-JsonList $TimeOffFile) | Where-Object { $ctx.Names.ContainsKey([string]$_.username) })

    foreach ($r in $ctx.All) {
        if ($r.status -ne 'approved') { continue }
        $u = [string]$r.username
        if (-not $ctx.OffOf.ContainsKey($u)) { $ctx.OffOf[$u] = New-Object System.Collections.ArrayList }
        if ($r.kind -eq 'callout') { $ctx.OffOf[$u].Insert(0, $r) } else { [void]$ctx.OffOf[$u].Add($r) }   # a call-out counts first
    }

    # the stretches of days that matter, joined up where they touch, so no day is read twice
    $live = @($ctx.All | Where-Object { $_.status -in 'waiting', 'approved' -and [string]$_.to -ge $today -and (-not $Until -or [string]$_.from -le $Until) -and (-not $Only -or $_.username -eq $Only) } | Sort-Object { [string]$_.from })
    $spans = New-Object System.Collections.ArrayList
    foreach ($r in $live) {
        $from = [string]$r.from
        if ($from -lt $today) { $from = $today }
        $to = [string]$r.to
        if ($Until -and $to -gt $Until) { $to = $Until }
        if ($spans.Count -and $from -le $spans[$spans.Count - 1].To) {
            if ($to -gt $spans[$spans.Count - 1].To) { $spans[$spans.Count - 1].To = $to }
        } else { [void]$spans.Add(@{ From = $from; To = $to }) }
    }
    $changes = @{}
    foreach ($c in (Read-JsonList $DayChangesFile)) { $changes['{0}|{1}' -f $c.routeId, $c.date] = $c }
    $plans = @(foreach ($p in @((Read-JsonList $RoutesFile) | Sort-Object reportTime, name)) {
        $w = Get-RunWindow $p
        @{ id = [string]$p.id; username = [string]$p.username; From = $w.From; To = $w.To; Info = @{ name = [string]$p.name; run = [string]$p.run; reportTime = [string]$p.reportTime
            endTime = [string]$p.endTime; school = [string]$p.school }; vehicle = [string]$p.vehicle
            Slot = @{ From = $w.From; To = $w.To; Name = [string]$p.name } }
    })
    # whose runs matter: anyone off or asking to be. For everyone else it's enough to know when they're busy.
    $want = @{}
    foreach ($r in $live) { $want[[string]$r.username] = $true }
    foreach ($s in $spans) {
        foreach ($day in (Get-SchoolDays $s.From $s.To)) {
            $dayNo = $day -replace '-', ''
            foreach ($p in $plans) {
                $change = $changes[$p.id + '|' + $day]
                $who = $p.username
                $bus = $p.vehicle
                if ($change) {
                    if ($change.username) { $who = [string]$change.username }
                    if ($change.vehicle) { $bus = [string]$change.vehicle }
                }
                if (-not $Only) {
                    # what keeps each driver busy, by day: "2026-12-24|tcole" -> [{ From, To, Name }]
                    $key = $day + '|' + $who
                    $has = $ctx.Busy[$key]
                    if ($null -eq $has) { $has = New-Object System.Collections.ArrayList; $ctx.Busy[$key] = $has }
                    [void]$has.Add($p.Slot)
                }
                if (-not $want.ContainsKey($who) -and -not $want.ContainsKey($p.username)) { continue }
                $run = @{ id = $p.id + '-' + $dayNo; date = $day; username = $who; usual = $p.username; vehicle = $bus; From = $p.From; To = $p.To; run = $p.Info.run; Info = $p.Info }
                if (-not $ctx.RunsOf.ContainsKey($who)) { $ctx.RunsOf[$who] = New-Object System.Collections.ArrayList }
                [void]$ctx.RunsOf[$who].Add($run)
                if ($who -ne $p.username) {
                    if (-not $ctx.RunsOf.ContainsKey($p.username)) { $ctx.RunsOf[$p.username] = New-Object System.Collections.ArrayList }
                    [void]$ctx.RunsOf[$p.username].Add($run)
                }
            }
        }
    }
    $trips = New-Object System.Collections.ArrayList
    foreach ($t in (Read-JsonList $TripsFile)) {
        if ($t.status -eq 'cancelled' -or [string]$t.date -lt $today) { continue }
        $n = 0
        foreach ($s in (ConvertTo-List $t.signups)) {
            $u = [string]$s.username
            if (-not $ctx.Names.ContainsKey($u)) { continue }
            $n++
            if ($n -gt [int]$t.drivers) { break }   # the rest are on standby
            [void]$trips.Add(@{ Trip = $t; Username = $u })
            $key = '{0}|{1}' -f $t.date, $u
            if (-not $ctx.Busy.ContainsKey($key)) { $ctx.Busy[$key] = New-Object System.Collections.ArrayList }
            $w = Get-TripWindow $t
            if ($null -ne $w.From) { [void]$ctx.Busy[$key].Add(@{ From = $w.From; To = $w.To; Name = "the $($t.title) trip" }) }
        }
    }
    $ctx.Trips = $trips
    return $ctx
}

# The record that has someone off for a run on a day, or $null. A call-out counts first.
function Find-Off($Ctx, [string]$Username, [string]$Day, [string]$Run) {
    if (-not $Ctx.OffOf.ContainsKey($Username)) { return $null }
    foreach ($r in $Ctx.OffOf[$Username]) { if (Test-Off $r $Day $Run) { return $r } }
    return $null
}

# A run that has already finished today has nothing left to fill.
function Test-RunOver($Ctx, $Run) {
    return ($Run.date -eq $Ctx.Today -and $Run.To -le $Ctx.Now)
}

# One person's runs (theirs, or theirs with a sub on them) on the days of a record.
function Get-RunsOf($Ctx, [string]$Username, [string]$From, [string]$To) {
    $list = New-Object System.Collections.ArrayList
    if ($Ctx.RunsOf.ContainsKey($Username)) {
        foreach ($r in $Ctx.RunsOf[$Username]) {
            $d = $r.date
            if ([string]::CompareOrdinal($d, $From) -ge 0 -and [string]::CompareOrdinal($d, $To) -le 0) { [void]$list.Add($r) }
        }
    }
    return ,$list
}

function Get-OffRunInfo($Run) {
    return [ordered]@{ id = $Run.id; name = $Run.Info.name; date = $Run.date; run = $Run.run; reportTime = $Run.Info.reportTime
        endTime = $Run.Info.endTime; vehicle = $Run.vehicle; school = $Run.Info.school }
}

function Get-TimeOffInfo($Rec, $Ctx) {
    $out = [ordered]@{}
    foreach ($k in 'id', 'kind', 'username', 'from', 'to', 'part', 'reason', 'note', 'status', 'by', 'decidedBy', 'reply', 'cancelledBy') { $out[$k] = [string]$Rec.$k }
    foreach ($k in 'at', 'decidedAt', 'cancelledAt') { $out[$k] = Get-StampText $Rec.$k }
    $out.name = $Ctx.Names[[string]$Rec.username]
    return $out
}

# What one approved record leaves behind: open (runs with no driver), covered (runs someone else has)
# and trips they were driving. A run is open when whoever has it now is off, so a sub who calls out
# puts it back on the list under their own name.
function Get-OffWork($Rec, $Ctx) {
    $open = New-Object System.Collections.ArrayList
    $covered = New-Object System.Collections.ArrayList
    $trips = New-Object System.Collections.ArrayList
    foreach ($r in (Get-RunsOf $Ctx ([string]$Rec.username) ([string]$Rec.from) ([string]$Rec.to))) {
        $mine = $r.username -eq $Rec.username
        if (-not (Test-Off $Rec $r.date $r.run) -or (Test-RunOver $Ctx $r)) { continue }
        if ($mine) {
            $first = Find-Off $Ctx $r.username $r.date $r.run
            if ($first.id -eq $Rec.id) { [void]$open.Add($r) }   # two records for one day: list the run once
        } elseif (-not (Find-Off $Ctx $r.username $r.date $r.run)) {
            [void]$covered.Add($r)
        }
    }
    foreach ($t in $Ctx.Trips) {
        if ($t.Username -eq $Rec.username -and (Test-OffTrip $Rec $t.Trip)) {
            [void]$trips.Add([ordered]@{ id = [string]$t.Trip.id; title = [string]$t.Trip.title; date = [string]$t.Trip.date; departTime = [string]$t.Trip.departTime })
        }
    }
    return @{ Open = $open; Covered = $covered; Trips = $trips }
}

# Who could take a run: free, or busy with something else at the time. Anyone off is left out.
# This runs for every driver on every open run, so it only calls out to Find-Off for the few who
# have any time off, and the answer is kept for other runs at the same time that day. The lists go
# to the page as one string each, a driver to a line: writing them out as lists was most of the work.
function Get-OffChoices($Run, $Ctx) {
    $key = '{0}|{1}|{2}|{3}' -f $Run.date, $Run.run, $Run.From, $Run.To
    if (-not $Ctx.Choices) { $Ctx.Choices = @{} }
    if ($Ctx.Choices.ContainsKey($key)) { return $Ctx.Choices[$key] }
    $free = New-Object System.Collections.ArrayList
    $busy = New-Object System.Collections.ArrayList
    $day = $Run.date + '|'
    foreach ($u in $Ctx.Drivers) {
        if ($Ctx.OffOf.ContainsKey($u) -and (Find-Off $Ctx $u $Run.date $Run.run)) { continue }
        $with = ''
        $has = $Ctx.Busy[$day + $u]
        if ($has) { foreach ($b in $has) { if ($b.From -lt $Run.To -and $b.To -gt $Run.From) { $with = $b.Name; break } } }
        if ($with) { [void]$busy.Add($u + "`t" + $with) } else { [void]$free.Add($u) }
    }
    $Ctx.Choices[$key] = @{ Free = ($free -join "`n"); Busy = ($busy -join "`n") }
    return $Ctx.Choices[$key]
}

# GET /api/admin/timeoff: requests waiting, everyone off from today on with the runs they leave,
# and what was decided or is over from the last 60 days.
function Get-AdminTimeOff {
    $ctx = New-OffContext ''
    $since = (Get-Date).Date.AddDays(-60).ToString('yyyy-MM-dd')
    $waiting = New-Object System.Collections.ArrayList
    $off = New-Object System.Collections.ArrayList
    $past = New-Object System.Collections.ArrayList
    foreach ($r in @($ctx.All | Sort-Object { [string]$_.from }, { Get-StampText $_.at })) {
        $info = Get-TimeOffInfo $r $ctx
        if ($r.status -eq 'waiting' -and [string]$r.to -ge $ctx.Today) {
            # as if it were approved: what would be left to fill, and who else is off then
            $asIf = [pscustomobject]@{ status = 'approved'; username = $r.username; from = [string]$r.from; to = [string]$r.to; part = [string]$r.part }
            $info.runs = @(foreach ($x in (Get-RunsOf $ctx ([string]$r.username) ([string]$r.from) ([string]$r.to))) { if ($x.username -eq $r.username -and (Test-Off $asIf $x.date $x.run) -and -not (Test-RunOver $ctx $x)) { Get-OffRunInfo $x } })
            $info.trips = @(foreach ($t in $ctx.Trips) { if ($t.Username -eq $r.username -and (Test-OffTrip $asIf $t.Trip)) { [string]$t.Trip.title } })
            $info.alsoOff = @(foreach ($o in $ctx.All) {
                if ($o.status -eq 'approved' -and $o.username -ne $r.username -and [string]$o.from -le [string]$r.to -and [string]$o.to -ge [string]$r.from) {
                    [ordered]@{ name = $ctx.Names[[string]$o.username]; from = [string]$o.from; to = [string]$o.to; part = [string]$o.part }
                }
            })
            [void]$waiting.Add($info)
        } elseif ($r.status -eq 'approved' -and [string]$r.to -ge $ctx.Today) {
            $work = Get-OffWork $r $ctx
            $info.open = @(foreach ($x in $work.Open) {
                $i = Get-OffRunInfo $x
                $c = Get-OffChoices $x $ctx
                $i.free = $c.Free
                $i.busy = $c.Busy
                $i
            })
            $info.covered = @(foreach ($x in $work.Covered) { $i = Get-OffRunInfo $x; $i.driver = $ctx.Names[$x.username]; $i })
            $info.trips = @($work.Trips)
            [void]$off.Add($info)
        } elseif ([string]$r.to -ge $since) { [void]$past.Add($info) }
    }
    $past.Reverse()
    $drivers = @(foreach ($u in $ctx.Drivers) { [ordered]@{ username = $u; name = $ctx.Names[$u] } })
    return [ordered]@{ waiting = @($waiting); off = @($off); past = @($past); drivers = $drivers }
}

# GET /api/admin/timeoff/count: the short version, asked for every minute while dispatch has the
# portal open: runs with no driver in the next two weeks, requests waiting, and the newest call-out.
function Get-TimeOffCount {
    $ctx = New-OffContext (Get-Date).Date.AddDays(14).ToString('yyyy-MM-dd')
    $open = @(foreach ($u in $ctx.OffOf.Keys) {
        foreach ($x in (Get-RunsOf $ctx $u $ctx.Today '9999-12-31')) {
            if ($x.username -ne $u -or (Test-RunOver $ctx $x)) { continue }
            $r = Find-Off $ctx $u $x.date $x.run
            if ($r) { [ordered]@{ name = $x.Info.name; date = $x.date; reportTime = $x.Info.reportTime; driver = $ctx.Names[$u]; kind = [string]$r.kind } }
        }
    })
    $open = @($open | Sort-Object { $_.date }, { $_.reportTime }, { $_.name })
    $latest = $null
    foreach ($r in $ctx.All) {
        if ($r.kind -ne 'callout' -or $r.status -ne 'approved' -or $r.by -or [string]$r.to -lt $ctx.Today) { continue }
        $at = Get-StampText $r.at
        if (-not $latest -or $at -gt $latest.at) { $latest = [ordered]@{ id = [string]$r.id; name = $ctx.Names[[string]$r.username]; date = [string]$r.from; at = $at } }
    }
    $waiting = @($ctx.All | Where-Object { $_.status -eq 'waiting' -and [string]$_.to -ge $ctx.Today })
    return [ordered]@{ open = $open; waiting = $waiting.Count; latest = $latest }
}

# Who is off on one day, for the day's roster: { username, kind, part }.
function Get-OffOnDay([string]$Day) {
    return @(foreach ($r in (Read-JsonList $TimeOffFile)) {
        if ($r.status -eq 'approved' -and $Day -ge [string]$r.from -and $Day -le [string]$r.to) {
            [ordered]@{ username = [string]$r.username; kind = [string]$r.kind; part = [string]$r.part }
        }
    })
}

# GET /api/timeoff: a driver's own requests and call-outs, and the days they can call out for.
function Get-DriverTimeOff($User) {
    $me = [string]$User.username
    $ctx = New-OffContext '' $me
    $since = (Get-Date).Date.AddDays(-60).ToString('yyyy-MM-dd')
    $mine = @(foreach ($r in @($ctx.All | Where-Object { $_.username -eq $me -and [string]$_.to -ge $since } | Sort-Object { [string]$_.from } -Descending)) {
        $info = Get-TimeOffInfo $r $ctx
        $info.runs = @()
        $info.canCancel = ($r.status -eq 'waiting' -and [string]$r.to -ge $ctx.Today)
        if ($r.status -eq 'approved' -and [string]$r.to -ge $ctx.Today) {
            $work = Get-OffWork $r $ctx
            $list = @(foreach ($x in $work.Open) { [ordered]@{ name = $x.Info.name; date = $x.date; driver = '' } }) +
                @(foreach ($x in $work.Covered) { [ordered]@{ name = $x.Info.name; date = $x.date; driver = $ctx.Names[$x.username] } })
            $info.runs = @($list | Sort-Object { $_.date }, { $_.name })
            $info.canCancel = ($work.Covered.Count -eq 0)   # once someone else has a run, dispatch sorts it out
        }
        $info
    })
    # the next few school days, and any day this week with a trip of theirs
    $end = (Get-Date).Date.AddDays($CallOutDays)
    $school = @(Get-SchoolDays $ctx.Today $end.ToString('yyyy-MM-dd') | ForEach-Object { $_ })
    $runs = Get-Runs $ctx.Today $end.ToString('yyyy-MM-dd') $me
    $dates = @(@($school) + @($ctx.Trips | Where-Object { $_.Username -eq $me -and [string]$_.Trip.date -le $end.ToString('yyyy-MM-dd') } | ForEach-Object { [string]$_.Trip.date }) | Sort-Object -Unique)
    $days = @(foreach ($d in $dates) {
        $left = @(foreach ($x in $runs) { if ($x.date -eq $d -and -not ($d -eq $ctx.Today -and (Get-RunWindow $x).To -le $ctx.Now)) { $x } })
        $phone = ''
        foreach ($x in $left) { if (-not $phone -and $x.dispatcher) { $phone = [string]$x.dispatcher.phone } }
        $isOff = @($ctx.All | Where-Object { $_.username -eq $me -and $_.status -eq 'approved' -and $d -ge [string]$_.from -and $d -le [string]$_.to })
        [ordered]@{
            date = $d; phone = $phone
            runs = @(foreach ($x in $left) { [ordered]@{ name = [string]$x.name; run = [string]$x.run; reportTime = [string]$x.reportTime; endTime = [string]$x.endTime; vehicle = [string]$x.vehicle } })
            trips = @(foreach ($t in $ctx.Trips) { if ($t.Username -eq $me -and [string]$t.Trip.date -eq $d) { [string]$t.Trip.title } })
            off = @(foreach ($o in $isOff) { [string]$o.part })
        }
    })
    return [ordered]@{ mine = $mine; days = $days }
}

# Puts in a request or a call-out. $Admin is who in dispatch is doing it for a driver, or $null when
# the driver does it. Only a driver's own request waits to be approved.
function New-TimeOff($Body, $Driver, [string]$Kind, $Admin) {
    $me = [string]$Driver.username
    $today = (Get-Date).Date
    $from = Get-CleanText $Body.from 10
    $to = Get-CleanText $Body.to 10
    if (-not $to) { $to = $from }
    $first = ConvertTo-Day $from
    $last = ConvertTo-Day $to
    if (-not $first) { Stop-Request 400 'Pick the first day off.' }
    if (-not $last) { Stop-Request 400 'Pick the last day off.' }
    if ($last -lt $first) { Stop-Request 400 'The last day is before the first.' }
    if ($first -lt $today) { Stop-Request 400 'That day has already passed.' }
    if (($last - $first).TotalDays -ge $MaxTimeOffDays) { Stop-Request 400 "One request can cover at most $MaxTimeOffDays days." }
    if (($last - $today).TotalDays -gt $MaxSpanDays) { Stop-Request 400 "Time off can be asked for at most $MaxSpanDays days ahead." }
    if ($Kind -eq 'callout' -and -not $Admin -and ($last - $today).TotalDays -gt $CallOutDays) { Stop-Request 400 'That is too far off to call out. Ask for time off instead.' }
    $part = (Get-CleanText $Body.part 2).ToUpperInvariant()
    if ($part -and $part -notin 'AM', 'PM') { Stop-Request 400 'Pick the whole day, the morning or the afternoon.' }
    $reason = Get-CleanText $Body.reason 40
    if (-not $reason) { Stop-Request 400 'Pick a reason.' }

    $all = Read-JsonList $TimeOffFile
    foreach ($r in $all) {
        if ($r.username -ne $me -or $r.status -notin 'waiting', 'approved') { continue }
        if ([string]$r.from -gt $to -or [string]$r.to -lt $from) { continue }
        if ($r.part -and $part -and [string]$r.part -ne $part) { continue }   # one is the morning, the other the afternoon
        # calling out for a day still waiting on an answer, or for the rest of a half day off
        if ($Kind -eq 'callout' -and ($r.status -eq 'waiting' -or ($r.part -and -not $part))) { continue }
        $what = 'already off then'
        if ($r.status -eq 'waiting') { $what = 'already waiting on a request for some of those days' }
        if ($Admin) { Stop-Request 409 "$($Driver.name) is $what." }
        Stop-Request 409 "You're $what."
    }
    $taken = @{}
    foreach ($r in $all) { $taken[[string]$r.id] = $true }
    do { $id = 'TO-' + (-join ((New-RandomBytes 3) | ForEach-Object { $_.ToString('X2') })) } while ($taken.ContainsKey($id))
    $by = ''
    if ($Admin) { $by = [string]$Admin.name }
    $status = 'waiting'
    if ($Admin -or $Kind -eq 'callout') { $status = 'approved' }
    [void]$all.Add([ordered]@{
        id = $id; kind = $Kind; username = $me; from = $from; to = $to; part = $part; reason = $reason; note = Get-CleanText $Body.note 300
        status = $status; at = Get-Stamp; by = $by; decidedAt = ''; decidedBy = ''; reply = ''; cancelledAt = ''; cancelledBy = ''; fills = @()
    })
    Write-JsonFile $TimeOffFile $all
    return $id
}

function Find-TimeOff($All, [string]$Id) {
    foreach ($r in $All) { if ($r.id -eq $Id) { return $r } }
    Stop-Request 404 'That request is gone.'
}

# Dispatch answers a request: { status: approved|declined, reply }.
function Set-TimeOffAnswer([string]$Id, $Body, $Admin) {
    $all = Read-JsonList $TimeOffFile
    $r = Find-TimeOff $all $Id
    if ($r.status -ne 'waiting') { Stop-Request 409 "That request was already $($r.status)." }
    $status = Get-CleanText $Body.status 10
    if ($status -notin 'approved', 'declined') { Stop-Request 400 'Approve or decline it.' }
    Set-Prop $r 'status' $status
    Set-Prop $r 'reply' (Get-CleanText $Body.reply 300)
    Set-Prop $r 'decidedAt' (Get-Stamp)
    Set-Prop $r 'decidedBy' ([string]$Admin.name)
    Write-JsonFile $TimeOffFile $all
}

# Takes back a request or a call-out. A driver can until someone else has one of its runs. When
# dispatch does it, the runs filled from the Time off page go back to the driver.
function Stop-TimeOff([string]$Id, $User, [bool]$IsAdmin) {
    $all = Read-JsonList $TimeOffFile
    $r = Find-TimeOff $all $Id
    if (-not $IsAdmin -and $r.username -ne $User.username) { Stop-Request 404 'That request is gone.' }
    if ($r.status -notin 'waiting', 'approved') { Stop-Request 409 "That request was already $($r.status)." }
    $today = (Get-Date).ToString('yyyy-MM-dd')
    if ([string]$r.to -lt $today) { Stop-Request 409 'Those days are over.' }
    if (-not $IsAdmin -and $r.status -eq 'approved') {
        if ((Get-OffWork $r (New-OffContext ([string]$r.to) ([string]$r.username))).Covered.Count) { Stop-Request 409 'Dispatch has already given your run to someone else. Call them to change it.' }
    }
    $back = 0
    if ($IsAdmin) {
        foreach ($f in (ConvertTo-List $r.fills)) {
            $run = Get-RunById ([string]$f.run)
            # only if it is still with the driver it was given to, and was this driver's to begin with
            if (-not $run -or $run.date -lt $today -or $run.username -ne [string]$f.to -or $run.usual.username -ne $r.username) { continue }
            [void](Set-DayChange ([string]$f.run) ([pscustomobject]@{ username = '' }) $User)
            $back++
        }
    }
    Set-Prop $r 'status' 'cancelled'
    Set-Prop $r 'cancelledAt' (Get-Stamp)
    Set-Prop $r 'cancelledBy' ([string]$User.name)
    Write-JsonFile $TimeOffFile $all
    return $back
}

# Gives runs to a driver, for their day only: { runs: [run ids], username }.
function Set-TimeOffFill($Body, $Admin) {
    $username = (Get-CleanText $Body.username 32).ToLowerInvariant()
    $driver = Find-User $username
    if (-not $driver -or (Get-Role $driver) -ne 'driver') { Stop-Request 400 'Pick a driver.' }
    $ids = Get-Strings $Body.runs
    if (-not $ids.Count -or $ids.Count -gt 200) { Stop-Request 400 'Pick the runs to fill.' }
    $all = Read-JsonList $TimeOffFile
    $runs = New-Object System.Collections.ArrayList
    foreach ($id in $ids) {
        $run = Get-RunById $id
        if (-not $run) { Stop-Request 404 'One of those runs is gone. Reload the page.' }
        foreach ($r in $all) {
            if ($r.username -eq $username -and (Test-Off $r $run.date $run.run)) { Stop-Request 409 "$($driver.name) is off then too." }
        }
        [void]$runs.Add($run)
    }
    foreach ($run in $runs) {
        [void](Set-DayChange ([string]$run.id) ([pscustomobject]@{ username = $username }) $Admin)
        foreach ($r in $all) {
            if ($r.username -ne $run.usual.username -or -not (Test-Off $r $run.date $run.run)) { continue }
            $fills = @(foreach ($f in (ConvertTo-List $r.fills)) { if ($f -and $f.run -ne $run.id) { $f } })
            Set-Prop $r 'fills' @($fills + [pscustomobject]@{ run = [string]$run.id; to = $username })
        }
    }
    Write-JsonFile $TimeOffFile $all
}

# ---------------------------------------------------------------- bus lot

# Which bus parks in which spot. The lot is rows of numbered spots: first is what a row's first
# spot is called and the rest count up from it. A spot holds a bus by its fleet name, other words
# ("Fuel truck"), or nothing.
#
# lot.json: { rows: [{ name, first: "21", spots: ["Bus 14", ""] }], rev, updatedAt, updatedBy }
#   rev goes up by one on every save

function Get-Lot {
    $lot = [ordered]@{ rows = @(); rev = 0; updatedAt = ''; updatedBy = '' }
    if (-not (Test-Path -LiteralPath $LotFile)) { return $lot }
    $text = [System.IO.File]::ReadAllText($LotFile)
    if ([string]::IsNullOrWhiteSpace($text)) { return $lot }
    $l = ConvertFrom-Json $text
    $lot.rows = @(foreach ($r in (ConvertTo-List $l.rows)) {
        if ($null -eq $r) { continue }
        $spots = Get-Strings $r.spots
        [ordered]@{ name = [string]$r.name; first = [string]$r.first; spots = @($spots) }
    })
    $lot.rev = [int](ConvertTo-Number $l.rev)
    $lot.updatedAt = [string]$l.updatedAt
    if ($l.updatedAt -is [datetime]) { $lot.updatedAt = Get-Stamp $l.updatedAt }
    $lot.updatedBy = [string]$l.updatedBy
    return $lot
}

# Saves the whole lot: { rows: [{ name, first, spots }], rev }. rev is the lot's rev when the page
# loaded it (or last saved it), so two people can't overwrite each other.
function Save-Lot($Body, $Admin) {
    $old = Get-Lot
    if ($null -ne $Body.rev -and [int](ConvertTo-Number $Body.rev) -ne $old.rev) {
        Stop-Request 409 'Someone else changed the lot since you opened it. Reload the page to see their changes, then make yours again.'
    }
    $raw = ConvertTo-List $Body.rows
    if ($raw.Count -gt $MaxLotRows) { Stop-Request 400 "The lot can have at most $MaxLotRows rows." }
    $parked = @{}
    $rows = New-Object System.Collections.ArrayList
    foreach ($r in $raw) {
        if ($null -eq $r) { continue }
        $name = Get-CleanText $r.name 40
        if (-not $name) { Stop-Request 400 'Give every row a name.' }
        $first = Get-CleanText $r.first 8
        if (-not $first) { $first = '1' }
        $spots = New-Object System.Collections.ArrayList
        foreach ($s in (ConvertTo-List $r.spots)) {
            $bus = ConvertTo-BusName (Get-CleanText $s 30)
            if ($bus -match '^Bus \d') {
                $key = $bus.ToLowerInvariant()
                if ($parked.ContainsKey($key)) { Stop-Request 400 "$bus is in two spots." }
                $parked[$key] = $true
            }
            [void]$spots.Add($bus)
        }
        if ($spots.Count -lt 1 -or $spots.Count -gt $MaxLotSpots) { Stop-Request 400 "${name}: a row has 1 to $MaxLotSpots spots." }
        [void]$rows.Add([ordered]@{ name = $name; first = $first; spots = @($spots) })
    }
    Write-JsonFile $LotFile ([ordered]@{ rows = @($rows); rev = $old.rev + 1; updatedAt = Get-Stamp; updatedBy = [string]$Admin.name })
    return Get-Lot
}

# A bus deleted from the fleet leaves its spot empty.
function Clear-LotBus([string]$Bus, $User) {
    $lot = Get-Lot
    $found = $false
    foreach ($r in $lot.rows) {
        for ($i = 0; $i -lt $r.spots.Count; $i++) { if ($r.spots[$i] -eq $Bus) { $r.spots[$i] = ''; $found = $true } }
    }
    if (-not $found) { return }
    Write-JsonFile $LotFile ([ordered]@{ rows = @($lot.rows); rev = $lot.rev + 1; updatedAt = Get-Stamp; updatedBy = [string]$User.name })
}

# ---------------------------------------------------------------- driver handbook

# The garage's handbook: the rules, phone numbers and what-to-do-if that drivers look up on the
# Handbook page. Dispatch writes it; everyone else reads it.
#
# handbook.json: { sections: [{ id, title, body }], rev, updatedAt, updatedBy }
#   The whole handbook is saved at once, so the sections keep their order, and rev goes up by
#   one on every save: a page that saves an older rev is turned down instead of overwriting
#   someone else's work. A body is plain text, as typed - a blank line starts a paragraph and a
#   line starting with "-" is a bullet.
# handbook-read.json: [{ username, rev, at }] - one record per person: when they last said they
#   had read the handbook, and which rev that was. Dispatch sees who has read the one that's up.

function Get-Handbook {
    $book = [ordered]@{ sections = @(); rev = 0; updatedAt = ''; updatedBy = '' }
    if (-not (Test-Path -LiteralPath $HandbookFile)) { return $book }
    $text = [System.IO.File]::ReadAllText($HandbookFile)
    if ([string]::IsNullOrWhiteSpace($text)) { return $book }
    $h = ConvertFrom-Json $text
    $book.sections = @(foreach ($s in (ConvertTo-List $h.sections)) {
        if ($null -eq $s) { continue }
        [ordered]@{ id = [string]$s.id; title = [string]$s.title; body = [string]$s.body }
    })
    $book.rev = [int](ConvertTo-Number $h.rev)
    $book.updatedAt = [string]$h.updatedAt
    $book.updatedBy = [string]$h.updatedBy
    return $book
}

# Saves the whole handbook: { sections: [{ id, title, body }], rev }. rev is the handbook's rev
# when the page loaded it (or last saved it). Sections keep the order they arrive in.
function Save-Handbook($Body, $Admin) {
    $old = Get-Handbook
    if ($null -ne $Body.rev -and [int](ConvertTo-Number $Body.rev) -ne $old.rev) {
        Stop-Request 409 'Someone else changed the handbook since you opened it. Reload the page to see their changes, then make yours again.'
    }
    $raw = ConvertTo-List $Body.sections
    if ($raw.Count -gt $MaxHandbookSections) { Stop-Request 400 "The handbook can have at most $MaxHandbookSections sections." }
    $sections = New-Object System.Collections.ArrayList
    $used = @{}
    foreach ($s in $raw) {
        if ($null -eq $s) { continue }
        $title = Get-CleanText $s.title 80
        $body = Get-CleanText $s.body $MaxHandbookBody
        $body = $body.Replace("`r`n", "`n").Replace("`r", "`n")
        if (-not $title) { Stop-Request 400 'Give every section a heading.' }
        if (-not $body) { Stop-Request 400 "${title}: write something under the heading, or delete the section." }
        $id = Get-CleanText $s.id 12
        if ($id -notmatch '^HB-[0-9A-F]{6}$' -or $used.ContainsKey($id)) {
            do { $id = 'HB-' + (-join ((New-RandomBytes 3) | ForEach-Object { $_.ToString('X2') })) } while ($used.ContainsKey($id))
        }
        $used[$id] = $true
        [void]$sections.Add([ordered]@{ id = $id; title = $title; body = $body })
    }
    Write-JsonFile $HandbookFile ([ordered]@{ sections = @($sections); rev = $old.rev + 1; updatedAt = Get-Stamp; updatedBy = [string]$Admin.name })
    return Get-Handbook
}

# The handbook as one person sees it, with when they last marked it read (readRev is the rev
# they read, so the page can say it has changed since).
function Get-HandbookFor($User) {
    $book = Get-Handbook
    $book.readRev = 0
    $book.readAt = ''
    foreach ($r in (Read-JsonList $HandbookReadFile)) {
        if ([string]$r.username -eq [string]$User.username) {
            $book.readRev = [int](ConvertTo-Number $r.rev)
            $book.readAt = [string]$r.at
        }
    }
    return $book
}

# Marks the handbook read by this person, replacing the time they last marked it.
function Set-HandbookRead($User) {
    $book = Get-Handbook
    if ($book.sections.Count -eq 0) { Stop-Request 400 'There is no handbook yet.' }
    $keep = New-Object System.Collections.ArrayList
    foreach ($r in (Read-JsonList $HandbookReadFile)) {
        if ([string]$r.username -ne [string]$User.username) { [void]$keep.Add($r) }
    }
    [void]$keep.Add([ordered]@{ username = [string]$User.username; rev = $book.rev; at = Get-Stamp })
    Write-JsonFile $HandbookReadFile @($keep)
    return Get-HandbookFor $User
}

# The handbook for dispatch, with every driver and whether they have read the one that's up now.
function Get-AdminHandbook {
    $book = Get-Handbook
    $read = @{}
    foreach ($r in (Read-JsonList $HandbookReadFile)) { $read[[string]$r.username] = $r }
    $readers = @(foreach ($u in (Read-JsonList $UsersFile)) {
        if ([string]$u.role -ne 'driver') { continue }
        $rec = $read[[string]$u.username]
        $at = ''
        $rev = 0
        if ($rec) {
            $at = [string]$rec.at
            $rev = [int](ConvertTo-Number $rec.rev)
        }
        [ordered]@{ username = [string]$u.username; name = [string]$u.name; at = $at; rev = $rev; current = ($at -ne '' -and $rev -eq $book.rev) }
    })
    $book.readers = @($readers | Sort-Object { [string]$_.name })
    return $book
}

# ---------------------------------------------------------------- build
#
# Which copy of the portal is running. version.txt sits beside server.ps1 and holds one line: the
# date the package was zipped and the commit it came from. deploy\make-package.ps1 writes it, so a
# checkout has no such file and says "development".
#
# The pages change the moment new files are copied onto a server, but the server keeps running its
# old code until it restarts - the reason "I copied the new files and nothing changed" happens. So
# this also reports when the running server started and when the newest of its own files was
# written. If a file is newer than the start, a restart is due and the portal says so.

function Get-Build {
    if (-not (Test-Path -LiteralPath $VersionFile)) { return 'development' }
    try { $line = @(Get-Content -LiteralPath $VersionFile -TotalCount 1)[0] } catch { return 'unknown' }
    $line = Get-CleanText $line 80
    if ($line) { return $line }
    return 'unknown'
}

# When the newest of the portal's own code and pages was last written. Map tiles and the data
# folder are left out: only the code decides whether a restart is due.
function Get-CodeWriteTime {
    $newest = [datetime]::MinValue
    foreach ($name in 'server.ps1', 'lib.ps1', 'seed.ps1') {
        $f = Get-Item -LiteralPath (Join-Path $PSScriptRoot $name) -ErrorAction SilentlyContinue
        if ($f -and $f.LastWriteTime -gt $newest) { $newest = $f.LastWriteTime }
    }
    foreach ($pattern in '*.js', '*.css', '*.html') {
        foreach ($f in @(Get-ChildItem -LiteralPath $PublicDir -File -Filter $pattern -ErrorAction SilentlyContinue)) {
            if ($f.LastWriteTime -gt $newest) { $newest = $f.LastWriteTime }
        }
    }
    return $newest
}

function Get-Version {
    $code = Get-CodeWriteTime
    $filesAt = ''
    $restartDue = $false
    if ($code -gt [datetime]::MinValue) {
        $filesAt = Get-Stamp $code
        $restartDue = ($code -gt $StartedAt)
    }
    return [ordered]@{
        build      = Get-Build
        startedAt  = Get-Stamp $StartedAt
        filesAt    = $filesAt
        restartDue = $restartDue
    }
}

# ---------------------------------------------------------------- branding
#
# branding.json: { name, logo, updatedAt, updatedBy }. The name goes wherever the portal names
# itself - the tab bar, the sign-in page, the browser tab, route sheets and downloaded reports.
# The logo is a PNG the page made itself, held as a data: URL, so it needs no second request and
# no file to serve. The page converts whatever an admin picks (PNG, JPEG, even a photo) into a
# small square PNG before sending it, so only one kind of image is ever stored. Both are empty
# until an admin sets them, and the portal falls back to its own name and bus icon.

function Get-Branding {
    $brand = [ordered]@{ name = $DefaultBrand; logo = ''; updatedAt = ''; updatedBy = '' }
    if (-not (Test-Path -LiteralPath $BrandingFile)) { return $brand }
    $text = [System.IO.File]::ReadAllText($BrandingFile)
    if ([string]::IsNullOrWhiteSpace($text)) { return $brand }
    try { $b = ConvertFrom-Json $text } catch { return $brand }
    $name = Get-CleanText $b.name $MaxBrandName
    if ($name) { $brand.name = $name }
    $logo = [string]$b.logo
    # only a PNG this portal wrote: anything else is left out rather than handed to a browser
    if ($logo -match '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$' -and $logo.Length -le $MaxBrandLogo) {
        $brand.logo = $logo
    }
    $brand.updatedAt = [string]$b.updatedAt
    $brand.updatedBy = [string]$b.updatedBy
    return $brand
}

# Saves { name, logo }. An empty name goes back to the portal's own; an empty logo to its bus icon.
function Save-Branding($Body, $Admin) {
    $name = Get-CleanText $Body.name $MaxBrandName
    if (-not $name) { $name = $DefaultBrand }
    $logo = [string]$Body.logo
    if ($logo) {
        if ($logo.Length -gt $MaxBrandLogo) { Stop-Request 400 'That logo is too big. Pick a smaller image.' }
        if ($logo -notmatch '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$') {
            Stop-Request 400 'That image didn''t come through. Pick a PNG, JPEG or GIF file.'
        }
    }
    Write-JsonFile $BrandingFile ([ordered]@{
        name = $name; logo = $logo; updatedAt = Get-Stamp; updatedBy = [string]$Admin.name
    })
    return Get-Branding
}

function Invoke-AdminApi($Req, $Res, $Admin, [string]$Method, [string]$Path) {
    if ($Path -eq '/api/admin/version') {
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-Version); return
    }
    if ($Path -eq '/api/admin/branding') {
        if ($Method -eq 'GET') { Send-Json $Res 200 (Get-Branding); return }
        Assert-Method $Method 'PUT'
        Send-Json $Res 200 (Save-Branding (Read-JsonBody $Req) $Admin); return
    }
    if ($Path -eq '/api/admin/drivers') {
        if ($Method -eq 'GET') {
            $list = @(foreach ($u in (Read-JsonList $UsersFile)) { Get-DriverInfo $u })
            Send-Json $Res 200 $list; return
        }
        Assert-Method $Method 'POST'
        Send-Json $Res 201 (New-Driver (Read-JsonBody $Req)); return
    }
    if ($Path -match '^/api/admin/drivers/([a-z0-9._-]{2,32})$') {
        $who = $Matches[1]
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Update-Driver $who (Read-JsonBody $Req) $Admin (Get-SessionToken $Req)); return }
        Assert-Method $Method 'DELETE'
        Remove-Driver $who $Admin
        Send-Json $Res 200 ([ordered]@{ ok = $true }); return
    }
    if ($Path -eq '/api/admin/routes') {
        if ($Method -eq 'GET') { Send-Json $Res 200 (Get-AdminRoutes $Req); return }
        Assert-Method $Method 'POST'
        Send-Json $Res 201 (Save-Route (Read-JsonBody $Req) ''); return
    }
    if ($Path -match '^/api/admin/routes/([A-Za-z0-9-]{1,60})$') {
        $id = $Matches[1]
        if ($Method -eq 'GET') {
            # a year route; a run id (route id and date) opens its route
            $names = Get-DriverNames
            $key = Split-RunId $id
            foreach ($r in (Read-JsonList $RoutesFile)) {
                if ($r.id -eq $id -or ($key -and $r.id -eq $key.RouteId)) {
                    $r | Add-Member -NotePropertyName driverName -NotePropertyValue $names[[string]$r.username] -Force
                    Send-Json $Res 200 $r; return
                }
            }
            Stop-Request 404 'Route not found.'
        }
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Save-Route (Read-JsonBody $Req) $id); return }
        Assert-Method $Method 'DELETE'
        Remove-Route $id
        Send-Json $Res 200 ([ordered]@{ ok = $true }); return
    }
    if ($Path -match '^/api/admin/runs/([A-Za-z0-9-]{1,60})$') {
        # one day of a route: GET it, PUT { username, vehicle, note } changes that day only
        $id = $Matches[1]
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Set-DayChange $id (Read-JsonBody $Req) $Admin); return }
        Assert-Method $Method 'GET'
        $run = Get-RunById $id
        if (-not $run) { Stop-Request 404 'That route doesn''t run that day.' }
        $run | Add-Member -NotePropertyName driverName -NotePropertyValue (Get-DriverNames)[[string]$run.username] -Force
        Send-Json $Res 200 $run; return
    }
    if ($Path -eq '/api/admin/calendar') {
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Save-Calendar (Read-JsonBody $Req)); return }
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-CalendarInfo); return
    }
    if ($Path -eq '/api/admin/bid') {
        # the route bid: GET it, POST opens one, PUT changes when it closes, DELETE cancels it
        if ($Method -eq 'POST') { Send-Json $Res 201 (New-Bid (Read-JsonBody $Req) $Admin); return }
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Set-BidClose (Read-JsonBody $Req)); return }
        if ($Method -eq 'DELETE') { Remove-Bid $Admin; Send-Json $Res 200 ([ordered]@{ ok = $true }); return }
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-AdminBid); return
    }
    if ($Path -eq '/api/admin/bid/award') {
        Assert-Method $Method 'POST'
        Send-Json $Res 200 (Grant-BidAwards (Read-JsonBody $Req) $Admin); return
    }
    if ($Path -eq '/api/admin/handbook') {
        # the driver handbook: GET it with who has read it, PUT saves the whole thing
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Save-Handbook (Read-JsonBody $Req) $Admin); return }
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-AdminHandbook); return
    }
    if ($Path -eq '/api/admin/schoolbuses') {
        # the school buses board: PUT saves it all (everyone reads it at /api/schoolbuses)
        Assert-Method $Method 'PUT'
        Send-Json $Res 200 (Save-SchoolBoard (Read-JsonBody $Req) $Admin); return
    }
    if ($Path -eq '/api/admin/timeoff') {
        # time off and call-outs: GET everything, POST puts one in for a driver who phoned
        if ($Method -eq 'POST') {
            $body = Read-JsonBody $Req
            $driver = Find-User ((Get-CleanText $body.username 32).ToLowerInvariant())
            if (-not $driver -or (Get-Role $driver) -ne 'driver') { Stop-Request 400 'Pick a driver.' }
            $kind = 'timeoff'
            if ($body.kind -eq 'callout') { $kind = 'callout' }
            [void](New-TimeOff $body $driver $kind $Admin)
            Send-Json $Res 201 (Get-AdminTimeOff); return
        }
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-AdminTimeOff); return
    }
    if ($Path -eq '/api/admin/timeoff/count') {
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-TimeOffCount); return
    }
    if ($Path -eq '/api/admin/timeoff/day') {
        # ?day= who is off that day
        Assert-Method $Method 'GET'
        $list = @(Get-OffOnDay (Get-CleanText $Req.QueryString['day'] 10))
        Send-Json $Res 200 $list; return
    }
    if ($Path -eq '/api/admin/timeoff/fill') {
        Assert-Method $Method 'POST'
        Set-TimeOffFill (Read-JsonBody $Req) $Admin
        Send-Json $Res 200 (Get-AdminTimeOff); return
    }
    if ($Path -match '^/api/admin/timeoff/(TO-[0-9A-F]{6})$') {
        # PUT { status, reply } answers a request; DELETE cancels it and gives its runs back
        $id = $Matches[1]
        if ($Method -eq 'PUT') { Set-TimeOffAnswer $id (Read-JsonBody $Req) $Admin; Send-Json $Res 200 (Get-AdminTimeOff); return }
        Assert-Method $Method 'DELETE'
        $back = Stop-TimeOff $id $Admin $true
        $out = Get-AdminTimeOff
        $out.givenBack = $back
        Send-Json $Res 200 $out; return
    }
    if ($Path -eq '/api/admin/lot') {
        # the bus lot: PUT saves it all (everyone reads it at /api/lot)
        Assert-Method $Method 'PUT'
        Send-Json $Res 200 (Save-Lot (Read-JsonBody $Req) $Admin); return
    }
    if ($Path -eq '/api/admin/trips') {
        # extra trips: GET every trip, POST posts one
        if ($Method -eq 'POST') { Send-Json $Res 201 (Save-Trip (Read-JsonBody $Req) '' $Admin); return }
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-AdminTrips); return
    }
    if ($Path -eq '/api/admin/trips/buses') {
        # the fleet for a trip's day and times: which buses are free, busy or out of service
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-TripBusChoices $Req.QueryString); return
    }
    if ($Path -match '^/api/admin/trips/(TR-[0-9A-F]{6})$') {
        # one trip: GET it, PUT changes it, DELETE cancels it (it's kept, and drivers see it)
        $id = $Matches[1]
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Save-Trip (Read-JsonBody $Req) $id $Admin); return }
        if ($Method -eq 'DELETE') { Send-Json $Res 200 (Set-TripCancelled $id $Admin $true); return }
        Assert-Method $Method 'GET'
        Send-Json $Res 200 (Get-AdminTrip $id); return
    }
    if ($Path -match '^/api/admin/trips/(TR-[0-9A-F]{6})/(signups|restore)$') {
        # PUT signups { usernames } sets who drives and who's on standby, in order;
        # POST restore puts a cancelled trip back
        $id = $Matches[1]
        if ($Matches[2] -eq 'signups') {
            Assert-Method $Method 'PUT'
            Send-Json $Res 200 (Set-TripSignups $id (Read-JsonBody $Req) $Admin); return
        }
        Assert-Method $Method 'POST'
        Send-Json $Res 200 (Set-TripCancelled $id $Admin $false); return
    }
    if ($Path -eq '/api/admin/students') {
        if ($Method -eq 'GET') { Send-Json $Res 200 (Read-JsonList $StudentsFile); return }
        Assert-Method $Method 'POST'
        Send-Json $Res 201 (Save-Student (Read-JsonBody $Req) ''); return
    }
    if ($Path -match '^/api/admin/students/(ST-\d{1,9})$') {
        $id = $Matches[1]
        if ($Method -eq 'PUT') { Send-Json $Res 200 (Save-Student (Read-JsonBody $Req) $id); return }
        Assert-Method $Method 'DELETE'
        Remove-Student $id
        Send-Json $Res 200 ([ordered]@{ ok = $true }); return
    }
    if ($Path -match '^/api/admin/(pre|post)trips$') {
        Assert-Method $Method 'GET'
        $all = Read-JsonList $InspectionKinds[$Matches[1]].File
        $list = @(foreach ($p in @($all | Sort-Object submittedAt -Descending)) {
            $sum = Get-InspectionSummary $p
            $sum | Add-Member -NotePropertyName username -NotePropertyValue $p.username
            $sum | Add-Member -NotePropertyName driverName -NotePropertyValue $p.driverName
            $sum
        })
        Send-Json $Res 200 $list; return
    }
    if ($Path -match '^/api/admin/(pre|post)trips/([A-Za-z0-9-]{1,40})$') {
        Assert-Method $Method 'GET'
        $id = $Matches[2]
        foreach ($p in (Read-JsonList $InspectionKinds[$Matches[1]].File)) { if ($p.id -eq $id) { Send-Json $Res 200 $p; return } }
        Stop-Request 404 'Inspection not found.'
    }
    Stop-Request 404 'Not found.'
}

# ---------------------------------------------------------------- rider roster

# A route line is a route's name without its run: "Route 14 AM" and "Route 14 PM" are both
# "Route 14". Students belong to a line, so the same roster covers every day and both runs.
function Get-RouteLine($Route) {
    return ([string]$Route.name -replace '\s+(AM|PM)$', '').Trim()
}

function ConvertTo-StudentRecord($Body, [string]$Id) {
    $name = Get-CleanText $Body.name 60
    if (-not $name) { Stop-Request 400 'Enter the student''s name.' }
    $grade = (Get-CleanText $Body.grade 2).ToUpperInvariant()
    if ($grade -and $grade -notin $Grades) { Stop-Request 400 'Grade must be PK, K or 1 to 12.' }
    return [pscustomobject][ordered]@{
        id         = $Id
        name       = $name
        grade      = $grade
        school     = Get-CleanText $Body.school 80
        line       = Get-CleanText $Body.line 60
        stop       = Get-CleanText $Body.stop 80
        guardian   = Get-CleanText $Body.guardian 60
        phone      = Get-CleanText $Body.phone 30
        notes      = Get-CleanText $Body.notes 300
        needsAdult = ($Body.needsAdult -eq $true)
        wheelchair = ($Body.wheelchair -eq $true)
    }
}

function Save-Student($Body, [string]$Id) {
    $all = Read-JsonList $StudentsFile
    $index = -1
    if ($Id) {
        for ($i = 0; $i -lt $all.Count; $i++) { if ($all[$i].id -eq $Id) { $index = $i } }
        if ($index -lt 0) { Stop-Request 404 'Student not found.' }
    } else {
        $max = 1000
        foreach ($s in $all) { if ($s.id -match '^ST-(\d+)$' -and [int]$Matches[1] -gt $max) { $max = [int]$Matches[1] } }
        $Id = 'ST-{0}' -f ($max + 1)
    }
    $record = ConvertTo-StudentRecord $Body $Id
    if ($index -ge 0) { $all[$index] = $record } else { [void]$all.Add($record) }
    Write-JsonFile $StudentsFile $all
    return $record
}

function Remove-Student([string]$Id) {
    $all = Read-JsonList $StudentsFile
    $keep = @($all | Where-Object { $_.id -ne $Id })
    if ($keep.Count -eq $all.Count) { Stop-Request 404 'Student not found.' }
    Write-JsonFile $StudentsFile $keep
}

function Get-LineStudents([string]$Line) {
    return ,@((Read-JsonList $StudentsFile) | Where-Object { $_.line -eq $Line } | Sort-Object name)
}

# GET /api/roster/run/{id}: the roster for one of the driver's runs, with today's marks.
# POST: { studentId, status: rode | absent | '' } marks one student on today's run.
function Invoke-RunRoster($Req, $Res, $User, [string]$Method, [string]$RouteId) {
    $route = Get-MyRun $User $RouteId
    if (-not $route) { Stop-Request 404 'Route not found.' }
    $students = Get-LineStudents (Get-RouteLine $route)

    if ($Method -eq 'POST') {
        if ($route.date -ne (Get-Date).ToString('yyyy-MM-dd')) { Stop-Request 400 'Riders can only be marked on today''s runs.' }
        $body = Read-JsonBody $Req
        $studentId = Get-CleanText $body.studentId 20
        if (-not ($students | Where-Object { $_.id -eq $studentId })) { Stop-Request 400 'That student isn''t on this route.' }
        $status = (Get-CleanText $body.status 10).ToLowerInvariant()
        if ($status -and $status -notin 'rode', 'absent') { Stop-Request 400 'Mark a rider as rode or absent.' }
        $all = Read-JsonList $RiderMarksFile
        $keep = New-Object System.Collections.ArrayList
        foreach ($m in $all) { if (-not ($m.routeId -eq $RouteId -and $m.studentId -eq $studentId)) { [void]$keep.Add($m) } }
        if ($status) { [void]$keep.Add([ordered]@{ routeId = $RouteId; studentId = $studentId; status = $status; at = Get-Stamp; by = $User.name }) }
        Write-JsonFile $RiderMarksFile $keep
    } else {
        Assert-Method $Method 'GET'
    }
    $marks = @((Read-JsonList $RiderMarksFile) | Where-Object { $_.routeId -eq $RouteId })
    Send-Json $Res 200 ([ordered]@{ line = Get-RouteLine $route; students = $students; marks = $marks })
}

# ---------------------------------------------------------------- shop: work orders and buses

# "14" -> "Bus 14", so a bus is the same bus however the driver typed it.
function ConvertTo-BusName([string]$Name) {
    $n = ([string]$Name).Trim()
    if ($n -match '^\d+$') { return "Bus $n" }
    return $n
}

function Set-Prop($Obj, [string]$Name, $Value) {
    $Obj | Add-Member -NotePropertyName $Name -NotePropertyValue $Value -Force
}

function Add-WorkOrderLog($Order, [string]$By, [string]$Change, [string]$Note, [string]$Ref = '') {
    $log = New-Object System.Collections.ArrayList
    foreach ($e in (ConvertTo-List $Order.log)) { if ($null -ne $e) { [void]$log.Add($e) } }
    $entry = [ordered]@{ at = Get-Stamp; by = $By; change = $Change; note = $Note }
    if ($Ref) { $entry.ref = $Ref }   # the inspection that reported it again
    [void]$log.Add($entry)
    Set-Prop $Order 'log' @($log)
    Set-Prop $Order 'updatedAt' (Get-Stamp)
}

function Get-NextWorkOrderId($All) {
    $max = 1000
    foreach ($w in $All) { if ($w.id -match '^WO-(\d+)$' -and [int]$Matches[1] -gt $max) { $max = [int]$Matches[1] } }
    return 'WO-{0}' -f ($max + 1)
}

function New-WorkOrderRecord($All, [string]$Bus, [string]$Title, [string]$ItemId, [string]$Description, [string]$Priority, $Source, [string]$By, [string]$FirstNote) {
    $stamp = Get-Stamp
    return [pscustomobject][ordered]@{
        id          = Get-NextWorkOrderId $All
        bus         = $Bus
        title       = $Title
        itemId      = $ItemId
        description = $Description
        priority    = $Priority
        status      = 'open'
        source      = $Source
        assignedTo  = ''
        createdAt   = $stamp
        updatedAt   = $stamp
        closedAt    = ''
        closedBy    = ''
        log         = @([ordered]@{ at = $stamp; by = $By; change = 'Opened'; note = $FirstNote })
    }
}

function Set-BusStatus([string]$Bus, [bool]$InService, [string]$Reason, [string]$By) {
    $all = Read-JsonList $FleetFile
    $rec = $null
    foreach ($f in $all) { if ($f.bus -eq $Bus) { $rec = $f } }
    if ($null -eq $rec) { $rec = [pscustomobject][ordered]@{ bus = $Bus }; [void]$all.Add($rec) }
    Set-Prop $rec 'inService' $InService
    Set-Prop $rec 'reason' $Reason
    Set-Prop $rec 'since' (Get-Stamp)
    Set-Prop $rec 'by' $By
    Write-JsonFile $FleetFile $all
    return $rec
}

# Each defect on an inspection becomes a work order, unless that bus already has an open one
# for the same item; then the new report is added to it. "Not safe" also takes the bus out of service.
function Add-InspectionWorkOrders($Record, [string]$Kind, $User) {
    $defects = @($Record.items | Where-Object { $_.status -eq 'defect' })
    $safe = [bool]$Record.safeToOperate
    if ($defects.Count -eq 0 -and $safe) { return }
    $kindName = 'pre-trip'
    if ($Kind -eq 'post') { $kindName = 'post-trip' }
    $priority = 'normal'
    if (-not $safe) { $priority = 'urgent' }
    $source = [ordered]@{ kind = $Kind; id = $Record.id; by = $User.name; at = $Record.submittedAt }
    $all = Read-JsonList $WorkOrdersFile

    foreach ($d in $defects) {
        $open = $null
        foreach ($w in $all) { if ($w.bus -eq $Record.vehicle -and $w.itemId -eq $d.id -and $w.status -ne 'done') { $open = $w } }
        if ($open) {
            Add-WorkOrderLog $open $User.name "Reported again on a $kindName" $d.note $Record.id
            if (-not $safe) { Set-Prop $open 'priority' 'urgent' }
            continue
        }
        [void]$all.Add((New-WorkOrderRecord $all $Record.vehicle "$($d.section): $($d.label)" $d.id $d.note $priority $source $User.name "Reported on a $kindName"))
    }
    if (-not $safe -and $defects.Count -eq 0) {
        [void]$all.Add((New-WorkOrderRecord $all $Record.vehicle 'Driver marked the bus out of service' '' ([string]$Record.remarks) 'urgent' $source $User.name "Reported on a $kindName"))
    }
    Write-JsonFile $WorkOrdersFile $all

    if (-not $safe) {
        # the driver's own words say what's wrong better than the checklist labels
        $why = "Out of service after $($User.name)'s $kindName"
        $problems = @($defects | ForEach-Object { if ($_.note) { ([string]$_.note).TrimEnd('.') } else { $_.label } }) -join '; '
        if ($problems) { $why = "${why}: $problems" }
        [void](Set-BusStatus $Record.vehicle $false $why $User.name)
    }
}

function New-ManualWorkOrder($Body, $User) {
    $bus = ConvertTo-BusName (Get-CleanText $Body.bus 20)
    if (-not $bus) { Stop-Request 400 'Enter the bus number.' }
    $title = Get-CleanText $Body.title 100
    if (-not $title) { Stop-Request 400 'Say what needs doing.' }
    $priority = (Get-CleanText $Body.priority 10).ToLowerInvariant()
    if ($priority -notin 'normal', 'urgent') { $priority = 'normal' }
    $all = Read-JsonList $WorkOrdersFile
    $wo = New-WorkOrderRecord $all $bus $title '' (Get-CleanText $Body.description 1000) $priority ([ordered]@{ kind = 'manual'; by = $User.name; at = Get-Stamp }) $User.name 'Added by the shop'
    [void]$all.Add($wo)
    Write-JsonFile $WorkOrdersFile $all
    if ($Body.outOfService -eq $true) { [void](Set-BusStatus $bus $false $title $User.name) }
    return $wo
}

function Update-WorkOrder([string]$Id, $Body, $User) {
    $all = Read-JsonList $WorkOrdersFile
    $wo = $null
    foreach ($w in $all) { if ($w.id -eq $Id) { $wo = $w } }
    if ($null -eq $wo) { Stop-Request 404 'Work order not found.' }

    $changes = New-Object System.Collections.ArrayList
    $status = (Get-CleanText $Body.status 10).ToLowerInvariant()
    if ($status) {
        if (-not $WorkStatuses.Contains($status)) { Stop-Request 400 'Unknown status.' }
        if ($status -ne $wo.status) {
            Set-Prop $wo 'status' $status
            [void]$changes.Add("Status: $($WorkStatuses[$status])")
            if ($status -eq 'done') {
                Set-Prop $wo 'closedAt' (Get-Stamp); Set-Prop $wo 'closedBy' $User.name
            } else {
                Set-Prop $wo 'closedAt' ''; Set-Prop $wo 'closedBy' ''
            }
            if ($status -in 'working', 'parts' -and -not $wo.assignedTo) {
                Set-Prop $wo 'assignedTo' $User.name
                [void]$changes.Add("Assigned to $($User.name)")
            }
        }
    }
    $priority = (Get-CleanText $Body.priority 10).ToLowerInvariant()
    if ($priority) {
        if ($priority -notin 'normal', 'urgent') { Stop-Request 400 'Priority must be normal or urgent.' }
        if ($priority -ne $wo.priority) { Set-Prop $wo 'priority' $priority; [void]$changes.Add("Priority: $priority") }
    }
    if ($Body.assign -eq 'me' -and $wo.assignedTo -ne $User.name) {
        Set-Prop $wo 'assignedTo' $User.name
        [void]$changes.Add("Assigned to $($User.name)")
    }
    $note = Get-CleanText $Body.note 1000
    if ($changes.Count -eq 0 -and -not $note) { Stop-Request 400 'Nothing to change.' }
    Add-WorkOrderLog $wo $User.name (@($changes) -join '. ') $note
    Write-JsonFile $WorkOrdersFile $all
    return $wo
}

# Every bus the portal knows about (from routes, inspections, work orders and the fleet list),
# with its service status, open work orders, and latest inspection.
function Get-Fleet {
    $map = [ordered]@{}
    $touch = {
        param([string]$Name)
        if (-not $Name) { return $null }
        $key = $Name.ToLowerInvariant()
        if (-not $map.Contains($key)) {
            $map[$key] = [pscustomobject][ordered]@{
                bus = $Name; make = ''; model = ''; year = $null; use = ''
                seats = $null; plate = ''; vin = ''
                inService = $true; reason = ''; since = ''; by = ''
                openOrders = 0; urgentOrders = 0; workingOrders = 0; odometer = $null; lastInspection = $null
            }
        }
        return $map[$key]
    }
    $today = (Get-Date).ToString('yyyy-MM-dd')
    $booked = @{} # buses on a year route, or on a day's run from today on
    foreach ($r in (Read-JsonList $RoutesFile)) {
        [void](& $touch ([string]$r.vehicle))
        if ($r.vehicle) { $booked[([string]$r.vehicle).ToLowerInvariant()] = $true }
    }
    foreach ($c in (Read-JsonList $DayChangesFile)) {
        if ($c.vehicle -and [string]$c.date -ge $today) {
            [void](& $touch ([string]$c.vehicle))
            $booked[([string]$c.vehicle).ToLowerInvariant()] = $true
        }
    }
    $removed = New-Object System.Collections.ArrayList
    foreach ($f in (Read-JsonList $FleetFile)) {
        $b = & $touch ([string]$f.bus)
        if ($b -and $f.removed -eq $true) { [void]$removed.Add(([string]$f.bus).ToLowerInvariant()) }
        if ($b) {
            $b.inService = [bool]$f.inService; $b.reason = [string]$f.reason; $b.by = [string]$f.by
            # ConvertFrom-Json reads an ISO stamp as a [datetime], and [string] on one of those gives
            # "11/10/2026 08:00:00", which the pages can't read. Send it back the way it was stored.
            $b.since = if ($f.since -is [datetime]) { Get-Stamp $f.since } else { [string]$f.since }
            $b.make = [string]$f.make; $b.model = [string]$f.model; $b.year = $f.year; $b.use = [string]$f.use
            $b.seats = $f.seats; $b.plate = [string]$f.plate; $b.vin = [string]$f.vin
        }
    }
    foreach ($w in (Read-JsonList $WorkOrdersFile)) {
        $b = & $touch ([string]$w.bus)
        if ($b -and $w.status -ne 'done') {
            $b.openOrders++
            if ($w.priority -eq 'urgent') { $b.urgentOrders++ }
            if ($w.status -in 'working', 'parts') { $b.workingOrders++ }   # the shop has started on it
        }
    }
    foreach ($kind in 'pre', 'post') {
        foreach ($p in (Read-JsonList $InspectionKinds[$kind].File)) {
            $b = & $touch ([string]$p.vehicle)
            if ($b -and (-not $b.lastInspection -or [string]$p.submittedAt -gt [string]$b.lastInspection.submittedAt)) {
                $b.odometer = $p.odometer
                $b.lastInspection = [ordered]@{
                    kind = $kind; id = $p.id; submittedAt = $p.submittedAt; date = $p.date
                    driverName = $p.driverName; safeToOperate = $p.safeToOperate; defectCount = $p.defectCount
                }
            }
        }
    }
    # A deleted bus stays out of the list (its old inspections and work orders still name it),
    # unless a run from today on has been put on it again.
    foreach ($key in $removed) { if (-not $booked.ContainsKey($key)) { $map.Remove($key) } }
    # Bus 7 before Bus 14 (by number, then name)
    $byNumber = {
        $digits = $_.bus -replace '\D', ''
        if ($digits) { [long]$digits.Substring(0, [math]::Min(12, $digits.Length)) } else { [long]::MaxValue }
    }
    return ,@($map.Values | Sort-Object $byNumber, bus)
}

# Details of a bus. { bus, make, model, year, use, seats, plate, vin, isNew } - isNew refuses a bus
# number that already exists. seats is how many passengers it takes. use is 'spare' or 'runs' (a bus that drives routes); empty means not set.
# Only the fields sent are changed. A bus's number can't be changed: routes and inspections use it.
function Save-BusDetails($Body) {
    $bus = ConvertTo-BusName (Get-CleanText $Body.bus 20)
    if (-not $bus) { Stop-Request 400 'Enter the bus number.' }
    $sent = @($Body.PSObject.Properties.Name)
    $year = $null
    $yearText = Get-CleanText $Body.year 6
    if ($yearText) {
        $y = 0
        $latest = (Get-Date).Year + 2
        if (-not [int]::TryParse($yearText, [ref]$y) -or $y -lt 1950 -or $y -gt $latest) { Stop-Request 400 "Year must be between 1950 and $latest." }
        $year = $y
    }
    $use = (Get-CleanText $Body.use 10).ToLowerInvariant()
    if ($use -and $use -notin 'spare', 'runs') { Stop-Request 400 'A bus is either a spare or on runs.' }
    $seats = $null
    if ((Get-CleanText $Body.seats 6) -ne '') {
        $n = ConvertTo-Number $Body.seats
        if ($null -eq $n -or $n -ne [math]::Floor($n) -or $n -lt 1 -or $n -gt 120) { Stop-Request 400 'Passengers is a number from 1 to 120.' }
        $seats = [int]$n
    }
    $vin = ((Get-CleanText $Body.vin 40) -replace '[\s-]', '').ToUpperInvariant()
    if ($vin -and $vin -notmatch '^[A-Z0-9]{5,17}$') { Stop-Request 400 'A VIN is letters and numbers only, up to 17 of them.' }
    if ($Body.isNew -eq $true) {
        foreach ($b in (Get-Fleet)) { if ($b.bus -eq $bus) { Stop-Request 409 "$bus is already in the fleet." } }
    }
    $all = Read-JsonList $FleetFile
    $rec = $null
    foreach ($f in $all) { if ($f.bus -eq $bus) { $rec = $f } }
    if ($null -eq $rec) {
        $rec = [pscustomobject][ordered]@{ bus = $bus; inService = $true; reason = ''; since = (Get-Stamp); by = '' }
        [void]$all.Add($rec)
    }
    if ($sent -contains 'make') { Set-Prop $rec 'make' (Get-CleanText $Body.make 40) }
    if ($sent -contains 'model') { Set-Prop $rec 'model' (Get-CleanText $Body.model 40) }
    if ($sent -contains 'year') { Set-Prop $rec 'year' $year }
    if ($sent -contains 'use') { Set-Prop $rec 'use' $use }
    if ($sent -contains 'seats') { Set-Prop $rec 'seats' $seats }
    if ($sent -contains 'plate') { Set-Prop $rec 'plate' (Get-CleanText $Body.plate 15) }
    if ($sent -contains 'vin') { Set-Prop $rec 'vin' $vin }
    if ($Body.isNew -eq $true -and $rec.removed -eq $true) {
        # adding back a bus that was deleted: it starts fresh, in service
        Set-Prop $rec 'removed' $false; Set-Prop $rec 'removedAt' ''; Set-Prop $rec 'removedBy' ''
        Set-Prop $rec 'inService' $true; Set-Prop $rec 'reason' ''; Set-Prop $rec 'since' (Get-Stamp); Set-Prop $rec 'by' ''
    }
    Write-JsonFile $FleetFile $all
    return $rec
}

# Deletes a bus from the fleet. Its past runs, inspections and work orders keep its number,
# so the fleet record stays, marked removed, and the bus drops out of every bus list.
# A bus that is still the usual bus on a route, or is booked for a day or a trip from today on,
# can't be deleted: move those to another bus first.
function Remove-Bus($Body, $User) {
    $bus = ConvertTo-BusName (Get-CleanText $Body.bus 20)
    if (-not $bus) { Stop-Request 400 'Say which bus to delete.' }
    $known = $null
    foreach ($b in (Get-Fleet)) { if ($b.bus -eq $bus) { $known = $b } }
    if ($null -eq $known) { Stop-Request 404 "$bus isn't in the fleet." }
    $today = (Get-Date).ToString('yyyy-MM-dd')
    $show = {
        param($Items, [string]$One, [string]$Many)
        $first = @($Items | Select-Object -First 3) -join ', '
        if ($Items.Count -gt 3) { $first += " and $($Items.Count - 3) more" }
        if ($Items.Count -gt 1) { return "$Many ($first)" }
        return "$One ($first)"
    }
    $plans = @((Read-JsonList $RoutesFile) | Where-Object { $_.vehicle -eq $bus } | Sort-Object name | ForEach-Object { [string]$_.name })
    if ($plans.Count -gt 0) {
        $what = & $show $plans 'a route' "$($plans.Count) routes"
        $them = 'them'
        if ($plans.Count -eq 1) { $them = 'it' }
        Stop-Request 409 "$bus is the usual bus on $what. Edit the route to give $them another bus first."
    }
    $names = @{}
    foreach ($r in (Read-JsonList $RoutesFile)) { $names[[string]$r.id] = [string]$r.name }
    $days = @((Read-JsonList $DayChangesFile) | Where-Object { $_.vehicle -eq $bus -and [string]$_.date -ge $today } | Sort-Object date | ForEach-Object {
        $when = [string]$_.date
        $d = ConvertTo-Day $when
        if ($d) { $when = $d.ToString('ddd MMM d', [Globalization.CultureInfo]::InvariantCulture) }
        "$($names[[string]$_.routeId]) on $when"
    })
    if ($days.Count -gt 0) {
        $what = & $show $days 'a run' "$($days.Count) runs"
        $them = 'them'
        if ($days.Count -eq 1) { $them = 'it' }
        Stop-Request 409 "$bus still has $what from today on. Move $them to another bus first."
    }
    $trips = @((Read-JsonList $TripsFile) | Where-Object { $_.status -ne 'cancelled' -and [string]$_.date -ge $today -and (Get-Strings $_.buses) -contains $bus } |
        Sort-Object date | ForEach-Object { [string]$_.title })
    if ($trips.Count -gt 0) {
        $what = & $show $trips 'a trip' "$($trips.Count) trips"
        Stop-Request 409 "$bus is on $what. Take it off first."
    }
    $all = Read-JsonList $FleetFile
    $rec = $null
    foreach ($f in $all) { if ($f.bus -eq $bus) { $rec = $f } }
    if ($null -eq $rec) {
        $rec = [pscustomobject][ordered]@{ bus = $bus; inService = $true; reason = ''; since = (Get-Stamp); by = '' }
        [void]$all.Add($rec)
    }
    Set-Prop $rec 'removed' $true
    Set-Prop $rec 'removedAt' (Get-Stamp)
    Set-Prop $rec 'removedBy' $User.name
    Write-JsonFile $FleetFile $all
    Clear-LotBus $bus $User
    return [ordered]@{ bus = $bus; removed = $true; openOrders = $known.openOrders }
}

function Invoke-ShopApi($Req, $Res, $User, [string]$Method, [string]$Path) {
    if ($Path -eq '/api/shop/workorders') {
        if ($Method -eq 'GET') {
            $list = @((Read-JsonList $WorkOrdersFile) | Sort-Object updatedAt -Descending)
            Send-Json $Res 200 $list; return
        }
        Assert-Method $Method 'POST'
        Send-Json $Res 201 (New-ManualWorkOrder (Read-JsonBody $Req) $User); return
    }
    if ($Path -match '^/api/shop/workorders/(WO-\d{1,9})$') {
        $id = $Matches[1]
        if ($Method -eq 'GET') {
            foreach ($w in (Read-JsonList $WorkOrdersFile)) { if ($w.id -eq $id) { Send-Json $Res 200 $w; return } }
            Stop-Request 404 'Work order not found.'
        }
        Assert-Method $Method 'PUT'
        Send-Json $Res 200 (Update-WorkOrder $id (Read-JsonBody $Req) $User); return
    }
    if ($Path -eq '/api/shop/buses') {
        # POST adds a bus or changes its details; DELETE { bus } deletes it from the fleet
        if ($Method -eq 'DELETE') { Send-Json $Res 200 (Remove-Bus (Read-JsonBody $Req) $User); return }
        Assert-Method $Method 'POST'
        Send-Json $Res 200 (Save-BusDetails (Read-JsonBody $Req)); return
    }
    if ($Path -eq '/api/shop/fleet') {
        if ($Method -eq 'GET') { Send-Json $Res 200 (Get-Fleet); return }
        Assert-Method $Method 'POST'
        $body = Read-JsonBody $Req
        $bus = ConvertTo-BusName (Get-CleanText $body.bus 20)
        if (-not $bus) { Stop-Request 400 'Enter the bus number.' }
        if ($body.inService -isnot [bool]) { Stop-Request 400 'Say whether the bus is in service.' }
        $reason = Get-CleanText $body.reason 300
        if (-not $body.inService -and -not $reason) { Stop-Request 400 'Say why the bus is out of service.' }
        Send-Json $Res 200 (Set-BusStatus $bus $body.inService $reason $User.name); return
    }
    if ($Path -match '^/api/shop/(pre|post)trips/([A-Za-z0-9-]{1,40})$') {
        Assert-Method $Method 'GET'
        $id = $Matches[2]
        foreach ($p in (Read-JsonList $InspectionKinds[$Matches[1]].File)) { if ($p.id -eq $id) { Send-Json $Res 200 $p; return } }
        Stop-Request 404 'Inspection not found.'
    }
    Stop-Request 404 'Not found.'
}

# ---------------------------------------------------------------- dispatch

function Assert-Method([string]$Actual, [string]$Expected) {
    if ($Actual -ne $Expected) { Stop-Request 405 'Method not allowed.' }
}

function Invoke-Api($Req, $Res) {
    $method = $Req.HttpMethod
    $path = $Req.Url.AbsolutePath.TrimEnd('/')
    $Res.AddHeader('Cache-Control', 'no-store')

    if ($path -eq '/api/login')  { Assert-Method $method 'POST'; Invoke-Login $Req $Res; return }
    if ($path -eq '/api/logout') { Assert-Method $method 'POST'; Invoke-Logout $Req $Res; return }
    if ($path -eq '/api/branding') {
        # the portal's name and logo: the sign-in page needs them before anyone has signed in
        Assert-Method $method 'GET'
        $brand = Get-Branding
        Send-Json $Res 200 ([ordered]@{ name = $brand.name; logo = $brand.logo }); return
    }

    $user = Get-SessionUser $Req
    if ($null -eq $user) { Stop-Request 401 'Your session has ended. Please sign in again.' }

    if ($path.StartsWith('/api/admin/')) {
        if ((Get-Role $user) -ne 'admin') { Stop-Request 403 'Only admins can do that.' }
        Invoke-AdminApi $Req $Res $user $method $path
        return
    }
    if ($path.StartsWith('/api/shop/')) {
        if ((Get-Role $user) -notin 'shop', 'admin') { Stop-Request 403 'Only the shop and admins can do that.' }
        Invoke-ShopApi $Req $Res $user $method $path
        return
    }
    if ($path -eq '/api/roster') {
        # every student on the driver's route lines, with guardian contacts
        Assert-Method $method 'GET'
        # their own routes, and any they cover on a day from a week back to two weeks ahead
        $found = New-Object System.Collections.ArrayList
        foreach ($r in (Read-JsonList $RoutesFile)) { if ($r.username -eq $user.username) { [void]$found.Add((Get-RouteLine $r)) } }
        foreach ($r in (Get-MyRuns $user)) { [void]$found.Add((Get-RouteLine $r)) }
        $lines = @($found | Select-Object -Unique)
        $students = @((Read-JsonList $StudentsFile) | Where-Object { $lines -contains $_.line } | Sort-Object line, name)
        Send-Json $Res 200 ([ordered]@{ lines = $lines; students = $students }); return
    }
    if ($path -match '^/api/roster/run/([A-Za-z0-9-]{1,60})$') {
        Invoke-RunRoster $Req $Res $user $method $Matches[1]; return
    }
    if ($path -eq '/api/fleet') {
        # which buses are out of service, for everyone (drivers see a warning about their bus)
        Assert-Method $method 'GET'
        $list = @(foreach ($b in (Get-Fleet)) {
            [ordered]@{ bus = $b.bus; make = $b.make; model = $b.model; year = $b.year; inService = $b.inService; reason = $b.reason; since = $b.since }
        })
        Send-Json $Res 200 $list; return
    }

    if ($path -eq '/api/me') {
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-PublicUser $user); return
    }
    if ($path -eq '/api/checklist') {
        # ?kind=post for the post-trip checklist
        Assert-Method $method 'GET'
        $kind = 'pre'
        if ($Req.QueryString['kind'] -eq 'post') { $kind = 'post' }
        Send-Json $Res 200 (Read-JsonList $InspectionKinds[$kind].Checklist); return
    }
    if ($path -eq '/api/calendar') {
        # the school calendar, so everyone can see when there's no school
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-Calendar); return
    }
    if ($path -eq '/api/bid') {
        # the route bid for drivers: GET it, PUT { lines } saves their list, best first
        if ($method -eq 'PUT') { Send-Json $Res 200 (Save-BidPicks $user (Read-JsonBody $Req)); return }
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-DriverBid $user); return
    }
    if ($path -eq '/api/handbook') {
        # the driver handbook, for everyone, with when this person last marked it read
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-HandbookFor $user); return
    }
    if ($path -eq '/api/handbook/read') {
        # "I have read it": keeps the time and which version it was
        Assert-Method $method 'POST'
        Send-Json $Res 200 (Set-HandbookRead $user); return
    }
    if ($path -eq '/api/schoolbuses') {
        # which buses go to which school, for everyone
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-SchoolBoard); return
    }
    if ($path -in '/api/timeoff', '/api/callout') {
        # a driver's own time off: GET it, POST asks for days off (or calls out, at /api/callout)
        if ((Get-Role $user) -ne 'driver') { Stop-Request 403 'Only drivers ask for time off here.' }
        if ($method -eq 'POST') {
            $kind = 'timeoff'
            if ($path -eq '/api/callout') { $kind = 'callout' }
            [void](New-TimeOff (Read-JsonBody $Req) $user $kind $null)
            Send-Json $Res 201 (Get-DriverTimeOff $user); return
        }
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-DriverTimeOff $user); return
    }
    if ($path -match '^/api/timeoff/(TO-[0-9A-F]{6})$') {
        # DELETE takes back a request or a call-out
        $id = $Matches[1]
        if ((Get-Role $user) -ne 'driver') { Stop-Request 403 'Only drivers ask for time off here.' }
        Assert-Method $method 'DELETE'
        [void](Stop-TimeOff $id $user $false)
        Send-Json $Res 200 (Get-DriverTimeOff $user); return
    }
    if ($path -eq '/api/lot') {
        # which bus parks in which spot, for everyone
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-Lot); return
    }
    if ($path -eq '/api/trips') {
        # extra trips for drivers: open for sign-up, theirs, and the ones they drove lately
        Assert-Method $method 'GET'
        Send-Json $Res 200 (Get-DriverTrips $user); return
    }
    if ($path -match '^/api/trips/(TR-[0-9A-F]{6})/signup$') {
        # POST signs the driver up (or puts them on standby), DELETE drops them out
        $id = $Matches[1]
        if ($method -eq 'DELETE') { Send-Json $Res 200 (Set-TripSignup $id $user $false); return }
        Assert-Method $method 'POST'
        Send-Json $Res 200 (Set-TripSignup $id $user $true); return
    }
    if ($path -eq '/api/routes') {
        Assert-Method $method 'GET'
        $list = @(foreach ($r in (Get-MyRuns $user)) { Get-RouteSummary $r })
        Send-Json $Res 200 $list; return
    }
    if ($path -match '^/api/routes/([A-Za-z0-9-]{1,60})$') {
        Assert-Method $method 'GET'
        $route = Get-MyRun $user $Matches[1]
        if ($null -eq $route) { Stop-Request 404 'Route not found.' }
        Send-Json $Res 200 $route; return
    }
    if ($path -match '^/api/(pre|post)trips$') {
        $kind = $Matches[1]
        if ($method -eq 'GET') {
            $list = @(foreach ($p in (Get-MyInspections $user $kind)) { Get-InspectionSummary $p })
            Send-Json $Res 200 $list; return
        }
        Assert-Method $method 'POST'
        Send-Json $Res 201 (New-Inspection $Req $user $kind); return
    }
    if ($path -match '^/api/(pre|post)trips/([A-Za-z0-9-]{1,40})$') {
        Assert-Method $method 'GET'
        $kind = $Matches[1]
        $id = $Matches[2]
        $found = $null
        foreach ($p in (Get-MyInspections $user $kind)) { if ($p.id -eq $id) { $found = $p } }
        if ($null -eq $found) { Stop-Request 404 'Inspection not found.' }
        Send-Json $Res 200 $found; return
    }
    Stop-Request 404 'Not found.'
}

function Send-Static($Req, $Res) {
    if ($Req.HttpMethod -ne 'GET') { Stop-Request 405 'Method not allowed.' }
    $rel = [Uri]::UnescapeDataString($Req.Url.AbsolutePath).TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    $full = $null
    try { $full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($PublicDir, $rel)) } catch { $full = $null }
    $inside = $full -and $full.StartsWith($PublicDir + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)
    if (-not $inside -or -not [System.IO.File]::Exists($full)) {
        Send-Bytes $Res 404 'text/plain; charset=utf-8' ($Utf8NoBom.GetBytes('Not found'))
        return
    }
    $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
    if ($ext -eq '.gz') {
        # stored already gzipped; the browser unzips it
        $Res.AddHeader('Content-Encoding', 'gzip')
        $ext = [System.IO.Path]::GetExtension([System.IO.Path]::GetFileNameWithoutExtension($full)).ToLowerInvariant()
    }
    $type = $MimeTypes[$ext]
    if (-not $type) { $type = 'application/octet-stream' }
    if ($ext -eq '.html') { $Res.AddHeader('Content-Security-Policy', $Csp) }
    if ($rel.StartsWith('map/t/')) {
        $Res.AddHeader('Cache-Control', 'public, max-age=86400')   # map tiles never change
    } else {
        $Res.AddHeader('Cache-Control', 'no-cache')
    }
    Send-Bytes $Res 200 $type ([System.IO.File]::ReadAllBytes($full))
}

function Invoke-Request($Ctx) {
    $req = $Ctx.Request
    $res = $Ctx.Response
    $path = $req.Url.AbsolutePath
    try {
        $res.AddHeader('X-Content-Type-Options', 'nosniff')
        $res.AddHeader('Referrer-Policy', 'no-referrer')
        if ($path.StartsWith('/api/')) { Invoke-Api $req $res } else { Send-Static $req $res }
    } catch {
        $ex = $_.Exception
        if ($ex -is [ApiError]) {
            try { Send-Error $res $ex.Status $ex.Message } catch { }
        } else {
            Write-Host ("  ! {0} {1}: {2}" -f $req.HttpMethod, $path, $ex.Message) -ForegroundColor Red
            try { Send-Error $res 500 'Something went wrong on the server. Try again.' } catch { }
        }
    } finally {
        $status = $res.StatusCode
        try { $res.Close() } catch { }
    }
    if ($path.StartsWith('/api/')) {
        Write-Host ("{0}  {1,-5} {2}  {3}" -f (Get-Date -Format 'HH:mm:ss'), $req.HttpMethod, $path, $status)
    }
}

# ---------------------------------------------------------------- start

if ($LogFile) {
    $LogPath = [IO.Path]::GetFullPath($LogFile)
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LogPath) | Out-Null
    # Everything the server prints also goes to the log file, each line with the date and time.
    function Write-Host {
        param([Parameter(Position = 0)]$Object = '', [ConsoleColor]$ForegroundColor)
        $text = [string]$Object
        $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
        $lines = ($text -split "`r?`n" | ForEach-Object { "$stamp  $_" }) -join [Environment]::NewLine
        try { [IO.File]::AppendAllText($LogPath, $lines + [Environment]::NewLine, $Utf8NoBom) } catch { }
        if ($PSBoundParameters.ContainsKey('ForegroundColor')) {
            Microsoft.PowerShell.Utility\Write-Host $text -ForegroundColor $ForegroundColor
        } else {
            Microsoft.PowerShell.Utility\Write-Host $text
        }
    }
    Write-Host '--- Driver Portal starting'
}
foreach ($f in $ChecklistFile, $PostChecklistFile) { if (-not (Test-Path -LiteralPath $f)) { throw "Missing $f" } }
if (-not (Test-Path -LiteralPath $UsersFile)) {
    Write-Host 'First run: creating demo data...'
    & (Join-Path $PSScriptRoot 'seed.ps1')
}
$DummyUser = New-PasswordRecord 'timing-placeholder'
if (@((Read-JsonList $RoutesFile) | Where-Object { $_.date }).Count -gt 0) {
    # routes from before routes were set up for the school year
    Write-Host 'routes.json still has day-by-day routes (with dates). Stop the server and run:' -ForegroundColor Yellow
    Write-Host '  powershell -NoProfile -ExecutionPolicy Bypass -File tools\convert-to-year-routes.ps1'
}
if (-not (@(Read-JsonList $UsersFile) | Where-Object { $_.role -eq 'admin' })) {
    Write-Host 'No admin account yet. Make one with:' -ForegroundColor Yellow
    Write-Host '  powershell -NoProfile -ExecutionPolicy Bypass -File add-driver.ps1 -Username dispatch -Name "Your Name" -Role admin'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try {
    $listener.Start()
} catch {
    Write-Host "Could not start on port ${Port}: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Another program may be using that port. Try: server.ps1 -Port 8090'
    exit 1
}

Write-Host ''
Write-Host "  Driver Portal is running at http://localhost:$Port/" -ForegroundColor Green
Write-Host "  Build $(Get-Build), started $(Get-Date -Format 'ddd d MMM, HH:mm')."
Write-Host '  Demo sign-ins are listed in README.md. Press Ctrl+C to stop.'
Write-Host ''
if ($Open) { Start-Process "http://localhost:$Port/" }

try {
    while ($listener.IsListening) {
        $pending = $listener.GetContextAsync()
        # Wait in short slices so Ctrl+C can stop the server.
        while (-not $pending.AsyncWaitHandle.WaitOne(250)) { }
        Invoke-Request $pending.GetAwaiter().GetResult()
    }
} finally {
    $listener.Stop()
    $listener.Close()
    Write-Host 'Driver Portal stopped.'
}
