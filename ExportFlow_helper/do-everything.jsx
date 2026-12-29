/*  ExportFlow: the "Do everything (1 to 6)" button. Loaded by ExportFlow.jsx, not a script to run by itself.
    Uses the panel's own steps, so each one does exactly what its button does:
      questions -> 1 render + Topaz v3 -> 2 import -> 3 cut to outro -> 4 CC -> 5 flicker -> 6 render + Topaz v4  */
(function () {
    var EF = $.global.ExportFlow, T = EF._t;
    var LOCK = "the automatic run (1 to 6) is going on.\n\nTo stop it, press Cancel while Topaz runs, or Stop in the Render Queue while After Effects renders.";

    function names(list) { var n = []; for (var i = 0; i < list.length; i++) n.push(list[i].name); return n; }
    function idx(list, item) { for (var i = 0; i < list.length; i++) if (item && list[i].id === item.id) return i; return -1; }

    // Everything the later steps need, checked before you walk away.
    function missing() {
        var c = T.cfg(), bad = [];
        if (!new File(c.ccPreset).exists) bad.push("CC preset not found, pick yours in Settings: " + c.ccPreset);
        if (!new File(c.topazApp + "\\ffmpeg.exe").exists) bad.push("Topaz Video not found, set its folder in Settings: " + c.topazApp);
        if (!new Folder(c.topazModels).exists) bad.push("Topaz models not found, set the folder in Settings: " + c.topazModels);
        if (!new File(T.helperDir().fsName + "\\launch.vbs").exists) bad.push("The ExportFlow helper files are missing, install ExportFlow again: " + T.helperDir().fsName);
        return bad;
    }

    // First window: which comps and layers, and the flicker. Returns the answers or null.
    function askSetup() {
        var comps = T.allComps(), cn = names(comps), i;
        if (!comps.length) { alert("ExportFlow: this project has no comps."); return null; }
        var find = function (re) { for (var k = 0; k < comps.length; k++) if (re.test(comps[k].name)) return comps[k]; return null; };
        var raw = find(/all clips/i) || find(/raw/i) || T.activeComp() || comps[0];

        var w = new Window("dialog", "ExportFlow - Do everything (1 of 2: comps)");
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        function row(label) {
            var g = w.add("group"); g.orientation = "row"; g.spacing = 6;
            g.add("statictext", undefined, label).preferredSize = [150, 20];
            var d = g.add("dropdownlist"); d.preferredSize = [320, 22];
            return d;
        }
        function fill(d, items, sel) { d.removeAll(); for (var k = 0; k < items.length; k++) d.add("item", items[k]); if (items.length) d.selection = Math.max(0, sel); }
        var dRaw = row("Raw clips comp:"), dTop = row("Put Topaz above:"), dOut = row("Outro precomp:"), dRawO = row("Raw clip in outro:"), dMain = row("Main comp (final):"), dFl = row("Final flicker:");
        var fr = T.addFreqRow(w, 150);
        var warn = w.add("statictext", undefined, " ", { multiline: true }); warn.preferredSize = [476, 46];
        try { warn.graphics.foregroundColor = warn.graphics.newPen(warn.graphics.PenType.SOLID_COLOR, [1, 0.8, 0.3], 1); } catch (e0) {}
        var layers = [], outros = null, raws = null;
        function fromOutro() { raws = T.outroRawChoices(dOut.selection ? outros.layers[dOut.selection.index] : null); T.fillList(dRawO, raws); }

        // The comp the raw comp sits in; the raw comp itself when it is used nowhere.
        function mainOf(c) {
            var seen = {};
            while (c.usedIn.length && !seen[c.id]) { seen[c.id] = true; c = c.usedIn[0]; }
            return c;
        }
        function fromRaw() {
            var c = comps[dRaw.selection.index], ln = [], j, l, sel = 0, top = T.topRawLayer(c, []);
            layers = [];
            for (j = 1; j <= c.numLayers; j++) {
                l = c.layer(j); layers.push(T.layerId(l));
                ln.push(j + ". " + l.name + (l.enabled ? "" : "  (off)"));
                if (top && l.index === top.index) sel = j - 1;
            }
            fill(dTop, ln, sel);
            outros = T.outroChoices(c);
            T.fillList(dOut, outros);
            fromOutro();
            fill(dMain, cn, idx(comps, mainOf(c)));
            // Left over from an earlier run: the raw render would contain them.
            var old = [];
            for (j = 1; j <= c.numLayers; j++) {
                l = c.layer(j);
                if (l.enabled && (/^(CC ghfxz v2|Final Flicker|Beat Flicker)$/i.test(l.name) || (l.source && /^topaz_/i.test(l.source.name)))) old.push(l.name);
            }
            warn.text = old.length ? "Careful: '" + c.name + "' already has " + old.join(", ") + ". Delete or switch off these first, or they end up in the new raw render." : " ";
        }
        fill(dRaw, cn, idx(comps, raw));
        fromRaw();
        dRaw.onChange = function () { if (dRaw.selection) fromRaw(); };
        dOut.onChange = function () { if (dOut.selection) fromOutro(); };
        var modes = ["preset", "none"], last = T.getS("auto.flicker", "preset"), ms = 0;
        for (i = 0; i < modes.length; i++) if (modes[i] === last) ms = i;
        fill(dFl, ["Final flicker preset", "No flicker"], ms);
        dFl.onChange = function () { if (dFl.selection) fr.row.enabled = modes[dFl.selection.index] !== "none"; };
        dFl.onChange();
        w.add("statictext", undefined, "The raw outro clip is soloed for the raw render only. The other questions come next.");
        var g = w.add("group"); g.alignment = ["right", "top"];
        g.add("button", undefined, "Cancel", { name: "cancel" });
        var freq = null;
        g.add("button", undefined, "Next", { name: "ok" }).onClick = function () {
            if (fr.row.enabled) { freq = fr.read(); if (freq === undefined) return; }
            w.close(1);
        };
        if (w.show() !== 1) return null;
        var a = { raw: comps[dRaw.selection.index], main: comps[dMain.selection.index], targetId: dTop.selection ? layers[dTop.selection.index] : 0,
                  outro: outros.layers[dOut.selection.index], outroRawId: raws.ids[dRawO.selection.index], mode: modes[dFl.selection.index], randFreq: freq };
        a.outroId = a.outro ? T.layerId(a.outro) : 0;
        T.setS("auto.flicker", a.mode);
        return a;
    }

    function doEverything() {
        if (!T.needProject()) return;
        if (EF.renderFailed && !confirm("A render failed earlier in this session. AE usually keeps failing until the project is closed and reopened.\n\nGo on anyway?")) return;
        var bad = T.colorSetupProblems().concat(missing());
        if (bad.length) { alert("ExportFlow: fix these first, nothing was started:\n\n- " + bad.join("\n- ")); return; }
        var old = EF.interrupted();
        if (old && old.title === T.videoTitle() &&
            confirm("The last run of this project was interrupted, because After Effects closed or crashed.\n\nYes = go on where it stopped, with the answers you gave.\nNo = start a new run.", false, "ExportFlow - Do everything"))
            return goOn(old);
        if (T.topazRunning()) { alert("ExportFlow: a Topaz job is still running. Wait for it to finish first."); return; }
        var a = askSetup();
        if (!a) return;
        if (!a.targetId) { alert("ExportFlow: '" + a.raw.name + "' has no layers."); return; }
        if (a.mode === "preset" && !new File(T.cfg().flickerPreset).exists) {
            alert("ExportFlow: the Final Flicker preset was not found, nothing was started:\n\n" + T.cfg().flickerPreset + "\n\nPick yours in Settings, or choose \"No flicker\".");
            return;
        }
        a.fix = T.magicSharpFixWanted(T.riskyLayers(a.main));
        a.name = T.askTopazName(T.videoTitle(), null, a.main, true);
        if (!a.name) return;                                   // Cancel anywhere = nothing started
        return start({ rawId: a.raw.id, mainId: a.main.id, targetId: a.targetId, outroId: a.outroId, outroRawId: a.outroRawId, mode: a.mode, randFreq: a.randFreq,
                       fix: a.fix, name: a.name, title: T.videoTitle(), step: 1, channel: T.getS("after.pendingChannel", ""), audio: T.getS("after.pendingAudio", ""),
                       upload: T.getS("after.pendingUpload", ""), recycle: T.getS("after.pendingRecycle", "") });
    }
    function begin(a) {
        EF.auto = a;
        EF.lock = LOCK;
        EF.statusPrefix = "Auto " + a.step + "/6: ";
    }
    function start(a) {
        var raw = T.compById(a.rawId), outro = a.outroId ? T.layerByIdIn(raw, a.outroId) : null;
        T.setS("before.topazOut", "");
        begin(a);
        remember(a);
        try { return T.doRenderBefore({ comp: raw, outro: outro, outroRawId: a.outroRawId }); }
        catch (e) { stop(); throw e; }
    }

    // The run is also kept in the settings, so it can go on after After Effects crashed or was closed.
    function remember(a) {
        var s = [];
        if (a) for (var k in a) if (a.hasOwnProperty(k)) s.push(k + "=" + (a[k] === null || a[k] === undefined ? "" : a[k]));
        T.setS("auto.run", s.join("|"));
        T.keepSettings();
    }
    // The run that was going on when After Effects closed, or null.
    EF.interrupted = function () {
        var s = T.getS("auto.run", ""), a = {}, p, i, k;
        if (!s || EF.auto) return null;
        p = s.split("|");
        for (i = 0; i < p.length; i++) { k = p[i].indexOf("="); if (k > 0) a[p[i].substring(0, k)] = p[i].substring(k + 1); }
        var ids = ["rawId", "mainId", "targetId", "outroId", "outroRawId"];
        for (i = 0; i < ids.length; i++) a[ids[i]] = parseInt(a[ids[i]], 10) || 0;
        a.randFreq = a.randFreq ? parseFloat(a.randFreq) : null;
        a.fix = a.fix === "true";
        a.step = 1;
        return a.title && a.rawId && a.mainId ? a : null;
    };
    // What the open project still needs (nothing is saved between steps 2 and 5, so it may have gone back to before step 2).
    function nextStep(a, raw) {
        var out = T.getS("before.topazOut", ""), f = out ? new File(out) : null, i, l, topaz = false, cc = false, fl = false;
        if (!f || !f.exists || T.getS("before.topazProject", "") !== a.title) return 1;
        for (i = 1; i <= raw.numLayers; i++) {
            l = raw.layer(i);
            if (l.source && l.source.file && l.source.file.fsName === f.fsName) topaz = true;
            if (l.name === "CC ghfxz v2") cc = true;
            if (l.name === "Final Flicker") fl = true;
        }
        if (!topaz) return 2;
        if (!cc) return 3;
        return a.mode === "preset" && !fl ? 5 : 6;
    }
    function goOn(a) {
        var raw = T.compById(a.rawId), main = T.compById(a.mainId), waiting = T.topazRunning();
        if (!raw || !main || (a.outroId && !T.layerByIdIn(raw, a.outroId))) { remember(null); alert("ExportFlow: a comp or the outro of that run is not in this project any more. Press Do everything again to start a new run."); return; }
        if (waiting && T.getS("activeStage", "") !== "before") { alert("ExportFlow: a Topaz job is still running. Wait for it to finish first."); return; }
        T.setS("after.pendingChannel", a.channel); T.setS("after.pendingAudio", a.audio); T.setS("after.pendingUpload", a.upload); T.setS("after.pendingRecycle", a.recycle);
        if (waiting) { begin(a); T.setStatus("going on when Topaz v3 is done...", 0, "busy"); return; }
        a.step = nextStep(a, raw);
        if (a.step === 1) return start(a);                     // the raw render or Topaz didn't finish: again, without the questions
        begin(a);
        T.setStatus("going on from step " + a.step + "...", 0, "busy");
        later(300);
    }

    function stop() {
        if (EF.autoTask) { try { app.cancelTask(EF.autoTask); } catch (e) {} }
        EF.autoTask = 0; EF.auto = null; EF.lock = null; EF.statusPrefix = "";
        remember(null);
    }
    function later(ms) { EF.autoTask = app.scheduleTask("$.global.ExportFlow.autoNext()", ms, false); }

    EF.onEvent = function (name) {
        if (!EF.auto) {                                         // finished with the normal buttons: nothing left to go on with
            if (name === "after-rendered" && EF.interrupted() && EF.interrupted().title === T.videoTitle()) remember(null);
            return;
        }
        if (name === "before-done") { EF.auto.step = 2; later(1500); }
        else if (name === "after-rendered") stop();             // Topaz v4 runs: from here it is the normal button 6
        else if (name === "stopped") {
            var at = EF.auto.step;
            stop();
            EF.statusPrefix = "";
            EF.autoStoppedAt = at;
        }
    };

    // Steps 2 to 6, one per call with a pause in between so After Effects can catch up.
    EF.autoNext = function () {
        EF.autoTask = 0;
        var a = EF.auto;
        if (!a) return;
        var n = a.step, async = false;
        try {
            EF.busy = true;
            if (!app.project.file || T.videoTitle() !== a.title) throw new Error("another project is open now");
            var raw = T.compById(a.rawId), main = T.compById(a.mainId);
            if (!raw || !main) throw new Error("a comp of this run was deleted");
            EF.statusPrefix = "Auto " + n + "/6: ";
            if (n === 2) {
                var t = T.layerByIdIn(raw, a.targetId);
                if (!t) throw new Error("the raw clip to put Topaz above was deleted");
                T.doImportTopaz({ comp: raw, target: t });
            } else if (n === 3) {
                var o = a.outroId ? T.layerByIdIn(raw, a.outroId) : null;
                if (a.outroId && !o) throw new Error("the outro precomp was deleted");
                T.doCutOutro({ comp: raw, outro: o });
            } else if (n === 4) T.doAddCC({ comp: raw });
            else if (n === 5) {
                if (a.mode === "preset") T.doAddFlicker({ comp: raw, randFreq: a.randFreq });
            } else if (n === 6) {
                if (T.getS("after.pendingRecycle", "") === "1") { var r = T.rawBeforeRender(); T.setS("after.recycleBefore", r ? r.fsName : ""); }
                async = T.doRenderAfter({ comp: main, name: a.name, fix: a.fix }) === true;
                if (!async) throw new Error("the final render did not start");
            }
            if (n < 6) { a.step = n + 1; later(1500); }
        } catch (e) {
            stop(); async = false;
            T.setStatus("Do everything stopped at step " + n + ": " + e.toString().replace(/^Error: /, "") + ". Finish with the buttons below.", 0, "error");
        }
        if (!async) EF.release();
    };

    EF.autoUI = function (ui) {
        ui.head("ALL IN ONE");
        var b = ui.btn("Do everything (1 to 6)", "Asks everything first (comps, outro, flicker and its Rand Freq, file name, channel, audio, motion blur, delete), then does steps 1 to 6 by itself: raw render, Topaz v3, import, cut to outro, CC, flicker, final render, Topaz v4 and the audio fix. If a step fails it stops there and you can go on with the normal buttons.");
        ui.info("Asks everything first, then runs all six\nsteps by itself, up to the final .mp4");
        ui.sep();
        b.onClick = T.action("Do everything", doEverything);
    };
})();
