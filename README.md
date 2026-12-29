# ExportFlow

An After Effects panel that takes a short-form video from raw clips to a finished, upscaled export. It renders from After Effects, runs Topaz Video in the background, brings the result back in, and adds your color correction and flicker, all from one docked panel.

- **No Topaz window.** Topaz's own engine runs hidden, with progress, Pause and Cancel in the panel.
- **Walk away.** The final export asks everything up front, then renders, upscales and fixes the audio by itself.
- **Safe.** Renders are never overwritten, the render buttons save a new project version first, and each button's project edits undo with one Ctrl+Z.

## Requirements

- Windows 10 or 11
- After Effects 2026
- Topaz Video 1.7 or newer, with Proteus v3 and v4 downloaded ([how to get the older v3](#get-the-proteus-models))
- An NVIDIA graphics card (the Topaz step encodes with NVENC)
- Your own color correction and flicker presets (`.ffx`), plus any plugins they use. The Rand Freq box works with presets that use S_Flicker (Sapphire).

**Frame size:** the Topaz step outputs 3:4 vertical video, 1080x1440 before color correction and 2160x2880 for the final file. Use a 1080x1440 comp, or change the sizes in `ExportFlow_helper\topaz-run.ps1`.

## Install

1. Download `ExportFlow-<version>.zip` from the [latest release](https://github.com/Tetroner9/ExportFlow/releases/latest).
2. Unzip it, close After Effects and double-click `install.cmd`.
3. Start After Effects and turn on **Edit > Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network**.
4. Load the output template once: **Edit > Templates > Output Module > Load...**, then pick `GHXZ Output.aom` from the `templates` folder.
5. Restart After Effects, open **Window > ExportFlow.jsx** and dock it.
6. Press **Settings** and choose your export folder, Topaz folders and presets.

`HOW-TO-INSTALL.txt` in the zip has the same steps in more detail.

## Get the Proteus models

The panel uses two versions of Proteus: **v3** before color correction and **v4** for the final file. Topaz Video hides older versions like v3 until you turn them on, and it downloads a model the first time you use it.

1. Open Topaz Video and go to **File > Preferences > Application**.
2. Turn on **Enable Previous Model Versions**. The model list now also shows the older versions.
3. Load a short 1080x1440 clip, a second or two is enough.
4. Choose the **Proteus** enhancement model, pick version **3**, keep the output at the original size, and export. Topaz downloads the model first, so stay online.
5. Do the same with version **4** and the output at **2x**.

To check, add or remove models, go to **File > Model Manager** and find **Proteus v3** and **v4** in the list. Tick a model to download it, untick it to remove it, then press **Confirm**.

You can also look in `C:\ProgramData\Topaz Labs LLC\Topaz Video\models`, which should have files starting with `prob-v3-` and `prob-v4-`. If you moved the models folder, set the same folder in the panel's **Settings**.

Use a 1080x1440 clip because Topaz keeps separate model files for different frame sizes. Topaz describes older versions as unsupported; see [its page on previous model versions](https://docs.topazlabs.com/topaz-video/advanced-functions/previous-model-versions).

## Workflow

| Button | What it does |
|---|---|
| **1. Render Before CC** | Asks for the raw clips comp, its outro precomp and the raw clip inside the outro. Solos that clip so the outro text and effects stay out, renders the comp at 32 bpc, then upscales and cleans it with Topaz Proteus v3 in the background. |
| **2. Import Topaz** | Adds the Topaz file directly above your raw clips, lined up with them. |
| **3. Cut to Outro** | Turns off the layers below the Topaz clip, cuts the clip where the outro starts, and puts the rest inside the outro precomp with Motion Tile. It asks which precomp is the outro (any name) and remembers your choice. |
| **4. Add CC** | Adds an adjustment layer with your color correction preset at the top of the comp. |
| **5. Add Final Flicker** | Asks for the Rand Freq of S_Flicker (how fast it flickers; leave it empty to keep the preset's own), then adds your flicker preset. It stops where the outro starts (the precomp you picked in step 3 in this project, or one with "outro" in its name). |
| **6. Render After CC** | Renders the main comp at 32 bpc in sRGB, then makes the final 2x `.mp4` with Topaz Proteus v4. |
| **Do everything (1 to 6)** | Does all six steps by itself, at the top of the panel. |

**Do everything** asks all its questions in two windows before it starts, so you can walk away afterwards:

1. The raw clips comp, the layer to put the Topaz clip above, the outro precomp and its raw clip, the main comp, and the flicker: your preset or none, with the Rand Freq of S_Flicker. It guesses these, so usually you only check them.
2. The same questions as **Render After CC** (below).

It needs a color correction preset, which you pick in **Settings**. Start it on a project that has no Topaz clip or CC layer yet; the first window warns you if it finds one. If a step fails, it stops there and says which one, and you can go on with the normal buttons. To stop it yourself, press **Cancel** while Topaz runs, or **Stop** in the Render Queue while After Effects renders.

**Render After CC** asks for these before it starts:

- the name of the final file
- which channel it's for, if you set up channels (see below)
- what to do if the audio peaks too high: fix it, leave it, or ask later
- whether to turn on motion blur (on by default) for every layer in your clips, outro and text comps
- whether to move the After Effects renders to the Recycle Bin once the Topaz file is complete

**Motion blur.** It is switched on before both renders, because the moves of your clips are already part of the raw render. **Render Before CC** does it for every layer in the raw clips comp and its outro, and has its own checkbox. For **Render After CC**, the panel looks inside the main comp for the clips comp (the one you rendered in step 1, or one with "all clips" in its name), its outro precomp, and the text comp (one with "text", "caption" or "subtitle" in its name). The window lists the ones it found. The switches stay on in the project afterwards.

**Channels (optional).** If you make videos for more than one channel, type their names in **Settings > Channels**, separated by commas, for example `Channel A, Channel B`. Each name is a folder inside your export folder, created when it's first needed. The panel then asks which channel each video is for and puts the finished `.mp4` in that folder. An "unfixed audio" copy stays in the Topaz folder. Leave the field empty and everything goes to the Topaz folder, without the question.

If After Effects crashes or is closed on the way, open the project again and press **Do everything**: it offers to go on where it stopped, with the answers you gave. A Topaz job keeps going by itself meanwhile: a small window shows it when After Effects opens, and a second Topaz job never runs next to it (it waits for the first).

Other controls:

- **Audio level check:** measures the audio of the final render. If the true peak is above -1 dBTP, it can make a limited copy without re-encoding the video.
- **Topaz only:** runs just the Topaz step on a file you already rendered.
- **Pause / Resume:** frees the graphics card and continues from the same frame.
- **Cancel:** stops the running job and removes its unfinished file.

## Update

Press **Update** in the panel. It shows what's new, installs it after you say yes, and asks you to restart After Effects. Your settings, presets and templates are kept.

After the restart, a **What's new** window lists the changes, including those of any versions you skipped. It shows once per update.

The panel also checks once a day when it opens. If there's a new version, the button reads **Get** and the version number. The check is a plain request to this repo's release page, and each download is verified against the SHA-256 checksum GitHub lists for it.

Versions before 2.6.1 have to be updated by hand once.

## Color settings

The panel switches the project's color settings by itself for each render, then puts them back. You don't need to change anything in **File > Project Settings > Color**.

| | Bit depth | Working color space |
|---|---|---|
| While editing | 8 bpc | None |
| Render Before CC | 32 bpc | None |
| **Render After CC (final)** | **32 bpc** | **sRGB IEC61966-2.1** |

Before each render the panel reads the settings back from After Effects. If they don't match this table, it stops and tells you instead of rendering with the wrong color.

## Good to know

- **File names:** a name that's taken gets `_2`, `_3` and so on.
- **After a failed render**, After Effects keeps failing until you close and reopen the project. The panel tells you when this happens.
- **BCC Magic Sharp:** it can fail when a frozen or time-remapped layer reads a comp that uses it. The panel finds frozen layers like that before the final render and offers to replace them with stills.
- **Presets** are not included. Choose your own in Settings.
- **Caps Lock:** it turns on while After Effects renders, so the preview isn't drawn, and off again when the render ends. Anything you type meanwhile is in capitals. If it was already on, it stays on. Turn this off in Settings.
- **Sound:** Windows plays a sound when a Topaz run is done, and a different one if it fails. Turn it off in Settings.
- **Status:** the panel shows progress and results at the bottom, in green when done, yellow for a warning, red when something failed and blue while working. Files the panel deleted are listed on an orange line below. The version number is at the bottom left.

<details>
<summary><b>Topaz settings</b></summary>

| | Before CC (Proteus v3) | After CC (Proteus v4) |
|---|---|---|
| Output size | 1080x1440 | 2160x2880 |
| Fix compression | 84 | 100 |
| Improve detail | 82 | 100 |
| Deblur | 15 | 40 |
| Container | .mov | .mp4 |

Both use H.264 NVENC, High profile, constant QP 18, no B-frames and a GOP of 30. Audio is copied unchanged.

`launch.vbs` starts `topaz-run.ps1` with no window, and that runs the `ffmpeg.exe` that comes with Topaz Video. Job, status and log files are in `%APPDATA%\ExportFlow\jobs`.

</details>

<details>
<summary><b>Google Drive edition</b></summary>

`ExportFlow-Drive-<version>.zip` is the same panel, and it also copies the final `.mp4` into a Google Drive folder. You choose between two folders for each export.

1. Install Google Drive for Desktop and sign in.
2. In the panel's **Settings**, set the two Drive folders to folders inside `G:\My Drive`.

Google Drive for Desktop does the upload, so the panel needs no Google sign-in. **7. Copy to Drive...** copies any video you pick. Installing this edition over the standard one keeps your settings.

</details>

<details>
<summary><b>For developers</b></summary>

- `install.ps1` installs the local copy.
- `make-share-zip.ps1` builds the zip. Add `-Edition Drive` for the Drive edition.
- `publish-update.ps1` builds both editions, pushes the code and makes the release. First raise `EF.VERSION` in `ExportFlow.jsx` and add that version's changes at the top of `ExportFlow_helper\changelog.txt`. They become the release notes and the panel's What's new window. Fixes only: `2.9` to `2.9.1`. Something new: `2.8` to `2.9`, and `2.9` to `3.0`.

</details>

## Uninstall

Close After Effects and run `uninstall.cmd` from the zip. It removes the panel, its helper files, its logs, and any unchanged presets the installer added. Your projects, renders and templates stay.
