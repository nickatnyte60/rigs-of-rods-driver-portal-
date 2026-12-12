<#
  Shared by install-windows-server.ps1, new-portal.ps1 and uninstall-windows-server.ps1: naming
  one portal among several on a server, and editing the one Caddyfile they share.

  A server runs one Caddy, which holds the certificates and owns ports 80 and 443, and any number
  of portals behind it, each its own folder with its own data, on its own port and its own domain.
  So each portal owns a marked-off block in that one Caddyfile, and its own scheduled tasks named
  after it. The first portal is plain 'Driver Portal'; the rest are 'Driver Portal <name>'.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
#>

# What a portal's tasks are called, and what its block in the Caddyfile is marked with.
function Get-PortalLabel([string]$Name) {
    $n = ([string]$Name).Trim()
    if (-not $n) { return 'Driver Portal' }
    return "Driver Portal $n"
}

function Test-PortalName([string]$Name) {
    $n = ([string]$Name).Trim()
    if (-not $n) { return }
    if ($n.Length -gt 30) { throw "'$Name' is too long for a portal name. Keep it under 30 characters." }
    if ($n -notmatch '^[A-Za-z0-9][A-Za-z0-9 -]*$') {
        throw "'$Name' has characters a task name can't take. Use letters, numbers, spaces and dashes."
    }
    # A portal called 'North Backup' would have a task named 'Driver Portal North Backup', which
    # reads as the nightly backup of a portal called 'North'.
    if ($n -match '(^|\s)(Caddy|Backup)$') {
        throw "'$Name' ends in a word the portal's own task names use. Pick another."
    }
}

function Get-SiteMarkers([string]$Label) {
    return @{ Start = "# >>> $Label"; End = "# <<< $Label" }
}

# Everything between a portal's two markers, and the markers, cut out of the Caddyfile text.
# Line by line and matching a marker line whole: one portal's name can be the start of another's
# ('North' and 'Northside'), and a pattern that stopped at the first end marker it saw would take
# the wrong block, or with the plain 'Driver Portal' every block on the server.
function Remove-CaddySite([string]$Text, [string]$Label) {
    $m = Get-SiteMarkers $Label
    $out = New-Object System.Collections.Generic.List[string]
    $skipping = $false
    foreach ($line in ($Text -split "`r?`n")) {
        $trimmed = $line.TrimEnd()
        if ($skipping) {
            if ($trimmed -eq $m.End) { $skipping = $false }
            continue
        }
        if ($trimmed -eq $m.Start) { $skipping = $true; continue }
        $out.Add($line)
    }
    # where a block came out it leaves the blank line each side of it; keep one
    $joined = [regex]::Replace(($out -join "`r`n"), '(\r?\n){3,}', "`r`n`r`n")
    return $joined.TrimEnd() + "`r`n"
}

# A portal's block, put in place of the one already there or added at the end.
function Set-CaddySite([string]$Text, [string]$Label, [string]$Block) {
    $m = Get-SiteMarkers $Label
    $wrapped = "$($m.Start)`r`n$($Block.TrimEnd())`r`n$($m.End)`r`n"
    $without = (Remove-CaddySite $Text $Label).TrimEnd()
    if (-not $without) { return $wrapped }
    return $without + "`r`n`r`n" + $wrapped
}

# Which portals have a block in this Caddyfile. \r counts as trailing space here: $ in a
# multiline match stops before the \n, so without it every name would carry the \r and never
# equal the name it was made from.
function Get-CaddySiteLabels([string]$Text) {
    return @([regex]::Matches($Text, '(?m)^# >>> (Driver Portal.*?)[ \t\r]*$') | ForEach-Object { $_.Groups[1].Value })
}

# The domain each portal's block serves, as a name -> domain table. A site block opens with its
# address on a line of its own, so the first such line inside a portal's markers is its domain.
function Get-CaddySiteDomains([string]$Text) {
    $map = @{}
    $in = ''
    foreach ($line in ($Text -split "`r?`n")) {
        $trimmed = $line.TrimEnd()
        if ($trimmed -match '^# >>> (Driver Portal.*)$') { $in = $Matches[1].Trim(); continue }
        if ($trimmed -match '^# <<< ') { $in = ''; continue }
        if ($in -and -not $map.ContainsKey($in) -and $trimmed -match '^([^\s{}]+)[ \t]*\{[ \t]*$') {
            $map[$in] = $Matches[1]
        }
    }
    return $map
}

# The site block itself: the domain, HSTS, and the portal it passes requests to. The portal only
# answers requests addressed to localhost, so Caddy rewrites the Host header on the way through.
function New-CaddySiteBlock([string]$Domain, [int]$Port) {
    return @"
$Domain {
    header Strict-Transport-Security "max-age=31536000"
    reverse_proxy localhost:$Port {
        header_up Host localhost:$Port
    }
}
"@
}
