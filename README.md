# ExportFlow

After Effects 2026 panel for the W Moments export steps, with Topaz Video running in the background (no Topaz window).

## Install

1. Download the zip from the [latest release](https://github.com/Tetroner9/ExportFlow/releases/latest): `ExportFlow-<version>.zip`, or `ExportFlow-Drive-<version>.zip` to also put the final video in Google Drive.
2. Unzip it, close After Effects and double-click `install.cmd`.
3. Follow the rest of `HOW-TO-INSTALL.txt` in the zip (load the output template once, allow scripts to write files, set your folders).

The CC and Final Flicker presets (`GHXZ CC_v2.ffx`, `final flicker main.ffx`) are not included. Pick your own in **Settings**.

## Update

Press **Update** in the panel (next to Settings). It looks for a newer release here, shows what changed, and installs it after you say yes; then restart After Effects. The panel also looks once a day when it opens: the button then reads **Get <version>**. Settings, presets and templates are kept. Nothing is sent except a plain request to this repo's release page, and the download is checked against the SHA-256 GitHub lists for it.

Versions before 2.6.1 have no working Update button: install 2.6.1 or later by hand once.

## Buttons

| Button | What it does |
|---|---|
| 1. Render Before CC | Pick the raw clips comp. Increment and Save, 32 bpc + working space None, render with GHFXZ RENDER / GHXZ Output to `F:\EXPORTED`, back to 8 bpc / None. Then Topaz Proteus v3 runs in the background: `F:\EXPORTED\Topaz\topaz_<name>.mov` (the raw render is not imported into the project). |
| 2. Import Topaz | Adds the Topaz v3 file to the comp, directly above the topmost raw clip (the topmost layer that was on during the render), at the render's start time. Changes nothing else. |
| 3. Cut to Outro | For the comp with the Topaz clip: switches off video and audio of every layer below it (not the outro), ends the clip where the outro precomp starts, and adds the cut-off part to the outro precomp directly above its last layer (switched off), frame-aligned, with Motion Tile 250 x 250 + Mirror Edges (muted if that last layer was muted). Solo is cleared in both comps. The outro = a precomp with "outro" in its name that starts after the first frame. No outro: only the switching off. |
| 4. Add CC | Adjustment layer "CC ghfxz v2" with `GHXZ CC_v2.ffx`, at the top of the comp (new layers always go on top, so Final Flicker / Beat Flicker added later sit above it). |
| 5. Add Final Flicker | Ends where the outro precomp starts (also when the outro sits inside a precomp of the comp). Asks first: sync the flicker to the music's beat? **Yes**: the BeatFlicker dialog opens (pick the music layer; a "Beat Flicker" S_Flicker layer flashes on every beat; see `E:\Programming\BeatFlicker`). **No**: adjustment layer "Final Flicker" with `final flicker main.ffx` (Sapphire S_Flicker) at the top of the comp you pick. |
| 6. Render After CC | Optional **Delete the AE renders when Topaz is done** in its pop-up: the helper checks the Topaz file has all its frames, then moves the After CC render and this project's Before CC render (if its Topaz file exists and the project doesn't use the render) to the Recycle Bin. If the audio is then fixed, the `- unfixed audio` original goes there too (after the same frame check). Checks the color options (Adobe engine, Linearize off, 1.0 gamma blend off, Compensate on) and Magic Sharp freeze layers, pick the main comp, Increment and Save, 32 bpc + sRGB IEC61966-2.1, render, back to 8 bpc / None. When you click it asks everything up front, so you can go AFK: the file name (filled in with the video title), the audio fix choice (**Fix audio** / **Don't fix** / **Ask me after Topaz**) and, in the Drive edition, the Drive folder; after the render Topaz Proteus v4 2x (2160x2880) makes `F:\EXPORTED\Topaz\<name>.mp4`. |
| Audio level check (checkbox, on by default) | Before Topaz v4 starts, the helper measures the After CC render's audio (true peak + loudness, about a second; Topaz copies this audio unchanged). If the true peak is above **-1 dBTP**, it does what you picked with the file name (**Ask me after Topaz** = a pop-up after Topaz v4). **Fix audio**: the fixed file keeps your name (`<name>.mp4`) and the original is renamed to `<name> - unfixed audio.mp4` (kept, unless the delete option was ticked); video stream copied (no re-encode), audio limited to -1 dBTP, AAC 320k. If the original is open in another program it is left alone and the fix is saved as `<name> - audio fixed.mp4`. **Don't fix** = nothing is renamed. If the audio is fine there is no pop-up, the status line just says "Audio OK". Also applies to Topaz only > v4 After. |
| Topaz only | Runs just the v3 or v4 Topaz step on a file you already rendered (v4 asks for the file name). |
| Pause / Resume | Pauses the running Topaz v3 / v4 engine pass (the helper suspends Topaz's ffmpeg process, so the GPU is free) and resumes it from the same frame. Not available while starting, during the copy pass, the audio fix or an upload. |
| Cancel | Stops the running Topaz job (or Drive upload) and removes its unfinished file. |

The two render buttons do Increment and Save first (`name 10.aep` -> `name 11.aep`, never overwrites). Import Topaz, Add CC and Add Final Flicker only change the open project; every button's changes are one undo group (one Ctrl+Z). Renders and Topaz files never overwrite: a taken name gets `_2`, `_3`, ...

**Magic Sharp check:** if the comp reads a comp containing BCC Magic Sharp through a frozen / time-remapped layer, it offers to replace each frozen layer's source with a still of that frame (rendered After CC as "TIFF Sequence with Alpha" into `<project folder>\ExportFlow stills`).

**After a failed render**, AE keeps failing until the project is closed and reopened. The panel says so and puts the color back to 8 bpc / None.

## Topaz helper

`ExportFlow_helper\launch.vbs` starts `topaz-run.ps1` hidden (via `system.callSystem`, so AE's "Warn User When Executing Files" stays on and does not pop up). The helper runs Topaz's own `ffmpeg.exe` with the `tvai_up` settings copied from the Topaz log of your manual exports, then the same second pass Topaz runs (copies the streams and adds the Topaz metadata). Job, status and log files: `%APPDATA%\ExportFlow\jobs`.

| | Before CC (v3) | After CC (v4) |
|---|---|---|
| Model | prob-3 | prob-4 |
| Size | 1080x1440 | 2160x2880 |
| Fix compression / Improve detail / Deblur | 84 / 82 / 15 | 100 / 100 / 40 |
| Container | .mov | .mp4 |

Encoder for both: h264_nvenc High, constqp 18, p7, hq, no B-frames, GOP 30. Audio copied (or none if the render has no audio).

## Change folders or presets

Press **Settings** in the panel: export folder, Topaz output folder, Topaz install and models folders, CC and Final Flicker presets, and the two template names. Stored in AE's settings (section `ExportFlow`); an empty value follows the default (`F:\EXPORTED`, `F:\EXPORTED\Topaz`, the two presets in your User Presets folder).

## Drive edition 

Same panel; the final mp4 also goes into a Google Drive (Paraboxx / W Moments folders) through **Google Drive for Desktop** on that PC. No scripts, no extra sign-in in the panel.

- Build: `make-share-zip.ps1 -Edition Drive` -> `dist\ExportFlow-Drive-<version>.zip`. Installing it over the basic ExportFlow switches that panel to the Drive edition (same file names; Settings are kept).
- Once on that PC: install Google Drive for Desktop and sign in, then in the panel's **Settings** set **Drive folder: Paraboxx** and **Drive folder: W Moments** to those folders inside `G:\My Drive`.
- The name dialog of Render After CC / Topaz only v4 also asks for the Drive folder (or Don't put in Drive). After Topaz v4 (and the audio fix, if one runs) the final .mp4 is copied there with progress in the panel; Drive for Desktop uploads it (its taskbar icon shows the upload). A taken name gets `_2`. **7. Copy to Drive...** copies any file you pick.

## Publish an update

Raise `EF.VERSION` in `ExportFlow.jsx`, then:

```powershell
.\publish-update.ps1 -Notes "What changed"
```

It builds both editions without presets, pushes the code and makes the release; every panel from 2.6.1 on then offers it. `install.ps1` installs the local copy. `make-share-zip.ps1 -IncludePresets` makes a separate `-with-presets` zip to hand to someone directly (never uploaded).

## Templates

- **GHFXZ RENDER** (render settings): the panel recreates it automatically when it's missing (AE scripting can set every render setting; verified identical to yours).
- **GHXZ Output** (output module): must be loaded once from `GHXZ Output.aom` (Edit > Templates > Output Module > Load...). AE scripting can't set the format, channels, depth or the ProRes 4444 XQ codec.
- To avoid adding copies of other templates on a friend's PC, save just this one with **Save...** (not Save All) into `share-extras\templates`.

## Uninstall

`uninstall.cmd` removes the panel and helper, the presets `install.cmd` added (only if unchanged; the installer records them with a hash in `%APPDATA%\ExportFlow\install-manifest.txt`) and the job logs. Options `-KeepPresets`, `-KeepLogs`. Templates and your files are left alone.
