# Publishes the version in ExportFlow.jsx (EF.VERSION) as a GitHub release. Everyone's panel then offers it
# through its Update button.
#
#   1. Raise EF.VERSION in ExportFlow.jsx:
#        only fixes           2.9 -> 2.9.1
#        something new        2.8 -> 2.9, and 2.9 -> 3.0 (never 2.10, it looks older than 2.9)
#        a big change         2.4 -> 3.0
#   2. Add that version with its changes at the top of ExportFlow_helper\changelog.txt
#      (the release notes, and the panel's "What's new" window after an update)
#   3. publish-update.ps1
#
# Builds both editions WITHOUT your presets, commits and pushes the code, and uploads the two zips.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$repo = 'Tetroner9/ExportFlow'
$ver = (Select-String -LiteralPath 'ExportFlow.jsx' -Pattern 'EF\.VERSION = "([\d.]+)"' | Select-Object -First 1).Matches[0].Groups[1].Value
$log = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ExportFlow_helper\changelog.txt'), [Text.Encoding]::UTF8) -replace "`r", ''
$m = [regex]::Match($log, "(?m)^$([regex]::Escape($ver))\n((?:- .*(?:\n|\z))+)")
if (-not $m.Success) { throw "ExportFlow_helper\changelog.txt has no changes for $ver. Add them first." }
$Notes = $m.Groups[1].Value.Trim()
function Invoke-Checked([string]$exe, [string[]]$a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "$exe $($a[0]) failed ($LASTEXITCODE)" } }

$tags = @(& gh release list --repo $repo --limit 200 --json tagName --jq '.[].tagName')
if ($LASTEXITCODE -ne 0) { throw 'Could not read the releases. Run: gh auth login' }
if ($tags -contains "v$ver") { throw "Version $ver is already published. Raise EF.VERSION in ExportFlow.jsx first." }
$last = $tags | ForEach-Object { [version]$_.TrimStart('v') } | Sort-Object | Select-Object -Last 1
if ($last) {
    $next = @("$($last.Major).$($last.Minor).$([Math]::Max($last.Build, 0) + 1)", "$($last.Major + 1).0")
    if ($last.Minor -lt 9) { $next += "$($last.Major).$($last.Minor + 1)" }
    if ($next -notcontains $ver) { throw "After $last the next version is one of: $($next -join ', '), not $ver." }
}

.\make-share-zip.ps1
.\make-share-zip.ps1 -Edition Drive
$zips = "dist\ExportFlow-$ver.zip", "dist\ExportFlow-Drive-$ver.zip"
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($z in $zips) {
    $a = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $z).Path)
    try { if ($a.Entries | Where-Object { $_.Name -like '*.ffx' }) { throw "$z contains presets, not published." } } finally { $a.Dispose() }
}

Invoke-Checked git @('add', '-A')
& git diff --cached --quiet
if ($LASTEXITCODE -ne 0) { Invoke-Checked git @('commit', '-q', '-m', "ExportFlow $ver") }
Invoke-Checked git @('push', '-q', 'origin', 'HEAD')
$nf = New-TemporaryFile
try {
    [IO.File]::WriteAllText($nf.FullName, $Notes, (New-Object Text.UTF8Encoding $false))
    Invoke-Checked gh (@('release', 'create', "v$ver", '--repo', $repo, '--title', "ExportFlow $ver", '--notes-file', $nf.FullName) + $zips)
} finally { Remove-Item -LiteralPath $nf.FullName }
