# ExportFlow updater: checks GitHub for a newer release and installs it.
# Started hidden by the panel (launch.vbs <job.txt> update.ps1). Job file (key=value):
#   mode=check|install  current=<version>  edition=standard|drive  panels=<ScriptUI Panels folder>  status=<file>
# Result in the status file: state=done|error, latest, newer (1/0), notes, message, installed (1 after an install).
# Sends nothing about you: one plain request to the public release page of the repo below.
param([Parameter(Mandatory = $true)][string]$Job)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Repo = 'Tetroner9/ExportFlow'

$J = @{}
foreach ($l in [IO.File]::ReadAllLines($Job, [Text.Encoding]::UTF8)) { $i = $l.IndexOf('='); if ($i -gt 0) { $J[$l.Substring(0, $i).Trim([char]0xFEFF, ' ')] = $l.Substring($i + 1).Trim() } }
$S = [ordered]@{ state = 'running'; mode = $J['mode']; latest = ''; newer = ''; notes = ''; installed = ''; message = '' }
function Write-Status {
    $text = ($S.GetEnumerator() | ForEach-Object { '{0}={1}' -f $_.Key, (([string]$_.Value) -replace "[`r`n]+", ' ') }) -join "`n"
    $bytes = (New-Object Text.UTF8Encoding $false).GetBytes($text)
    for ($t = 0; $t -lt 100; $t++) {
        try { $fs = New-Object IO.FileStream($J['status'], [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
              try { $fs.Write($bytes, 0, $bytes.Length) } finally { $fs.Dispose() }; return } catch { Start-Sleep -Milliseconds 50 }
    }
}
function Get-PanelVersion([string]$file) {
    $m = Select-String -LiteralPath $file -Pattern 'EF\.VERSION = "([\d.]+)"' | Select-Object -First 1
    if ($m) { return $m.Matches[0].Groups[1].Value }
}
# .NET instead of Get-FileHash / Expand-Archive: those live in modules that can be missing here when AE was
# started from PowerShell 7 (inherited module path).
function Get-Sha256([string]$file) {
    $sha = [Security.Cryptography.SHA256]::Create(); $fs = [IO.File]::OpenRead($file)
    try { return ([BitConverter]::ToString($sha.ComputeHash($fs)) -replace '-', '') } finally { $fs.Dispose(); $sha.Dispose() }
}
$tmp = $null
try {
    Write-Status
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $hdr = @{ 'User-Agent' = 'ExportFlow-updater'; 'Accept' = 'application/vnd.github+json' }
    try { $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers $hdr -TimeoutSec 20 }
    catch { throw "Could not reach GitHub ($($_.Exception.Message))" }
    $ver = ([string]$rel.tag_name).TrimStart('v')
    $S.latest = $ver
    $S.newer = if ([version]$ver -gt [version]$J['current']) { '1' } else { '0' }
    $S.notes = (([string]$rel.body) -replace '\s*[\r\n]+\s*', ' | ')
    if ($J['mode'] -eq 'install' -and $S.newer -eq '1') {
        $name = if ($J['edition'] -eq 'drive') { "ExportFlow-Drive-$ver.zip" } else { "ExportFlow-$ver.zip" }
        $asset = $rel.assets | Where-Object { $_.name -eq $name } | Select-Object -First 1
        if (-not $asset) { throw "The release has no $name" }
        if ([string]$asset.browser_download_url -notlike "https://github.com/$Repo/releases/download/*") { throw 'Unexpected download address' }
        $tmp = Join-Path ([IO.Path]::GetTempPath()) ('ExportFlow_update_' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $tmp | Out-Null
        $zip = Join-Path $tmp $name
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing -Headers @{ 'User-Agent' = 'ExportFlow-updater' } -TimeoutSec 120
        # GitHub lists each file's SHA-256: the download must match it.
        if ([string]$asset.digest -notmatch '^sha256:([0-9a-fA-F]{64})$') { throw 'GitHub gave no checksum for the file, so it was not installed' }
        if ((Get-Sha256 $zip) -ne $matches[1]) { throw 'The download is damaged (checksum differs), nothing was installed' }
        $dir = Join-Path $tmp 'pkg'
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $dir)
        if ((Get-PanelVersion (Join-Path $dir 'ExportFlow.jsx')) -ne $ver) { throw 'The download is not the expected version, nothing was installed' }
        # panels = <Support Files>\Scripts\ScriptUI Panels. install.ps1 asks for admin rights itself if needed.
        $support = Split-Path (Split-Path $J['panels'] -Parent) -Parent
        $p = Start-Process powershell.exe -WindowStyle Hidden -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $dir 'install.ps1')`" -AEPath `"$support`""
        # An elevated copy can't report back, so check what is really installed now.
        if ((Get-PanelVersion (Join-Path $J['panels'] 'ExportFlow.jsx')) -ne $ver) { throw "The installer did not finish (administrator rights declined?), exit $($p.ExitCode)" }
        $S.installed = '1'
    }
    $S.state = 'done'
} catch {
    $S.state = 'error'; $S.message = $_.Exception.Message
} finally {
    if ($tmp -and (Test-Path -LiteralPath $tmp)) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    Write-Status
}
