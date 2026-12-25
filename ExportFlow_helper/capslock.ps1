# Caps Lock on while After Effects renders: AE then stops drawing the preview, so the render isn't slowed down.
# Started hidden by the panel (launch.vbs <flag file> capslock.ps1). The panel deletes the flag file when the
# render has ended. Caps Lock then goes off again, also when After Effects was closed or crashed meanwhile.
# If Caps Lock was already on, it's yours and stays on.
param([Parameter(Mandatory = $true)][string]$Job)
$ErrorActionPreference = 'SilentlyContinue'
$mutex = New-Object Threading.Mutex($false, 'ExportFlow_CapsLock')
try { [void]$mutex.WaitOne(10000) } catch {}                   # one at a time: a render right after another one
try {
    if (-not (Test-Path -LiteralPath $Job) -or [Console]::CapsLock) { return }
    $keys = New-Object -ComObject WScript.Shell
    $keys.SendKeys('{CAPSLOCK}')
    while ((Test-Path -LiteralPath $Job) -and (Get-Process AfterFX)) { Start-Sleep -Milliseconds 400 }
    if ([Console]::CapsLock) { $keys.SendKeys('{CAPSLOCK}') }
} finally {
    Remove-Item -LiteralPath $Job -Force
    $mutex.ReleaseMutex()
}
