# Shared helpers for the Driver Portal scripts (server.ps1, seed.ps1, add-driver.ps1).
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.

# Windows PowerShell 5.1 attaches an extra Count property to arrays, which makes
# ConvertTo-Json write {"value":[...],"Count":n}. Removing it gives plain JSON arrays.
try { Remove-TypeData -TypeName System.Array -ErrorAction Stop } catch { }

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$HashIterations = 120000

# Reads a JSON array file into an ArrayList (empty when the file is missing or empty).
function Read-JsonList([string]$Path) {
    $list = New-Object System.Collections.ArrayList
    if (-not (Test-Path -LiteralPath $Path)) { return ,$list }
    $text = [System.IO.File]::ReadAllText($Path)
    if ([string]::IsNullOrWhiteSpace($text)) { return ,$list }
    foreach ($item in (ConvertFrom-Json $text)) {
        if ($null -ne $item) { [void]$list.Add($item) }
    }
    return ,$list
}

function Write-JsonFile([string]$Path, $Value) {
    $json = ConvertTo-Json -InputObject $Value -Depth 20
    [System.IO.File]::WriteAllText($Path, $json, $Utf8NoBom)
}

# Always returns an array, even for $null or a single value.
function ConvertTo-List($Value) {
    if ($null -eq $Value) { return ,@() }
    return ,@($Value)
}

function Get-Stamp([datetime]$When = (Get-Date)) {
    return $When.ToString("yyyy-MM-dd'T'HH:mm:sszzz")
}

function New-RandomBytes([int]$Count) {
    $bytes = New-Object byte[] $Count
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ,$bytes
}

function New-Token {
    $b64 = [Convert]::ToBase64String((New-RandomBytes 32))
    return $b64.TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function Get-PasswordHash([string]$Password, [byte[]]$Salt, [int]$Iterations) {
    $kdf = [System.Security.Cryptography.Rfc2898DeriveBytes]::new(
        $Password, $Salt, $Iterations, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
    try { return ,$kdf.GetBytes(32) } finally { $kdf.Dispose() }
}

# Returns the fields stored on a user record for a password (PBKDF2-SHA256, random salt).
function New-PasswordRecord([string]$Password) {
    $salt = New-RandomBytes 16
    $hash = Get-PasswordHash $Password $salt $HashIterations
    return [ordered]@{
        salt       = [Convert]::ToBase64String($salt)
        hash       = [Convert]::ToBase64String($hash)
        iterations = $HashIterations
    }
}

function Test-Password([string]$Password, $User) {
    $salt = [Convert]::FromBase64String([string]$User.salt)
    $expected = [Convert]::FromBase64String([string]$User.hash)
    $actual = Get-PasswordHash $Password $salt ([int]$User.iterations)
    if ($expected.Length -ne $actual.Length) { return $false }
    $diff = 0
    for ($i = 0; $i -lt $expected.Length; $i++) { $diff = $diff -bor ($expected[$i] -bxor $actual[$i]) }
    return ($diff -eq 0)
}
