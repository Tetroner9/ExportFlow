# ExportFlow Topaz helper.
# Runs the Topaz Video engine (its own ffmpeg.exe with the tvai_up filter) with no
# window, the same two passes the Topaz app runs, and writes progress to a status file
# that the After Effects panel reads.
#
# Usage: powershell -File topaz-run.ps1 -Job <job.txt>
# job.txt holds key=value lines:
#   stage=before|after     input=<rendered file>     outDir=<folder>
#   baseName=<file name without extension>            totalFrames=<n>
#   status=<status file>   cancel=<cancel flag file>  log=<log file>
#   workDir=<folder>       (optional) for the working file and an "unfixed audio" original; default outDir
#
# Rules: never overwrites a file (finds a free name), only deletes its own temp file.

param([Parameter(Mandatory = $true)][string]$Job)

$ErrorActionPreference = 'Stop'

# Job file first: it can override the Topaz install and models folders.
$J = @{}
foreach ($line in [IO.File]::ReadAllLines($Job, [Text.Encoding]::UTF8)) {
    $i = $line.IndexOf('=')
    if ($i -gt 0) { $J[$line.Substring(0, $i).Trim()] = $line.Substring($i + 1).Trim() }
}

$TopazDir  = if ($J['engineDir']) { $J['engineDir'] } else { 'C:\Program Files\Topaz Labs LLC\Topaz Video' }
$ModelDir  = if ($J['modelDir'])  { $J['modelDir'] }  else { 'C:\ProgramData\Topaz Labs LLC\Topaz Video\models' }
$Ffmpeg    = Join-Path $TopazDir 'ffmpeg.exe'
$Ffprobe   = Join-Path $TopazDir 'ffprobe.exe'
# Same metadata name Topaz writes, with the installed version (e.g. "Topaz Video 1.7.2").
$AppName   = 'Topaz Video'
try {
    $v = (Get-Item -LiteralPath (Join-Path $TopazDir 'Topaz Video.exe')).VersionInfo.ProductVersion
    if ($v) { $AppName = 'Topaz Video ' + ($v -replace '\.0$', '') }
} catch {}

# Settings copied from the Topaz log of a manual export of each preset.
$Stages = @{
    before = @{
        Filter = 'tvai_up=model=prob-3:scale=0:w=1080:h=1440:preblur=0.15:noise=0:details=0.82:halo=0:blur=0:compression=0.84:device=0:vram=1:instances=1'
        Ext    = 'mov'
        Meta   = 'Enhanced using prob-3; mode: manual; revert compression at 84; recover details at 82; sharpen at 0; reduce noise at 0; dehalo at 0; anti-alias/deblur at 15; and focus fix Off'
        Label  = 'Topaz v3'
    }
    after = @{
        Filter = 'tvai_up=model=prob-4:scale=0:w=2160:h=2880:preblur=0.4:noise=0:details=1:halo=0:blur=0:compression=1:device=0:vram=1:instances=1'
        Ext    = 'mp4'
        Meta   = 'Enhanced using prob-4; mode: manual; revert compression at 100; recover details at 100; sharpen at 0; reduce noise at 0; dehalo at 0; anti-alias/deblur at 40; and focus fix Off. Changed resolution to 2160x2880'
        Label  = 'Topaz v4'
    }
}
$Encoder = @('-c:v','h264_nvenc','-pix_fmt','yuv420p','-profile:v','high','-g','30','-preset','p7','-tune','hq',
             '-rc','constqp','-qp','18','-rc-lookahead','20','-spatial_aq','1','-aq-strength','15','-b:v','0',
             '-movflags','frag_keyframe+empty_moov+delay_moov+use_metadata_tags+write_colr','-bf','0')

# ---------- status ----------
$StatusFile = $J['status']
$LogFile    = $J['log']
$Started    = Get-Date

function Write-Log([string]$msg) {
    if ($LogFile) { Add-Content -LiteralPath $LogFile -Value ("{0:HH:mm:ss} {1}" -f (Get-Date), $msg) -Encoding UTF8 }
}

$Status = [ordered]@{ state = 'starting'; stage = $J['stage']; frame = 0; total = $J['totalFrames']; fps = 0; pct = 0; eta = ''; elapsed = ''; output = '';
                      audioNeed = ''; audioTP = ''; audioI = ''; audioTPBefore = ''; message = '' }
