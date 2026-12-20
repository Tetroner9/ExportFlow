# ExportFlow uninstaller.
# Removes the panel + Topaz helper from After Effects' "ScriptUI Panels" folder, the presets that
# install.ps1 added (only if they are unchanged), and ExportFlow's job/log folder.
# Never touches your projects, renders, Topaz exports, or presets you had before.
#
#   uninstall.cmd                       (double-click)
#   uninstall.ps1 -KeepPresets          keep the presets the installer added
#   uninstall.ps1 -KeepLogs             keep %APPDATA%\ExportFlow (job logs)
#   uninstall.ps1 -AEPath "<After Effects folder>\Support Files"
param([string]$AEPath, [switch]$KeepPresets, [switch]$KeepLogs)

$ErrorActionPreference = 'Stop'
$stateDir = Join-Path $env:APPDATA 'ExportFlow'
$manifest = Join-Path $stateDir 'install-manifest.txt'
$m = @()
if (Test-Path -LiteralPath $manifest) { $m = @(Get-Content -LiteralPath $manifest) }

# Every ScriptUI Panels folder that has ExportFlow in it.
$panelDirs = @()
if ($AEPath) { $panelDirs += (Join-Path $AEPath 'Scripts\ScriptUI Panels') }
foreach ($l in $m) { if ($l -like 'panels=*') { $panelDirs += $l.Substring(7) } }
foreach ($k in (Get-ChildItem 'HKLM:\SOFTWARE\Adobe\After Effects' -ErrorAction SilentlyContinue)) {
    $p = (Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue).InstallPath
    if ($p) { $panelDirs += (Join-Path $p 'Scripts\ScriptUI Panels') }
}
foreach ($d in (Get-ChildItem 'C:\Program Files\Adobe' -Directory -Filter 'Adobe After Effects*' -ErrorAction SilentlyContinue)) {
    $panelDirs += (Join-Path $d.FullName 'Support Files\Scripts\ScriptUI Panels')
}
$panelDirs = @($panelDirs | ForEach-Object { $_.TrimEnd('\') } | Select-Object -Unique |
    Where-Object { (Test-Path -LiteralPath (Join-Path $_ 'ExportFlow.jsx')) -or (Test-Path -LiteralPath (Join-Path $_ 'ExportFlow_helper')) })

if (Get-Process AfterFX -ErrorAction SilentlyContinue) {
    Write-Warning 'After Effects is running. The panel disappears from the Window menu after you restart it.'
}

# Remove the panel (ask for admin rights if the folder is protected).
foreach ($dir in $panelDirs) {
    try {
        $probe = Join-Path $dir '_exportflow_write_test.tmp'
        [IO.File]::WriteAllText($probe, 'x'); Remove-Item -LiteralPath $probe
    } catch {
        Write-Host "$dir is protected; asking for administrator rights..."
        $flags = @()
        if ($KeepPresets) { $flags += '-KeepPresets' }
        if ($KeepLogs) { $flags += '-KeepLogs' }
        $args2 = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -AEPath `"$(Split-Path (Split-Path $dir))`" $($flags -join ' ')"
        Start-Process powershell.exe -Verb RunAs -ArgumentList $args2 -Wait
        return
    }
    $jsx = Join-Path $dir 'ExportFlow.jsx'
    $hlp = Join-Path $dir 'ExportFlow_helper'
    if (Test-Path -LiteralPath $jsx) { Remove-Item -LiteralPath $jsx -Force }
    if (Test-Path -LiteralPath $hlp) { Remove-Item -LiteralPath $hlp -Recurse -Force }
    Write-Host "Panel removed from $dir"
}
if (-not $panelDirs) { Write-Host 'Panel not found in any After Effects ScriptUI Panels folder (already removed?).' }

# Presets: only the ones install.ps1 added, and only if unchanged since.
if (-not $KeepPresets) {
    foreach ($l in $m) {
        if ($l -notlike 'preset=*') { continue }
        $path, $hash = $l.Substring(7).Split('|')
        if (-not (Test-Path -LiteralPath $path)) { continue }
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -eq $hash) {
            Remove-Item -LiteralPath $path -Force; Write-Host "Preset removed: $(Split-Path $path -Leaf)"
        } else {
            Write-Host "Preset kept (changed since install): $(Split-Path $path -Leaf)"
        }
    }
}

# Job / log folder.
if (-not $KeepLogs -and (Test-Path -LiteralPath $stateDir)) {
    Remove-Item -LiteralPath $stateDir -Recurse -Force
    Write-Host "Removed $stateDir (job logs)"
} elseif (Test-Path -LiteralPath $manifest) {
    Remove-Item -LiteralPath $manifest -Force
}

Write-Host ''
Write-Host 'Done. Left as they are (remove by hand if you want):'
Write-Host ' - Templates "GHFXZ RENDER" / "GHXZ Output": Edit > Templates > Render Settings / Output Module, pick it, Delete.'
Write-Host ' - Your renders and Topaz exports, and presets you already had.'
