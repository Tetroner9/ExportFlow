/*  ExportFlow - After Effects export panel with background Topaz Video.
    Before CC: render raw comp (32 bpc / None) -> Topaz Proteus v3 (background, no window)
               -> Import Topaz -> Add CC -> Add Final Flicker   (each its own button)
    After CC:  render main comp (32 bpc / sRGB IEC61966-2.1) -> Topaz Proteus v4 2x.
    Render buttons: Increment and Save first (new file, never overwrites). Every project change: one undo group.
    Needs: Preferences > Scripting & Expressions > "Allow Scripts to Write Files and Access Network".
    The Topaz helper lives in the "ExportFlow_helper" folder next to this file.               */

(function (thisObj) {
    var EF = $.global.ExportFlow = $.global.ExportFlow || {};
    EF.VERSION = "4.4";
    EF.SECTION = "ExportFlow";
    // Edition: "standard", or "drive" (puts the final mp4 in a Google Drive for Desktop folder, which
    // uploads it). make-share-zip.ps1 -Edition Drive sets this line in the zip's copy.
    EF.EDITION = "standard";
    function driveOn() { return EF.EDITION === "drive"; }
    // Drive folders; each one's local Google Drive for Desktop folder is set in Settings.
    EF.CHANNELS = [{ k: "paraboxx", label: "Paraboxx", set: "driveParaboxx" }, { k: "wmoments", label: "W Moments", set: "driveWMoments" }];
    function channelDir(k) { for (var i = 0; i < EF.CHANNELS.length; i++) if (EF.CHANNELS[i].k === k) return cfg()[EF.CHANNELS[i].set] || ""; return ""; }
    function channelLabel(k) { for (var i = 0; i < EF.CHANNELS.length; i++) if (EF.CHANNELS[i].k === k) return EF.CHANNELS[i].label; return k; }

    // ------------------------------------------------------------------ settings / config
    function getS(k, d) {
        try { if (app.settings.haveSetting(EF.SECTION, k)) return app.settings.getSetting(EF.SECTION, k); } catch (e) {}
        return d;
    }
    function setS(k, v) { app.settings.saveSetting(EF.SECTION, k, String(v === undefined || v === null ? "" : v)); }
    // After Effects keeps settings in memory and writes them when it quits, so a crash loses them. This writes them now.
    function keepSettings() { try { app.preferences.saveToDisk(); } catch (e) {} }

    // Defaults; every one can be changed in the panel's Settings dialog (stored in AE's settings).
    function defaults() {
        var year = "20" + String(app.version).split(".")[0];            // AE 26.x -> "2026"
        var presets = Folder.myDocuments.fsName + "\\Adobe\\After Effects " + year + "\\User Presets\\";
        return {
            exportDir: "F:\\EXPORTED",
            topazDir: "F:\\EXPORTED\\Topaz",
            topazApp: "C:\\Program Files\\Topaz Labs LLC\\Topaz Video",
            topazModels: "C:\\ProgramData\\Topaz Labs LLC\\Topaz Video\\models",
            rs: "GHFXZ RENDER",
            om: "GHXZ Output",
            ccPreset: presets + "GHXZ CC_v2.ffx",
            flickerPreset: presets + "final flicker main.ffx",
            channels: "",                                          // e.g. "Channel A, Channel B": see channelList
            driveParaboxx: "",                                     // e.g. G:\My Drive\Paraboxx (Drive edition)
            driveWMoments: ""
        };
    }
    var SETTING_KEYS = ["exportDir", "topazDir", "topazApp", "topazModels", "rs", "om", "ccPreset", "flickerPreset", "channels", "driveParaboxx", "driveWMoments"];
    function cfg() {
        var d = defaults(), c = {};
        for (var i = 0; i < SETTING_KEYS.length; i++) { var k = SETTING_KEYS[i]; c[k] = getS(k, "") || d[k]; }
        c.stillOm = "TIFF Sequence with Alpha";
        c.afterSpace = "sRGB IEC61966-2.1";
        return c;
    }

    // Channels from Settings (comma separated). Each is a folder in the export folder; Render After CC asks
    // which one gets the finished .mp4. None set = no question, the file stays in the Topaz folder.
    function channelList() {
        var parts = cfg().channels.split(","), out = [];
        for (var i = 0; i < parts.length; i++) { var n = safeName(parts[i]); if (trim(parts[i]) && n) out.push(n); }
        return out;
    }
    function channelFolder(name) { return new Folder(cfg().exportDir + "\\" + name); }
    // " in <channel>" for the status line, when the file is not in the Topaz folder.
    function whereNote(f) { return f.parent.fsName.toLowerCase() === new Folder(cfg().topazDir).fsName.toLowerCase() ? "" : " in " + decodeURI(f.parent.name); }

    var HERE = File($.fileName).parent;
    function helperDir() { return new Folder(HERE.fsName + "\\ExportFlow_helper"); }
    function jobsDir() {
        var f = new Folder(Folder.userData.fsName + "\\ExportFlow\\jobs");
        if (!f.exists) f.create();
        return f;
    }

    // ------------------------------------------------------------------ small helpers
    function trim(s) { return String(s).replace(/^\s+|\s+$/g, ""); }
    function inList(arr, v) { for (var i = 0; i < arr.length; i++) if (arr[i] == v) return true; return false; }
    function safeName(s) { return trim(String(s).replace(/[\\\/:\*\?"<>\|]/g, "_")) || "export"; }
    function fileBase(f) { return decodeURI(f.name).replace(/\.[^\.]+$/, ""); }
    function fileExt(f) { var m = decodeURI(f.name).match(/\.([^\.]+)$/); return m ? m[1] : ""; }
    function mmss(sec) {
        sec = Math.max(0, Math.round(Number(sec) || 0));
        var m = Math.floor(sec / 60), s = sec % 60;
        return m + ":" + (s < 10 ? "0" : "") + s;
    }
    function pad(n, len) { var s = String(n); while (s.length < len) s = "0" + s; return s; }
    function stamp() {
        var d = new Date();
        return d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2) + "-" +
               pad(d.getHours(), 2) + pad(d.getMinutes(), 2) + pad(d.getSeconds(), 2);
    }
    function readKV(file) {
        var o = {};
        if (!file.exists) return o;
        file.encoding = "UTF-8";
        if (!file.open("r")) return o;
        var t = file.read();
        file.close();
        var lines = t.split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var k = lines[i].indexOf("=");
            if (k > 0) o[trim(lines[i].substring(0, k)).replace(/^\uFEFF/, "")] = trim(lines[i].substring(k + 1));
        }
        return o;
    }
    function writeKV(file, o) {
        var out = [];
        for (var k in o) if (o.hasOwnProperty(k)) out.push(k + "=" + String(o[k]).replace(/[\r\n]+/g, " "));
        file.encoding = "UTF-8";
        file.lineFeed = "Windows";
        if (!file.open("w")) throw new Error("Cannot write " + file.fsName + ". Turn on 'Allow Scripts to Write Files and Access Network'.");
        file.write(out.join("\n"));
        file.close();
    }
    function needProject() {
        if (!app.project || !app.project.file) {
            alert("ExportFlow: save the project first (File > Save), then try again.");
            return false;
        }
        return true;
    }
    function allComps() {
        var out = [];
        for (var i = 1; i <= app.project.numItems; i++) {
            var it = app.project.item(i);
            if (it instanceof CompItem) out.push(it);
        }
        out.sort(function (a, b) { var x = a.name.toLowerCase(), y = b.name.toLowerCase(); return x < y ? -1 : (x > y ? 1 : a.id - b.id); });
        return out;
    }
    function compById(id) {
        id = parseInt(id, 10);
        if (!id) return null;
        try { var it = app.project.itemByID(id); return (it instanceof CompItem) ? it : null; } catch (e) { return null; }
    }
    function itemById(id) {
        id = parseInt(id, 10);
        if (!id) return null;
        try { return app.project.itemByID(id); } catch (e) { return null; }
    }
    function activeComp() { var a = app.project.activeItem; return (a instanceof CompItem) ? a : null; }
    function layerId(l) { try { return (typeof l.id === "number") ? l.id : null; } catch (e) { return null; } }
    function layerByIdIn(comp, id) {
        for (var i = 1; i <= comp.numLayers; i++) if (layerId(comp.layer(i)) == id) return comp.layer(i);
        return null;
    }
    function videoOn(l) {
        try { return l.enabled && l.hasVideo && !l.adjustmentLayer && !l.guideLayer && !(l instanceof CameraLayer) && !(l instanceof LightLayer); }
        catch (e) { return false; }
    }

    // Undo groups: always closed, even after an error.
    function undo(name, fn) {
        app.beginUndoGroup("ExportFlow: " + name);
        try { return fn(); } finally { app.endUndoGroup(); }
    }

    // ------------------------------------------------------------------ project versions
    // Increment and Save: "<name> 10.aep" -> "<name> 11.aep" (next free number). Never overwrites.
    function incrementAndSave() {
        var f = app.project.file;
        var name = decodeURI(f.name).replace(/\.aep$/i, "");
        var m = name.match(/^(.*?)(\d+)$/);
        var base, n, width;
        if (m) { base = m[1]; n = parseInt(m[2], 10) + 1; width = m[2].length; }
        else { base = name + " "; n = 2; width = 1; }
        var nf;
        do { nf = new File(f.parent.fsName + "\\" + base + pad(n, width) + ".aep"); n++; } while (nf.exists);
        app.project.save(nf);
        if (!app.project.file || app.project.file.fsName != nf.fsName) throw new Error("Increment and Save failed.");
        return nf;
    }
    // Video title = project name without its version number.
    function videoTitle() {
        var name = app.project.file ? fileBase(app.project.file) : "export";
        return safeName(trim(name.replace(/[\s_\-]*v?\d+$/i, "")) || name);
    }

    // ------------------------------------------------------------------ comp picker
    function pickComp(title, hint, defComp, extra) {
        var comps = allComps();
        if (!comps.length) { alert("ExportFlow: this project has no comps."); return null; }
        var counts = {}, i;
        for (i = 0; i < comps.length; i++) counts[comps[i].name] = (counts[comps[i].name] || 0) + 1;
        var labels = [], sel = 0;
        for (i = 0; i < comps.length; i++) {
            var c = comps[i], lab = c.name;
            if (counts[c.name] > 1 && c.parentFolder && c.parentFolder !== app.project.rootFolder) lab += "  [" + c.parentFolder.name + "]";
            lab += "   (" + c.width + "x" + c.height + ", " + (Math.round(c.duration * 10) / 10) + "s)";
            labels.push(lab);
            if (defComp && c.id === defComp.id) sel = i;
        }
        var w = new Window("dialog", "ExportFlow - " + title);
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        var t = w.add("statictext", undefined, hint, { multiline: true }); t.preferredSize = [380, 32];
        var dd = w.add("dropdownlist", undefined, labels); dd.preferredSize = [380, 24]; dd.selection = sel;
        var ok = extra ? extra(w) : null;                                     // more rows; its answer (true/false) decides if OK may close the window
        var g = w.add("group"); g.alignment = ["right", "top"];
        g.add("button", undefined, "Cancel", { name: "cancel" });
        g.add("button", undefined, "OK", { name: "ok" }).onClick = function () { if (!ok || ok()) w.close(1); };
        if (w.show() !== 1 || !dd.selection) return null;
        return comps[dd.selection.index];
    }
    // Asks which layer the new layer goes directly above. Returns a Layer, or null if cancelled.
    function pickLayer(title, hint, comp, defLayer) {
        if (!comp.numLayers) return null;
        var labels = [], sel = 0;
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i);
            labels.push(i + ". " + l.name + (l.enabled ? "" : "  (off)") + (l.adjustmentLayer ? "  (adjustment)" : ""));
            if (defLayer && l.index === defLayer.index) sel = i - 1;
        }
        var w = new Window("dialog", "ExportFlow - " + title);
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        var t = w.add("statictext", undefined, hint, { multiline: true }); t.preferredSize = [380, 32];
        var dd = w.add("dropdownlist", undefined, labels); dd.preferredSize = [380, 24]; dd.selection = sel;
        var g = w.add("group"); g.alignment = ["right", "top"];
        g.add("button", undefined, "Cancel", { name: "cancel" });
        g.add("button", undefined, "OK", { name: "ok" });
        if (w.show() !== 1 || !dd.selection) return null;
        return comp.layer(dd.selection.index + 1);
    }
    function guessByName(re) {
        var comps = allComps();
        for (var i = 0; i < comps.length; i++) if (re.test(comps[i].name)) return comps[i];
        return null;
    }

    // ------------------------------------------------------------------ rendering
    function uniqueFile(dir, base, ext) {
        var f = new File(dir + "\\" + base + "." + ext), n = 2;
        while (f.exists) { f = new File(dir + "\\" + base + "_" + n + "." + ext); n++; }
        return f;
    }
    function setColor(bpc, space) {
        app.project.bitsPerChannel = bpc;
        app.project.workingSpace = space;
    }
    // What the project is really set to, compared with what the render needs ("" = None). Null = correct.
    function colorMismatch(bpc, space) {
        var norm = function (s) { s = trim(s).toLowerCase(); return s === "none" ? "" : s; };
        var b = app.project.bitsPerChannel, w = String(app.project.workingSpace);
        if (b == bpc && norm(w) === norm(space)) return null;
        return "needs " + bpc + " bpc / " + (space || "None") + ", After Effects has " + b + " bpc / " + (w || "None");
    }
    // Only our item renders: other queued items are unticked and ticked back afterwards.
    function untickOthers(keep) {
        var rq = app.project.renderQueue, off = [];
        for (var i = 1; i <= rq.numItems; i++) {
            var it = rq.item(i);
            if (it !== keep && it.status === RQItemStatus.QUEUED) { it.render = false; off.push(it); }
        }
        return off;
    }
    function retick(list) { for (var i = 0; i < list.length; i++) { try { list[i].render = true; } catch (e) {} } }

    // Caps Lock on while AE renders (AE then doesn't draw the preview), off again when capsOff() runs.
    // A hidden helper presses the key and also releases it if AE crashes. Returns false if it isn't used.
    function capsOn() {
        EF.capsFlag = null;
        if (getS("capsLock", "1") !== "1") return false;
        try {
            var launcher = new File(helperDir().fsName + "\\launch.vbs");
            if (!launcher.exists || !new File(helperDir().fsName + "\\capslock.ps1").exists) return false;
            var flag = new File(jobsDir().fsName + "\\capslock_" + new Date().getTime() + ".flag");
            writeKV(flag, { rendering: 1 });
            system.callSystem('wscript.exe "' + launcher.fsName + '" "' + flag.fsName + '" capslock.ps1');
            EF.capsFlag = flag;
        } catch (e) { return false; }
        return true;
    }
    function capsOff() { try { if (EF.capsFlag) EF.capsFlag.remove(); } catch (e) {} EF.capsFlag = null; }

    // Starts the Render Queue WITHOUT blocking After Effects (renderAsync = pressing Render),
    // with the viewers frozen so the preview doesn't slow the render down: by Caps Lock, or by app.disableRendering
    // if that's switched off. Never both: AE then ignores the Stop and Pause buttons until the render is over.
    // onDone(err) runs when the queue has finished; the viewers are always switched back on.
    function renderQueueAsync(label, onDone) {
        var rq = app.project.renderQueue, prev = false, caps = capsOn();
        try { prev = app.disableRendering; app.disableRendering = !caps; } catch (e) {}
        try { rq.showWindow(true); } catch (e1) {}
        EF.pend = { done: onDone, prev: prev, caps: caps, t0: new Date().getTime(), label: label, started: false };
        setStatus("Rendering " + label + " (preview off). Progress is in the Render Queue.", 0, "busy");
        if (typeof rq.renderAsync === "function") {
            try { rq.renderAsync(); } catch (e2) { finishRender(e2.toString()); return; }
            EF.pendTask = app.scheduleTask("$.global.ExportFlow.renderPoll()", 500, true);
        } else {                                   // older AE: blocking render
            var err = null;
            try { rq.render(); } catch (e3) { err = e3.toString(); }
            finishRender(err);
        }
    }
    EF.SETTLE_CHECKS = 4; EF.SETTLE_MS = 2000;
    EF.renderPoll = function () {
        var p = EF.pend;
        if (!p) { if (EF.pendTask) { try { app.cancelTask(EF.pendTask); } catch (e) {} EF.pendTask = 0; } return; }
        var rendering = false;
        try { rendering = app.project.renderQueue.rendering; } catch (e1) {}
        var secs = Math.round((new Date().getTime() - p.t0) / 1000);
        if (rendering) { p.started = true; p.idleAt = 0; try { if (!p.caps && !app.disableRendering) app.disableRendering = true; } catch (e2) {} setStatus("Rendering " + p.label + " (preview off), " + mmss(secs) + ". Progress is in the Render Queue.", 0, "busy"); return; }
        if (!p.started && secs < 3) return;        // give the queue a moment to start
        // "Not rendering" can be reported while AE is still closing the render in its own undo step. Changing the
        // project then gives "Undo group mismatch", a pop-up that holds up Topaz. So wait until AE has been idle
        // for a while: several checks in a row AND real time (checks can come in a burst after a render).
        var now = new Date().getTime();
        if (!p.idleAt) { p.idleAt = now; p.idleChecks = 0; setStatus("Rendered " + p.label + ". Waiting for After Effects to finish...", 0, "busy"); }
        p.idleChecks++;
        if (p.idleChecks < EF.SETTLE_CHECKS || now - p.idleAt < EF.SETTLE_MS) return;
        finishRender(null);
    };
    function finishRender(err) {
        if (EF.pendTask) { try { app.cancelTask(EF.pendTask); } catch (e) {} EF.pendTask = 0; }
        var p = EF.pend;
        EF.pend = null;
        if (!p) return;
        capsOff();
        try { app.disableRendering = p.prev; } catch (e1) {}
        step(p.label, function () { p.done(err); });
    }
    // Runs one step of a multi-step (async) button; on an error shows it and frees the panel.
    function step(name, fn) {
        try { fn(); }
        catch (e) {
            try { app.disableRendering = false; } catch (e1) {}
            EF.release();
            event("stopped");
            setStatus(name + " failed: " + e.toString(), 0, "error");
            alert("ExportFlow - " + name + " failed:\n" + e.toString() + (e.line ? "\n(line " + e.line + ")" : ""));
        }
    }
    EF.release = function () { EF.busy = false; refreshButtons(); };

    // "GHFXZ RENDER" exactly as on the author's machine (read with getSettings). AE scripting can
    // set every render setting, so the panel recreates this template when it is missing.
    var GHFXZ_RENDER = {
        "Color Depth": "Current Settings", "Disk Cache": "Read Only", "Effects": "Current Settings",
        "Field Render": "Off", "Frame Blending": "On for Checked Layers", "Frame Rate": "Use comp's frame rate",
        "Guide Layers": "All Off", "Motion Blur": "On for Checked Layers", "Proxy Use": "Use No Proxies",
        "Quality": "Best", "Resolution": "Full", "Solo Switches": "Current Settings", "Time Span": "Work Area Only"
    };
    function ensureRenderTemplate(rqi, name) {
        if (inList(rqi.templates, name)) return;
        if (name !== "GHFXZ RENDER") throw new Error('Render settings template "' + name + '" not found. Check the name in Settings.');
        rqi.setSettings(GHFXZ_RENDER);
        rqi.saveAsTemplate(name);
        if (!inList(rqi.templates, name)) throw new Error('Could not create the render settings template "' + name + '".');
    }

    function addRenderItem(comp, omTemplate, outFileFn, noImport) {
        var rqi = app.project.renderQueue.items.add(comp);
        ensureRenderTemplate(rqi, cfg().rs);
        rqi.applyTemplate(cfg().rs);
        var om = rqi.outputModule(1);
        if (!inList(om.templates, omTemplate)) {
            rqi.remove();
            throw new Error('Output module template "' + omTemplate + '" not found.\n\nLoad it once: Edit > Templates > Output Module > Load... and pick "' +
                omTemplate + '.aom" (in the "templates" folder of the ExportFlow zip). AE scripts cannot create this one because its codec (ProRes 4444 XQ) is not scriptable.');
        }
        om.applyTemplate(omTemplate);
        var ext = (om.file && fileExt(om.file)) || "mov";
        om.file = outFileFn(ext);
        // Before CC: do not import the raw render into the project (the template may say "Import").
        if (noImport) { try { om.postRenderAction = PostRenderAction.NONE; } catch (e) {} }
        return rqi;
    }

    // Renders comp with the given color settings (without blocking AE), then goes back to
    // 8 bpc / None and calls onDone(res). pre(cb) runs after the color is set and before the
    // main render (Magic Sharp stills) and calls cb(err) when finished.
    function renderComp(comp, label, space, pre, onDone, noImport) {
        var c = cfg();
        var dir = new Folder(c.exportDir);
        if (!dir.exists && !dir.create()) throw new Error("The export folder " + c.exportDir + " does not exist and cannot be created. Pick another one in Settings.");
        var rqi, off = [], res = { ok: false };
        undo("set up " + label + " render", function () {
            setColor(32, space);
            rqi = addRenderItem(comp, c.om, function (ext) { return uniqueFile(dir.fsName, safeName(comp.name), ext); }, noImport);
            off = untickOthers(rqi);
        });
        // Never render with the wrong color: read the settings back first.
        var wrong = colorMismatch(32, space);
        if (wrong) {
            undo("back to 8 bpc / None", function () { setColor(8, ""); retick(off); rqi.remove(); });
            throw new Error("After Effects did not take the color settings for " + label + " (" + wrong + "). Nothing was rendered.");
        }
        res.color = "32 bpc / " + (space || "None");
        res.file = rqi.outputModule(1).file;
        res.start = rqi.timeSpanStart;
        res.frames = Math.round(rqi.timeSpanDuration * comp.frameRate);
        var back = function () {
            undo("back to 8 bpc / None", function () {
                setColor(8, "");
                retick(off);
                try { if (rqi.status === RQItemStatus.QUEUED) rqi.render = false; } catch (e) {}   // never rendered: leave it unticked
            });
        };
        var finish = function (err) {
            var st = null;
            try { st = rqi.status; } catch (e0) {}                 // the item was removed from the Render Queue
            res.ok = !err && st === RQItemStatus.DONE && res.file.exists && res.file.length > 0;
            res.stopped = !err && !res.ok && st === RQItemStatus.USER_STOPPED;      // you pressed Stop: not a failure
            if (!res.ok && !res.stopped) { res.error = err || ("Render ended with status " + st); EF.renderFailed = true; }
            // Good render: start Topaz first, then change the project. If AE shows its "Undo group mismatch"
            // pop-up for that change, Topaz is already running and nobody has to be there to press OK.
            if (res.ok) { try { onDone(res); } finally { back(); } }
            else { back(); onDone(res); }
        };
        var go = function () { renderQueueAsync(label + " at " + res.color, finish); };
        if (pre) {
            try { pre(function (err) { if (err) finish(String(err)); else go(); }); }
            catch (e) { finish(e.toString()); }
        } else go();
    }

    // Project color options must match the user's setup (only bit depth + working space are changed).
    function colorSetupProblems() {
        var p = app.project, bad = [];
        try { if (typeof ColorManagementSystem !== "undefined" && p.colorManagementSystem !== ColorManagementSystem.ADOBE) bad.push("Color Engine is not 'Adobe color managed'"); } catch (e) {}
        try { if (p.linearizeWorkingSpace) bad.push("'Linearize working color space' is ON"); } catch (e) {}
        try { if (p.linearBlending) bad.push("'Blend colors using 1.0 gamma' is ON"); } catch (e) {}
        try { if (p.compensateForSceneReferredProfiles === false) bad.push("'Compensate for scene-referred profiles' is OFF"); } catch (e) {}
        return bad;
    }

    // ------------------------------------------------------------------ Magic Sharp check (After CC)
    function hasMagicSharp(comp, seen) {
        if (seen[comp.id] !== undefined) return seen[comp.id];
        seen[comp.id] = false;
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i), fx = null;
            try { fx = l.property("ADBE Effect Parade"); } catch (e) {}
            if (fx) for (var j = 1; j <= fx.numProperties; j++) if (fx.property(j).matchName === "BCC_MAGICSHARP" && fx.property(j).enabled) { seen[comp.id] = true; return true; }
            if (l.source instanceof CompItem && hasMagicSharp(l.source, seen)) { seen[comp.id] = true; return true; }
        }
        return false;
    }
    function riskyLayers(comp) {
        var out = [], seen = {}, visited = {};
        (function walk(c) {
            if (visited[c.id]) return;
            visited[c.id] = true;
            for (var i = 1; i <= c.numLayers; i++) {
                var l = c.layer(i);
                if (!(l.source instanceof CompItem)) continue;
                if (l.timeRemapEnabled && hasMagicSharp(l.source, seen)) {
                    var tr = l.property("ADBE Time Remapping"), frozen = true, v0 = tr.value;
                    if (tr.numKeys > 1) { v0 = tr.keyValue(1); for (var k = 2; k <= tr.numKeys; k++) if (Math.abs(tr.keyValue(k) - v0) > 1e-6) frozen = false; }
                    out.push({ comp: c, layer: l, frozen: frozen, time: v0 });
                }
                walk(l.source);
            }
        })(comp);
        return out;
    }
    // Renders a 1-frame TIFF of each frozen layer's source (with the After CC color already set)
    // and swaps the layer's source for that still. Proven fix for Magic Sharp errors 516/7427.
    function replaceFrozenWithStills(list, cb) {
        var c = cfg();
        var dir = new Folder(app.project.file.parent.fsName + "\\ExportFlow stills");
        if (!dir.exists) dir.create();
        var todo = [], i = 0;
        for (var k = 0; k < list.length; k++) if (list[k].frozen) todo.push(list[k]);
        function next() {
            if (i >= todo.length) { cb(null); return; }
            var r = todo[i++];
            var src = r.layer.source, fr = Math.round(r.time * src.frameRate);
            var base = safeName(src.name) + "_f" + fr, n = 1, prefix = base;
            while (dir.getFiles(prefix + "_*.tif").length) { n++; prefix = base + "_" + n; }
            var rqi, off;
            undo("still for " + r.layer.name, function () {
                rqi = addRenderItem(src, c.stillOm, function () { return new File(dir.fsName + "\\" + prefix + "_[#####].tif"); });
                rqi.timeSpanStart = fr / src.frameRate;
                rqi.timeSpanDuration = 1 / src.frameRate;
                off = untickOthers(rqi);
            });
            renderQueueAsync("still of '" + r.layer.name + "' (Magic Sharp fix)", function (err) {
              try {
                undo("retick queue", function () { retick(off); });
                var got = dir.getFiles(prefix + "_*.tif");
                if (err || rqi.status !== RQItemStatus.DONE || !got.length) { EF.renderFailed = true; cb(err || ("Still render failed for '" + r.layer.name + "'.")); return; }
                undo("replace frozen layer with still", function () {
                    var io = new ImportOptions(got[0]);
                    io.sequence = false;
                    var still = app.project.importFile(io);
                    var lay = r.layer, inP = lay.inPoint, outP = lay.outPoint;
                    lay.timeRemapEnabled = false;
                    lay.replaceSource(still, false);
                    lay.inPoint = inP; lay.outPoint = outP;
                });
                next();
              } catch (e) { cb(e.toString()); }
            });
        }
        next();
    }

    // ------------------------------------------------------------------ Topaz (background helper)
    function topazRunning() {
        var s = getS("activeStatus", "");
        if (!s) return false;
        var f = new File(s);
        if (!f.exists) return false;
        var st = readKV(f).state;
        if (!st) return true;                      // caught mid-write: still running
        return st === "queued" || st === "starting" || st === "running" || st === "paused" || st === "finishing";
    }
    // Same, but also finds a job the panel doesn't know about (its settings were lost in a crash): the helper's own status
    // files say which job is going. That job is then shown and followed like one started here.
    function jobRunning() {
        if (topazRunning()) return true;
        try {
            var fs = new Folder(jobsDir().fsName).getFiles("*.status.txt"), now = new Date().getTime(), i, st, job, best = null;
            for (i = 0; i < fs.length; i++) {
                if (!(fs[i] instanceof File) || now - fs[i].modified.getTime() > 60000) continue;       // a live job writes every few seconds
                st = readKV(fs[i]).state;
                if (st === "queued" || st === "starting" || st === "running" || st === "paused" || st === "finishing")
                    if (!best || fs[i].modified > best.modified) best = fs[i];
            }
            if (!best) return false;
            job = readKV(new File(best.fsName.replace(/\.status\.txt$/, ".job.txt")));
            if (!job.stage) return false;
            setS("activeStatus", best.fsName); setS("activeStage", job.stage); setS("activeCancel", job.cancel || ""); setS("activePause", job.pause || "");
            if (job.stage === "before") { setS("before.topazProject", job.project || ""); setS("before.topazOut", ""); }
            keepSettings();
            EF.startPolling();
            return true;
        } catch (e) { return false; }
    }
    function jobText() {
        var st = readKV(new File(getS("activeStatus", ""))), stage = getS("activeStage", "");
        var job = readKV(new File(getS("activeStatus", "").replace(/\.status\.txt$/, ".job.txt")));
        var what = stage === "after" ? "Topaz v4" : (stage === "before" ? "Topaz v3" : (stage === "audio" ? "The audio fix" : "The Drive copy"));
        return what + (st.state === "paused" ? " is paused" : " is still running") + (Number(st.pct) > 0 ? " (" + st.pct + "%" + (st.eta ? ", ~" + mmss(st.eta) + " left" : "") + ")" : "") +
               (job.input ? ":\n" + decodeURI(new File(job.input).name) + (job.project ? "  (project: " + job.project + ")" : "") : ".");
    }
    function jobAlert() { alert("ExportFlow: " + jobText() + "\n\nOnly one job runs at a time, so nothing new was started. The panel shows its progress; press the button again when it's done.", "ExportFlow"); }
    // stage: "before" / "after" (Topaz) or "audio" (audio level fix of a finished file, written next to it).
    function startTopaz(stage, input, baseName, frames) {
        if (jobRunning()) throw new Error("A Topaz job is already running. Wait for it or press Cancel.");
        var launcher = new File(helperDir().fsName + "\\launch.vbs");
        if (!launcher.exists) throw new Error("Topaz helper not found: " + launcher.fsName);
        var id = stage + "_" + stamp(), jd = jobsDir().fsName;
        var job = new File(jd + "\\" + id + ".job.txt"), status = new File(jd + "\\" + id + ".status.txt");
        writeKV(status, { state: "queued", stage: stage, frame: 0, total: frames, pct: 0 });
        var c = cfg();
        if (stage !== "upload" && !new File(c.topazApp + "\\ffmpeg.exe").exists) throw new Error("Topaz Video engine not found in " + c.topazApp + ". Set the Topaz install folder in Settings.");
        var kv = {
            stage: stage, project: app.project && app.project.file ? videoTitle() : "", input: input.fsName, outDir: stage === "audio" ? input.parent.fsName : c.topazDir, baseName: baseName, totalFrames: frames || 0,
            engineDir: c.topazApp, modelDir: c.topazModels,
            status: status.fsName, cancel: jd + "\\" + id + ".cancel", log: jd + "\\" + id + ".log.txt"
        };
        // Channel picked with the file name: the finished .mp4 goes there. Topaz's working file and an unfixed
        // audio original stay in the Topaz folder (workDir), so a channel folder only gets finished videos.
        if (stage === "after") {
            var chn = getS("after.pendingChannel", "");
            setS("after.pendingChannel", "");
            if (chn) kv.outDir = channelFolder(chn).fsName;
        }
        if (stage === "after" || stage === "audio") kv.workDir = c.topazDir;
        // Audio level check: the helper measures the After CC render before Topaz starts (it takes a second).
        if (stage === "after" && audioCheckOn()) kv.audioCheck = 1;
        if (stage === "after" || stage === "audio") kv.audioMaxTP = EF.AUDIO_MAX_TP;
        // Audio fix: the fixed file takes the original name, the original becomes "<name> - unfixed audio".
        if (stage === "audio") {
            kv.swapNames = 1;
            if (getS("after.delUnfixed", "") === "1") kv.recycleUnfixed = 1;     // the delete option covers the original too
            setS("after.delUnfixed", "");
        }
        // Drive edition: baseName = the folder key (paraboxx / wmoments).
        if (stage === "upload") {
            var dd = channelDir(baseName);
            if (!dd || !new Folder(dd).exists) throw new Error("The " + channelLabel(baseName) + " Drive folder is not set or not found" + (dd ? " (" + dd + ")" : "") + ". Is Google Drive for Desktop running? Set it in Settings.");
            kv.dest = dd; kv.channel = baseName; kv.channelLabel = channelLabel(baseName);
            kv.outDir = ""; kv.baseName = "";
        }
        // The Drive folder picked with the file name goes with this Topaz v4 run (uploaded when it is done).
        if (stage === "after") { setS("after.uploadTo", driveOn() ? getS("after.pendingUpload", "") : ""); setS("after.pendingUpload", ""); }
        // The audio-fix answer given with the file name goes with this Topaz v4 run too (fix / skip / ask).
        // "Delete the AE renders when Topaz is done": the helper does it, only after checking the Topaz file.
        if (stage === "after") {
            if (getS("after.pendingRecycle", "") === "1") { kv.recycle1 = input.fsName; kv.recycle2 = getS("after.recycleBefore", ""); }
            setS("after.delUnfixed", getS("after.pendingRecycle", "") === "1" ? "1" : "");
            setS("after.pendingRecycle", ""); setS("after.recycleBefore", ""); setS("after.note", "");
        }
        if (stage === "after") { setS("after.audioChoice", getS("after.pendingAudio", "ask")); setS("after.pendingAudio", ""); }
        // Pause / Resume (Topaz passes only): the panel creates this file to pause, deletes it to resume.
        if (stage === "before" || stage === "after") kv.pause = jd + "\\" + id + ".pause";
        if ((stage === "before" || stage === "after") && soundOn()) kv.sound = EF.lock && stage === "before" ? 2 : 1;   // the helper plays it when Topaz ends (2 = only if it fails: more steps follow)
        writeKV(job, kv);
        setS("activePause", kv.pause || "");
        setS("activeStatus", status.fsName);
        setS("activeCancel", jd + "\\" + id + ".cancel");
        setS("activeStage", stage);
        if (stage === "before") setS("before.topazProject", videoTitle());
        keepSettings();
        // system.callSystem (not File.execute): wscript starts the helper hidden and returns at once.
        system.callSystem('wscript.exe "' + launcher.fsName + '" "' + job.fsName + '"');
        EF.startPolling();
    }

    // ------------------------------------------------------------------ audio level check (after Topaz v4)
    EF.AUDIO_MAX_TP = -1.0;                        // highest true peak allowed (dBTP); YouTube asks for -1 or lower
    function audioCheckOn() { return getS("audioCheck", "1") !== "0"; }
    function soundOn() { return getS("sound", "1") !== "0"; }

    // Shown after Topaz v4 only when the helper found the After CC render's peaks above EF.AUDIO_MAX_TP.
    function offerAudioFix(out, st) {
        var base = fileBase(out);
        var w = new Window("dialog", "ExportFlow - Audio level check");
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        var t = w.add("statictext", undefined,
            "The audio in " + decodeURI(out.name) + " peaks at " + st.audioTP + " dBTP (loudness " + st.audioI + " LUFS).\n" +
            "Peaks above " + EF.AUDIO_MAX_TP + " dBTP can clip when YouTube re-encodes the audio.\n\n" +
            "Fix audio:\n" +
            "  - the fixed video is saved as \"" + base + ".mp4\" (your name)\n" +
            "  - the original is renamed to \"" + base + " - unfixed audio.mp4\" " + (getS("after.delUnfixed", "") === "1" ? "and goes to the Recycle Bin" : "(kept in the Topaz folder)") + "\n" +
            "  - video copied as it is (no re-encode), audio limited to " + EF.AUDIO_MAX_TP + " dBTP, AAC 320k\n\n" +
            "Don't fix = nothing changes, the file keeps its name.", { multiline: true });
        t.preferredSize = [470, 170];
        var bg = w.add("group"); bg.alignment = ["right", "top"];
        bg.add("button", undefined, "Don't fix", { name: "cancel" });
        bg.add("button", undefined, "Fix audio", { name: "ok" });
        if (w.show() !== 1) {
            setStatus("Topaz v4 done: " + decodeURI(out.name) + whereNote(out) + ". Audio not fixed (peak " + st.audioTP + " dBTP).", 100, "warn", getS("after.note", ""));
            maybeUpload(out);
            return;
        }
        try { startTopaz("audio", out, base, 0); }
        catch (e) { setStatus("Audio fix failed to start: " + e.toString() + uploadSkippedNote("audio"), 0, "error"); alert("ExportFlow - Audio fix failed to start:\n" + e.toString()); }
    }

    // ------------------------------------------------------------------ Google Drive upload (Drive edition)
    // After Topaz v4 (and the audio fix, if one ran): upload the final file to the folder picked with its name.
    function maybeUpload(file) {
        var ch = getS("after.uploadTo", "");
        setS("after.uploadTo", "");
        if (!driveOn() || !ch) return;
        try { startTopaz("upload", file, ch, 0); }
        catch (e) { setStatus("Copy to Drive failed to start: " + e.toString(), 0, "error"); }
    }
    // When Topaz v4 or the audio fix fails, the planned upload is dropped (the panel says so).
    function uploadSkippedNote(stage) {
        if (stage !== "after" && stage !== "audio") return "";
        var ch = getS("after.uploadTo", "");
        if (!driveOn() || !ch) return "";
        setS("after.uploadTo", "");
        return " (not put in Drive; use 7. Copy to Drive)";
    }
    // Drive folder picker row for a dialog; returns a function giving the picked key ("" = don't upload).
    function addChannelRow(w, withNone) {
        var g = w.add("group"); g.orientation = "row"; g.spacing = 6;
        g.add("statictext", undefined, "Put in Drive folder:");
        var items = [];
        for (var i = 0; i < EF.CHANNELS.length; i++) items.push(EF.CHANNELS[i].label);
        if (withNone) items.push("Don't upload");
        var dd = g.add("dropdownlist", undefined, items); dd.preferredSize = [150, 22];
        var last = getS("driveLast", "wmoments"), sel = 0;
        for (var j = 0; j < EF.CHANNELS.length; j++) if (EF.CHANNELS[j].k === last) sel = j;
        if (withNone && last === "none") sel = EF.CHANNELS.length;
        dd.selection = sel;
        return function () {
            var k = dd.selection.index < EF.CHANNELS.length ? EF.CHANNELS[dd.selection.index].k : "";
            setS("driveLast", k || "none");
            return k;
        };
    }
    function doUploadManual() {
        if (jobRunning()) { jobAlert(); return; }
        var d = new Folder(cfg().topazDir), last = getS("after.audioFixed", "") || getS("after.topazOut", "");
        var start = last && new File(last).exists ? new File(last) : (d.exists ? File(d.fsName + "\\*.mp4") : File("~"));
        var f = start.openDlg("Pick the video to put in Google Drive", "Video:*.mp4;*.mov");
        if (!f) return;
        var w = new Window("dialog", "ExportFlow - Copy to Google Drive");
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        w.add("statictext", undefined, decodeURI(f.name) + "  (" + Math.round(f.length / 1048576) + " MB)");
        var pick = addChannelRow(w, false);
        w.add("statictext", undefined, "Copied into that Drive for Desktop folder, which uploads it. A taken name gets _2.");
        var bg = w.add("group"); bg.alignment = ["right", "top"];
        bg.add("button", undefined, "Cancel", { name: "cancel" });
        bg.add("button", undefined, "Copy", { name: "ok" });
        if (w.show() !== 1) return;
        var ch = pick();
        setStatus("Drive copy: " + decodeURI(f.name) + " -> " + channelLabel(ch) + "...", 0, "busy");
        startTopaz("upload", f, ch, 0);
    }

    // The helper rewrites its status file about every second while Topaz runs. True when the file is gone or hasn't changed
    // for a while. Counted in polls, not clock time, so a sleeping PC or a busy After Effects doesn't count.
    function helperGone(path, st, stage) {
        var f = new File(path), t = f.exists ? String(f.modified) + f.length + "/" + (st.state || "") + (st.frame || "") : "none";
        if (EF.seen !== path + t) { EF.seen = path + t; EF.seenPolls = 0; return false; }
        EF.seenPolls++;
        var quick = t === "none" || ((stage === "before" || stage === "after") && (st.state === "running" || st.state === "paused"));
        return EF.seenPolls > (quick ? 60 : 900);
    }
    EF.poll = function () {
        try {
            var s = getS("activeStatus", "");
            if (!s) { EF.stopPolling(); return; }
            var st = readKV(new File(s)), stage = getS("activeStage", "");
            var lab = stage === "upload" ? "Drive upload" : (stage === "audio" ? "Audio fix" : (stage === "after" ? "Topaz v4" : "Topaz v3"));
            if (helperGone(s, st, stage)) { st.state = "error"; st.message = "it stopped without finishing (PC restarted or shut down?)"; }
            if (!st.state) return;                 // file caught mid-write: try again next tick
            var st8 = st.state;
            showPause(stage, st8);
            if (stage === "upload" && (st8 === "queued" || st8 === "starting" || st8 === "running")) {
                var ut = st8 === "running" ? "Copying to the " + (st.driveFolder || "") + " Drive folder: " + (st.pct || 0) + "%  " + (st.sentMB || 0) + "/" + (st.sizeMB || "?") + " MB"
                                           : "Drive copy: starting...";
                if (st8 === "running" && Number(st.speed) > 0) ut += "  " + st.speed + " MB/s";
                if (st8 === "running" && st.eta) ut += "  ~" + mmss(st.eta) + " left";
                if (st.message && /retrying/.test(st.message)) ut += "  (" + st.message + ")";
                setStatus(ut, Number(st.pct) || 0, "busy");
            } else if (st8 === "queued" && st.waiting === "1") {
                setStatus(lab + ": waiting, another Topaz job is still running. It starts by itself after that one.", 0, "warn");
            } else if (st8 === "queued" || st8 === "starting") {
                setStatus(lab + ": starting" + (stage === "audio" ? "..." : " engine..."), 0, "busy");
            } else if (st8 === "running" && stage === "audio") {
                setStatus("Audio fix: limiting the peaks to " + EF.AUDIO_MAX_TP + " dBTP (video is copied)...", Number(st.pct) || 0, "busy");
            } else if (st8 === "running") {
                var txt = lab + ": " + (st.pct || 0) + "%  frame " + (st.frame || 0) + "/" + (st.total || "?");
                if (Number(st.fps) > 0) txt += "  " + st.fps + " fps";
                if (st.eta) txt += "  ~" + mmss(st.eta) + " left";
                setStatus(txt, Number(st.pct) || 0, "busy");
            } else if (st8 === "paused") {
                setStatus(lab + " PAUSED at " + (st.pct || 0) + "%  frame " + (st.frame || 0) + "/" + (st.total || "?") + ". Press Resume to go on.", Number(st.pct) || 0, "warn");
            } else if (st8 === "finishing") {
                setStatus(lab + ": finishing (copy pass)...", 99, "busy");
            } else {
                EF.stopPolling();
                setS("activeStatus", "");
                if (st8 === "done") {
                    var out = new File(st.output);
                    if (stage === "upload") {
                        setStatus("In the " + st.driveFolder + " Drive folder: " + st.driveName + ". Google Drive for Desktop uploads it now (Drive icon in the taskbar shows progress).", 100, "ok", getS("after.note", ""));
                    } else if (stage === "audio") {
                        setS("after.audioFixed", out.fsName);
                        setStatus("Audio fixed: " + decodeURI(out.name) + whereNote(out) + "  (peak " + st.audioTPBefore + " -> " + st.audioTP + " dBTP, " + st.audioI + " LUFS)" +
                                  (st.unfixed && !st.recycled ? ". Original: " + decodeURI(new File(st.unfixed).name) : "") +
                                  (st.message && st.message !== "Done" ? ". " + st.message : ""), 100, "ok",
                                  getS("after.note", "") + (st.recycled ? (getS("after.note", "") ? "  Also deleted: " : "Deleted: ") + decodeURI(new File(st.unfixed).name) + " (unfixed original)." : "") + (st.recycleNote ? "  " + st.recycleNote : ""));
                        setS("after.note", getS("after.note", "") + (st.recycled ? (getS("after.note", "") ? "  Also deleted: " : "Deleted: ") + decodeURI(new File(st.unfixed).name) + "." : ""));
                        maybeUpload(out);
                    } else if (stage === "before") {
                        setS("before.topazOut", out.fsName);
                        setStatus(lab + " done (" + mmss(st.elapsed) + "): " + decodeURI(out.name) + (EF.interrupted && EF.interrupted() ? "  -> press Do everything to go on" : "  -> press Import Topaz"), 100, "ok");
                        event("before-done");
                    } else {
                        setS("after.topazOut", out.fsName);
                        var dn = trim((st.recycled ? "Deleted: " + st.recycled + "." : "") + (st.recycleNote ? "  " + st.recycleNote : ""));
                        setS("after.note", dn);
                        var aud = st.audioNeed === "0" && st.audioTP ? "  Audio OK (peak " + st.audioTP + " dBTP)." : "";
                        setStatus(lab + " done (" + mmss(st.elapsed) + "): " + decodeURI(out.name) + whereNote(out) + "." + aud, 100, "ok", dn);
                        var ac = getS("after.audioChoice", "ask") || "ask";
                        setS("after.audioChoice", "");
                        if (st.audioNeed !== "1") maybeUpload(out);
                        else if (ac === "fix") {                              // answered when Render After CC was clicked
                            setStatus(lab + " done: audio peaks at " + st.audioTP + " dBTP, fixing it (you chose Fix audio)...", 0, "busy", dn);
                            try { startTopaz("audio", out, fileBase(out), 0); }
                            catch (e) { setStatus("Audio fix failed to start: " + e.toString() + uploadSkippedNote("audio"), 0, "error"); }
                        } else if (ac === "skip") {
                            setStatus(lab + " done (" + mmss(st.elapsed) + "): " + decodeURI(out.name) + whereNote(out) + ". Audio peaks at " + st.audioTP + " dBTP, not fixed (you chose Don't fix).", 100, "warn", dn);
                            maybeUpload(out);
                        } else offerAudioFix(out, st);                      // "Ask me after Topaz": the pop-up
                    }
                } else if (st8 === "cancelled") {
                    setStatus(lab + " cancelled." + uploadSkippedNote(stage), 0, "warn");
                    event("stopped");
                } else {
                    setStatus(lab + " failed" + uploadSkippedNote(stage) + ": " + (st.message || "unknown error") + "  (log: " + s.replace(/status\.txt$/, "log.txt") + ")", 0, "error");
                    event("stopped");
                }
                keepSettings();
                refreshButtons();
            }
        } catch (e) {
            EF.stopPolling();
            setStatus("Progress check failed: " + e.toString(), 0, "error");
            event("stopped");
        }
    };
    EF.startPolling = function () {
        EF.stopPolling();
        EF.taskId = app.scheduleTask("$.global.ExportFlow.poll()", 1000, true);
        refreshButtons();
    };
    EF.stopPolling = function () {
        if (EF.taskId) { try { app.cancelTask(EF.taskId); } catch (e) {} }
        EF.taskId = 0;
    };

    // ------------------------------------------------------------------ UI status
    // Line under the status (e.g. which files were deleted), in its own color. "" = empty.
    var NOTE_COLOR = [1, 0.55, 0.3];                  // orange: stands out, not the red of "failed"
    function setNote(text) {
        var ui = EF.ui;
        if (!ui || !ui.note) return;
        try {
            text = trim(text || "");
            ui.note.text = text;                     // fixed space: ScriptUI won't grow a line after the panel is laid out
            ui.note.graphics.foregroundColor = ui.note.graphics.newPen(ui.note.graphics.PenType.SOLID_COLOR, NOTE_COLOR, 1);
        } catch (e) {}
    }
    function setStatus(text, pct, kind, note) {
        var ui = EF.ui;
        if (!ui) return;
        setNote(note);
        try {
            ui.status.text = (EF.statusPrefix || "") + text;
            if (EF.jobWin) EF.jobWin.line.text = ui.status.text;
            ui.bar.value = Math.max(0, Math.min(100, pct || 0));
            var col = { ok: [0.45, 0.85, 0.45], error: [1, 0.4, 0.4], warn: [1, 0.8, 0.3], busy: [0.35, 0.65, 1] }[kind || "busy"] || [0.35, 0.65, 1];
            ui.status.graphics.foregroundColor = ui.status.graphics.newPen(ui.status.graphics.PenType.SOLID_COLOR, col, 1);
            ui.pal.layout.layout(true);
        } catch (e) {}
    }
    function refreshButtons() {
        var ui = EF.ui;
        if (!ui) return;
        try { ui.cancel.enabled = topazRunning(); } catch (e) {}
        if (!ui.cancel.enabled) showPause("", "");
    }
    // Pause works while the Topaz engine pass runs (not while starting, finishing or for audio fix / upload).
    function showPause(stage, state) {
        var ui = EF.ui;
        if (!ui || !ui.pause) return;
        try {
            var can = (stage === "before" || stage === "after") && (state === "running" || state === "paused");
            var label = state === "paused" ? "Resume" : "Pause";
            if (ui.pause.enabled !== can) ui.pause.enabled = can;
            if (ui.pause.text !== label) ui.pause.text = label;
        } catch (e) {}
    }

    // Runs a button action with a busy guard and one place for errors.
    function action(name, fn) {
        return function () {
            if (EF.lock && !/^(Cancel|Pause)$/.test(name)) { alert("ExportFlow: " + EF.lock); return; }     // Do everything is running
            if (EF.busy) { setStatus("Busy: wait for the current step to finish.", 0, "warn"); return; }
            EF.busy = true;
            var async = false;              // fn returns true when it started an async render (it frees the panel itself)
            try { async = fn() === true; }
            catch (e) {
                setStatus(name + " failed: " + e.toString(), 0, "error");
                alert("ExportFlow - " + name + " failed:\n" + e.toString() + (e.line ? "\n(line " + e.line + ")" : ""));
            }
            finally { if (!async) EF.release(); }
        };
    }
    function failRender(label, res) {
        event("stopped");
        if (res.stopped) { setStatus(label + " render stopped. Topaz was not started. Back to 8 bpc / None.", 0, "warn"); return; }
        setStatus(label + " render failed. Close and reopen the project before rendering again.", 0, "error");
        alert("ExportFlow: the " + label + " render failed.\n\n" + res.error +
              "\n\nAfter a failed render, After Effects keeps failing until the project is closed and reopened. " +
              "Close and reopen it, then try again. Bit depth and working space were put back to 8 bpc / None.");
    }

    // ------------------------------------------------------------------ updates (GitHub releases)
    // ExportFlow_helper\\update.ps1 asks GitHub for the newest release and installs it. Here: start it
    // hidden and watch its status file. quiet = the once-a-day check when the panel opens (never a pop-up).
    function newerThan(a, b) {
        a = String(a).split("."); b = String(b).split(".");
        for (var i = 0; i < Math.max(a.length, b.length); i++) {
            var x = Number(a[i]) || 0, y = Number(b[i]) || 0;
            if (x !== y) return x > y;
        }
        return false;
    }
    function showUpdate() {
        if (!EF.ui || !EF.ui.update) return;
        var l = getS("updLatest", "");
        EF.ui.update.text = EF.updInstalled ? "Restart AE" : (l && newerThan(l, EF.VERSION) ? "Get " + l : "Update");
    }
    function startUpdate(mode, quiet) {
        var launcher = new File(helperDir().fsName + "\\launch.vbs"), ps = new File(helperDir().fsName + "\\update.ps1");
        if (!launcher.exists || !ps.exists) throw new Error("Updater not found in " + helperDir().fsName + ". Reinstall ExportFlow.");
        var old = jobsDir().getFiles("update_*.txt"), now = new Date().getTime();
        for (var i = 0; i < old.length; i++) try { if (now - old[i].modified.getTime() > 900000) old[i].remove(); } catch (e0) {}
        // Own files per run: the daily check and a click must never read each other's answer.
        var base = jobsDir().fsName + "\\update_" + new Date().getTime() + "_" + mode, job = new File(base + ".job.txt"), status = new File(base + ".status.txt");
        writeKV(status, { state: "queued" });
        writeKV(job, { mode: mode, current: EF.VERSION, edition: EF.EDITION, panels: HERE.fsName, status: status.fsName });
        EF.upd = { file: status, job: job, mode: mode, quiet: quiet, t0: new Date().getTime() };
        system.callSystem('wscript.exe "' + launcher.fsName + '" "' + job.fsName + '" update.ps1');
        if (EF.updTask) { try { app.cancelTask(EF.updTask); } catch (e) {} }
        EF.updTask = app.scheduleTask("$.global.ExportFlow.pollUpdate()", 700, true);
    }
    EF.pollUpdate = function () {
        var u = EF.upd, stop = function () { try { app.cancelTask(EF.updTask); } catch (e) {} EF.updTask = 0; EF.upd = null; if (u) { try { u.file.remove(); u.job.remove(); } catch (e2) {} } };
        try {
            if (!u) { stop(); return; }
            var st = readKV(u.file);
            if (st.state !== "done" && st.state !== "error") {
                if (new Date().getTime() - u.t0 > (u.mode === "install" ? 600000 : 60000)) { stop(); if (!u.quiet) setStatus("Update: no answer. Try again later.", 0, "warn"); }
                return;
            }
            stop();
            if (st.latest) setS("updLatest", st.latest);
            if (st.installed === "1") EF.updInstalled = true;
            showUpdate();
            if (u.quiet) return;
            if (st.state === "error") { setStatus("Update failed: " + String(st.message).replace(/\.+$/, "") + ".", 0, "error"); return; }
            if (u.mode === "install") {
                if (st.installed === "1") { setStatus("ExportFlow " + st.latest + " is installed. Restart After Effects to use it.", 100, "ok"); alert("ExportFlow " + st.latest + " is installed.\n\nSave your project and restart After Effects to use it. Your settings are kept."); }
                else setStatus("ExportFlow is up to date (" + EF.VERSION + ").", 100, "ok");
                return;
            }
            if (st.newer !== "1") { setStatus("ExportFlow is up to date (" + EF.VERSION + ").", 100, "ok"); return; }
            var notes = String(st.notes || "").replace(/ \| /g, "\n").replace(/[*`#]+ ?/g, "");
            if (notes.length > 900) notes = notes.substring(0, 900) + "...";
            setStatus("ExportFlow " + st.latest + " is available (you have " + EF.VERSION + ").", 0, "warn");
            if (!confirm("ExportFlow " + st.latest + " is available (you have " + EF.VERSION + ")." + (notes ? "\n\nWhat's new:\n" + notes : "") + "\n\nInstall it now?", false, "ExportFlow - Update")) return;
            if (topazRunning() || EF.busy) { setStatus("Update: wait for the running job to finish, then press Update again.", 0, "warn"); return; }
            setStatus("Downloading and installing ExportFlow " + st.latest + "... (Windows may ask for administrator rights)", 50, "busy");
            startUpdate("install", false);
        } catch (e) { stop(); if (!u || !u.quiet) setStatus("Update failed: " + e.toString(), 0, "error"); }
    };
    function doUpdate() {
        if (EF.updInstalled) { alert("The new version is already installed. Restart After Effects to use it."); return; }
        if (topazRunning()) { alert("ExportFlow: a Topaz job is running. Update after it's finished."); return; }
        if (EF.upd && EF.upd.mode === "install") { setStatus("The update is still being installed...", 50, "busy"); return; }
        setStatus("Looking for updates...", 0, "busy");
        startUpdate("check", false);
    }
    function dailyUpdateCheck() {
        var day = stamp().split("-")[0];
        if (getS("updDay", "") === day) return;
        setS("updDay", day);
        startUpdate("check", true);
    }

    // ------------------------------------------------------------------ what's new (once after an update)
    // ExportFlow_helper\\changelog.txt: a version number alone on a line, then its "- " lines, newest first.
    // Lists every version after the one last seen. A palette, not a dialog: it never blocks After Effects.
    function newsSince(seen) {
        var f = new File(helperDir().fsName + "\\changelog.txt"), out = [], on = false;
        f.encoding = "UTF-8";
        if (!f.exists || !f.open("r")) return "";
        while (!f.eof) {
            var l = trim(f.readln());
            if (/^\d+(\.\d+)+$/.test(l)) {
                on = !newerThan(l, EF.VERSION) && (seen ? newerThan(l, seen) : l === EF.VERSION);
                if (on) out.push((out.length ? "\r\n" : "") + "VERSION " + l);
            } else if (on && l) out.push(l);
        }
        f.close();
        return out.join("\r\n");
    }
    function checkNews() {
        var seen = getS("seenVersion", "");
        // No seenVersion: a first install (nothing to announce), or an update from 2.8 or older, which left other settings.
        var usedBefore = seen || getS("updDay", "") || getS("before.compId", "") || getS("after.compId", "");
        if (usedBefore && (!seen || newerThan(EF.VERSION, seen))) app.scheduleTask("$.global.ExportFlow.showNews()", 1500, false);
        else if (seen !== EF.VERSION) setS("seenVersion", EF.VERSION);
    }
    EF.showNews = function () {
        try {
            if (EF.newsWin) return;
            var seen = getS("seenVersion", ""), text = newsSince(seen);
            if (!text) { setS("seenVersion", EF.VERSION); return; }
            var w = EF.newsWin = new Window("palette", "ExportFlow - What's new");
            w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
            var h = w.add("statictext", undefined, "ExportFlow was updated " + (seen ? "from " + seen + " " : "") + "to " + EF.VERSION);
            try { h.graphics.font = ScriptUI.newFont(h.graphics.font.name, "BOLD", h.graphics.font.size + 2); } catch (e0) {}
            var t = w.add("edittext", undefined, text, { multiline: true, readonly: true, scrolling: true });
            t.preferredSize = [460, Math.min(320, 70 + Math.ceil(text.length / 70) * 17 + text.split("\n").length * 6)];
            var ok = w.add("button", undefined, "OK", { name: "ok" }); ok.alignment = ["right", "top"];
            ok.onClick = function () { w.close(); };
            w.onClose = function () { setS("seenVersion", EF.VERSION); EF.newsWin = null; };   // shown again next time if AE quits first
            w.center(); w.show();
            ok.active = true;
        } catch (e) { EF.newsWin = null; }                 // never let the announcement get in the way
    };

    // After Effects was started while a job is going, or after a run was cut off: a small window says so (the panel's tab may
    // be hidden). Its line follows the progress. Once per After Effects session.
    EF.showJob = function () {
        try {
            var on = topazRunning(), old = EF.interrupted ? EF.interrupted() : null;
            if (EF.jobWin || (!on && !old)) return;
            var w = EF.jobWin = new Window("palette", "ExportFlow - " + (on ? "a job is running" : "a run was interrupted"));
            w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
            var t = w.add("statictext", undefined, (on ? jobText() + "\n\nIt went on by itself, so don't start it again." : "After Effects closed before Do everything was finished.") +
                (old ? "\n\nTo go on: open '" + old.title + "', press Do everything and choose Yes." : ""), { multiline: true });
            t.preferredSize = [430, 110];
            w.line = w.add("statictext", undefined, on && EF.ui ? EF.ui.status.text : "", { truncate: "end" }); w.line.preferredSize = [430, 20];
            var ok = w.add("button", undefined, "OK", { name: "ok" }); ok.alignment = ["right", "top"];
            ok.onClick = function () { w.close(); };
            w.onClose = function () { EF.jobWin = null; };
            w.center(); w.show();
        } catch (e) { EF.jobWin = null; }
    };

    // ------------------------------------------------------------------ motion blur (both renders)
    // Render Before CC needs it too: the moves of the raw clips are baked into that render, so step 6 is too late for them.
    // The comps whose layers get motion blur for the final render, looked up inside the main comp: the clips
    // comp ("all clips...", or the one rendered with Render Before CC), its outro precomp and the text comp.
    function motionBlurComps(main) {
        var rawId = getS("before.project", "") === videoTitle() ? getS("before.compId", "") : "";
        var isClips = function (c) { return c.id == rawId || /all clips/i.test(c.name); };
        var clips = isClips(main) ? main : null, text = null, seen = {}, out = [];
        (function walk(c, depth) {
            if (seen[c.id] || depth > 4) return;
            seen[c.id] = true;
            for (var i = 1; i <= c.numLayers; i++) {
                var l = c.layer(i), s = l.source;
                if (!(s instanceof CompItem) || !l.enabled) continue;
                if (!clips && isClips(s)) clips = s;
                if (!text && (/all text/i.test(s.name) || (c.id === main.id && /text|caption|subtitle/i.test(s.name)))) text = s;
                walk(s, depth + 1);
            }
        })(main, 0);
        var o = (clips && findOutroLayer(clips)) || findOutroLayer(main), all = [clips, o ? o.source : null, text], ids = {};
        for (var k = 0; k < all.length; k++) if (all[k] && !ids[all[k].id]) { ids[all[k].id] = true; out.push(all[k]); }
        return out;
    }
    function compNames(list) { var n = []; for (var i = 0; i < list.length; i++) n.push(list[i].name); return n.join(", "); }
    // Motion blur switch on for every layer with a picture in these comps. Returns how many were off before.
    function turnOnMotionBlur(comps) {
        var n = 0;
        undo("Motion blur on", function () {
            for (var i = 0; i < comps.length; i++) {
                comps[i].motionBlur = true;
                for (var j = 1; j <= comps[i].numLayers; j++) {
                    var l = comps[i].layer(j);
                    if (!l.hasVideo || l.motionBlur) continue;          // sound, camera and light have no switch
                    var locked = l.locked;
                    if (locked) l.locked = false;
                    l.motionBlur = true; n++;
                    if (locked) l.locked = true;
                }
            }
        });
        return n;
    }

    // ------------------------------------------------------------------ button actions
    // Each action asks with its own dialogs, or takes the answers as an object (a) from Do everything.
    // EF.onEvent (Do everything): "before-done", "after-rendered" or "stopped" (failed or cancelled).
    function event(name) { if (typeof EF.onEvent === "function") EF.onEvent(name); }
    function doRenderBefore(a) {
        if (!needProject()) return;
        if (!a && EF.renderFailed && !confirm("A render failed earlier in this session. AE usually keeps failing until the project is closed and reopened.\n\nRender anyway?")) return;
        if (jobRunning()) { jobAlert(); return; }
        var def = compById(getS("before.compId", "")) || guessByName(/raw|all clips/i) || activeComp();
        if (!a) a = askBefore(def);
        if (!a) return;
        var comp = a.comp, unsolo = function () {};
        setS("before.compId", comp.id);
        if (a.outro) rememberOutro(a.outro);
        incrementAndSave();
        if (getS("motionBlur", "1") === "1") turnOnMotionBlur(a.outro && a.outro.source.id !== comp.id ? [comp, a.outro.source] : [comp]);
        if (a.outro && a.outroRawId) unsolo = soloOutroRaw(a.outro.source, a.outroRawId);     // after saving: the saved version has no solo
        // Remember the layers that are on now: they are what goes into the Topaz file.
        var ids = [], idx = [];
        for (var i = 1; i <= comp.numLayers; i++) if (videoOn(comp.layer(i))) { ids.push(layerId(comp.layer(i))); idx.push(i); }
        setS("before.rawIds", ids.join(","));
        setS("before.rawTopIndex", idx.length ? idx[0] : "");
        setS("before.topazOut", "");
        setS("before.render", "");
        setS("before.footageId", "");
        keepSettings();
        try {
            renderComp(comp, "Before CC", "", null, function (res) {
                EF.release();
                if (!res.ok) { unsolo(); failRender("Before CC", res); return; }
                setS("before.start", res.start);
                setS("before.render", res.file.fsName);
                setS("before.project", videoTitle());
                setStatus("Before CC rendered: " + decodeURI(res.file.name) + ". Starting Topaz v3...", 0, "busy");
                try { startTopaz("before", res.file, "topaz_" + fileBase(res.file), res.frames); } finally { unsolo(); }
            }, true);   // true = don't import the raw render
        } catch (e) { unsolo(); throw e; }
        return true;
    }

    // Before the raw render: which comp, which precomp in it is the outro, and which layer in the outro is the raw clip.
    // Returns { comp, outro (layer or null), outroRawId (0 = render the outro as it is) } or null = Cancel.
    function askBefore(def) {
        var comps = allComps(), names = [], sel = 0, i;
        if (!comps.length) { alert("ExportFlow: this project has no comps."); return null; }
        for (i = 0; i < comps.length; i++) {
            names.push(comps[i].name + "   (" + comps[i].width + "x" + comps[i].height + ", " + (Math.round(comps[i].duration * 10) / 10) + "s)");
            if (def && comps[i].id === def.id) sel = i;
        }
        var w = new Window("dialog", "ExportFlow - Render Before CC");
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        function row(label) {
            var g = w.add("group"); g.orientation = "row"; g.spacing = 6;
            g.add("statictext", undefined, label).preferredSize = [130, 20];
            var d = g.add("dropdownlist"); d.preferredSize = [340, 22];
            return d;
        }
        var dComp = row("Raw clips comp:"), dOut = row("Outro precomp:"), dRaw = row("Raw clip in outro:"), outros, raws;
        function fromOutro() { raws = outroRawChoices(dOut.selection ? outros.layers[dOut.selection.index] : null); fillList(dRaw, raws); }
        function fromComp() { outros = outroChoices(comps[dComp.selection.index]); fillList(dOut, outros); fromOutro(); }
        fillList(dComp, { labels: names, sel: sel });
        fromComp();
        dComp.onChange = function () { if (dComp.selection) fromComp(); };
        dOut.onChange = function () { if (dOut.selection) fromOutro(); };
        var t = w.add("statictext", undefined, "The raw clip in the outro is soloed for this render, so its text and effects don't end up in the Topaz file. Solo goes off again afterwards.", { multiline: true });
        t.preferredSize = [476, 34];
        var cb = w.add("checkbox", undefined, "Motion blur on for all layers in the raw clips comp and its outro");
        cb.preferredSize = [476, 20];
        cb.helpTip = "Switches motion blur on for every layer in both comps before the render, so the moves of your clips are blurred in the Topaz file. It stays on in the project. The render takes longer with it.";
        cb.value = getS("motionBlur", "1") === "1";
        var g2 = w.add("group"); g2.alignment = ["right", "top"];
        g2.add("button", undefined, "Cancel", { name: "cancel" });
        g2.add("button", undefined, "Render", { name: "ok" });
        if (w.show() !== 1) return null;
        setS("motionBlur", cb.value ? "1" : "0");
        return { comp: comps[dComp.selection.index], outro: outros.layers[dOut.selection.index], outroRawId: raws.ids[dRaw.selection.index] };
    }
    function fillList(d, c) {
        d.removeAll();
        for (var i = 0; i < c.labels.length; i++) d.add("item", c.labels[i]);
        d.selection = c.sel;
        d.enabled = c.labels.length > 1;
    }
    // The precomps that can be the outro, for a dropdown; the last choice is "No outro" (null).
    function outroChoices(comp) {
        var c = { layers: [], labels: [], sel: -1 }, guess = findOutroLayer(comp);
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i);
            if (!(l.source instanceof CompItem) || !l.enabled) continue;
            c.layers.push(l); c.labels.push(i + ". " + l.name + "  (from " + l.inPoint.toFixed(2) + " s)");
            if (guess && l.index === guess.index) c.sel = c.layers.length - 1;
        }
        c.layers.push(null); c.labels.push("No outro");
        if (c.sel < 0) c.sel = c.layers.length - 1;
        return c;
    }
    // The layers of the outro precomp that can be its raw clip. Guess: the one picked last time, one that is soloed,
    // else the lowest video that is on (text, pictures, solids and a Topaz clip don't count). Last choice = no solo.
    function outroRawChoices(outro) {
        var c = { ids: [], labels: [], sel: -1 };
        if (!outro) return { ids: [0], labels: ["No outro"], sel: 0 };
        var oc = outro.source, last = getS("outroProject", "") === videoTitle() ? parseInt(getS("outroRawId", ""), 10) : 0, best = 0;
        for (var i = 1; i <= oc.numLayers; i++) {
            var l = oc.layer(i);
            if (!l.hasVideo || !l.source || l.adjustmentLayer) continue;
            c.ids.push(layerId(l)); c.labels.push(i + ". " + l.name + (l.enabled ? "" : "  (off)"));
            var topaz = /^topaz_/i.test(l.source.name), clip = l.source instanceof CompItem ? !/text|title|caption|emoji/i.test(l.name) : !l.source.mainSource.isStill;
            var score = 0;                             // no a ? b : c ? d : e here: ExtendScript reads that from the left
            if (clip && !topaz) { score = 2; if (l.solo) score = 3; if (!l.enabled) score = 1; }
            if (last && layerId(l) === last && l.enabled) score = 4;
            if (score && score >= best) { best = score; c.sel = c.ids.length - 1; }      // >= : the lowest one wins
        }
        c.ids.push(0); c.labels.push("None: render the outro as it is");
        if (c.sel < 0) c.sel = c.ids.length - 1;
        return c;
    }
    // Shows only the raw clip of the outro. Returns a function that puts every solo switch back as it was.
    function soloOutroRaw(oc, rawId) {
        var raw = layerByIdIn(oc, rawId), was = [], off, done = false;
        if (!raw) throw new Error("The raw clip was not found in '" + oc.name + "'. Nothing was rendered.");
        off = !raw.enabled;
        var back = function () {
            if (done) return;
            done = true;
            try {
                undo("Outro solo back", function () {
                    var r = layerByIdIn(oc, rawId), i, l;
                    if (r) setSolo(r, false);
                    for (i = 0; i < was.length; i++) { l = layerByIdIn(oc, was[i]); if (l) setSolo(l, true); }
                    if (r && off) setEnabled(r, false);
                });
            } catch (e) {}                                 // the comp was deleted meanwhile
        };
        try {
            undo("Solo '" + raw.name + "' in '" + oc.name + "'", function () {
                for (var i = 1; i <= oc.numLayers; i++) if (oc.layer(i).solo) was.push(layerId(oc.layer(i)));
                unsoloAll(oc);
                if (off) setEnabled(raw, true);
                setSolo(raw, true);
            });
            if (!raw.solo) throw new Error("After Effects did not solo '" + raw.name + "'. Nothing was rendered.");
        } catch (e) { back(); throw e; }
        setS("outroRawId", rawId); setS("outroProject", videoTitle());
        return back;
    }

    function doImportTopaz(a) {
        if (!needProject()) return;
        if (!a && jobRunning() && getS("activeStage", "") === "before") { alert("ExportFlow: Topaz v3 is still running. Import when it says done."); return; }
        var out = getS("before.topazOut", ""), f = out ? new File(out) : null, from = getS("before.topazProject", "") || getS("before.project", "");
        if (!a && f && f.exists && from !== videoTitle() &&
            !confirm("The last Topaz file was made for another project" + (from ? ", '" + from + "'" : "") + ":\n\n" + decodeURI(f.name) + "\n\nPut it in this project anyway?\nNo = pick another file.", true, "ExportFlow - Import Topaz")) f = null;
        if (!f || !f.exists) {
            if (a) throw new Error("The Topaz v3 file is missing: " + out);
            f = new Folder(cfg().topazDir).exists ? File(cfg().topazDir + "\\*.mov").openDlg("Pick the Topaz Before CC file", "Video:*.mov;*.mp4") : File.openDialog("Pick the Topaz Before CC file", "Video:*.mov;*.mp4");
            if (!f) return;
        }
        var def = compById(getS("before.compId", "")) || activeComp();
        var comp = a ? a.comp : pickComp("Import Topaz", "Comp to add '" + decodeURI(f.name) + "' to (it goes directly above the raw clips).", def);
        if (!comp) return;
        // Guess the topmost raw clip among the layers that were on during the Before CC render;
        // you confirm or change it in the next dialog.
        var target = a ? a.target : (comp.numLayers ? pickLayer("Import Topaz", "Put the Topaz file directly above this layer (your topmost raw clip):", comp,
                                     topRawLayer(comp, comp.id == getS("before.compId", "") ? getS("before.rawIds", "").split(",") : [])) : null);
        if (comp.numLayers && !target) return;
        var placed;
        undo("Import Topaz", function () {
            var foot = app.project.importFile(new ImportOptions(f));
            var lay = comp.layers.add(foot);
            var st = parseFloat(getS("before.start", "0"));
            lay.startTime = (comp.id == getS("before.compId", "") && !isNaN(st)) ? st : 0;
            if (target) lay.moveBefore(target);
            lay.label = 3;
            setS("before.footageId", foot.id);
            setS("before.compId", comp.id);
            placed = { lay: lay, target: target };
        });
        setStatus("Imported " + decodeURI(f.name) + " as layer " + placed.lay.index + (placed.target ? " (above '" + placed.target.name + "')" : "") + ".", 100, "ok");
    }

    // The topmost raw clip of a comp, skipping outro / text layers. ids = the layers to choose from
    // (none = every layer that shows a picture).
    function topRawLayer(comp, ids) {
        var guess = null, guessAny = null, skip = /outro|text|title|caption/i, cand = [];
        for (var i = 0; i < ids.length; i++) { var l0 = ids[i] ? layerByIdIn(comp, parseInt(ids[i], 10)) : null; if (l0) cand.push(l0); }
        if (!cand.length) for (var j = 1; j <= comp.numLayers; j++) if (videoOn(comp.layer(j))) cand.push(comp.layer(j));
        for (var k = 0; k < cand.length; k++) {
            if (!guessAny || cand[k].index < guessAny.index) guessAny = cand[k];
            if (!skip.test(cand[k].name) && (!guess || cand[k].index < guess.index)) guess = cand[k];
        }
        return guess || guessAny;
    }

    // ------------------------------------------------------------------ outro precomp
    // The outro = a precomp with "outro" in its name that starts after the comp's first frame
    // ("all clips outro" spanning the whole comp is not it; "outro text" is part of one).
    // The precomp you picked in Cut to Outro counts as the outro too, whatever its name.
    function findOutroLayer(comp) {
        var best = null, half = comp.frameDuration / 2, picked = getS("outroProject", "") === videoTitle() ? parseInt(getS("outroSrcId", ""), 10) : 0;   // ids repeat in other projects
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i);
            if (!(l.source instanceof CompItem) || !l.enabled) continue;
            if (picked && l.source.id === picked && l.inPoint > half && l.inPoint < comp.duration - half) return l;
        }
        for (i = 1; i <= comp.numLayers; i++) {
            l = comp.layer(i);
            if (!(l.source instanceof CompItem) || !l.enabled) continue;
            if (!/outro/i.test(l.name) && !/outro/i.test(l.source.name)) continue;
            if (/text|title|caption/i.test(l.name)) continue;
            if (l.inPoint <= half || l.inPoint >= comp.duration - half) continue;
            if (!best || l.inPoint < best.inPoint) best = l;
        }
        return best;
    }
    // Comp time where the outro starts, also when it sits inside a precomp of this comp; null = no outro.
    function outroStart(comp, depth) {
        var o = findOutroLayer(comp);
        if (o) return o.inPoint;
        if (depth <= 0) return null;
        var best = null;
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i);
            if (!(l.source instanceof CompItem) || !l.enabled || l.stretch !== 100 || l.timeRemapEnabled) continue;
            var t = outroStart(l.source, depth - 1);
            if (t === null) continue;
            t += l.startTime;
            if (t > l.inPoint && t < l.outPoint && t < comp.duration && (best === null || t < best)) best = t;
        }
        return best;
    }
    // Ends a flicker layer where the outro starts. Returns the time, or null when there is no outro.
    function stopAtOutro(comp, layer) {
        var t = outroStart(comp, 2);
        if (t !== null && t > layer.inPoint) { layer.outPoint = t; return t; }
        return null;
    }
    // Solo off for every layer of a comp (a soloed raw clip, left from the Before CC render, would
    // hide everything else, even after that clip is switched off). Returns how many were solo.
    function unsoloAll(comp) {
        var n = 0;
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i);
            if (l.solo) { setSolo(l, false); n++; }
        }
        return n;
    }
    function setSolo(l, on) {
        var locked = l.locked, off = !l.enabled;
        if (locked) l.locked = false;
        if (off) l.enabled = true;                     // AE refuses to change solo on a layer that is off
        l.solo = on;
        if (off) l.enabled = false;
        if (locked) l.locked = true;
    }
    function setEnabled(l, on) {
        var locked = l.locked;
        if (locked) l.locked = false;
        l.enabled = on;
        if (locked) l.locked = true;
    }
    function switchOff(l) {
        var locked = l.locked;
        if (locked) l.locked = false;
        l.enabled = false;
        if (l.hasAudio) l.audioEnabled = false;
        if (locked) l.locked = true;
    }

    // Everything below the Topaz clip off (video + audio), the clip cut where the outro starts, and the
    // cut-off part put in the outro precomp directly above its last layer (which is switched off),
    // with Motion Tile 250 x 250 + Mirror Edges. Solo is cleared in both comps.
    function doCutOutro(a) {
        if (!needProject()) return;
        var comp = a ? a.comp : pickComp("Cut to Outro", "Comp with the imported Topaz clip.", compById(getS("before.compId", "")) || activeComp());
        if (!comp) return;
        if (!comp.numLayers) { alert("ExportFlow: '" + comp.name + "' has no layers."); return; }
        var top = findTopazLayer(comp) || (a ? null : pickLayer("Cut to Outro", "Which layer is the imported Topaz clip? (Every layer below it is switched off.)", comp, null));
        if (a && !top) throw new Error("The imported Topaz clip was not found in '" + comp.name + "'.");
        if (!top) return;
        if (!top.source || top.source instanceof CompItem || !top.source.hasVideo) throw new Error("'" + top.name + "' is not a video clip.");
        var outro = a ? rememberOutro(a.outro) : pickOutro(comp, top), cut = null, oc = null, why = "";
        if (outro === false) return;                       // Cancel = nothing changed
        if (outro) {
            if (outro.stretch !== 100 || outro.timeRemapEnabled || top.stretch !== 100 || top.timeRemapEnabled)
                throw new Error("The outro precomp or the Topaz clip is time-stretched / time-remapped, so the cut can't be lined up. Nothing was changed.");
            cut = outro.inPoint; oc = outro.source;
            if (cut <= top.inPoint) throw new Error("The outro starts before the Topaz clip. Nothing was changed.");
        }
        var n = 0, piece = null, under = null, half = comp.frameDuration / 2;
        undo("Cut to Outro", function () {
            unsoloAll(comp);
            if (oc) unsoloAll(oc);
            for (var i = top.index + 1; i <= comp.numLayers; i++) {
                if (outro && i === outro.index) continue;
                switchOff(comp.layer(i)); n++;
            }
            if (!outro) return;
            var end = top.startTime + top.source.duration;      // where the Topaz file itself ends
            if (top.outPoint > cut) top.outPoint = cut;
            if (end <= cut + half) { why = "the Topaz clip ends before the outro, so nothing went into it"; return; }
            for (var k = 1; k <= oc.numLayers; k++) if (oc.layer(k).source && oc.layer(k).source.id === top.source.id) { why = "the clip was already in '" + oc.name + "'"; return; }
            under = oc.numLayers ? oc.layer(oc.numLayers) : null;
            piece = oc.layers.add(top.source);
            piece.startTime = top.startTime - outro.startTime;  // same frame in the outro as in the comp
            piece.inPoint = Math.max(0, cut - outro.startTime);
            piece.outPoint = Math.min(oc.duration, piece.startTime + top.source.duration);
            piece.label = 3;
            if (under) {
                if (under.hasAudio && !under.audioEnabled && piece.hasAudio) piece.audioEnabled = false;   // muted there = muted here
                piece.moveBefore(under); switchOff(under);
            }
            var fx = piece.property("ADBE Effect Parade").addProperty("ADBE Tile");   // Motion Tile
            fx.property("ADBE Tile-0004").setValue(250);        // Output Width
            fx.property("ADBE Tile-0005").setValue(250);        // Output Height
            fx.property("ADBE Tile-0006").setValue(1);          // Mirror Edges
        });
        var msg = n + " layer" + (n === 1 ? "" : "s") + " below '" + top.name + "' off.";
        if (!outro) { setStatus(msg + " No outro precomp in '" + comp.name + "', so nothing was cut.", 100, "warn"); return; }
        msg += " Cut at " + cut.toFixed(2) + " s";
        if (piece) setStatus(msg + "; the rest is in '" + oc.name + "'" + (under ? " above '" + under.name + "' (off)" : "") + " with Motion Tile.", 100, "ok");
        else setStatus(msg + "; " + why + ".", 100, "warn");
    }

    // Asks which precomp layer is the outro (names differ between projects). The guess is the one
    // picked last time, else a precomp with "outro" in its name. Returns the layer, null = no outro
    // (only switch the layers below off), false = Cancel.
    function pickOutro(comp, top) {
        var list = [], labels = [], guess = findOutroLayer(comp), sel = 0;
        for (var i = 1; i <= comp.numLayers; i++) {
            var l = comp.layer(i);
            if (!(l.source instanceof CompItem) || l.index === top.index) continue;
            list.push(l);
            labels.push(i + ". " + l.name + (l.name !== l.source.name ? "  [" + l.source.name + "]" : "") + "  (from " + l.inPoint.toFixed(2) + " s" + (l.enabled ? "" : ", off") + ")");
            if (guess && l.index === guess.index) sel = list.length - 1;
        }
        list.push(null); labels.push("No outro: only switch off the layers below");
        if (!guess) sel = list.length - 1;
        var w = new Window("dialog", "ExportFlow - Cut to Outro");
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        var t = w.add("statictext", undefined, "Which precomp is the outro? '" + top.name + "' is cut where it starts, and the rest goes into it.", { multiline: true });
        t.preferredSize = [420, 32];
        var dd = w.add("dropdownlist", undefined, labels); dd.preferredSize = [420, 24]; dd.selection = sel;
        var g = w.add("group"); g.alignment = ["right", "top"];
        g.add("button", undefined, "Cancel", { name: "cancel" });
        g.add("button", undefined, "OK", { name: "ok" });
        if (w.show() !== 1 || !dd.selection) return false;
        var o = list[dd.selection.index];
        return rememberOutro(o);
    }

    function rememberOutro(o) {
        if (o && !o.enabled) throw new Error("'" + o.name + "' is switched off. Switch it on or pick another precomp. Nothing was changed.");
        if (o) { setS("outroSrcId", o.source.id); setS("outroProject", videoTitle()); }
        return o;
    }

    function findTopazLayer(comp) {
        var fid = parseInt(getS("before.footageId", ""), 10), i, l;
        for (i = 1; i <= comp.numLayers; i++) { l = comp.layer(i); if (fid && l.source && l.source.id === fid && /topaz|prob3/i.test(l.source.name)) return l; }
        for (i = 1; i <= comp.numLayers; i++) { l = comp.layer(i); if (l.source && (/^topaz_/i.test(l.source.name) || /_prob3/i.test(l.source.name))) return l; }
        return null;
    }
    // New adjustment layer with a preset, always at the very top of the comp (so a layer added
    // later sits above the one added before it: CC, then Final Flicker on top of it).
    function addPresetLayer(comp, name, presetPath) {
        var preset = new File(presetPath);
        if (!preset.exists) throw new Error("Preset not found: " + presetPath);
        var adj = comp.layers.addSolid([1, 1, 1], name, comp.width, comp.height, comp.pixelAspect, comp.duration);
        adj.adjustmentLayer = true;
        adj.startTime = 0;
        adj.moveToBeginning();
        adj.label = 5;
        for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
        adj.selected = true;
        adj.applyPreset(preset);
        var fx = adj.property("ADBE Effect Parade");
        if (!fx || fx.numProperties === 0) throw new Error("The preset added no effects: " + presetPath);
        return adj;
    }

    function doAddCC(a) {
        if (!needProject()) return;
        var def = compById(getS("before.compId", "")) || activeComp();
        var comp = a ? a.comp : pickComp("Add CC", "Comp to add the CC adjustment layer (ghfxz v2) to. It goes at the top of the comp.", def);
        if (!comp) return;
        var adj;
        undo("Add CC", function () { adj = addPresetLayer(comp, "CC ghfxz v2", cfg().ccPreset); });
        setStatus("Added 'CC ghfxz v2' at the top of '" + comp.name + "'.", 100, "ok");
    }

    // Rand Freq (how fast S_Flicker flickers) saved in a .ffx preset, or null when it has none.
    function presetRandFreq(path) {
        var f = new File(path), s = "", at, d, b = [], i, exp, m = 0;
        if (!f.exists) return null;
        try { f.encoding = "BINARY"; if (!f.open("r")) return null; s = f.read(); f.close(); } catch (e) { return null; }
        at = s.indexOf("S_Flicker-0053"); d = -1;                             // named twice: its description, then its value
        while (at >= 0 && d < 0) {
            i = s.indexOf("S_Flicker-", at + 14);
            d = s.indexOf("cdat", at);
            if (d >= 0 && i >= 0 && d > i) d = -1;
            at = s.indexOf("S_Flicker-0053", at + 14);
        }
        if (d < 0) return null;
        for (i = 0; i < 8; i++) b.push(s.charCodeAt(d + 8 + i) & 255);       // "cdat", 4 bytes length, then a big-endian double
        exp = ((b[0] & 127) << 4) | (b[1] >> 4);
        if (exp === 0 || exp === 2047) return null;
        for (i = 7; i >= 2; i--) m = (m + b[i]) / 256;
        m = 1 + ((b[1] & 15) + m) / 16;
        m = m * Math.pow(2, exp - 1023);
        if (b[0] & 128) return null;
        return Math.round(m * 1000) / 1000;
    }
    // "Rand Freq" row for a dialog. Starts with the number used last time, else the preset's own.
    // Returns { row, read }: read() gives a number, null (empty = leave it as it is) or undefined (not a number, already said so).
    function addFreqRow(w, labelWidth) {
        var own = presetRandFreq(cfg().flickerPreset), g = w.add("group"); g.orientation = "row"; g.spacing = 6;
        g.add("statictext", undefined, "Rand Freq (S_Flicker):").preferredSize = [labelWidth, 20];
        var e = g.add("edittext", undefined, getS("flickerFreq", own === null ? "30" : String(own))); e.characters = 6;
        e.helpTip = "How fast S_Flicker flickers: higher = faster. Empty = keep your preset's own" + (own === null ? "." : " (" + own + ").");
        g.add("statictext", undefined, "higher = faster" + (own === null ? "" : ", your preset has " + own)).preferredSize = [220, 20];
        return { row: g, read: function () {
            var t = e.text.replace(/^\s+|\s+$/g, "").replace(",", ".");
            if (t !== "" && !/^(\d+\.?\d*|\.\d+)$/.test(t)) { alert("ExportFlow: Rand Freq must be a number, for example 10. Leave it empty to keep the preset's own."); return undefined; }
            setS("flickerFreq", t);
            return t === "" ? null : parseFloat(t);
        } };
    }

    // Sets S_Flicker's Rand Freq in every S_Flicker on the layer. Returns a note for the status line.
    function setRandFreq(layer, value) {
        var fxs = layer.property("ADBE Effect Parade"), note = "", p, v;
        for (var i = 1; i <= fxs.numProperties; i++) {
            try { p = fxs.property(i).property("S_Flicker-0053"); } catch (e) { p = null; }
            if (!p) continue;
            if (p.expressionEnabled) p.expressionEnabled = false;
            while (p.numKeys) p.removeKey(1);
            v = value;
            if (p.hasMin && v < p.minValue) v = p.minValue;
            if (p.hasMax && v > p.maxValue) v = p.maxValue;
            p.setValue(v);
            note = "Rand Freq " + v;
        }
        return note || "this preset has no Rand Freq";
    }

    function doAddFlicker(a) {
        if (!needProject()) return;
        var def = activeComp() || compById(getS("after.compId", "")) || compById(getS("before.compId", ""));
        var freq = a ? a.randFreq : null, note = "", end = null;
        var comp = a ? a.comp : pickComp("Add Final Flicker", "Comp to add the 'final flicker main' adjustment layer to (at the top).", def, function (w) {
            var fr = addFreqRow(w, 140);
            return function () { freq = fr.read(); return freq !== undefined; };
        });
        if (!comp) return;
        undo("Add Final Flicker", function () {
            var lay = addPresetLayer(comp, "Final Flicker", cfg().flickerPreset);
            if (typeof freq === "number") note = setRandFreq(lay, freq);
            end = stopAtOutro(comp, lay);
        });
        setStatus("Added 'Final Flicker' at the top of '" + comp.name + "'" + (end !== null ? ", up to the outro (" + end.toFixed(2) + " s)" : "") + (note ? ", " + note : "") + ".", 100, "ok");
    }

    function magicSharpFixWanted(risky) {
        if (!risky.length) return false;
        var lines = [], ramps = 0;
        for (var i = 0; i < risky.length; i++) {
            lines.push("'" + risky[i].layer.name + "' in '" + risky[i].comp.name + "'" + (risky[i].frozen ? " (frozen)" : " (time-remapped, NOT frozen)"));
            if (!risky[i].frozen) ramps++;
        }
        return confirm("These layers read a comp with BCC Magic Sharp through time remap / freeze. That makes Magic Sharp fail the render:\n\n" + lines.join("\n") +
                       "\n\nYes = replace each frozen layer's source with a still of that frame (rendered After CC as TIFF), then render." +
                       (ramps ? "\nTime-remapped layers that are not frozen cannot be fixed this way." : "") +
                       "\nNo = render without changing them.", false, "ExportFlow - Magic Sharp check");
    }

    function doRenderAfter(a) {
        if (!needProject()) return;
        if (!a && EF.renderFailed && !confirm("A render failed earlier in this session. AE usually keeps failing until the project is closed and reopened.\n\nRender anyway?")) return;
        if (jobRunning()) { jobAlert(); return; }
        var bad = colorSetupProblems();
        if (bad.length) { alert("ExportFlow: project color settings differ from your setup, so nothing was rendered:\n\n- " + bad.join("\n- ") + "\n\nFix them in File > Project Settings > Color, then try again."); return; }
        var def = compById(getS("after.compId", "")) || activeComp();
        var comp = a ? a.comp : pickComp("Render After CC", "Pick the main comp to export (32 bpc, sRGB IEC61966-2.1).", def);
        if (!comp) return;
        setS("after.compId", comp.id);
        var fix = a ? a.fix : magicSharpFixWanted(riskyLayers(comp));
        // Ask the Topaz .mp4 name now (not after the render), keep it until Topaz starts.
        var name = a ? a.name : askTopazName(videoTitle(), null, comp);
        if (!name) return;                         // Cancel = nothing rendered
        setS("after.pendingName", name);
        incrementAndSave();
        keepSettings();
        if (getS("motionBlur", "1") === "1") turnOnMotionBlur(motionBlurComps(comp));
        renderComp(comp, "After CC", cfg().afterSpace, fix ? function (cb) {
            replaceFrozenWithStills(riskyLayers(comp), cb);
        } : null, function (res) {
            EF.release();
            if (!res.ok) { setS("after.pendingName", ""); failRender("After CC", res); return; }
            setS("after.render", res.file.fsName);
            var n = getS("after.pendingName", "") || name;
            setS("after.pendingName", "");
            setStatus("After CC rendered: " + decodeURI(res.file.name) + ". Starting Topaz v4 -> " + n + ".mp4...", 0, "busy");
            startTopaz("after", res.file, n, res.frames);
            event("after-rendered");
        }, getS("after.pendingRecycle", "") === "1");   // going to be deleted: do not import it into the project
        return true;
    }

    // Asks for the Topaz After CC file name (without .mp4), filled in with the video title.
    // src = the render to run on, or null when asked before the render (Render After CC).
    // Returns the cleaned name, or null if cancelled.
    // Audio fix answer for a dialog, asked up front so the whole After CC chain runs without you.
    // Returns a function giving "fix", "skip" or "ask". Only shown while the Audio level check is on.
    function addAudioRow(w) {
        if (!audioCheckOn()) {
            w.add("statictext", undefined, "Audio level check is off (checkbox in the panel): no audio fix.");
            return function () { return "skip"; };
        }
        var g = w.add("group"); g.orientation = "row"; g.spacing = 6;
        g.add("statictext", undefined, "If the audio peaks above " + EF.AUDIO_MAX_TP + " dBTP:");
        var keys = ["fix", "skip", "ask"];
        var dd = g.add("dropdownlist", undefined, ["Fix audio", "Don't fix", "Ask me after Topaz"]); dd.preferredSize = [170, 22];
        var last = getS("audioLast", "fix"), sel = 0;
        for (var i = 0; i < keys.length; i++) if (keys[i] === last) sel = i;
        dd.selection = sel;
        var n = w.add("statictext", undefined, "Fix audio = the fixed file keeps your name, the original becomes \"<name> - unfixed audio\". Checked only if needed.", { multiline: true });
        n.preferredSize = [420, 30];
        return function () { var k = keys[dd.selection.index]; setS("audioLast", k); return k; };
    }

    // The Before CC AE render of this project, when its Topaz file exists and the project doesn't use it. Else null.
    function rawBeforeRender() {
        var r = getS("before.render", ""), t = getS("before.topazOut", "");
        if (!r || !t || getS("before.project", "") !== videoTitle()) return null;
        var f = new File(r), tf = new File(t);
        if (!f.exists || !tf.exists || !(tf.length > 0) || f.fsName === tf.fsName) return null;
        for (var i = 1; i <= app.project.numItems; i++) {
            var it = app.project.item(i);
            try { if (it instanceof FootageItem && it.file && it.file.fsName === f.fsName) return null; } catch (e) {}
        }
        return f;
    }
    // "Delete the AE renders" row (Render After CC only); returns a function that stores the answer.
    function addDeleteRow(w, both) {
        var raw = both ? null : rawBeforeRender();       // both: the Before CC render is still to be made (Do everything)
        var cb = w.add("checkbox", undefined, "Delete the AE render" + (raw || both ? "s" : "") + " when Topaz is done, and the unfixed audio copy (Recycle Bin)");
        cb.value = getS("deleteLast", "0") === "1";
        var n = w.add("statictext", undefined, (raw ? "Deletes " + decodeURI(raw.name) + " (Before CC, " + (raw.length / 1073741824).toFixed(1) + " GB) and the After CC render made now."
                                                    : (both ? "Deletes both AE renders made in this run (Before CC and After CC)." : "Deletes the After CC render made now.")) +
                      " If the audio gets fixed, the \"unfixed audio\" original is deleted too. The final file is kept. If Topaz or the audio fix fails, its source stays.", { multiline: true });
        n.preferredSize = [420, 46];
        return function () {
            setS("deleteLast", cb.value ? "1" : "0");
            setS("after.pendingRecycle", cb.value ? "1" : "");
            setS("after.recycleBefore", cb.value && raw ? raw.fsName : "");
        };
    }

    // Motion blur row (Render After CC and Do everything): on unless you untick it, remembered.
    function addBlurRow(w, main) {
        var comps = motionBlurComps(main);
        if (!comps.length) return function () {};
        var cb = w.add("checkbox", undefined, "Motion blur on for all layers in: " + compNames(comps));
        cb.preferredSize = [420, 20];
        cb.helpTip = "Switches motion blur on for every layer in these comps before the render: " + compNames(comps) + ". It stays on in the project. The render takes longer with it.";
        cb.value = getS("motionBlur", "1") === "1";
        return function () { setS("motionBlur", cb.value ? "1" : "0"); };
    }

    // src = the render to run on (Topaz only), or null with main = the comp that is about to be rendered.
    function askTopazName(def, src, main, both) {
        setS("after.pendingRecycle", ""); setS("after.recycleBefore", ""); setS("after.pendingChannel", "");
        var chans = channelList(), chDd = null;
        // Folder for the picked answer; null = nothing picked yet.
        var outFolder = function () {
            if (!chDd) return new Folder(cfg().topazDir);
            if (!chDd.selection) return null;
            return chDd.selection.index < chans.length ? channelFolder(chans[chDd.selection.index]) : new Folder(cfg().topazDir);
        };
        var w = new Window("dialog", "ExportFlow - Topaz After CC file name");
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 8; w.margins = 14;
        var what = src ? "Topaz v4 (2x, 2160x2880) will run on " + decodeURI(src.name) + "."
                       : "After the AE render, Topaz v4 (2x, 2160x2880) starts by itself with this name.";
        var t = w.add("statictext", undefined, what + "\nName of the .mp4" + (chans.length ? "" : " in " + cfg().topazDir) + ":", { multiline: true });
        t.preferredSize = [420, 34];
        var g = w.add("group"); g.orientation = "row"; g.spacing = 4;
        var e = g.add("edittext", undefined, def); e.preferredSize = [372, 24];
        g.add("statictext", undefined, ".mp4");
        if (chans.length) {
            // Never pre-picked: a finished video must not land in the wrong channel because nobody looked.
            var cg = w.add("group"); cg.orientation = "row"; cg.spacing = 6;
            cg.add("statictext", undefined, "Which channel is it for?");
            chDd = cg.add("dropdownlist", undefined, chans.concat(["None (Topaz folder)"])); chDd.preferredSize = [190, 22];
        }
        var note = w.add("statictext", undefined, " ", { multiline: true }); note.preferredSize = [420, chans.length ? 48 : 18];
        var check = function () {
            var n = safeName(e.text.replace(/\.mp4$/i, "")), d = outFolder();
            note.text = !d ? "Pick a channel. The finished video goes to its folder." :
                        (chDd ? "Goes to " + d.fsName + ". " : "") +
                        (new File(d.fsName + "\\" + n + ".mp4").exists ? "A file with this name exists there; it will be saved as " + n + "_2.mp4 (never overwritten)." : " ");
        };
        if (chDd) chDd.onChange = check;
        e.onChanging = check;
        check();
        var pickAudio = addAudioRow(w);
        var pickCh = driveOn() ? addChannelRow(w, true) : null;
        var pickBlur = src || !main ? null : addBlurRow(w, main);
        var pickDel = src ? null : addDeleteRow(w, both);
        var bg = w.add("group"); bg.alignment = ["right", "top"];
        bg.add("button", undefined, "Cancel", { name: "cancel" });
        var go = bg.add("button", undefined, src ? "Start Topaz" : "Render", { name: "ok" });
        go.onClick = function () {
            var d = outFolder();
            if (!d) { alert("Pick which channel this video is for."); return; }
            if (chDd && !d.exists && !d.create()) { alert("This folder can't be created:\n" + d.fsName + "\n\nCheck the export folder in Settings."); return; }
            w.close(1);
        };
        e.active = true;
        if (w.show() !== 1) return null;
        if (chDd && chDd.selection.index < chans.length) setS("after.pendingChannel", chans[chDd.selection.index]);
        var up = pickCh ? pickCh() : "";
        if (up && !new Folder(channelDir(up)).exists) {
            if (!confirm("The " + channelLabel(up) + " Drive folder is not set or not found" + (channelDir(up) ? " (" + channelDir(up) + ")" : "") +
                         ".\nSet it in Settings (the folder in G:\\My Drive). Is Google Drive for Desktop running?\n\nGo on without putting this video in Drive?")) return null;
            up = "";
        }
        setS("after.pendingUpload", up);
        setS("after.pendingAudio", pickAudio());
        if (pickDel) pickDel();
        if (pickBlur) pickBlur();
        var name = safeName(e.text.replace(/\.mp4$/i, ""));
        return name || null;
    }

    function doTopazOnly(stage) {
        if (jobRunning()) { jobAlert(); return; }
        var d = new Folder(cfg().exportDir);
        var f = (d.exists ? File(d.fsName + "\\*.mov") : File("~")).openDlg(stage === "before" ? "Pick the raw (Before CC) render" : "Pick the final (After CC) render", "Video:*.mov;*.mp4");
        if (!f) return;
        var base = stage === "before" ? "topaz_" + fileBase(f) : askTopazName(app.project && app.project.file ? videoTitle() : fileBase(f), f);
        if (!base) return;
        if (stage === "before") { setS("before.topazOut", ""); if (getS("before.render", "") !== f.fsName) setS("before.render", ""); }
        setStatus("Starting " + (stage === "before" ? "Topaz v3" : "Topaz v4") + " on " + decodeURI(f.name) + "...", 0, "busy");
        startTopaz(stage, f, base, 0);
    }

    function doPause() {
        var p = getS("activePause", ""), stage = getS("activeStage", "");
        if (!p || !topazRunning() || (stage !== "before" && stage !== "after")) return;
        var f = new File(p), lab = stage === "after" ? "Topaz v4" : "Topaz v3";
        if (f.exists) { f.remove(); setStatus("Resuming " + lab + "...", EF.ui ? EF.ui.bar.value : 0, "busy"); }
        else { writeKV(f, { pause: 1 }); setStatus("Pausing " + lab + "...", EF.ui ? EF.ui.bar.value : 0, "warn"); }
    }

    function doCancel() {
        var c = getS("activeCancel", "");
        if (!c || !topazRunning()) return;
        var up = getS("activeStage", "") === "upload";
        if (!confirm(up ? "Stop the Drive upload? Nothing is left in Drive; your file stays as it is." : "Stop the running Topaz job? Its unfinished file is removed.")) return;
        writeKV(new File(c), { cancel: 1 });
        setStatus(up ? "Cancelling the upload..." : "Cancelling Topaz...", 0, "warn");
    }

    // ------------------------------------------------------------------ settings dialog
    function doSettings() {
        var d = defaults(), c = cfg();
        var rows = [
            { k: "exportDir", label: "Export folder (AE renders)", kind: "folder" },
            { k: "topazDir", label: "Topaz output folder", kind: "folder" },
            { k: "topazApp", label: "Topaz Video install folder", kind: "folder" },
            { k: "topazModels", label: "Topaz models folder", kind: "folder" },
            { k: "ccPreset", label: "CC preset (.ffx)", kind: "file" },
            { k: "flickerPreset", label: "Final Flicker preset (.ffx)", kind: "file" },
            { k: "rs", label: "Render settings template", kind: "text" },
            { k: "om", label: "Output module template", kind: "text" },
            { k: "channels", label: "Channels (comma separated)", kind: "text" }
        ];
        if (driveOn()) {
            rows.push({ k: "driveParaboxx", label: "Drive folder: Paraboxx", kind: "folder" });
            rows.push({ k: "driveWMoments", label: "Drive folder: W Moments", kind: "folder" });
        }
        var w = new Window("dialog", "ExportFlow - Settings");
        w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 6; w.margins = 14;
        var fields = {};
        for (var i = 0; i < rows.length; i++) {
            (function (r) {
                var g = w.add("group"); g.orientation = "row"; g.spacing = 6;
                var l = g.add("statictext", undefined, r.label); l.preferredSize = [170, 20];
                var e = g.add("edittext", undefined, c[r.k]); e.preferredSize = [330, 22];
                fields[r.k] = e;
                if (r.kind !== "text") {
                    var b = g.add("button", undefined, "..."); b.preferredSize = [30, 22];
                    b.onClick = function () {
                        var start = r.kind === "folder" ? new Folder(e.text) : new File(e.text);
                        var got = r.kind === "folder"
                            ? (start.exists ? start : (r.k.indexOf("drive") === 0 && new Folder("G:\\My Drive").exists ? new Folder("G:\\My Drive") : Folder.myDocuments)).selectDlg(r.label)
                            : (start.exists ? start : new File(Folder.myDocuments.fsName + "\\x.ffx")).openDlg(r.label, "Presets:*.ffx");
                        if (got) e.text = got.fsName;
                    };
                } else { g.add("statictext", undefined, "").preferredSize = [30, 22]; }
            })(rows[i]);
        }
        var snd = w.add("checkbox", undefined, "Play a sound when Topaz is done (a different one if it fails)");
        snd.value = soundOn();
        var caps = w.add("checkbox", undefined, "Turn on Caps Lock while After Effects renders (no preview, faster), then off again");
        caps.value = getS("capsLock", "1") === "1";
        var note = w.add("statictext", undefined, "The two templates are the names in Edit > Templates > Render Settings / Output Module.\n" +
                         "Channels (optional): one folder each inside the export folder. Render After CC then asks which one gets the finished video.", { multiline: true });
        note.preferredSize = [540, 50];
        var bg = w.add("group"); bg.alignment = ["fill", "top"];
        var reset = bg.add("button", undefined, "Defaults");
        var sp = bg.add("group"); sp.alignment = ["fill", "center"];
        bg.add("button", undefined, "Cancel", { name: "cancel" });
        bg.add("button", undefined, "Save", { name: "ok" });
        reset.onClick = function () { for (var k in fields) if (fields.hasOwnProperty(k)) fields[k].text = d[k]; };
        if (w.show() !== 1) return;

        var missing = [];
        for (var j = 0; j < rows.length; j++) {
            var r = rows[j], v = trim(fields[r.k].text);
            if (!v) { fields[r.k].text = v = d[r.k]; }
            if (r.k === "topazApp" && !new File(v + "\\ffmpeg.exe").exists) missing.push(r.label + ": no ffmpeg.exe in " + v);
            else if (r.k === "topazModels" && !new Folder(v).exists) missing.push(r.label + ": " + v);
            else if (r.kind === "file" && !new File(v).exists) missing.push(r.label + ": " + v);
            else if (r.kind === "folder" && r.k.indexOf("Dir") > 0 && !new Folder(v).exists && !new Folder(v).create()) missing.push(r.label + " cannot be created: " + v);
            else if (r.k.indexOf("drive") === 0 && (!v || !new Folder(v).exists)) missing.push(r.label + (v ? ": " + v : " is not set") + "  (the folder in G:\\My Drive that Google Drive for Desktop syncs)");
        }
        if (missing.length && !confirm("These were not found:\n\n- " + missing.join("\n- ") + "\n\nSave anyway?")) return;
        setS("sound", snd.value ? "1" : "0");
        setS("capsLock", caps.value ? "1" : "0");
        for (var m = 0; m < rows.length; m++) {
            var val = trim(fields[rows[m].k].text);
            setS(rows[m].k, val === d[rows[m].k] ? "" : val);   // empty = follow the default
        }
        setStatus("Settings saved.", 0, "ok");
    }

    // ------------------------------------------------------------------ build UI
    function build(thisObj) {
        var pal = (thisObj instanceof Panel) ? thisObj : new Window("palette", "ExportFlow", undefined, { resizeable: true });
        pal.orientation = "column"; pal.alignChildren = ["fill", "top"]; pal.spacing = 3; pal.margins = 8;

        var W = 230;
        function head(t) { var s = pal.add("statictext", undefined, t); s.graphics.font = ScriptUI.newFont(s.graphics.font.name, "BOLD", s.graphics.font.size); return s; }
        function btn(t, tip) { var b = pal.add("button", undefined, t); b.helpTip = tip; b.preferredSize = [W, 24]; return b; }
        function info(t) {
            var s = pal.add("statictext", undefined, t, { multiline: true });
            s.preferredSize = [W, 28];
            try { s.graphics.font = ScriptUI.newFont(s.graphics.font.name, "REGULAR", Math.max(9, s.graphics.font.size - 1)); s.graphics.foregroundColor = s.graphics.newPen(s.graphics.PenType.SOLID_COLOR, [0.6, 0.6, 0.6], 1); } catch (e) {}
            return s;
        }
        function sep() { var p = pal.add("panel"); p.preferredSize = [W, 1]; p.margins = 0; }
        if (typeof EF.autoUI === "function") EF.autoUI({ head: head, btn: btn, info: info, sep: sep });

        var hg = pal.add("group"); hg.orientation = "row"; hg.alignment = ["fill", "top"]; hg.margins = 0;
        var h1 = hg.add("statictext", undefined, "BEFORE CC"); h1.alignment = ["left", "center"];
        try { h1.graphics.font = ScriptUI.newFont(h1.graphics.font.name, "BOLD", h1.graphics.font.size); } catch (e) {}
        var hr = hg.add("group"); hr.alignment = ["right", "center"]; hr.margins = 0; hr.spacing = 4;
        var bupd = hr.add("button", undefined, "Update"); bupd.preferredSize = [74, 20];
        bupd.helpTip = "ExportFlow " + EF.VERSION + (driveOn() ? " (Drive edition)" : "") + ". Looks on GitHub for a newer version and installs it after you say yes. The panel also looks once a day when it opens; the button then shows the new version.";
        var bset = hr.add("button", undefined, "Settings"); bset.preferredSize = [70, 20];
        bset.helpTip = "Folders, Topaz install folder, presets and template names.";
        var b1 = btn("1. Render Before CC", "Increment and Save, pick the raw clips comp, its outro precomp and the raw clip in the outro (soloed for this render, so the outro text and effects stay out) and whether to turn on motion blur for all layers in both, render it at 32 bpc / working space None with your render + output templates to the export folder, go back to 8 bpc / None. Then Topaz Proteus v3 runs in the background (no window) and makes topaz_<name>.mov in the Topaz folder. The raw render is not imported into the project.");
        info("Pick raw comp + raw outro clip > 32 bpc\n> Topaz Proteus v3 runs in background");
        var b2 = btn("2. Import Topaz", "Add the Topaz v3 file to the raw comp, directly above the layer you pick (it guesses your topmost raw clip). Changes nothing else. Undo with one Ctrl+Z.");
        info("Adds topaz_<name>.mov directly above\nthe raw clips. Changes nothing else.");
        var bCut = btn("3. Cut to Outro", "After Import Topaz: switches off video and audio of every layer below the Topaz clip, cuts the clip where the outro precomp starts, and puts the cut-off part inside the outro precomp, directly above its last layer (that layer is switched off), with Motion Tile 250 x 250 + Mirror Edges. The outro precomp is the one with 'outro' in its name. Undo with one Ctrl+Z.");
        info("Layers below off, cut at the outro,\nrest goes into the outro precomp");
        var b3 = btn("4. Add CC", "Add an adjustment layer 'CC ghfxz v2' with your GHXZ CC_v2 preset at the top of the comp.");
        info("Adjustment layer with \"ghfxz v2\"\nat the top of the comp");
        var b4 = btn("5. Add Final Flicker", "Asks for the comp and S_Flicker's Rand Freq (how fast it flickers), then adds 'Final Flicker' with your 'final flicker main' preset at the top of that comp. It ends where the outro precomp starts.");
        info("Asks comp + Rand Freq, adds your\npreset. Stops at the outro");
        sep();
        head("AFTER CC");
        var b5 = btn("6. Render After CC", "Checks color settings and Magic Sharp freeze layers, Increment and Save, pick the main comp, render at 32 bpc / sRGB IEC61966-2.1 with the same templates, go back to 8 bpc / None. Then Topaz Proteus v4 2x (2160x2880) runs in the background. When you click it asks everything up front: the .mp4 file name (filled in with the video title), which channel's folder it goes to (if you set channels in Settings), what to do if the audio peaks too high (Fix audio / Don't fix / Ask me after Topaz)" + (driveOn() ? ", the Drive folder" : "") + ", whether to turn on motion blur for all layers in the clips, outro and text comps, and whether to delete the AE renders once Topaz is done, so you can walk away while it renders, runs Topaz" + (driveOn() ? ", fixes the audio and uploads." : " and fixes the audio.") );
        info("Final: 32 bpc / sRGB IEC61966-2.1 (checked)\n> Topaz v4 2x .mp4. Asks all first (go AFK)");
        var acb = pal.add("checkbox", undefined, "Audio level check (fix only if needed)");
        acb.value = audioCheckOn();
        acb.helpTip = "On: the After CC render's audio is measured before Topaz v4 starts (true peak + loudness, about a second). " +
                      "If the peaks are above " + EF.AUDIO_MAX_TP + " dBTP, it does what you picked with the file name (Fix audio / Don't fix / Ask me after Topaz = a pop-up) for a fixed copy " +
                      "(video copied as it is, audio limited to " + EF.AUDIO_MAX_TP + " dBTP, AAC 320k). If the audio is fine, nothing happens. " +
                      "Also applies to Topaz only > v4 After.";
        acb.onClick = function () { setS("audioCheck", acb.value ? "1" : "0"); setStatus("Audio level check " + (acb.value ? "on." : "off."), 0, "ok"); };
        sep();
        var b6 = null;
        if (driveOn()) {
            head("GOOGLE DRIVE");
            b6 = btn("7. Copy to Drive...", "Copy a video you pick into the Paraboxx or W Moments folder of Google Drive for Desktop, which uploads it. Not needed after Render After CC / Topaz only v4: the final .mp4 goes there by itself (after the audio fix, if one runs). Never overwrites (_2). Set the two folders once in Settings.");
            info("Final .mp4 goes to the Drive folder by\nitself after Topaz v4 (Drive app uploads)");
            sep();
        }

        var g = pal.add("group"); g.orientation = "row"; g.spacing = 4; g.alignChildren = ["left", "center"];
        g.add("statictext", undefined, "Topaz only:");
        var dd = g.add("dropdownlist", undefined, ["v3 Before", "v4 After"]); dd.selection = 0; dd.preferredSize = [80, 22];
        var run = g.add("button", undefined, "Run"); run.preferredSize = [56, 22];
        run.helpTip = "Run just the Topaz step on a file you already rendered. Nothing is rendered in AE.";

        var status = pal.add("statictext", undefined, "Ready" + (driveOn() ? "  (Drive edition)" : ""), { multiline: true }); status.preferredSize = [W, 30];
        var note = pal.add("statictext", undefined, "", { multiline: true }); note.preferredSize = [W, 30];
        var g2 = pal.add("group"); g2.orientation = "row"; g2.spacing = 4;
        var bar = g2.add("progressbar", undefined, 0, 100); bar.preferredSize = [W - 128, 10];
        var pause = g2.add("button", undefined, "Pause"); pause.preferredSize = [60, 22]; pause.enabled = false;
        pause.helpTip = "Pause the running Topaz engine (frees the GPU, nothing is lost), press Resume to go on from the same frame.";
        var cancel = g2.add("button", undefined, "Cancel"); cancel.preferredSize = [58, 22]; cancel.enabled = false;
        cancel.helpTip = "Stop the running Topaz job (or upload).";

        b1.onClick = action("Render Before CC", doRenderBefore);
        b2.onClick = action("Import Topaz", doImportTopaz);
        bCut.onClick = action("Cut to Outro", doCutOutro);
        b3.onClick = action("Add CC", doAddCC);
        b4.onClick = action("Add Final Flicker", doAddFlicker);
        b5.onClick = action("Render After CC", doRenderAfter);
        run.onClick = action("Topaz only", function () { doTopazOnly(dd.selection.index === 0 ? "before" : "after"); });
        cancel.onClick = action("Cancel", doCancel);
        if (b6) b6.onClick = action("Copy to Drive", doUploadManual);
        pause.onClick = action("Pause", doPause);
        bset.onClick = action("Settings", doSettings);
        bupd.onClick = action("Update", doUpdate);

        var ver = pal.add("statictext", undefined, "v" + EF.VERSION + (driveOn() ? " Drive" : "")); ver.alignment = ["left", "bottom"];
        try { ver.graphics.font = ScriptUI.newFont(ver.graphics.font.name, "REGULAR", Math.max(9, ver.graphics.font.size - 1)); ver.graphics.foregroundColor = ver.graphics.newPen(ver.graphics.PenType.SOLID_COLOR, [0.5, 0.5, 0.5], 1); } catch (e) {}
        ver.helpTip = "ExportFlow version. Update (top right) installs a newer one.";

        EF.ui = { pal: pal, status: status, note: note, bar: bar, cancel: cancel, pause: pause, update: bupd };
        pal.onResizing = pal.onResize = function () { this.layout.resize(); };
        pal.layout.layout(true);
        if (pal instanceof Window) { pal.center(); pal.show(); }

        // Resume showing progress if a Topaz job is still running (panel reopened).
        // Or it ended while After Effects was closed: the first poll picks up its result.
        jobRunning();                                     // finds a job the settings don't know about
        if (!$.global.ExportFlowStarted) {
            $.global.ExportFlowStarted = true;
            if (topazRunning() || (EF.interrupted && EF.interrupted())) app.scheduleTask("$.global.ExportFlow.showJob()", 2500, false);
        }
        if (getS("activeStatus", "")) EF.startPolling();
        else if (EF.interrupted && EF.interrupted()) setStatus("Do everything was interrupted in '" + EF.interrupted().title + "'. Open that project and press Do everything to go on.", 0, "warn");
        showUpdate();
        try { checkNews(); } catch (e1) {}               // before the daily check: that one leaves a setting checkNews looks at
        try { dailyUpdateCheck(); } catch (e) {}         // offline or blocked: no message
        return pal;
    }

    // For do-everything.jsx and the tests.
    EF._t = { incrementAndSave: incrementAndSave, videoTitle: videoTitle, riskyLayers: riskyLayers, colorSetupProblems: colorSetupProblems,
              renderComp: renderComp, startTopaz: startTopaz, addPresetLayer: addPresetLayer, getS: getS, setS: setS, keepSettings: keepSettings,
              doRenderBefore: doRenderBefore, doImportTopaz: doImportTopaz, doAddCC: doAddCC, doAddFlicker: doAddFlicker, doRenderAfter: doRenderAfter,
              doCutOutro: doCutOutro, stopAtOutro: stopAtOutro, askTopazName: askTopazName, channelList: channelList, rawBeforeRender: rawBeforeRender, cfg: cfg,
              motionBlurComps: motionBlurComps, turnOnMotionBlur: turnOnMotionBlur, compNames: compNames, topRawLayer: topRawLayer, findOutroLayer: findOutroLayer,
              outroChoices: outroChoices, outroRawChoices: outroRawChoices, fillList: fillList, soloOutroRaw: soloOutroRaw,
              magicSharpFixWanted: magicSharpFixWanted, addFreqRow: addFreqRow, presetRandFreq: presetRandFreq, needProject: needProject, topazRunning: topazRunning, jobRunning: jobRunning, jobAlert: jobAlert, allComps: allComps,
              compById: compById, layerByIdIn: layerByIdIn, layerId: layerId, activeComp: activeComp, action: action, setStatus: setStatus, helperDir: helperDir };

    // The "Do everything (1 to 6)" button: ExportFlow_helper\\do-everything.jsx.
    (function () {
        var f = new File(helperDir().fsName + "\\do-everything.jsx");
        EF.autoUI = EF.onEvent = null;
        if (f.exists) try { $.evalFile(f); } catch (e) { alert("ExportFlow: the Do everything button could not be loaded.\n" + e.toString()); }
    })();

    if (!$.global.ExportFlow_noUI) build(thisObj);
})(this);
