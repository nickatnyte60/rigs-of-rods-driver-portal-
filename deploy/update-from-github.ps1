<#
  Updates the portal on this server from GitHub, in one command.

    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\update-from-github.ps1

  Run it on the server in an administrator PowerShell. It:
    1. asks GitHub which commit the branch is on, and stops if this server is already on it
    2. downloads that exact commit and unpacks it to a temp folder
    3. zips the code it is about to replace into backups\, so you can put it back
    4. stops the Driver Portal task, copies the new files in, writes version.txt, starts it again
    5. waits for the portal to answer and prints the build it is now running

  It never touches data, backups or logs, and in deploy it replaces only the .ps1 files, so
  caddy.exe and your Caddyfile stay as they are. It only ever adds and overwrites files: a file
  dropped from the project stays on disk until you delete it.

  Options
    -Branch      which branch to take (default main)
    -Repo        owner/name on GitHub
    -Name        which portal this folder is, when a server runs more than one: the name it was
                 installed with. Leave it out for the portal installed without a name.
    -TaskName    the scheduled task to stop and start in full, if it isn't named after the portal
    -Port        the port to check when it starts again (default: read from the task, else 8080)
    -Force       update even if this server is already on that commit
    -NoBackup    skip the zip into backups\
    -DryRun      say what it would do and change nothing
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>
param(
    [string]$Branch = 'main',
    [string]$Repo = 'nickatnyte60/rigs-of-rods-driver-portal-',
    [string]$Name,
    [string]$TaskName,
    [int]$Port = 0,
    [switch]$Force,
    [switch]$NoBackup,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
# A portal's task is named after it: plain 'Driver Portal', or 'Driver Portal <Name>' for one
# installed with a -Name. -TaskName overrides that for a task called something else entirely.
if (-not $TaskName) {
    $TaskName = if ($Name -and $Name.Trim()) { 'Driver Portal ' + $Name.Trim() } else { 'Driver Portal' }
}
$root = Split-Path -Parent $PSScriptRoot
$versionFile = Join-Path $root 'version.txt'
$agent = @{ 'User-Agent' = 'DriverPortal-Update' }

# What comes from GitHub. Everything else in the folder is this server's own: data, backups,
# logs, and in deploy the Caddyfile and caddy.exe.
$items = @('public', 'config', 'tools', 'server.ps1', 'lib.ps1', 'seed.ps1', 'add-driver.ps1', 'start.cmd', 'README.md')

function Step([string]$Text) {
    if ($DryRun) { Write-Host "[dry run] $Text" -ForegroundColor Cyan } else { Write-Host "- $Text" }
}

# Copies a folder's files over another folder, keeping anything already there that it has no
# file for. Written out by hand: Copy-Item -Recurse onto a folder that already exists nests the
# folder inside itself instead of merging.
function Copy-Tree([string]$From, [string]$To) {
    New-Item -ItemType Directory -Force -Path $To | Out-Null
    foreach ($f in @(Get-ChildItem -LiteralPath $From -Recurse -File)) {
        $rel = $f.FullName.Substring($From.Length).TrimStart('\', '/')
        $dest = Join-Path $To $rel
        $dir = Split-Path -Parent $dest
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
        Copy-Item -LiteralPath $f.FullName -Destination $dest -Force
    }
}

# ---------------------------------------------------------------- checks

if (-not (Test-Path -LiteralPath (Join-Path $root 'server.ps1'))) {
    throw "server.ps1 isn't in $root. Run this from the portal folder's deploy folder."
}
if ($Repo -notmatch '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') { throw "'$Repo' doesn't look like owner/name." }
if ($Branch -notmatch '^[A-Za-z0-9._/-]+$') { throw "'$Branch' doesn't look like a branch name." }

$isAdmin = $true
try {
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
} catch { }

# Windows PowerShell 5.1 on an older server still asks for TLS 1.0 unless told otherwise.
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch { }

$haveTasks = [bool](Get-Command Get-ScheduledTask -ErrorAction SilentlyContinue)
$task = $null
if ($haveTasks) { $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }
if ($task -and -not $isAdmin) { throw "Run this in an administrator PowerShell: stopping and starting '$TaskName' needs it." }
if ($Port -le 0 -and $task) {
    $taskArgs = ($task.Actions | ForEach-Object { [string]$_.Arguments }) -join ' '
    if ($taskArgs -match '-Port\s+(\d+)') { $Port = [int]$Matches[1] }
}
if ($Port -le 0) { $Port = 8080 }

# ---------------------------------------------------------------- which commit

# One sentence for the things that go wrong here, instead of a page of .NET exception.
function Get-WebFailure($Err, [string]$What) {
    $status = 0
    try { $status = [int]$Err.Exception.Response.StatusCode } catch { }
    if ($status -eq 404 -or $status -eq 422) { return "GitHub has no $What. Check -Repo and -Branch." }
    if ($status -eq 403) { return 'GitHub turned the request down (403). Either it is holding this address to its 60-an-hour limit for requests without a sign-in, so wait an hour, or something between this server and GitHub stopped it.' }
    if ($status -eq 401) { return "That repository needs a sign-in, and this script doesn't have one. Copy the zip across by hand instead." }
    return "Couldn't reach GitHub: $($Err.Exception.Message)"
}

Write-Host "Asking GitHub about $Repo on $Branch..."
try {
    $meta = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/commits/$Branch" -Headers $agent
} catch {
    throw (Get-WebFailure $_ "branch '$Branch' in $Repo")
}
$sha = [string]$meta.sha
if ($sha -notmatch '^[0-9a-f]{40}$') { throw "GitHub didn't name a commit for $Branch." }
$short = $sha.Substring(0, 7)
$when = [datetime]$meta.commit.committer.date
# The commit's own date, not now: the same commit then reads the same on every server.
$build = '{0}  {1}' -f $when.ToString('yyyy-MM-dd HH:mm'), $short
$subject = (([string]$meta.commit.message) -split "`r?`n")[0]

$current = ''
if (Test-Path -LiteralPath $versionFile) { $current = [string]@(Get-Content -LiteralPath $versionFile -TotalCount 1)[0] }
Write-Host "  this server: $(if ($current) { $current.Trim() } else { 'no version.txt, so a build from before it kept one' })"
Write-Host "  on GitHub:   $build  ($subject)"
# Compare the commit, not the whole line: a zip built by make-package.ps1 stamps the time it was
# zipped, this script stamps the commit's own date, and the same code can carry either.
$currentSha = ''
if ($current -match '([0-9a-f]{7,40})\s*$') { $currentSha = $Matches[1] }
if (-not $Force -and $currentSha -and $sha.StartsWith($currentSha)) {
    Write-Host 'Already on that commit. Nothing to do. Add -Force to put it on again.' -ForegroundColor Green
    return
}

# ---------------------------------------------------------------- fetch

$work = Join-Path ([IO.Path]::GetTempPath()) ('DriverPortal-update-' + [guid]::NewGuid().ToString('N'))
$progress = $ProgressPreference
try {
    $ProgressPreference = 'SilentlyContinue'      # the progress bar makes the download crawl
    New-Item -ItemType Directory -Force -Path $work | Out-Null
    $zip = Join-Path $work 'source.zip'

    Step "download commit $short"
    if (-not $DryRun) {
        try {
            Invoke-WebRequest -Uri "https://codeload.github.com/$Repo/zip/$sha" -OutFile $zip -Headers $agent -UseBasicParsing
        } catch {
            throw (Get-WebFailure $_ "commit $short to download")
        }
        Expand-Archive -LiteralPath $zip -DestinationPath $work -Force
    }
    $src = $null
    if (-not $DryRun) {
        $src = @(Get-ChildItem -LiteralPath $work -Directory)[0]
        if (-not $src) { throw 'That download had nothing in it.' }
        $src = $src.FullName
        if (-not (Test-Path -LiteralPath (Join-Path $src 'server.ps1'))) {
            throw "That download has no server.ps1 in it, so it isn't the portal. Nothing was changed."
        }
    }

    # ------------------------------------------------------------ keep what is being replaced

    if (-not $NoBackup) {
        $keep = @(foreach ($i in $items + 'version.txt') {
            $p = Join-Path $root $i
            if (Test-Path -LiteralPath $p) { $p }
        })
        $backupDir = Join-Path $root 'backups'
        $backupZip = Join-Path $backupDir ('code-before-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip')
        Step "copy the code it replaces into backups\$(Split-Path -Leaf $backupZip)"
        if (-not $DryRun) {
            New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
            Compress-Archive -Path $keep -DestinationPath $backupZip -Force
        }
    }

    # ------------------------------------------------------------ swap the files

    if ($task) {
        Step "stop the '$TaskName' task"
        if (-not $DryRun) {
            Stop-ScheduledTask -TaskName $TaskName
            for ($i = 0; $i -lt 20; $i++) {
                if ((Get-ScheduledTask -TaskName $TaskName).State -ne 'Running') { break }
                Start-Sleep -Seconds 1
            }
        }
    } else {
        Write-Host "  no '$TaskName' task on this machine, so nothing to stop" -ForegroundColor Yellow
    }

    Step 'copy the new files in'
    if (-not $DryRun) {
        foreach ($i in $items) {
            $from = Join-Path $src $i
            if (-not (Test-Path -LiteralPath $from)) { continue }
            if (Test-Path -LiteralPath $from -PathType Container) {
                Copy-Tree $from (Join-Path $root $i)
            } else {
                Copy-Item -LiteralPath $from -Destination (Join-Path $root $i) -Force
            }
        }
        # only the scripts in deploy: caddy.exe and the Caddyfile are this server's
        foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $src 'deploy') -File -Filter '*.ps1' -ErrorAction SilentlyContinue)) {
            try {
                Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $PSScriptRoot $f.Name) -Force
            } catch {
                Write-Host "  couldn't replace deploy\$($f.Name), probably because it is the script running now; it updates next time" -ForegroundColor Yellow
            }
        }
        [IO.File]::WriteAllText($versionFile, $build + "`r`n")
    }
    Step "write version.txt: $build"

    if ($task) {
        Step "start the '$TaskName' task"
        if (-not $DryRun) { Start-ScheduledTask -TaskName $TaskName }
    }
} finally {
    $ProgressPreference = $progress
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($DryRun) { Write-Host 'Dry run: nothing was changed.' -ForegroundColor Cyan; return }

# ---------------------------------------------------------------- did it come back

if ($task) {
    Write-Host '- wait for the portal to answer'
    $ok = $false
    for ($i = 0; $i -lt 40; $i++) {
        try { Invoke-WebRequest -Uri "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 3 | Out-Null; $ok = $true; break }
        catch { Start-Sleep -Seconds 1 }
    }
    if (-not $ok) {
        Write-Host ''
        Write-Host "The portal isn't answering on port $Port." -ForegroundColor Red
        Write-Host "  Get-Content '$(Join-Path $root 'logs\server.log')' -Tail 40"
        Write-Host "  The code it replaced is in backups\, if you need to put it back."
        exit 1
    }
}

Write-Host ''
Write-Host "  Updated to $build" -ForegroundColor Green
Write-Host '  Sign in as an admin and open People > Portal settings to see the same line there.'
Write-Host ''
