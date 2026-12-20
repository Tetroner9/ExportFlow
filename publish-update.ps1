# Publishes the version in ExportFlow.jsx (EF.VERSION) as a GitHub release. Everyone's panel then offers it
# through its Update button.
#
#   1. Raise EF.VERSION in ExportFlow.jsx      2. publish-update.ps1 -Notes "What changed"
#
# Builds both editions WITHOUT your presets, commits and pushes the code, and uploads the two zips.
param([Parameter(Mandatory = $true)][string]$Notes)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$repo = 'Tetroner9/ExportFlow'
$ver = (Select-String -LiteralPath 'ExportFlow.jsx' -Pattern 'EF\.VERSION = "([\d.]+)"' | Select-Object -First 1).Matches[0].Groups[1].Value
function Invoke-Checked([string]$exe, [string[]]$a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "$exe $($a[0]) failed ($LASTEXITCODE)" } }

$tags = @(& gh release list --repo $repo --limit 200 --json tagName --jq '.[].tagName')
if ($LASTEXITCODE -ne 0) { throw 'Could not read the releases. Run: gh auth login' }
if ($tags -contains "v$ver") { throw "Version $ver is already published. Raise EF.VERSION in ExportFlow.jsx first." }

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