# Audio level check / fix: the most a true peak may reach (YouTube asks for -1 dBTP or lower).
$Inv = [Globalization.CultureInfo]::InvariantCulture
$MaxTP = -1.0
if ($J['audioMaxTP']) { [void][double]::TryParse([string]$J['audioMaxTP'], [Globalization.NumberStyles]::Float, $Inv, [ref]$MaxTP) }
# The panel reads the status file every second, so a write can hit a moment where the file is
# open there. Retry for a while; a progress update that still can't be written is skipped
# (never fatal). Final states (done / error / cancelled) retry for up to ~10 s.
function Write-Status([switch]$Final) {
    $Status.elapsed = [string][int]((Get-Date) - $Started).TotalSeconds
    $text = ($Status.GetEnumerator() | ForEach-Object { '{0}={1}' -f $_.Key, (([string]$_.Value) -replace "[`r`n]+", ' ') }) -join "`n"
    $bytes = (New-Object Text.UTF8Encoding $false).GetBytes($text)
    $tries = if ($Final) { 200 } else { 20 }
    for ($t = 0; $t -lt $tries; $t++) {
        try {
            $fs = New-Object IO.FileStream($StatusFile, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
            try { $fs.Write($bytes, 0, $bytes.Length) } finally { $fs.Dispose() }
            return
        } catch { Start-Sleep -Milliseconds 50 }
    }
    Write-Log "Status update skipped (file busy): state=$($Status.state)"
}
$script:Engine = $null      # running ffmpeg, stopped on any error
$script:TempOut = $null     # pass-1 file, removed on error
$script:Paused = $false     # engine suspended by the panel's Pause button

# Pause / Resume: the panel creates the job's pause flag file to pause and deletes it to resume.
# The engine process is suspended (all its threads frozen, nothing lost) and later resumed.
function Set-EnginePaused([bool]$on) {
    if (-not $script:Engine -or $script:Engine.HasExited -or $script:Paused -eq $on) { return }
    if (-not ('ExportFlow.Nt' -as [type])) {
        Add-Type -Namespace ExportFlow -Name Nt -MemberDefinition @'
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
[DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);
'@
    }
    $r = if ($on) { [ExportFlow.Nt]::NtSuspendProcess($script:Engine.Handle) } else { [ExportFlow.Nt]::NtResumeProcess($script:Engine.Handle) }
    if ($r -ne 0) { Write-Log ("{0} failed: NTSTATUS 0x{1:X8}" -f $(if ($on) { 'Pause' } else { 'Resume' }), $r); return }
    $script:Paused = $on
    Write-Log $(if ($on) { 'Paused by user.' } else { 'Resumed by user.' })
}
function Test-PauseWanted { return [bool]($J['pause'] -and (Test-Path -LiteralPath $J['pause'])) }

function Stop-Engine {
    if ($script:Engine -and -not $script:Engine.HasExited) {
        if ($script:Paused) { try { Set-EnginePaused $false } catch {} }
        try { $script:Engine.Kill(); $script:Engine.WaitForExit(5000) | Out-Null } catch {}
        Start-Sleep -Milliseconds 300
    }
}
# sound=1 in the job (panel Settings): tada when Topaz is done, a stop sound when it fails (sound=2: only that). Waits for the
# sound to finish (a second or two) so it isn't cut off when the helper exits.
function Play-EndSound([bool]$ok) {
    if ($J['sound'] -notin '1', '2' -or ($ok -and $J['sound'] -eq '2') -or ($J['stage'] -ne 'before' -and $J['stage'] -ne 'after')) { return }
    $wav = Join-Path $env:WINDIR ('Media\' + $(if ($ok) { 'tada.wav' } else { 'Windows Critical Stop.wav' }))
    try { if (Test-Path -LiteralPath $wav) { (New-Object Media.SoundPlayer $wav).PlaySync() } else { [Media.SystemSounds]::Asterisk.Play(); Start-Sleep 1 } } catch {}
}
function Fail([string]$msg, [switch]$KeepTemp) {
    Write-Log "ERROR: $msg"
    Stop-Engine
    if (-not $KeepTemp -and $script:TempOut -and (Test-Path -LiteralPath $script:TempOut)) {
        try { Remove-Item -LiteralPath $script:TempOut -Force; Write-Log "Removed unfinished file $script:TempOut" } catch {}
    }
    $Status.state = 'error'; $Status.message = $msg; Write-Status -Final
    Play-EndSound $false
    exit 1
}

function Quote-Arg([string]$a) {
    if ($a -eq '') { return '""' }
    if ($a -notmatch '[\s"]') { return $a }
    return '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}

# Starts the engine hidden; returns the Process.
function Start-Engine([string[]]$argList, [string]$reportFile) {
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $Ffmpeg
    $psi.Arguments = ($argList | ForEach-Object { Quote-Arg $_ }) -join ' '
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.WorkingDirectory = $TopazDir
    $psi.EnvironmentVariables['TVAI_MODEL_DIR'] = $ModelDir
    $psi.EnvironmentVariables['TVAI_MODEL_DATA_DIR'] = $ModelDir
    # ffmpeg writes its own log here (no stderr pipe to fill up)
    $psi.EnvironmentVariables['FFREPORT'] = 'file=' + ($reportFile -replace '\\', '/' -replace ':', '\:') + ':level=32'
    Write-Log ("ffmpeg " + $psi.Arguments)
    return [Diagnostics.Process]::Start($psi)
}

function Get-ReportTail([string]$file) {
    if (-not (Test-Path -LiteralPath $file)) { return '' }
    $lines = Get-Content -LiteralPath $file -Tail 40 | Where-Object { $_ -match 'rror|fail|Invalid|not found|No such|Cannot|unable' }
    return (($lines | Select-Object -Last 2) -join ' | ')
}

# Runs ffprobe and returns its stdout lines. Its stderr (warnings) is thrown away and can never
# stop the helper: Windows PowerShell turns native stderr into errors under 'Stop'.
function Invoke-Probe([string[]]$probeArgs) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = & $Ffprobe -v quiet @probeArgs 2>$null
        return @($out | Where-Object { $_ -is [string] })
    } catch { return @() }
    finally { $ErrorActionPreference = $old }
}

function Get-WorkDir([string]$outDir) {
    if (-not $J['workDir']) { return $outDir }
    if (-not (Test-Path -LiteralPath $J['workDir'])) { New-Item -ItemType Directory -Path $J['workDir'] | Out-Null }
    return $J['workDir']
}

function Test-Cancel { return ($J['cancel'] -and (Test-Path -LiteralPath $J['cancel'])) }

function Format-Db([double]$v) { return $v.ToString('0.0', $Inv) }

# Measures the first audio stream with ebur128: @{ I = integrated LUFS; TP = true peak dBTP } or $null.
# Fast (it only decodes the audio). -inf (silence) comes back as -200.
function Measure-Audio([string]$file) {
    try {
        $psi = New-Object Diagnostics.ProcessStartInfo
        $psi.FileName = $Ffmpeg
        $psi.Arguments = (@('-hide_banner','-nostdin','-nostats','-i', $file,'-vn','-map','0:a:0',
                            '-af','ebur128=peak=true:framelog=quiet','-f','null','-') | ForEach-Object { Quote-Arg $_ }) -join ' '
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.RedirectStandardError = $true
        $psi.WorkingDirectory = $TopazDir
        $p = [Diagnostics.Process]::Start($psi)
        $err = $p.StandardError.ReadToEnd()
        $p.WaitForExit()
        $sum = $err.LastIndexOf('Summary:')
        if ($p.ExitCode -ne 0 -or $sum -lt 0) { Write-Log "Audio measure failed (exit $($p.ExitCode)) on $file"; return $null }
        $t = $err.Substring($sum)
        $num = { param($s) if ($s -match 'inf') { return -200.0 } return [double]::Parse($s, $Inv) }
        $mi = [regex]::Match($t, 'I:\s+(-?inf|-?[\d\.]+)\s+LUFS')
        $mp = [regex]::Match($t, 'Peak:\s+(-?inf|-?[\d\.]+)\s+dBFS')
        if (-not $mi.Success -or -not $mp.Success) { Write-Log "Audio measure: no summary values in ffmpeg output"; return $null }
        return @{ I = (& $num $mi.Groups[1].Value); TP = (& $num $mp.Groups[1].Value) }
    } catch { Write-Log ("Audio measure error: " + $_.Exception.Message); return $null }
}

# stage=audio: copy of <input> with the video stream untouched and the audio limited to $MaxTP
# true peak, AAC 320k. A limiter on 4x oversampled audio catches the true peaks; the AAC encode can
# push them up a little, so the result is measured and redone with a lower ceiling if needed.
function Invoke-AudioFix {
    $inFile = $J['input']
    $Status.message = 'Audio fix'
    if (-not (Test-Path -LiteralPath $inFile)) { Fail "Input file not found: $inFile" }
    if (-not (Test-Path -LiteralPath $Ffmpeg)) { Fail "ffmpeg not found: $Ffmpeg" }
    $outDir = $J['outDir']
    if (-not $outDir) { $outDir = Split-Path -LiteralPath $inFile -Parent }
    if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }
    # swapNames=1: the fixed file takes the input's name and the input becomes "<name> - unfixed audio".
    # Otherwise the fixed file is "<baseName>.mp4" (default "<name> - audio fixed.mp4").
    $swap = ($J['swapNames'] -eq '1')
    $base = $J['baseName']
    if ($swap -or -not $base) { $base = [IO.Path]::GetFileNameWithoutExtension($inFile) + ' - audio fixed' }
    $final = Join-Path $outDir "$base.mp4"
    $n = 2
    while (Test-Path -LiteralPath $final) { $final = Join-Path $outDir ("{0}_{1}.mp4" -f $base, $n); $n++ }
    $Status.output = if ($swap) { $inFile } else { $final }
    $work = Get-WorkDir $outDir
    do { $temp = Join-Path $work ("{0}.mp4" -f (Get-Random -Minimum 100000000 -Maximum 999999999)) } while (Test-Path -LiteralPath $temp)

    $before = Measure-Audio $inFile
    if (-not $before) { Fail "Could not read the audio of $inFile (no audio stream?)" }
    $Status.audioTPBefore = Format-Db $before.TP
    Write-Log ("audio fix: input I={0} LUFS TP={1} dBTP, target <= {2} dBTP" -f (Format-Db $before.I), (Format-Db $before.TP), (Format-Db $MaxTP))
    $Status.state = 'running'; $Status.pct = 5; Write-Status

    $ceil = $MaxTP - 0.5
    $script:TempOut = $temp
    for ($try = 1; $try -le 4; $try++) {
        if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
        $lin = [math]::Pow(10, $ceil / 20).ToString('0.000000', $Inv)
        $af = "aresample=192000,alimiter=limit=${lin}:level=false:attack=1:release=60:asc=0,aresample=48000"
        $a = @('-hide_banner','-nostdin','-n','-nostats','-i', $inFile,'-map','0:v?','-c:v','copy','-map','0:a:0',
               '-af', $af,'-c:a','aac','-b:a','320k','-ar','48000','-map_metadata','0','-map_metadata:s:a:0','0:s:a:0',
               '-movflags','+faststart+use_metadata_tags', $temp)
        $p = Start-Engine $a "$LogFile.audio$try.txt"
        $script:Engine = $p
        while (-not $p.HasExited) {
            Start-Sleep -Milliseconds 300
            if (Test-Cancel) {
                Stop-Engine
                if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
                Write-Log 'Audio fix cancelled by user.'
                $Status.state = 'cancelled'; $Status.message = 'Cancelled'; Write-Status -Final
                exit 2
            }
        }
        $p.WaitForExit()
        if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $temp)) { Fail ("Audio fix encode failed (exit {0}). {1}" -f $p.ExitCode, (Get-ReportTail "$LogFile.audio$try.txt")) }
        $m = Measure-Audio $temp
        if (-not $m) { Fail "Could not measure the fixed audio." }
        $Status.audioTP = Format-Db $m.TP; $Status.audioI = Format-Db $m.I
        Write-Log ("audio fix try {0}: ceiling {1} dB -> I={2} LUFS TP={3} dBTP" -f $try, (Format-Db $ceil), (Format-Db $m.I), (Format-Db $m.TP))
        if ($m.TP -le $MaxTP + 0.05) { break }
        if ($try -eq 4) { Fail ("Audio still peaks at {0} dBTP after 4 tries." -f (Format-Db $m.TP)) }
        $ceil = $ceil - ($m.TP - $MaxTP) - 0.2
        $Status.pct = 5 + 20 * $try; Write-Status
    }
    $done = $null
    if ($swap) {
        # Rename the original to "<name> - unfixed audio<ext>" (free name, never overwrites),
        # then give the fixed file the original name.
        $ext = [IO.Path]::GetExtension($inFile)
        $ub = [IO.Path]::GetFileNameWithoutExtension($inFile) + ' - unfixed audio'
        $unfixed = Join-Path $work "$ub$ext"
        $n = 2
        while (Test-Path -LiteralPath $unfixed) { $unfixed = Join-Path $work ("{0}_{1}{2}" -f $ub, $n, $ext); $n++ }
        $renamed = $false
        for ($t = 0; $t -lt 20 -and -not $renamed; $t++) {
            try { Move-Item -LiteralPath $inFile -Destination $unfixed -ErrorAction Stop; $renamed = $true } catch { Start-Sleep -Milliseconds 250 }
        }
        if ($renamed) {
            try {
                Move-Item -LiteralPath $temp -Destination $inFile -ErrorAction Stop
                $done = $inFile; $Status.unfixed = $unfixed
                Write-Log "Original renamed to $unfixed; fixed file saved as $inFile"
            } catch {
                try { Move-Item -LiteralPath $unfixed -Destination $inFile -ErrorAction Stop } catch {}   # put the original back
                Write-Log "Could not move the fixed file into place: $($_.Exception.Message)"
            }
        } else {
            Write-Log "Original could not be renamed (open in another program?); saving the fixed file next to it instead."
        }
        if (-not $done) { $Status.message = 'Original is in use, so the fixed file got its own name' }
    }
    if (-not $done) {
        if (Test-Path -LiteralPath $final) { Fail "Output appeared while running, not overwriting: $final" }
        Move-Item -LiteralPath $temp -Destination $final
        $done = $final
    }
    $Status.output = $done
    $script:TempOut = $null
    # recycleUnfixed=1 (the panel's delete option): the unfixed original goes to the Recycle Bin, only
    # when the fixed file has its name and all its frames.
    if ($J['recycleUnfixed'] -eq '1' -and $Status.unfixed) {
        try {
            $fc = Get-FrameCount $Status.unfixed
            if ($fc -gt 0) { Remove-Renders @($Status.unfixed) $done $fc 'Unfixed original' 'fixed' } else { $Status.recycleNote = 'Unfixed original not deleted.' }
        } catch { $Status.recycleNote = 'Unfixed original not deleted.'; Write-Log ("Recycle error: " + $_.Exception.Message) }
    }
    $Status.state = 'done'; $Status.pct = 100
    if (-not $Status.message -or $Status.message -eq 'Audio fix') { $Status.message = 'Done' }
    Write-Log "Done: $done"
    Write-Status -Final
    exit 0
}

