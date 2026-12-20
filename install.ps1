# ExportFlow installer.
# Copies the panel + Topaz helper into After Effects' "ScriptUI Panels" folder, and any presets
# that came with it (presets\*.ffx) into your User Presets folder (never overwrites a preset).
#
#   install.cmd                      (double-click; finds After Effects by itself)
#   install.ps1 -AEPath "D:\Apps\Adobe After Effects 2026\Support Files"
#
# Asks for administrator rights only if After Effects is in a protected folder (Program Files).
param([string]$AEPath)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot

function Find-SupportFiles {
    $found = @()
    foreach ($k in (Get-ChildItem 'HKLM:\SOFTWARE\Adobe\After Effects' -ErrorAction SilentlyContinue)) {
        $p = (Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue).InstallPath
        if ($p -and (Test-Path -LiteralPath (Join-Path $p 'AfterFX.exe'))) {
            $found += [pscustomobject]@{ Version = [version]($k.PSChildName + '.0'); Path = $p.TrimEnd('\') }
        }
    }
    if (-not $found) {
        foreach ($d in (Get-ChildItem 'C:\Program Files\Adobe' -Directory -Filter 'Adobe After Effects*' -ErrorAction SilentlyContinue)) {
            $p = Join-Path $d.FullName 'Support Files'
            if (Test-Path -LiteralPath (Join-Path $p 'AfterFX.exe')) {
                $y = if ($d.Name -match '(\d{4})') { [int]$matches[1] - 2000 } else { 0 }
                $found += [pscustomobject]@{ Version = [version]("$y.0.0"); Path = $p }
            }
        }
    }
    return $found | Sort-Object Version -Descending
}

if (-not $AEPath) {
    $all = @(Find-SupportFiles)
    if (-not $all) { throw "After Effects not found. Run again with -AEPath ""<After Effects folder>\Support Files""." }
    $AEPath = $all[0].Path
    if ($all.Count -gt 1) { Write-Host "Several After Effects versions found, using the newest: $AEPath (use -AEPath to pick another)." }
}
$panels = Join-Path $AEPath 'Scripts\ScriptUI Panels'
if (-not (Test-Path -LiteralPath $panels)) { throw "ScriptUI Panels folder not found: $panels" }

# Copy the panel; ask for admin rights if the folder is protected.
try {
    $probe = Join-Path $panels '_exportflow_write_test.tmp'
    [IO.File]::WriteAllText($probe, 'x'); Remove-Item -LiteralPath $probe
} catch {
    Write-Host 'After Effects is in a protected folder; asking for administrator rights...'
    $args2 = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -AEPath `"$AEPath`""
    Start-Process powershell.exe -Verb RunAs -ArgumentList $args2 -Wait
    return
}
# "Add Final Flicker > sync to beat" uses BeatFlicker; take the newest copy from its project folder if it is here.
$bfSrc = Join-Path (Split-Path $src -Parent) 'BeatFlicker\BeatFlicker.jsx'
if (Test-Path -LiteralPath $bfSrc) { Copy-Item -LiteralPath $bfSrc -Destination (Join-Path $src 'ExportFlow_helper\BeatFlicker.jsx') -Force }
Copy-Item -LiteralPath (Join-Path $src 'ExportFlow.jsx') -Destination $panels -Force
$h = Join-Path $panels 'ExportFlow_helper'
if (-not (Test-Path -LiteralPath $h)) { New-Item -ItemType Directory -Path $h | Out-Null }
Copy-Item -Path (Join-Path $src 'ExportFlow_helper\*') -Destination $h -Force
Write-Host "Panel installed: $panels"

# Presets that came with the package -> User Presets (skip ones that already exist).
$addedPresets = @()
$presetSrc = Join-Path $src 'presets'
if (Test-Path -LiteralPath $presetSrc) {
    $year = if ($AEPath -match '(\d{4})') { $matches[1] } else { '2026' }
    $docs = [Environment]::GetFolderPath('MyDocuments')
    $up = Join-Path $docs "Adobe\After Effects $year\User Presets"
    if (-not (Test-Path -LiteralPath $up)) { New-Item -ItemType Directory -Path $up -Force | Out-Null }
    foreach ($f in (Get-ChildItem -LiteralPath $presetSrc -Filter *.ffx)) {
        $dst = Join-Path $up $f.Name
        if (Test-Path -LiteralPath $dst) { Write-Host "Preset already there, not replaced: $($f.Name)" }
        else {
            Copy-Item -LiteralPath $f.FullName -Destination $dst; Write-Host "Preset added: $($f.Name)"
            $addedPresets += $dst
        }
    }
}

# Install record for uninstall.ps1: where the panel went and which presets THIS installer added
# (with their hash, so the uninstaller never removes a preset you changed or already had).
$stateDir = Join-Path $env:APPDATA 'ExportFlow'
if (-not (Test-Path -LiteralPath $stateDir)) { New-Item -ItemType Directory -Path $stateDir | Out-Null }
$manifest = Join-Path $stateDir 'install-manifest.txt'
$lines = @()
if (Test-Path -LiteralPath $manifest) { $lines = @(Get-Content -LiteralPath $manifest | Where-Object { $_ -like 'preset=*' }) }
$lines = @("panels=$panels") + $lines
foreach ($p in $addedPresets) { $lines += ('preset={0}|{1}' -f $p, (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash) }
Set-Content -LiteralPath $manifest -Value ($lines | Select-Object -Unique) -Encoding UTF8

$tpl = Join-Path $src 'templates'
if (Test-Path -LiteralPath $tpl) {
    Write-Host ''
    Write-Host 'Templates: the panel creates "GHFXZ RENDER" by itself if it is missing. Load the output module once:'
    Write-Host 'in After Effects open Edit > Templates > Output Module > Load... and pick "GHXZ Output.aom" (in the "templates" folder).'
}
Write-Host ''
Write-Host 'Done. Restart After Effects, then open Window > ExportFlow.jsx and press Settings to check the folders.'
