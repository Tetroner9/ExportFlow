/*  BeatFlicker - After Effects panel: make S_Flicker (or any effect) flicker on the music's beats.
    Press "Flicker to Beats", pick the comp, the music layer and the flicker layer, and the panel
      1. reads the music's loudness with AE's own "Convert Audio to Keyframes" (temporary layer, removed after),
      2. finds the beats (sudden jumps in loudness; optional low-pass so it hears the kick drum),
      3. keys the flicker on each beat: layer Opacity (adjustment layer) or any number on the flicker effect.
    Everything it changes is one undo step (Ctrl+Z to try again with other settings).                    */

(function (thisObj) {
    var BF = $.global.BeatFlicker = $.global.BeatFlicker || {};
    BF.VERSION = "1.0";
    BF.SECTION = "BeatFlicker";

    // ------------------------------------------------------------------ settings
    function getS(k, d) {
        try { if (app.settings.haveSetting(BF.SECTION, k)) return app.settings.getSetting(BF.SECTION, k); } catch (e) {}
        return d;
    }
    function setS(k, v) { try { app.settings.saveSetting(BF.SECTION, k, String(v)); } catch (e) {} }
    function getN(k, d) { var n = parseFloat(getS(k, "")); return isNaN(n) ? d : n; }

    // S_Flicker settings for a new "Beat Flicker" layer. Its Opacity is keyed 0 between beats and 100 on a beat,
    // so these only show on the beats: a strong per-frame flicker (Amplitude 0.6, a new value every frame)
    // on top of a brightness boost, so every beat flashes brighter. S_Flicker's defaults (Amplitude 0.2) are too faint.
    var BEST_S_FLICKER = { "Amplitude": 0.6, "Rand Luma Amp": 1, "Rand Color Amp": 0.1, "Rand Freq": 30, "Brightness": 1.3 };

    // ------------------------------------------------------------------ helpers
    function undo(name, fn) {
        app.beginUndoGroup("BeatFlicker: " + name);
        try { return fn(); } finally { app.endUndoGroup(); }
    }
    function activeComp() { try { var a = app.project.activeItem; return (a instanceof CompItem) ? a : null; } catch (e) { return null; } }
    function allComps() {
        var out = [];
        for (var i = 1; i <= app.project.numItems; i++) if (app.project.item(i) instanceof CompItem) out.push(app.project.item(i));
        out.sort(function (a, b) { var x = a.name.toLowerCase(), y = b.name.toLowerCase(); return x < y ? -1 : (x > y ? 1 : a.id - b.id); });
        return out;
    }
    function round2(n) { return Math.round(n * 100) / 100; }
    function fxOf(layer) { try { return layer.property("ADBE Effect Parade"); } catch (e) { return null; } }
    // S_Flicker and other flicker *makers*; not flicker removers/fixers (S_FlickerRemove, BCC Flicker Fixer...).
    function isFlickerFx(fx) {
        var s = fx.matchName + " " + fx.name;
        return /flicker/i.test(s) && !/remove|rmmatte|match|mchmatte|fixer|reduce/i.test(s);
    }

    function audioLayers(comp) {
        var out = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i);
            try { if (l.hasAudio) out.push(l); } catch (e) {}
        }
        return out;
    }
    // Every flicker effect in the comp: [{layer, fx}]
    function flickerEffects(comp) {
        var out = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var fxs = fxOf(comp.layer(i));
            if (!fxs) continue;
            for (var j = 1; j <= fxs.numProperties; j++) if (isFlickerFx(fxs.property(j))) out.push({ layer: comp.layer(i), fx: fxs.property(j) });
        }
        return out;
    }
    // Number parameters of an effect that can be keyframed: [{name, prop}]
    function numberParams(fx) {
        var out = [];
        for (var i = 1; i <= fx.numProperties; i++) {
            var p = fx.property(i);
            try {
                if (p.propertyType === PropertyType.PROPERTY && p.propertyValueType === PropertyValueType.OneD && p.canVaryOverTime)
                    out.push({ name: p.name, prop: p });
            } catch (e) {}
        }
        return out;
    }

    // ------------------------------------------------------------------ beat detection (pure; tested in node)
    // amp: loudness per frame. Returns frame indexes of the beats.
    //   sensitivity 1..10 (10 = most beats), minGap: fewest frames between two beats.
    function detectBeats(amp, opts) {
        var n = amp.length, i, j;
        if (n < 4) return [];
        var sens = Math.max(1, Math.min(10, opts.sensitivity || 5));
        var minGap = Math.max(1, Math.round(opts.minGap || 1));
        var win = Math.max(4, Math.round(opts.window || 30));          // ~1 s each side for the local average

        var maxA = 0;
        for (i = 0; i < n; i++) if (amp[i] > maxA) maxA = amp[i];
        if (maxA <= 0) return [];

        // Onset strength: how much louder this frame is than the frames just before it.
        var on = [];
        for (i = 0; i < n; i++) {
            var prev = 0, c = 0;
            for (j = 1; j <= 3; j++) if (i - j >= 0) { prev += amp[i - j]; c++; }
            prev = c ? prev / c : amp[i];
            on.push(Math.max(0, amp[i] - prev));
        }
        var maxO = 0;
        for (i = 0; i < n; i++) if (on[i] > maxO) maxO = on[i];
        if (maxO <= 0) return [];

        // Running sum for a fast local average of the onset strength.
        var cum = [0];
        for (i = 0; i < n; i++) cum.push(cum[i] + on[i]);

        // Loudest level and biggest jump in each ~1 s block, so the floors below follow the song's sections:
        // a quiet intro is judged against itself, not against the drop (else its beats would be ignored).
        var nb = Math.ceil(n / win), bA = [], bO = [];
        for (i = 0; i < nb; i++) { bA.push(0); bO.push(0); }
        for (i = 0; i < n; i++) {
            var bi = Math.floor(i / win);
            if (amp[i] > bA[bi]) bA[bi] = amp[i];
            if (on[i] > bO[bi]) bO[bi] = on[i];
        }
        var reach = 3;                                // blocks each side (~3 s)
        function localMax(arr, idx) {
            var m = 0, bc = Math.floor(idx / win);
            for (var q = Math.max(0, bc - reach); q <= Math.min(nb - 1, bc + reach); q++) if (arr[q] > m) m = arr[q];
            return m;
        }

        var k = 1 + (10 - sens) * 0.3;                // sens 10 -> 1.0x the local average, sens 1 -> 3.7x
        var jumpPart = 0.22 - sens * 0.02;            // ignores tiny jumps (sens 10 -> 2% of the biggest nearby jump)
        var silence = maxA * 0.02;                    // true near-silence is never a beat

        var beats = [], strength = [];
        for (i = 1; i < n - 1; i++) {
            if (on[i] <= 0 || on[i] < on[i - 1] || on[i] < on[i + 1]) continue;   // local peak only
            if (amp[i] < silence || amp[i] < localMax(bA, i) * 0.15 || on[i] < localMax(bO, i) * jumpPart) continue;
            var a = Math.max(0, i - win), b = Math.min(n, i + win + 1);
            var mean = (cum[b] - cum[a]) / (b - a);
            if (on[i] < mean * k) continue;
            var last = beats.length - 1;
            if (last >= 0 && i - beats[last] < minGap) {          // too close: keep the stronger one
                if (on[i] > strength[last]) { beats[last] = i; strength[last] = on[i]; }
                continue;
            }
            beats.push(i); strength.push(on[i]);
        }
        var every = Math.max(1, Math.round(opts.every || 1));
        if (every > 1) { var kept = []; for (i = 0; i < beats.length; i += every) kept.push(beats[i]); beats = kept; }
        return beats;
    }

    // ------------------------------------------------------------------ read the music's loudness
    // Uses AE's "Convert Audio to Keyframes" on the music layer, reads the "Both Channels" slider,
    // then deletes the temporary "Audio Amplitude" layer. Returns {amp: [...per frame], start: time of amp[0]}.
    function readLoudness(comp, music, bassOnly, workAreaOnly) {
        var cmd = app.findMenuCommandId("Convert Audio to Keyframes");
        if (!cmd) throw new Error("Could not find the 'Convert Audio to Keyframes' command (Animation > Keyframe Assistant).");

        var fd = comp.frameDuration;
        var start = Math.max(0, music.inPoint), end = Math.min(comp.duration, music.outPoint);
        if (workAreaOnly) { start = Math.max(start, comp.workAreaStart); end = Math.min(end, comp.workAreaStart + comp.workAreaDuration); }
        if (end - start < fd * 4) throw new Error("The music layer is (almost) not inside the " + (workAreaOnly ? "work area." : "comp."));

        // Remember what we touch so it is put back exactly.
        var wa = [comp.workAreaStart, comp.workAreaDuration];
        var sel = comp.selectedLayers, audioWas = music.audioEnabled, lowpass = null, amp = null, ids = {};
        for (var i = 1; i <= comp.numLayers; i++) ids[comp.layer(i).id] = true;

        try {
            comp.workAreaStart = start;
            comp.workAreaDuration = end - start;
            if (!audioWas) music.audioEnabled = true;
            if (bassOnly) {
                try {
                    lowpass = fxOf(music).addProperty("ADBE Aud HiLo");
                    lowpass.name = "BeatFlicker temp low-pass";
                    lowpass.property(1).setValue(2);       // Filter Options: Low Pass
                    lowpass.property(2).setValue(160);     // Cutoff Frequency (Hz): kick drum + bass
                } catch (e) { if (lowpass) { try { lowpass.remove(); } catch (e2) {} } lowpass = null; }
            }
            comp.openInViewer();
            for (i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
            music.selected = true;
            app.executeCommand(cmd);

            for (i = 1; i <= comp.numLayers; i++) if (!ids[comp.layer(i).id]) { amp = comp.layer(i); break; }
            if (!amp) throw new Error("'Convert Audio to Keyframes' made no layer. Is the music layer's audio on?");
            var fxs = fxOf(amp), slider = null;
            for (i = 1; i <= fxs.numProperties; i++) if (/both/i.test(fxs.property(i).name)) slider = fxs.property(i).property(1);
            if (!slider) slider = fxs.property(fxs.numProperties).property(1);

            var n = Math.round((end - start) / fd), out = [];
            if (slider.numKeys > 0) {
                for (i = 0; i < n; i++) out.push(0);
                for (var k = 1; k <= slider.numKeys; k++) {
                    var f = Math.round((slider.keyTime(k) - start) / fd);
                    if (f >= 0 && f < n) out[f] = slider.keyValue(k);
                }
            } else {
                for (i = 0; i < n; i++) out.push(slider.valueAtTime(start + i * fd, false));
            }
            return { amp: out, start: start };
        } finally {
            if (amp) { try { amp.remove(); } catch (e) {} }
            if (lowpass) { try { lowpass.remove(); } catch (e) {} }
            try { if (!audioWas) music.audioEnabled = false; } catch (e) {}
            try { comp.workAreaStart = wa[0]; comp.workAreaDuration = wa[1]; } catch (e) {}
            try {
                for (i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
                for (i = 0; i < sel.length; i++) sel[i].selected = true;
            } catch (e) {}
        }
    }

    // ------------------------------------------------------------------ write the flicker
    function clearKeys(prop) { while (prop.numKeys > 0) prop.removeKey(prop.numKeys); }

    // Keys prop: "rest" between beats, "peak" on each beat; Flash fades back to rest over len frames, Hard cuts.
    function keyFlicker(prop, beatTimes, fd, len, peak, rest, hard, from) {
        clearKeys(prop);
        var times = [], vals = [], kinds = [], i;
        times.push(from); vals.push(rest); kinds.push("rest");
        for (i = 0; i < beatTimes.length; i++) {
            var t = beatTimes[i], next = (i + 1 < beatTimes.length) ? beatTimes[i + 1] : 1e9;
            if (t <= times[times.length - 1] + fd / 2) { times.pop(); vals.pop(); kinds.pop(); }
            times.push(t); vals.push(peak); kinds.push("peak");
            var off = Math.min(t + len * fd, next - fd);
            if (off > t + fd / 2) { times.push(off); vals.push(rest); kinds.push("rest"); }
        }
        prop.setValuesAtTimes(times, vals);
        for (i = 1; i <= prop.numKeys; i++) {
            var peakKey = Math.abs(prop.keyValue(i) - peak) < 1e-9 && peak !== rest;
            var out = (peakKey && !hard) ? KeyframeInterpolationType.LINEAR : KeyframeInterpolationType.HOLD;
            prop.setInterpolationTypeAtKey(i, KeyframeInterpolationType.LINEAR, out);
        }
        return times.length;
    }

    // Sets S_Flicker's Rand Freq (how fast it flickers) and returns a short note for the status line.
    // Keyframes or an expression on it are only replaced on a layer that was just made (force).
    function setRandFreq(fx, value, force) {
        var p = null;
        for (var i = 1; i <= fx.numProperties && !p; i++) {
            var q = fx.property(i);
            if (q.matchName === "S_Flicker-0053" || /^rand freq/i.test(q.name)) p = q;
        }
        if (!p) return "";
        var expr = false;
        try { expr = p.expressionEnabled; } catch (e) {}
        if (!force && (p.numKeys > 0 || expr)) return "Rand Freq left as it was (it has " + (expr ? "an expression" : "keyframes") + ")";
        if (expr) p.expressionEnabled = false;
        clearKeys(p);
        var v = value;
        if (p.hasMin && v < p.minValue) v = p.minValue;
        if (p.hasMax && v > p.maxValue) v = p.maxValue;
        p.setValue(v);
        return "Rand Freq " + v + (v !== value ? " (" + value + " is outside its range)" : "");
    }

    function addMarkers(music, beatTimes) {
        var mk = music.property("ADBE Marker");
        for (var i = mk.numKeys; i >= 1; i--) if (mk.keyValue(i).comment === "beat") mk.removeKey(i);
        for (var j = 0; j < beatTimes.length; j++) mk.setValueAtTime(beatTimes[j], new MarkerValue("beat"));
    }

    function newFlickerLayer(comp) {
        var adj = comp.layers.addSolid([1, 1, 1], "Beat Flicker", comp.width, comp.height, comp.pixelAspect, comp.duration);
        adj.adjustmentLayer = true;
        adj.startTime = 0;
        var fxs = fxOf(adj);
        if (!fxs.canAddProperty("S_Flicker")) { adj.remove(); throw new Error("Sapphire S_Flicker is not installed."); }
        var fx = fxs.addProperty("S_Flicker");
        for (var k in BEST_S_FLICKER) {
            if (!BEST_S_FLICKER.hasOwnProperty(k)) continue;
            try { fx.property(k).setValue(BEST_S_FLICKER[k]); } catch (e) {}
        }
        if (typeof BF.onNewLayer === "function") BF.onNewLayer(comp, adj);   // set by ExportFlow (ends the layer at the outro)
        return { layer: adj, fx: fx };
    }

    // ------------------------------------------------------------------ the dialog
    // Returns the user's choices, or null if cancelled.
    function askOptions(markersOnly, defComp) {
        var comps = allComps();
        if (!comps.length) { alert("BeatFlicker: this project has no comps."); return null; }
        var comp = (defComp instanceof CompItem) ? defComp : (activeComp() || comps[0]);

        var w = new Window("dialog", "BeatFlicker - " + (markersOnly ? "Beat markers" : "Flicker to Beats"));
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 6; w.margins = 14;
        function row(label) {
            var g = w.add("group"); g.orientation = "row"; g.alignChildren = ["left", "center"]; g.spacing = 6;
            var s = g.add("statictext", undefined, label); s.preferredSize = [118, 20];
            return g;
        }
        var DW = 300;
        var gC = row("Comp:"); var ddComp = gC.add("dropdownlist"); ddComp.preferredSize = [DW, 22];
        var gM = row("Music layer:"); var ddMusic = gM.add("dropdownlist"); ddMusic.preferredSize = [DW, 22];
        var gF = row("Flicker layer:"); var ddFx = gF.add("dropdownlist"); ddFx.preferredSize = [DW, 22];
        var gD = row("Flicker by:"); var ddDrive = gD.add("dropdownlist"); ddDrive.preferredSize = [DW, 22];
        var gV = row("On beat / between:");
        var ePeak = gV.add("edittext", undefined, "100"); ePeak.characters = 6;
        gV.add("statictext", undefined, "/");
        var eRest = gV.add("edittext", undefined, "0"); eRest.characters = 6;
        var hintV = gV.add("statictext", undefined, ""); hintV.preferredSize = [190, 20];

        var pnl = w.add("panel", undefined, "Beats"); pnl.orientation = "column"; pnl.alignChildren = ["fill", "top"]; pnl.margins = [10, 14, 10, 8]; pnl.spacing = 5;
        var gS = pnl.add("group"); gS.add("statictext", undefined, "Sensitivity:").preferredSize = [108, 20];
        var sl = gS.add("slider", undefined, getN("sens", 5), 1, 10); sl.preferredSize = [210, 20];
        var sv = gS.add("statictext", undefined, ""); sv.preferredSize = [60, 20];
        var gG = pnl.add("group"); gG.add("statictext", undefined, "Min gap (frames):").preferredSize = [108, 20];
        var eGap = gG.add("edittext", undefined, String(getN("gap", Math.max(2, Math.round(comp.frameRate * 0.2))))); eGap.characters = 5;
        var lEvery = gG.add("statictext", undefined, "Use every"); lEvery.preferredSize = [62, 20]; lEvery.justify = "right";
        var eEvery = gG.add("edittext", undefined, String(getN("every", 1))); eEvery.characters = 3;
        gG.add("statictext", undefined, "beat").preferredSize = [30, 20];
        var cBass = pnl.add("checkbox", undefined, "Listen to the kick drum / bass only (low-pass while reading)");
        cBass.value = getS("bass", "1") === "1";
        var cWA = pnl.add("checkbox", undefined, "Only inside the work area");
        cWA.value = getS("wa", "0") === "1";

        var pnl2 = w.add("panel", undefined, "Flicker"); pnl2.orientation = "column"; pnl2.alignChildren = ["fill", "top"]; pnl2.margins = [10, 14, 10, 8]; pnl2.spacing = 5;
        var gL = pnl2.add("group"); gL.add("statictext", undefined, "Flash length (frames):").preferredSize = [130, 20];
        var eLen = gL.add("edittext", undefined, String(getN("flashLen", 3))); eLen.characters = 4;
        var rFlash = gL.add("radiobutton", undefined, "Flash (fades out)");
        var rHard = gL.add("radiobutton", undefined, "Hard on/off");
        if (getS("style", "flash") === "hard") rHard.value = true; else rFlash.value = true;
        var cMark = pnl2.add("checkbox", undefined, "Also put \"beat\" markers on the music layer");
        cMark.value = markersOnly || getS("markers", "0") === "1";
        if (markersOnly) { pnl2.enabled = false; gF.enabled = gD.enabled = gV.enabled = false; }

        var note = w.add("statictext", undefined, "Old keyframes on the chosen property are replaced. One Ctrl+Z undoes it all.", { multiline: true });
        note.preferredSize = [430, 18];
        var gB = w.add("group"); gB.alignment = ["right", "top"];
        gB.add("button", undefined, "Cancel", { name: "cancel" });
        var ok = gB.add("button", undefined, "OK", { name: "ok" });

        var musicList = [], fxList = [], driveList = [];
        function sensText() { sv.text = String(Math.round(sl.value)) + " / 10"; }
        function fillComps() {
            var sel = 0;
            for (var i = 0; i < comps.length; i++) { ddComp.add("item", comps[i].name + "   (" + comps[i].width + "x" + comps[i].height + ")"); if (comps[i].id === comp.id) sel = i; }
            ddComp.selection = sel;
        }
        function fillMusic() {
            ddMusic.removeAll();
            musicList = audioLayers(comp);
            var sel = 0, guess = -1;
            for (var i = 0; i < musicList.length; i++) {
                var l = musicList[i];
                ddMusic.add("item", l.index + ". " + l.name + (l.hasVideo ? "" : "  (audio)"));
                if (l.selected && guess < 0) guess = i;
            }
            if (guess < 0) for (i = 0; i < musicList.length; i++) if (/music|song|beat|audio|track|\.mp3|\.wav|\.m4a|\.aac/i.test(musicList[i].name)) { guess = i; break; }
            if (guess < 0) for (i = 0; i < musicList.length; i++) if (!musicList[i].hasVideo) { guess = i; break; }
            if (!musicList.length) ddMusic.add("item", "(no layer with audio in this comp)");
            ddMusic.selection = guess >= 0 ? guess : sel;
        }
        function fillFx() {
            ddFx.removeAll();
            fxList = flickerEffects(comp);
            for (var i = 0; i < fxList.length; i++) ddFx.add("item", fxList[i].layer.index + ". " + fxList[i].layer.name + "  >  " + fxList[i].fx.name);
            ddFx.add("item", "+ New adjustment layer \"Beat Flicker\" (S_Flicker)");
            ddFx.selection = 0;
            fillDrive();
        }
        function fillDrive() {
            ddDrive.removeAll();
            driveList = [{ name: "Layer Opacity", opacity: true }];
            var pick = 0, f = ddFx.selection ? fxList[ddFx.selection.index] : null;
            if (f) {
                var ps = numberParams(f.fx);
                for (var i = 0; i < ps.length; i++) driveList.push(ps[i]);
                if (!f.layer.adjustmentLayer) {      // opacity would hide the footage itself: pick an amount-like parameter
                    for (i = 1; i < driveList.length; i++) if (/amount|amp|strength|mix|bright/i.test(driveList[i].name)) { pick = i; break; }
                }
            }
            for (var j = 0; j < driveList.length; j++) ddDrive.add("item", driveList[j].name);
            ddDrive.selection = pick;
            fillValues();
        }
        function fillValues() {
            var d = ddDrive.selection ? driveList[ddDrive.selection.index] : null;
            if (!d || d.opacity) { ePeak.text = "100"; eRest.text = "0"; hintV.text = "% opacity of the flicker layer"; return; }
            var cur = 0;
            try { cur = d.prop.valueAtTime(comp.time, true); } catch (e) {}
            ePeak.text = String(round2(cur || 1)); eRest.text = "0"; hintV.text = "(now " + round2(cur) + ")";
        }

        fillComps(); fillMusic(); fillFx(); sensText();
        ddComp.onChange = function () { if (!ddComp.selection) return; comp = comps[ddComp.selection.index]; fillMusic(); fillFx(); };
        ddFx.onChange = fillDrive;
        ddDrive.onChange = fillValues;
        sl.onChanging = sl.onChange = sensText;

        ok.onClick = function () {
            if (!musicList.length || !ddMusic.selection) { alert("Pick a music layer (a layer with audio) in this comp."); return; }
            if (!markersOnly && (isNaN(parseFloat(ePeak.text)) || isNaN(parseFloat(eRest.text)))) { alert("'On beat' and 'between' must be numbers."); return; }
            w.close(1);
        };
        if (w.show() !== 1) return null;

        var o = {
            comp: comp,
            music: musicList[ddMusic.selection.index],
            flicker: (ddFx.selection && ddFx.selection.index < fxList.length) ? fxList[ddFx.selection.index] : null,
            driveIndex: ddDrive.selection ? ddDrive.selection.index : 0,
            driveName: ddDrive.selection ? driveList[ddDrive.selection.index].name : "Layer Opacity",
            peak: parseFloat(ePeak.text), rest: parseFloat(eRest.text),
            sensitivity: Math.round(sl.value),
            minGap: Math.max(1, parseInt(eGap.text, 10) || 1),
            every: Math.max(1, parseInt(eEvery.text, 10) || 1),
            bass: cBass.value, workArea: cWA.value,
            len: Math.max(1, parseInt(eLen.text, 10) || 1),
            hard: rHard.value, markers: cMark.value, markersOnly: markersOnly
        };
        setS("sens", o.sensitivity); setS("gap", o.minGap); setS("every", o.every); setS("flashLen", o.len);
        setS("bass", o.bass ? "1" : "0"); setS("wa", o.workArea ? "1" : "0"); setS("style", o.hard ? "hard" : "flash");
        if (!markersOnly) setS("markers", o.markers ? "1" : "0");
        return o;
    }

    // ------------------------------------------------------------------ run
    function run(o) {
        var comp = o.comp, fd = comp.frameDuration, res = {};
        undo(o.markersOnly ? "Beat markers" : "Flicker to Beats", function () {
            setStatus("Reading the music...", "busy");
            var loud = readLoudness(comp, o.music, o.bass, o.workArea);
            var frames = detectBeats(loud.amp, { sensitivity: o.sensitivity, minGap: o.minGap, every: o.every, window: Math.round(comp.frameRate) });
            var times = [];
            for (var i = 0; i < frames.length; i++) times.push(loud.start + frames[i] * fd);
            res.count = times.length;
            res.bpm = times.length > 1 ? Math.round(60 * (times.length - 1) / (times[times.length - 1] - times[0])) : 0;
            if (!times.length) throw new Error("No beats found. Raise the Sensitivity, or turn off 'kick drum / bass only'.");

            if (o.markers) addMarkers(o.music, times);
            if (o.markersOnly) return;

            var f = o.flicker, isNew = !f;
            if (isNew) f = newFlickerLayer(comp);
            res.layer = f.layer.name;
            var prop;
            if (o.driveIndex === 0) prop = f.layer.property("ADBE Transform Group").property("ADBE Opacity");
            else {
                var ps = numberParams(f.fx);
                prop = ps[o.driveIndex - 1] ? ps[o.driveIndex - 1].prop : null;
                if (!prop) throw new Error("Parameter '" + o.driveName + "' not found on " + f.fx.name + ".");
            }
            if (typeof o.randFreq === "number" && !/^rand freq/i.test(prop.name)) res.freq = setRandFreq(f.fx, o.randFreq, isNew);
            try { if (prop.expressionEnabled) { prop.expressionEnabled = false; res.exprOff = true; } } catch (e) {}
            keyFlicker(prop, times, fd, o.len, o.peak, o.rest, o.hard, Math.max(0, Math.min(f.layer.inPoint, times[0] - fd)));
            res.prop = prop.name;
        });
        var msg = res.count + " beats (~" + res.bpm + " BPM)";
        if (o.markersOnly) res.message = msg + " marked on '" + o.music.name + "'.";
        else res.message = msg + " -> " + res.layer + " > " + res.prop + (res.exprOff ? " (its expression was turned off)" : "") + (res.freq ? ", " + res.freq : "") + ".";
        setStatus(res.message, "ok");
        return res;
    }

    // ------------------------------------------------------------------ panel UI
    function setStatus(text, kind) {
        var ui = BF.ui;
        if (!ui) return;
        try {
            ui.status.text = text;
            var col = { ok: [0.45, 0.85, 0.45], error: [1, 0.4, 0.4], warn: [1, 0.8, 0.3], busy: [0.85, 0.85, 0.85] }[kind || "busy"];
            ui.status.graphics.foregroundColor = ui.status.graphics.newPen(ui.status.graphics.PenType.SOLID_COLOR, col, 1);
            ui.pal.layout.layout(true);
        } catch (e) {}
    }
    function action(name, fn) {
        return function () {
            if (BF.busy) return;
            BF.busy = true;
            try {
                if (!app.project) { alert("BeatFlicker: open a project first."); return; }
                fn();
            } catch (e) {
                setStatus(name + " failed: " + e.toString(), "error");
                alert("BeatFlicker - " + name + " failed:\n" + e.toString() + (e.line ? "\n(line " + e.line + ")" : ""));
            } finally { BF.busy = false; }
        };
    }
    function doFlicker() { var o = askOptions(false); if (o) run(o); }
    function doMarkers() { var o = askOptions(true); if (o) run(o); }

    function build(thisObj) {
        var pal = (thisObj instanceof Panel) ? thisObj : new Window("palette", "BeatFlicker", undefined, { resizeable: true });
        pal.orientation = "column"; pal.alignChildren = ["fill", "top"]; pal.spacing = 4; pal.margins = 8;
        var W = 220;
        var h = pal.add("statictext", undefined, "BEAT FLICKER  v" + BF.VERSION);
        try { h.graphics.font = ScriptUI.newFont(h.graphics.font.name, "BOLD", h.graphics.font.size); } catch (e) {}
        var b1 = pal.add("button", undefined, "Flicker to Beats"); b1.preferredSize = [W, 30];
        b1.helpTip = "Asks for the music layer and the flicker layer, finds the beats and keys S_Flicker so it flickers on every beat.";
        var b2 = pal.add("button", undefined, "Beat markers only"); b2.preferredSize = [W, 22];
        b2.helpTip = "Just puts 'beat' markers on the music layer, to check the Sensitivity before flickering.";
        var status = pal.add("statictext", undefined, "Ready", { multiline: true }); status.preferredSize = [W, 44];
        b1.onClick = action("Flicker to Beats", doFlicker);
        b2.onClick = action("Beat markers", doMarkers);
        BF.ui = { pal: pal, status: status };
        pal.onResizing = pal.onResize = function () { this.layout.resize(); };
        pal.layout.layout(true);
        if (pal instanceof Window) { pal.center(); pal.show(); }
        return pal;
    }

    // Test hooks (used only by the tests; not called by the panel).
    // Used by ExportFlow's "Add Final Flicker": shows the Flicker to Beats dialog (comp pre-picked) and runs it.
    // Returns {count, bpm, layer, prop, message}, or null if the user cancelled. Errors are thrown to the caller.
    // randFreq: a number for S_Flicker's Rand Freq, or null = leave it.
    BF.flickerToBeats = function (defComp, randFreq) { var o = askOptions(false, defComp); if (o) o.randFreq = randFreq; return o ? run(o) : null; };
    BF.setRandFreq = setRandFreq;
    // The same in two parts: ask now, run later.
    BF.askFlicker = function (defComp) { return askOptions(false, defComp); };
    BF.runFlicker = function (o) { return run(o); };

    BF._t = { detectBeats: detectBeats, readLoudness: readLoudness, keyFlicker: keyFlicker, run: run, newFlickerLayer: newFlickerLayer, numberParams: numberParams };

    if (!$.global.BeatFlicker_noUI) build(thisObj);
})(this);