# stage=upload (Drive edition): copies <input> into a folder that Google Drive for Desktop syncs
# (dest=, e.g. G:\My Drive\W Moments); Drive for Desktop then uploads it by itself. Never overwrites
# (a taken name gets _2, _3 ...). The source file is only read; on error or Cancel only the
# unfinished copy this helper made is removed.
function Invoke-DriveCopy {
    $inFile = $J['input']; $dest = $J['dest']
    $where = if ($J['channelLabel']) { $J['channelLabel'] } else { $J['channel'] }
    $Status.message = "Copy to the $where Drive folder"
    if (-not (Test-Path -LiteralPath $inFile)) { Fail "File not found: $inFile" }
    if (-not $dest) { Fail "No $where Drive folder set (panel Settings)." }
    if (-not (Test-Path -LiteralPath $dest -PathType Container)) { Fail "Drive folder not found: $dest  (Is Google Drive for Desktop running and signed in?)" }
    $size = (Get-Item -LiteralPath $inFile).Length
    $ext = [IO.Path]::GetExtension($inFile); $base = [IO.Path]::GetFileNameWithoutExtension($inFile)
    $final = Join-Path $dest "$base$ext"
    $n = 2
    while (Test-Path -LiteralPath $final) { $final = Join-Path $dest ("{0}_{1}{2}" -f $base, $n, $ext); $n++ }
    $Status.output = $final; $Status.driveFolder = $where; $Status.driveName = [IO.Path]::GetFileName($final)
    $Status.sizeMB = [math]::Round($size / 1MB, 1); $Status.sentMB = 0
    $Status.state = 'running'; Write-Status
    Write-Log "drive copy: $inFile ($size bytes) -> $final"

    $buf = New-Object byte[] (8MB)
    $src = $null; $dst = $null; $made = $false; $t0 = Get-Date; $last = Get-Date; $pos = [long]0
    try {
        $src = New-Object IO.FileStream($inFile, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
        $dst = New-Object IO.FileStream($final, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        $made = $true
        while (($r = $src.Read($buf, 0, $buf.Length)) -gt 0) {
            $dst.Write($buf, 0, $r); $pos += $r
            if (Test-Cancel) {
                $dst.Dispose(); $dst = $null
                Remove-Item -LiteralPath $final -Force; $made = $false
                Write-Log 'Drive copy cancelled by user; unfinished copy removed.'
                $Status.state = 'cancelled'; $Status.message = 'Cancelled'; Write-Status -Final
                exit 2
            }
            if (((Get-Date) - $last).TotalMilliseconds -ge 700) {
                $sec = ((Get-Date) - $t0).TotalSeconds
                $Status.sentMB = [math]::Round($pos / 1MB, 1)
                $Status.pct = [int][math]::Min(99, 100 * $pos / [math]::Max(1, $size))
                if ($sec -gt 0) { $bps = $pos / $sec; $Status.speed = [math]::Round($bps / 1MB, 1); $Status.eta = [string][int](($size - $pos) / [math]::Max(1, $bps)) }
                Write-Status; $last = Get-Date
            }
        }
        $dst.Flush(); $dst.Dispose(); $dst = $null
    } catch {
        $msg = $_.Exception.Message
        if ($dst) { try { $dst.Dispose() } catch {} }
        if ($src) { try { $src.Dispose() } catch {} }
        if ($made -and (Test-Path -LiteralPath $final)) { try { Remove-Item -LiteralPath $final -Force; Write-Log "Removed unfinished copy $final" } catch {} }
        Fail "Copy to the Drive folder failed: $msg"
    } finally { if ($src) { $src.Dispose() } }
    $got = (Get-Item -LiteralPath $final).Length
    if ($got -ne $size) { Fail ("Copy in the Drive folder has {0} bytes, the file has {1}." -f $got, $size) }
    $Status.sentMB = $Status.sizeMB; $Status.state = 'done'; $Status.pct = 100; $Status.eta = ''; $Status.message = 'Done'
    Write-Log ("Copied to the Drive folder in {0:0.0} s; Google Drive for Desktop uploads it." -f ((Get-Date) - $t0).TotalSeconds)
    Write-Status -Final
    exit 0
}

# Moves AE renders to the Recycle Bin, after checking that the Topaz file is complete.
function Get-FrameCount([string]$file) {
    $n = 0
    $o = Invoke-Probe @('-select_streams','v:0','-count_packets','-show_entries','stream=nb_read_packets','-of','csv=p=0', $file)
    [void][int]::TryParse(([string]($o | Where-Object { $_ -match '^\s*\d+' } | Select-Object -First 1)).Trim().TrimEnd(','), [ref]$n)
    return $n
}
function Remove-Renders([string[]]$files, [string]$result, [int]$frames, [string]$what = 'AE renders', [string]$made = 'Topaz') {
    $n = Get-FrameCount $result
    if ($n -le 0 -or $n -lt $frames - 1) {
        $Status.recycleNote = "$what kept: the $made file has $n of $frames frames."
        Write-Log $Status.recycleNote; return
    }
    Add-Type -AssemblyName Microsoft.VisualBasic
    $ok = @(); $bad = @()
    foreach ($f in $files) {
        if ($f -ieq $result) { continue }
        for ($t = 0; $t -lt 6 -and (Test-Path -LiteralPath $f); $t++) {
            try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($f, 'OnlyErrorDialogs', 'SendToRecycleBin') } catch { Start-Sleep -Milliseconds 500 }
        }
        if (Test-Path -LiteralPath $f) { $bad += (Split-Path $f -Leaf) } else { $ok += (Split-Path $f -Leaf); Write-Log "Moved to the Recycle Bin: $f" }
    }
    $Status.recycled = $ok -join ', '
    if ($bad) { $Status.recycleNote = 'Could not delete (in use?): ' + ($bad -join ', ') + '.' }
}

# ---------- checks ----------
try {
    $stage = $J['stage']
    if ($stage -eq 'audio') { Invoke-AudioFix }
    if ($stage -eq 'upload') { Invoke-DriveCopy }
    if (-not $Stages.ContainsKey($stage)) { Fail "Unknown stage '$stage'." }
    $S = $Stages[$stage]
    $Status.message = $S.Label
    $inFile = $J['input']
    if (-not (Test-Path -LiteralPath $inFile)) { Fail "Input file not found: $inFile" }
    if (-not (Test-Path -LiteralPath $Ffmpeg)) { Fail "Topaz engine not found: $Ffmpeg" }
    if (-not (Test-Path -LiteralPath $ModelDir)) { Fail "Topaz models folder not found: $ModelDir" }
    $outDir = $J['outDir']
    if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

    $total = 0; [void][int]::TryParse([string]$J['totalFrames'], [ref]$total)

    # Only one Topaz job at a time on this PC, whoever started it: a second one waits here until the first is done.
    # Windows frees the lock when a helper ends, also when it was killed.
    $script:Gate = New-Object Threading.Mutex($false, 'Local\ExportFlowTopaz')
    $mine = $false; $waited = $false
    while (-not $mine) {
        try { $mine = $script:Gate.WaitOne(1000) }
        catch { if ($_.Exception.GetBaseException() -is [Threading.AbandonedMutexException]) { $mine = $true } else { throw } }
        if ($mine) { break }
        if (-not $waited) { $waited = $true; Write-Log 'Another Topaz job is running: waiting for it.' }
        if (Test-Cancel) { $Status.state = 'cancelled'; $Status.message = 'Cancelled'; Write-Status -Final; exit 2 }
        $Status.state = 'queued'; $Status.waiting = '1'; Write-Status
    }
    # An ExportFlow engine still running now lost its helper (killed): nobody would finish its file, so it is stopped.
    try {
        Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | Where-Object { $_.CommandLine -match '\.status\.txt\.progress' -and $_.CommandLine -match 'tvai_up' } |
            ForEach-Object { Write-Log "Stopping a leftover Topaz engine ($($_.ProcessId))."; Stop-Process -Id $_.ProcessId -Force; Wait-Process -Id $_.ProcessId -Timeout 10 -ErrorAction SilentlyContinue }
    } catch { Write-Log ('Leftover check: ' + $_.Exception.Message) }
    if ($waited) { $Status.waiting = ''; $Started = Get-Date; Write-Log 'The other job is done: starting.' }

    # Does the input have audio?  (Probe warnings, e.g. "Referenced QT chapter track not found"
    # from AE's marker/chapter track, must not count as errors.)
    $probe = Invoke-Probe @('-select_streams','a','-show_entries','stream=index','-of','csv=p=0', $inFile)
    $hasAudio = [bool]($probe | Where-Object { $_ -match '^\s*\d+\s*$' })
    if ($total -le 0) {
        $n = Invoke-Probe @('-select_streams','v:0','-count_packets','-show_entries','stream=nb_read_packets','-of','csv=p=0', $inFile)
        [void][int]::TryParse((($n | Where-Object { $_ -match '^\s*\d+\s*$' } | Select-Object -First 1) -as [string]).Trim(), [ref]$total)
    }
    $Status.total = $total
    Write-Log "stage=$stage input=$inFile audio=$hasAudio frames=$total"

    # Audio level check of the After CC render (Topaz copies this audio as it is). The panel asks
    # about a fix after Topaz is done, only when audioNeed=1. Never fatal.
    if ($J['audioCheck'] -eq '1') {
        if (-not $hasAudio) { $Status.audioNeed = '0' }
        else {
            $m = Measure-Audio $inFile
            if ($m) {
                $Status.audioTP = Format-Db $m.TP; $Status.audioI = Format-Db $m.I
                $Status.audioNeed = if ($m.TP -gt $MaxTP) { '1' } else { '0' }
                Write-Log ("audio check: I={0} LUFS TP={1} dBTP (max {2}) -> fix needed: {3}" -f $Status.audioI, $Status.audioTP, (Format-Db $MaxTP), $Status.audioNeed)
            }
        }
    }

    # Final name: <baseName>.<ext>, then <baseName>_2.<ext>, _3 ... (never overwrite)
    $base = $J['baseName']
    $final = Join-Path $outDir "$base.$($S.Ext)"
    $n = 2
    while (Test-Path -LiteralPath $final) { $final = Join-Path $outDir ("{0}_{1}.{2}" -f $base, $n, $S.Ext); $n++ }
    $Status.output = $final

    # Temp file for pass 1 (a random number name, like Topaz does)
    $work = Get-WorkDir $outDir
    do { $temp = Join-Path $work ("{0}.{1}" -f (Get-Random -Minimum 100000000 -Maximum 999999999), $S.Ext) } while (Test-Path -LiteralPath $temp)

    $progressFile = "$StatusFile.progress"
    if (Test-Path -LiteralPath $progressFile) { Remove-Item -LiteralPath $progressFile }
    $report1 = "$LogFile.pass1.txt"
    $report2 = "$LogFile.pass2.txt"

    # ---------- pass 1: enhance ----------
    $a = @('-hide_banner','-nostdin','-n','-nostats','-progress', $progressFile,'-apply_cropping','codec','-i', $inFile,
           '-sws_flags','spline+accurate_rnd+full_chroma_int','-filter_complex', $S.Filter) + $Encoder +
         @('-map_metadata','0','-map_metadata:s:v','0:s:v')
    if ($hasAudio) { $a += @('-map','0:a:0','-map_metadata:s:a:0','0:s:a:0','-c:a','copy') } else { $a += @('-an') }
    $a += @($temp)

    $Status.state = 'running'; Write-Status
    $script:TempOut = $temp
    $p = Start-Engine $a $report1
    $script:Engine = $p
    $last = Get-Date
    while (-not $p.HasExited) {
        Start-Sleep -Milliseconds 500
        if (Test-Cancel) {
            Stop-Engine
            $p.WaitForExit()
            Start-Sleep -Milliseconds 300
            if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
            Write-Log 'Cancelled by user.'
            $Status.state = 'cancelled'; $Status.message = 'Cancelled'; Write-Status -Final
            exit 2
        }
        $want = Test-PauseWanted
        if ($want -ne $script:Paused) {
            try { Set-EnginePaused $want } catch { Write-Log ("Pause/resume error: " + $_.Exception.Message) }
            $Status.state = if ($script:Paused) { 'paused' } else { 'running' }
            if ($script:Paused) { $Status.fps = 0; $Status.eta = '' }
            Write-Status; $last = Get-Date
        }
        if ($script:Paused) { if (((Get-Date) - $last).TotalSeconds -ge 5) { Write-Status; $last = Get-Date }; continue }   # still alive
        if (Test-Path -LiteralPath $progressFile) {
            try {
                $tail = Get-Content -LiteralPath $progressFile -Tail 14
                $f = ($tail | Where-Object { $_ -like 'frame=*' } | Select-Object -Last 1)
                $r = ($tail | Where-Object { $_ -like 'fps=*' } | Select-Object -Last 1)
                if ($f) { $Status.frame = [int]($f.Substring(6)) }
                if ($r) { $Status.fps = [math]::Round([double]::Parse($r.Substring(4), [Globalization.CultureInfo]::InvariantCulture), 1) }
                if ($total -gt 0) {
                    $Status.pct = [math]::Min(99, [int](100 * $Status.frame / $total))
                    if ($Status.fps -gt 0) { $Status.eta = [string][int](($total - $Status.frame) / $Status.fps) }
                }
            } catch {}
        }
        if (((Get-Date) - $last).TotalMilliseconds -ge 900) { Write-Status; $last = Get-Date }
    }
    $p.WaitForExit()
    if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $temp)) {
        $why = Get-ReportTail $report1
        if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
        Fail ("Topaz engine failed (exit {0}). {1}" -f $p.ExitCode, $why)
    }

    # ---------- pass 2: copy streams + Topaz metadata into the final file ----------
    $Status.state = 'finishing'; $Status.pct = 99; $Status.eta = ''; Write-Status
    if (Test-Path -LiteralPath $final) { Fail "Output appeared while running, not overwriting: $final" }
    $stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'")
    $b = @('-hide_banner','-nostdin','-n','-i', $temp)
    if ($hasAudio) { $b += @('-i', $inFile) }
    $b += @('-strict','experimental','-c:v','copy','-map','0:v')
    if ($hasAudio) { $b += @('-map','1:a:0','-map_metadata:s:a:0','1:s:a:0','-c:a','copy') }
    $b += @('-metadata', "videoai=$($S.Meta)", '-metadata', "videoai_application=$AppName",
            '-metadata', "videoai_timestamp=$stamp", '-metadata', 'videoai_provider=Topaz Labs',
            '-map_metadata','0','-movflags','use_metadata_tags','-fps_mode','passthrough', $final)
    $p2 = Start-Engine $b $report2
    $script:Engine = $p2
    $p2.WaitForExit()
    if ($p2.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $final)) {
        Fail ("Second pass failed (exit {0}). {1}  Pass-1 file kept: {2}" -f $p2.ExitCode, (Get-ReportTail $report2), $temp) -KeepTemp
    }
    Remove-Item -LiteralPath $temp -Force   # our own temp file
    $script:TempOut = $null
    if (Test-Path -LiteralPath $progressFile) { Remove-Item -LiteralPath $progressFile }

    # The panel's "Delete the AE renders when Topaz is done": recycle1 = this input, recycle2 = the
    # Before CC render. Only when the finished file has all its frames.
    $rec = @($J['recycle1'], $J['recycle2']) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) }
    if ($rec) { try { Remove-Renders $rec $final $total } catch { $Status.recycleNote = 'AE renders not deleted.'; Write-Log ("Recycle error: " + $_.Exception.Message) } }

    $Status.state = 'done'; $Status.pct = 100; $Status.frame = $total; $Status.message = 'Done'
    Write-Log "Done: $final"
    Write-Status -Final
    Play-EndSound $true
    exit 0
}
catch {
    Fail ("Helper error: " + $_.Exception.Message)
}
