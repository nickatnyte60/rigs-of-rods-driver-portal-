<#
  Add a driver or admin, or reset an existing account's password. (Admins can also do
  this from the Drivers page in the portal; this script is for the first admin account.)

    powershell -NoProfile -ExecutionPolicy Bypass -File add-driver.ps1 -Username jsmith -Name "Jane Smith" -EmployeeId D-1200
    powershell -NoProfile -ExecutionPolicy Bypass -File add-driver.ps1 -Username boss -Name "Pat Boss" -Role admin

  You'll be asked to type the password twice (it isn't shown). Only a salted hash is saved.
  For an existing account, -Name, -EmployeeId and -Role are optional and update the record when given.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [Parameter(Mandatory = $true)][string]$Username,
    [string]$Name,
    [string]$EmployeeId,
    [ValidateSet('driver', 'shop', 'admin')][string]$Role
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib.ps1')

$usersFile = Join-Path $PSScriptRoot 'data\users.json'
if (-not (Test-Path -LiteralPath $usersFile)) {
    throw 'data\users.json does not exist yet. Start the server once first; it creates the data folder.'
}

$Username = $Username.Trim().ToLowerInvariant()
if ($Username -notmatch '^[a-z0-9._-]{2,32}$') {
    throw 'Username must be 2-32 characters: letters, numbers, dot, dash or underscore.'
}

$users = Read-JsonList $usersFile
$existing = $null
foreach ($u in $users) { if ($u.username -eq $Username) { $existing = $u } }
if (-not $existing -and -not $Name) { throw 'A new driver needs -Name "First Last".' }

function ConvertFrom-SecurePassword([securestring]$Secure) {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

$first = ConvertFrom-SecurePassword (Read-Host -AsSecureString "Password for $Username (at least 8 characters)")
$second = ConvertFrom-SecurePassword (Read-Host -AsSecureString 'Type it again')
if ($first -cne $second) { throw 'The passwords did not match. Nothing was changed.' }
if ($first.Length -lt 8) { throw 'Use at least 8 characters. Nothing was changed.' }

$rec = New-PasswordRecord $first
if ($existing) {
    $existing.salt = $rec.salt
    $existing.hash = $rec.hash
    $existing.iterations = $rec.iterations
    if ($Name) { $existing | Add-Member -NotePropertyName name -NotePropertyValue $Name -Force }
    if ($EmployeeId) { $existing | Add-Member -NotePropertyName employeeId -NotePropertyValue $EmployeeId -Force }
    if ($Role) { $existing | Add-Member -NotePropertyName role -NotePropertyValue $Role -Force }
    $action = 'Updated'
} else {
    if (-not $Role) { $Role = 'driver' }
    [void]$users.Add([ordered]@{
        username   = $Username
        name       = $Name.Trim()
        employeeId = [string]$EmployeeId
        role       = $Role
        salt       = $rec.salt
        hash       = $rec.hash
        iterations = $rec.iterations
        createdAt  = Get-Stamp
    })
    $action = 'Added'
}

Write-JsonFile $usersFile $users
Write-Host "$action driver '$Username'." -ForegroundColor Green
if ($existing) { Write-Host 'Anyone already signed in as this driver stays signed in until the server restarts.' }
