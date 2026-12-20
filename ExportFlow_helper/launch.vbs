' ExportFlow: starts the Topaz helper with no window and returns at once.
' Usage: wscript.exe launch.vbs "<job.txt>" [script.ps1 in this folder, default topaz-run.ps1]
Option Explicit
Dim sh, fso, here, job, cmd, script
If WScript.Arguments.Count < 1 Then WScript.Quit 1
job = WScript.Arguments(0)
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
script = "topaz-run.ps1"
If WScript.Arguments.Count > 1 Then script = fso.GetFileName(WScript.Arguments(1))
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & _
      here & "\" & script & """ -Job """ & job & """"
Set sh = CreateObject("WScript.Shell")
sh.Run cmd, 0, False
