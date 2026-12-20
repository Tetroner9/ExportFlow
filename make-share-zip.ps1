# Builds a zip of ExportFlow to send to other people: dist\ExportFlow-<version>.zip
#
#   make-share-zip.ps1                   panel, helper, installer, guide
#   make-share-zip.ps1 -IncludePresets   also your CC + Final Flicker presets (.ffx), for a new friend;
#                                        makes ExportFlow-<version>-with-presets.zip (not for GitHub)
#   make-share-zip.ps1 -Edition Drive    the Drive edition: the final mp4 goes into a Google Drive for
#                                        Desktop folder (Paraboxx / W Moments), which uploads it.
#                                        Makes dist\ExportFlow-Drive-<version>.zip
#
# Templates: in After Effects use Edit > Templates > Render Settings > Save All... and
# Output Module > Save All..., save the .ars / .aom files into the "share-extras\templates"
# folder here, and they are added to the zip.
param([switch]$IncludePresets, [ValidateSet('Standard', 'Drive')][string]$Edition = 'Standard')

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$ver = '1.0'
$m = Select-String -LiteralPath (Join-Path $root 'ExportFlow.jsx') -Pattern 'EF\.VERSION = "([^"]+)"' | Select-Object -First 1
if ($m) { $ver = $m.Matches[0].Groups[1].Value }

$drive = ($Edition -eq 'Drive')
$name = if ($drive) { "ExportFlow-Drive-$ver" } else { "ExportFlow-$ver" }
$dist = Join-Path $root 'dist'
if ($IncludePresets) { $name += "-with-presets" }                                          # never the name that goes on GitHub
$stage = Join-Path $dist $name
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }   # our own build folder
New-Item -ItemType Directory -Path (Join-Path $stage 'ExportFlow_helper') -Force | Out-Null

Copy-Item -LiteralPath (Join-Path $root 'ExportFlow.jsx') -Destination $stage
if ($drive) {
    # Same panel, switched to the Drive edition.
    $jsx = Join-Path $stage 'ExportFlow.jsx'
    $txt = [IO.File]::ReadAllText($jsx, [Text.Encoding]::UTF8)
    $txt = $txt.Replace('EF.EDITION = "standard";', 'EF.EDITION = "drive";')
    if ($txt -notmatch 'EF\.EDITION = "drive";') { throw 'Could not switch the panel to the Drive edition.' }
    [IO.File]::WriteAllText($jsx, $txt, (New-Object Text.UTF8Encoding $false))
}
Copy-Item -Path (Join-Path $root 'ExportFlow_helper\*') -Destination (Join-Path $stage 'ExportFlow_helper')
foreach ($f in 'install.ps1', 'install.cmd', 'uninstall.ps1', 'uninstall.cmd', 'HOW-TO-INSTALL.txt') { Copy-Item -LiteralPath (Join-Path $root $f) -Destination $stage }

if ($IncludePresets) {
    $up = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Adobe\After Effects 2026\User Presets'
    New-Item -ItemType Directory -Path (Join-Path $stage 'presets') | Out-Null
    foreach ($p in 'GHXZ CC_v2.ffx', 'final flicker main.ffx') {
        $pp = Join-Path $up $p
        if (Test-Path -LiteralPath $pp) { Copy-Item -LiteralPath $pp -Destination (Join-Path $stage 'presets') }
        else { Write-Warning "Preset not found, skipped: $pp" }
    }
}
$tpl = Join-Path $root 'share-extras\templates'
$t = @()
if (Test-Path -LiteralPath $tpl) { $t = @(Get-ChildItem -LiteralPath $tpl -File | Where-Object { $_.Extension -in '.ars', '.aom' }) }
if ($t) {
    New-Item -ItemType Directory -Path (Join-Path $stage 'templates') | Out-Null
    $t | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $stage 'templates') }
}
$hasArs = [bool]($t | Where-Object { $_.Extension -eq '.ars' })
$hasAom = [bool]($t | Where-Object { $_.Extension -eq '.aom' })
if (-not $hasAom) {
    $miss = @()
    if (-not $hasAom) { $miss += '.aom (output module)' }
    Write-Warning ("The zip has NO " + ($miss -join ' and ') + " template file.")
    Write-Warning "Your friend's renders need it (the panel creates the render settings template itself, not this one)."
    Write-Warning "In After Effects: Edit > Templates > Output Module, pick GHXZ Output, Save..., save it as 'GHXZ Output.aom' into $tpl, then run this script again."
}

$zip = Join-Path $dist "$name.zip"
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }                 # our own build output
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip
Remove-Item -LiteralPath $stage -Recurse -Force
Write-Host "Share zip: $zip"
(Get-Item -LiteralPath $zip) | Select-Object Name, Length | Format-Table -AutoSize | Out-String | Write-Host
