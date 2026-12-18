import QtQuick
import Quickshell
import Quickshell.Wayland
import Quickshell.Io
import Quickshell.Hyprland
import "Engine.js" as Engine
import "WindowSnow.js" as WindowSnow
import "SnowArt.js" as SnowArt

PanelWindow {
    id: win
    required property ShellScreen modelData
    required property string stateDirectory
    required property var settings
    property var garlandPalette: []
    required property int windowRounding
    property var sim: Engine.create(1,1,17)
    property int particleCount: 0
    readonly property string snowflakeStyle: settings.snowflakeStyle === "mixed" ? "mixed" : "classic"
    readonly property int crystalCount: Engine.crystalCount(particleCount, settings)
    readonly property int plainFlakeCount: particleCount - crystalCount
    property var heldBall: null
    property var heldSnowman: null
    property var snowmanGrab: null
    property var snowStart: null
    property var lastPointer: null
    property var snowmanClick: null
    property double lastDragSample: 0
    property bool movedSnowman: false
    property bool ballsAwake: false
    property int ballCount: 0
    property int fragmentCount: 0
    property int snowmanCount: 0
    property double previousTime: 0
    property int lastBottomRevision: -1
    property var windowCaps: []
    property int windowChunkCount: 0
    property double lastWindowSample: 0
    readonly property bool hasVisibleWindowCaps: visible && windowCaps.length > 0
    property bool hasFullscreen: false
    readonly property bool pauseOnFullscreen: !!settings.pauseOnFullscreen
    readonly property bool fullscreen: hasFullscreen && pauseOnFullscreen
    property bool displayAsleep: false
    property bool plowActive: false
    property var metrics: ({physicsFrames:0,renderFrames:0,bottomPaints:0,physicsMs:0,renderMs:0,paintMs:0,
                            physicsIntervalMs:0,renderIntervalMs:0,maxRenderIntervalMs:0,lagMs:0})
    property double lastRenderTime: 0
    property int snowLoadError: FileViewError.Success
    property bool usingRecoveryBank: false
    property string pendingSnowmen
    property string writingSnowmen
    property bool verifyingSnowmen: false
    property string snowmanSaveError
    property int snowmanRetryDelay: 1000

    screen: modelData
    WlrLayershell.namespace: "christmas-overlay"
    // The top layer keeps snow above windows and lets desktop panels render over it.
    WlrLayershell.layer: hasFullscreen && !pauseOnFullscreen ? WlrLayer.Overlay : WlrLayer.Top
    WlrLayershell.exclusionMode: ExclusionMode.Ignore
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.None
    color: "transparent"
    surfaceFormat.opaque: false
    anchors.top: true
    anchors.bottom: true
    anchors.left: true
    anchors.right: true
    mask: emptyInput
    visible: !fullscreen && !displayAsleep

    Region { id: emptyInput }
    ElapsedTimer { id: plowClock }
    FileView {
        id: snowmanStore
        path: win.stateDirectory + "/snowmen-"+encodeURIComponent(win.modelData.name)+".json"
        printErrors: false
        blockLoading: true
        atomicWrites: true
        onLoaded: {
            if (!win.writingSnowmen)
                return;
            if (text() === win.writingSnowmen)
                win.confirmSnowmanSave();
            else if (win.verifyingSnowmen)
                win.failSnowmanSave("The saved file did not match the pending snowmen.");
            else
                Qt.callLater(win.writeSnowmen);
        }
        onLoadFailed: error => {
            if (!win.writingSnowmen)
                return;
            if (!win.verifyingSnowmen && error === FileViewError.FileNotFound)
                Qt.callLater(win.writeSnowmen);
            else
                win.failSnowmanSave(FileViewError.toString(error));
        }
        onSaved: {
            win.verifyingSnowmen = true;
            Qt.callLater(win.readSnowmenForSave);
        }
        onSaveFailed: error => win.failSnowmanSave(FileViewError.toString(error))
    }
    Timer {
        id: snowmanRetry
        onTriggered: Qt.callLater(win.saveSnowmen)
    }
    FileView {
        id: snowStore
        path: win.stateDirectory + "/snow-"+encodeURIComponent(win.modelData.name)+".json"
        printErrors: false
        blockLoading: true
        onLoadFailed: error => win.snowLoadError = error
        onSaveFailed: win.sim.snowDirty=true
    }
    FileView {
        id: recoveredSnowStore
        path: snowStore.path + ".recovery"
        printErrors: false
        blockLoading: true
        preload: false
        atomicWrites: true
        onSaveFailed: error => {
            win.sim.snowDirty = true;
            console.warn("Could not save " + path + ":", FileViewError.toString(error));
        }
    }
    function saveSnowmen() {
        if (!pendingSnowmen || writingSnowmen || snowmanRetry.running)
            return;
        writingSnowmen = pendingSnowmen;
        verifyingSnowmen = false;
        // FileView can deduplicate writes against its cached contents, including failed writes.
        // Read the disk first, then confirm the disk contents after an attempted commit.
        readSnowmenForSave();
    }
    function readSnowmenForSave() {
        snowmanStore.reload();
    }
    function writeSnowmen() {
        snowmanStore.setText(writingSnowmen);
    }
    function confirmSnowmanSave() {
        if (pendingSnowmen === writingSnowmen)
            pendingSnowmen = "";
        writingSnowmen = "";
        snowmanSaveError = "";
        snowmanRetryDelay = 1000;
        if (pendingSnowmen)
            Qt.callLater(win.saveSnowmen);
    }
    function failSnowmanSave(reason) {
        writingSnowmen = "";
        const message = "Could not save " + snowmanStore.path + ": " + reason;
        if (snowmanSaveError !== message)
            console.warn(message);
        snowmanSaveError = message;
        snowmanRetry.interval = snowmanRetryDelay;
        snowmanRetry.restart();
        snowmanRetryDelay = Math.min(snowmanRetryDelay * 2, 30000);
    }
    function loadSnowmen() {
        const text = snowmanStore.text();
        if (!text)
            return;
        try {
            const data = JSON.parse(text);
            const men = Engine.recoverSnowmen(data);
            if (men === null)
                throw new Error("Expected an array of snowmen");
            sim.snowmen = men;
            if (men.length < data.length)
                console.warn("Skipped " + (data.length - men.length) + " invalid snowman records in " + snowmanStore.path);
        } catch (error) {
            console.warn("Could not load " + snowmanStore.path + ":", error.message);
        }
    }
    function readSnowbank(text) {
        try {
            return Engine.recoverSnowbank(JSON.parse(text));
        } catch (error) {
            return {bank: null, damaged: true};
        }
    }
    function savedSnow() {
        const text = snowStore.text();
        if (!text && snowLoadError === FileViewError.FileNotFound)
            return null;
        const source = readSnowbank(text);
        if (!source.damaged)
            return source.bank;
        usingRecoveryBank = true;
        console.warn("Preserving damaged snowbank " + snowStore.path + "; saving to " + recoveredSnowStore.path);
        const recovered = readSnowbank(recoveredSnowStore.text());
        return recovered.damaged ? source.bank : recovered.bank;
    }
    function saveSnow() {
        if(!sim.snowDirty)return;
        const store = usingRecoveryBank ? recoveredSnowStore : snowStore;
        sim.snowDirty=false;
        store.setText(JSON.stringify(Engine.snapshot(sim)));
    }
    function resetSimulation() {
        // A layer surface can briefly report a provisional size during startup/remap.
        // Read the bank in the logical output geometry so it is not resampled twice.
        const outputWidth = modelData?.width ?? 0;
        const outputHeight = modelData?.height ?? 0;
        if (outputWidth < 1 || outputHeight < 1 || settings.maxParticles === undefined)
            return;
        // A fullscreen remap can report the same dimensions as a fresh resize.
        if (sim.cells.length && sim.w === outputWidth && sim.h === outputHeight) {
            bottomScene.requestPaint();
            return;
        }
        finishSnowDrag(true);
        const previous=sim.cells.length ? sim : null;
        const source=previous || savedSnow();
        if (previous?.plow) Engine.finishPlow(previous);
        sim=Engine.create(outputWidth,outputHeight,Math.floor(Math.random()*1000000));
        plowActive=false;
        Engine.initialize(sim,settings,source,plowTime());
        if (previous) {
            Engine.reprojectActors(sim,previous,settings,SnowArt.snowmanWidth);
            sim.windowCaps=previous.windowCaps;
            sim.snowDirty=sim.snowDirty || previous.snowDirty;
        } else {
            loadSnowmen();
            Engine.fitSnowmen(sim,SnowArt.snowmanWidth);
        }
        windowChunkCount=sim.windowChunks.length;
        particleCount=sim.flakes.length;
        syncBallScene();
        updateSnowmanPositions();
        previousTime=Date.now();lastRenderTime=previousTime;
        lastBottomRevision=-1;
        refreshWindowCaps();
        bottomScene.requestPaint();
        updateActorVisuals();
        updateWindowChunkVisuals();
    }
    function plowTime() {
        return plowClock.elapsed();
    }
    function callPlow() {
        if (Engine.callPlow(sim,settings,true,plowTime)) updatePlowSprite();
    }
    function updatePlowSprite() {
        const plow = sim.plow;
        plowActive = plow !== null;
        if (!plow) return;
        plowSprite.x = plow.x;
        plowSprite.scale = plow.scale;
        plowSprite.wheelAngle = plow.wheel * .80 * 180 / Math.PI;
        plowSprite.moundSize = Math.sqrt(plow.carried / 95);
        plowSprite.beaconOpacity = .13 + .05 * Math.sin((Date.now() - plow.startedAt) * .0042);
    }
    function updateBottomScene() {
        if (sim.visualRevision === lastBottomRevision) return;
        bottomScene.requestPaint();
        lastBottomRevision = sim.visualRevision;
    }
    function localPointer(globalX, globalY) {
        const monitor = Hyprland.monitorFor(modelData)?.lastIpcObject;
        return monitor ? { x: globalX - monitor.x, y: globalY - monitor.y } : null;
    }
    function snowmanAt(x, y) {
        for (let i=sim.snowmen.length-1;i>=0;i--) {
            const man=sim.snowmen[i], r=man.r;
            const [base,torso,head]=Engine.snowmanCenters(r,Engine.snowmanFoot(sim,man,settings));
            if (Math.hypot(x-man.x,y-base)<=r[0]+5 || Math.hypot(x-man.x,y-torso)<=r[1]+5 ||
                Math.hypot(x-man.x,y-head)<=r[2]+8) return man;
        }
        return null;
    }
    function beginSnowDrag(globalX, globalY) {
        const p=localPointer(globalX,globalY);
        if (!visible || !p || p.x<0 || p.x>=width || p.y<0 || p.y>=height) return false;
        const now=Date.now();
        const man=settings.snowman ? snowmanAt(p.x,p.y) : null;
        if (man) {
            if (snowmanClick && snowmanClick.man===man && now-snowmanClick.time<390) {
                sim.snowmen.splice(sim.snowmen.indexOf(man),1);
                snowmanClick=null;sim.snowmenDirty=true;
                syncBallScene();
                return false;
            }
            heldSnowman=man;movedSnowman=false;
            snowmanGrab={x:p.x,y:p.y,offsetX:man.x-p.x,offsetY:Engine.snowmanFoot(sim,man,settings)-p.y};
            Engine.holdSnowman(sim,man,settings);
        } else {
            for (let i=sim.balls.length-1;i>=0;i--) {
                const ball=sim.balls[i];
                if (Math.hypot(ball.x-p.x,ball.y-p.y)>ball.r+6) continue;
                heldBall=ball;Engine.holdBall(sim,ball);break;
            }
            if (settings.snowballs && !heldBall && settings.accumulation && sim.cells.length && Engine.height(sim,p.x)>.05 &&
                p.y>=Engine.groundY(sim,p.x,settings)-11) snowStart=p;
        }
        if (!heldBall && !heldSnowman && !snowStart) return false;
        lastPointer=p;lastDragSample=now;
        syncBallScene();
        return true;
    }
    function moveSnowDrag(globalX, globalY) {
        if (!visible || (!heldBall && !heldSnowman && !snowStart)) return false;
        const p=localPointer(globalX,globalY);
        if (!p) return false;
        if (Math.hypot(p.x-lastPointer.x,p.y-lastPointer.y)<.1) return true;
        const now=Date.now(), dt=(now-lastDragSample)/1000;
        if (snowStart && Math.hypot(p.x-snowStart.x,p.y-snowStart.y)>=4) {
            const index=Engine.addBall(sim,snowStart.x,snowStart.y,settings);
            snowStart=null;
            if (index<0) return false;
            heldBall=sim.balls[index];
        }
        if (heldBall) Engine.dragBall(sim,heldBall,p.x,p.y,settings,dt);
        if (heldSnowman) {
            if (movedSnowman || Math.hypot(p.x-snowmanGrab.x,p.y-snowmanGrab.y)>=3) {
                movedSnowman=true;
                Engine.dragSnowman(sim,heldSnowman,p.x+snowmanGrab.offsetX,p.y+snowmanGrab.offsetY,settings,dt);
            }
        }
        lastPointer=p;lastDragSample=now;
        syncBallScene();
        updateActorVisuals();
        return true;
    }
    function finishSnowDrag(cancelled) {
        const velocity=cancelled ? 0 : Engine.clamp(1-(Date.now()-lastDragSample)/125,0,1);
        if (heldBall) {
            if (cancelled) {
                heldBall.held=false;heldBall.vx=0;heldBall.vy=0;sim.stackPreview=null;sim.ballsAwake=true;
            } else {
                Engine.releaseBall(sim,heldBall,settings,velocity);
            }
        }
        if (heldSnowman) {
            if (cancelled) Engine.parkSnowman(sim,heldSnowman);
            else Engine.releaseSnowman(sim,heldSnowman,settings,velocity);
            snowmanClick=!cancelled&&!movedSnowman ? {man:heldSnowman,time:Date.now()} : null;
        } else if (heldBall || snowStart) snowmanClick=null;
        heldBall=null;heldSnowman=null;snowStart=null;lastPointer=null;
        snowmanGrab=null;
        syncBallScene();
        updateActorVisuals();
    }
    function syncBallScene() {
        ballCount=sim.balls.length;fragmentCount=sim.ballFragments.length;
        const snowmenChanged=snowmanCount!==sim.snowmen.length;
        snowmanCount=sim.snowmen.length;
        ballsAwake=sim.ballsAwake;
        if (sim.snowmenDirty) {
            pendingSnowmen = JSON.stringify(sim.snowmen.map(man => ({x: man.x, r: man.r})));
            sim.snowmenDirty = false;
            saveSnowmen();
        }
        if (snowmenChanged) updateSnowmanPositions();
    }
    function positionSnowman(item, index) {
        const man=sim.snowmen[index];
        if (!item || !man) return;
        if (item.radii!==man.r) item.radii=man.r;
        item.x=man.x-item.width/2;
        item.y=Engine.snowmanFoot(sim,man,settings)-item.height;
    }
    function updateSnowmanPositions() {
        for (let i=0;i<snowmanCount;i++) positionSnowman(snowmanItems.itemAt(i),i);
    }
    function detectDisplayPower() {
        var m=Hyprland.monitorFor(modelData);
        displayAsleep=!!(m&&m.lastIpcObject&&m.lastIpcObject.dpmsStatus===false);
    }
    function detectFullscreen() {
        const monitor = Hyprland.monitorFor(modelData)?.lastIpcObject;
        hasFullscreen = !!monitor && WindowSnow.monitorWindows(Hyprland.toplevels.values, monitor)
            .some(window => WindowSnow.isFullscreen(window.client.fullscreen));
    }
    function refreshWindowCaps(emitMotion = true) {
        const monitor = Hyprland.monitorFor(modelData)?.lastIpcObject;
        const previous = sim.windowCaps;
        const withdrawn = [];
        const caps = settings.windowSnow && monitor
            ? WindowSnow.reconcileCaps(previous, WindowSnow.monitorWindows(Hyprland.toplevels.values, monitor),
                                      monitor, sim.w, sim.h, Engine.CELL, Engine.WINDOW_SNOW_MAX, windowRounding, withdrawn)
            : [];
        const now = Date.now();
        if (settings.windowSnow && caps !== previous) {
            for (const cap of caps) {
                const prior = previous.find(item => item.key === cap.key);
                if (prior && prior !== cap)
                    Engine.shedWindowSnow(sim, prior, cap, (now - lastWindowSample) / 1000, emitMotion && visible);
            }
            for (const prior of withdrawn)
                Engine.shedWindowSnow(sim, prior, null, (now - lastWindowSample) / 1000);
        } else if (!settings.windowSnow) {
            sim.windowChunks.length = 0;
        }
        lastWindowSample = now;
        applyWindowCaps(caps);
    }
    function closeWindowCap(rawAddress) {
        if (!settings.windowSnow || !windowCaps.length) return;
        const address = rawAddress.trim().replace(/^0x/i, "").toLowerCase();
        const cap = windowCaps.find(item => item.key.replace(/^0x/i, "").toLowerCase() === address);
        if (!cap) return;
        if (visible) Engine.shedWindowSnow(sim, cap, null, 0);
        applyWindowCaps(windowCaps.filter(item => item !== cap));
    }
    function applyWindowCaps(caps) {
        sim.windowCaps = caps;
        if (caps !== windowCaps) windowCaps = caps;
        windowChunkCount = sim.windowChunks.length;
    }
    function updateVisuals() {
        var begin=Date.now(),now=begin;
        if(lastRenderTime){var elapsed=now-lastRenderTime;
            metrics.renderIntervalMs+=elapsed;metrics.maxRenderIntervalMs=Math.max(metrics.maxRenderIntervalMs,elapsed);}
        lastRenderTime=now;
        var flakes=sim.flakes;
        // Put each flake at the render timestamp. Keep prediction within one physics tick
        // so a stalled callback cannot send a flake too far past its last simulation step.
        const lead = Math.max(0, Math.min(physicsTimer.interval, now - previousTime)) / 1000;
        const fallLead = lead * Engine.limit(settings, "fallSpeed", 1);
        const plainCount = plainFlakeCount;
        const depth = settings.atmosphericDepth !== false ? sim.depthMix : 0;
        for(var i=0;settings.snowfall && i<plainCount;i++){
            var item=flakeItems.itemAt(i);if(!item)continue;
            var f=flakes[i];
            const layer=f.layer;
            // Narrow the near and far ranges so a large distant dot stays visibly distant.
            const spread=Engine.DEPTH_DOT_SPREAD[layer];
            const layerRadius=Engine.DEPTH_DOT_RADIUS[layer]+(f.r-1.6)*spread;
            const layerAlpha=Engine.DEPTH_DOT_ALPHA[layer]+(f.alpha-.465)*spread;
            const radius=f.r+(layerRadius-f.r)*depth;
            const speed=1+(Engine.DEPTH_SPEED[layer]-1)*depth;
            item.x=f.x+f.vx*lead-radius;item.y=f.y+f.speed*fallLead*speed-radius;
            item.width=radius*2;
            item.opacity=(f.alpha+(layerAlpha-f.alpha)*depth)*settings.opacity;
            item.z=depth>0 ? layer : 0;
        }
        if (settings.snowfall && crystalCount) {
            const rotate = settings.crystalRotation !== false;
            const elapsed = sim.seconds + lead;
            const depthElapsed = sim.depthTurn + depth * lead;
            const opacityScale = Math.min(1, settings.opacity / 0.7);
            for (let i = 0; i < crystalCount; i++) {
                const item = crystalItems.itemAt(i);
                if (!item) continue;
                const flake = flakes[plainCount + i];
                const layer = flake.layer;
                const radius = item.legacyDiameter * 0.5 * (1 + (Engine.DEPTH_SIZE[layer] - 1) * depth);
                const speed = 1 + (Engine.DEPTH_SPEED[layer] - 1) * depth;
                item.width = radius * 2;
                item.x = flake.x + flake.vx * lead - radius;
                item.y = flake.y + flake.speed * fallLead * speed - radius;
                item.z = depth > 0 ? layer : 0;
                // The simulation assigns alpha in the range 0.24–0.69.
                const variation = (flake.alpha - 0.24) / 0.45;
                item.opacity = opacityScale * (0.75 + 0.20 * variation) * (1 + (Engine.DEPTH_OPACITY[layer] - 1) * depth);
                if (rotate) {
                    const turnTime = elapsed + depthElapsed * (Engine.DEPTH_TURN[layer] - 1);
                    const sway = depth ? Math.sin(elapsed * .37 + flake.drift) * depth * (2 + layer) : 0;
                    item.rotation = (item.startAngle + turnTime * item.turnRate + sway) % 360;
                }
                else if (item.rotation !== item.startAngle) item.rotation = item.startAngle;
            }
        }
        updateBottomScene();
        for (let i = 0; i < windowCaps.length; i++) {
            const strip = capStrips.itemAt(i);
            if (strip && strip.paintedRevision !== windowCaps[i].revision) strip.requestPaint();
        }
        metrics.renderFrames++;metrics.renderMs+=Date.now()-begin;
    }
    function updateWindowChunkVisuals() {
        for (let i = 0; i < sim.windowChunks.length; i++) {
            const item = fallingChunks.itemAt(i);
            if (!item) continue;
            const chunk = sim.windowChunks[i];
            item.x = chunk.x - chunk.r;
            item.y = chunk.y - chunk.r * chunk.aspect;
            item.width = chunk.r * 2;
            item.height = item.width * chunk.aspect;
            item.opacity = chunk.delay > 0 ? 0 : chunk.alpha * (chunk.settle ? chunk.settle / Engine.WINDOW_DUST_SETTLE : 1);
        }
    }
    function updateActorVisuals() {
        for (let i=0;i<ballCount;i++) {
            const item=ballItems.itemAt(i), ball=sim.balls[i];
            if (!item || !ball) continue;
            item.width=ball.r*2*(1+ball.squash*.42);item.height=ball.r*2*(1-ball.squash);
            item.x=ball.x-item.width/2;item.y=ball.y+ball.r-item.height;
            item.rollAngle=ball.roll*180/Math.PI;
        }
        for (let i=0;i<fragmentCount;i++) {
            const item=fragmentItems.itemAt(i), fragment=sim.ballFragments[i];
            if (!item || !fragment) continue;
            item.width=fragment.r*2;item.x=fragment.x-fragment.r;item.y=fragment.y-fragment.r;
        }
        if (stackGuide) {
            const snap=sim.stackPreview;
            stackGuide.visible=!!snap;
            if (snap) {stackGuide.width=snap.r*2;stackGuide.x=snap.x-snap.r;stackGuide.y=snap.y-snap.r;}
        }
        updateSnowmanPositions();
    }
    onWidthChanged: resetSimulation()
    onHeightChanged: resetSimulation()
    Connections {
        target: win.modelData
        function onGeometryChanged() { win.resetSimulation(); }
    }
    onWindowRoundingChanged: if (settings?.windowSnow) refreshWindowCaps(false)
    onPauseOnFullscreenChanged: detectFullscreen()
    onVisibleChanged: {if(visible){previousTime=Date.now();lastRenderTime=previousTime;}else finishSnowDrag(true);}
    onSettingsChanged: {
        if(settings.maxParticles===undefined)return;
        if ((!settings.snowballs && snowStart) || (!settings.snowman && heldSnowman)
                || (!settings.accumulation && snowStart)) finishSnowDrag(true);
        if(sim.cells.length){Engine.reconfigure(sim,settings);particleCount=sim.flakes.length;}
        else resetSimulation();
        if (sim.balls.length) {sim.ballsAwake=true;syncBallScene();}
        updateSnowmanPositions();
        if (plowActive && !sim.plow) updatePlowSprite();
        if (settings.windowSnow) {
            Hyprland.refreshToplevels();
            fullscreenCheck.restart();
        } else if (windowCaps.length || windowChunkCount) {
            refreshWindowCaps();
        }
        bottomScene.requestPaint();
    }
    Component.onCompleted: {resetSimulation();Hyprland.refreshToplevels();detectFullscreen();detectDisplayPower();}
    Component.onDestruction: saveSnow()

    Timer { id: powerCheck;interval:550;onTriggered:win.detectDisplayPower() }
    Timer { id: fullscreenCheck;interval:350;onTriggered:{win.detectFullscreen();win.refreshWindowCaps();} }
    Connections {
        target: Hyprland
        function onRawEvent(event) {
            var name=event.name||"";
            const workspaceChanged = name.includes("workspace") || name.startsWith("activespecial");
            if (name === "closewindow") win.closeWindowCap(event.data);
            if(name.indexOf("dpms")>=0||name.indexOf("monitor")>=0){Hyprland.refreshMonitors();powerCheck.restart();}
            if(name.indexOf("fullscreen")>=0||name.indexOf("openwindow")>=0||name.indexOf("closewindow")>=0||name.indexOf("movewindow")>=0||workspaceChanged||
               (win.settings.windowSnow&&(name==="changefloatingmode"||name==="activewindowv2"||name==="pin"))){
                Hyprland.refreshToplevels();
                if(workspaceChanged)Hyprland.refreshMonitors();
                fullscreenCheck.restart();
            }
        }
    }
    Timer {
        interval:3000;repeat:true;running:win.visible
        onTriggered:win.saveSnow()
    }
    Timer {
        id: physicsTimer
        // Held actors follow input events. Falling snow and released actors use faster physics.
        interval:win.windowChunkCount > 0 || (win.ballsAwake && !win.heldBall && !win.heldSnowman) ? 16 : 33;repeat:true
        running:win.visible&&(win.settings.snowfall||(win.settings.accumulation&&win.settings.snowplow)
                             ||win.plowActive||win.windowChunkCount>0||win.ballsAwake)
        onRunningChanged: if (running) win.previousTime = Date.now()
        onTriggered:{
            var now=Date.now(),elapsed=now-win.previousTime,begin=now;
            win.previousTime=now;
            Engine.step(win.sim,elapsed/1000,win.settings,true,win.plowTime);
            const lastWindowChunkSettled = win.windowChunkCount > 0 && !win.sim.windowChunks.length;
            win.windowChunkCount=win.sim.windowChunks.length;
            win.updateWindowChunkVisuals();
            const settling=win.ballsAwake;
            win.syncBallScene();
            win.updateActorVisuals();
            if ((lastWindowChunkSettled || (settling && !win.ballsAwake)) && !win.settings.snowfall && !win.plowActive)
                win.updateBottomScene();
            if (!win.plowActive && win.sim.plow) win.updatePlowSprite();
            win.metrics.physicsFrames++;win.metrics.physicsMs+=Date.now()-begin;
            win.metrics.physicsIntervalMs+=elapsed;
            if(elapsed>2000)win.metrics.lagMs+=elapsed-2000;
        }
    }
    Timer {
        id: renderTimer
        interval:Math.max(33,Math.round(1000/Math.max(1,Math.min(30,win.settings.fps||24))));repeat:true
        running:win.visible&&(win.settings.snowfall||win.plowActive||win.ballsAwake||win.windowChunkCount>0)
        onTriggered: {
            win.updateVisuals();
            if (garlandScene.usesSceneTimer) garlandScene.updateTwinkle();
        }
    }
    Timer {
        interval: 16
        repeat: true
        running: win.visible && win.plowActive
        property double previousTime: 0
        onRunningChanged: if (running) previousTime = Date.now()
        onTriggered: {
            const now = Date.now();
            // Move the truck and sweep its blade together. The usual render callback
            // coalesces the resulting changes to the snowbank texture.
            Engine.advancePlow(win.sim, (now - previousTime) / 1000, win.settings);
            previousTime = now;
            win.updatePlowSprite();
        }
    }
    Item {
        anchors.fill: parent
        Repeater {
            id: flakeItems
            model:win.plainFlakeCount
            Rectangle {
                width:2;height:width;radius:width/2
                color:"#f5f9ff";opacity:0
                visible:win.settings.snowfall
            }
        }
        Repeater {
            id: crystalItems
            model: win.crystalCount
            Image {
                required property int index
                readonly property real startAngle: (index * 137.5) % 360
                readonly property real turnRate: (index % 2 === 0 ? 1 : -1) * (3 + (index * 7 % 10))
                readonly property real legacyDiameter: 7.5 + (index * 5 % 7) * 0.5
                source: "snowflakes/crystal-" + (1 + index % 4) + ".png"
                width: legacyDiameter
                height: width
                rotation: startAngle
                opacity: 0
                visible: win.settings.snowfall
                cache: true
                smooth: true
            }
        }
    }
    Repeater {
        id: capStrips
        model: win.windowCaps.length
        Canvas {
            required property int index
            readonly property var cap: win.windowCaps[index]
            property int paintedRevision: -1
            x: cap?.x ?? 0
            y: (cap?.y ?? 0) - height
            width: cap?.w ?? 0
            height: Engine.WINDOW_SNOW_MAX
            renderTarget: Canvas.Image
            onCapChanged: requestPaint()
            onAvailableChanged: if (available) requestPaint()
            onPaint: {
                const c = getContext("2d");
                c.clearRect(0, 0, width, height);
                if (!cap) return;
                paintedRevision = cap.revision;
                const cells = cap.cells;
                c.fillStyle = "rgba(241,248,255,0.92)";
                c.beginPath();
                c.moveTo(0, height);
                for (let i = 0; i < cells.length; i++) {
                    const boundary = Math.min(width, (i + 1) * Engine.CELL);
                    const center = (i * Engine.CELL + boundary) / 2;
                    const depth = i + 1 < cells.length ? (cells[i] + cells[i+1]) / 2 : 0;
                    c.quadraticCurveTo(center, height - cells[i], boundary, height - depth);
                }
                c.closePath();
                c.fill();
            }
        }
    }
    Repeater {
        id: fallingChunks
        model: win.windowChunkCount
        Rectangle {
            width: 0
            height: 0
            radius: height * 0.45
            color: "#eff6fc"
            opacity: 0
        }
    }
    Canvas {
        id: bottomScene
        anchors.left:parent.left;anchors.right:parent.right;anchors.bottom:parent.bottom
        height:Math.min(win.height,Math.max(45,(win.settings.maxSnowHeight||34)+3))
        renderTarget:Canvas.Image
        onPaint:{
            var begin=Date.now(),c=getContext("2d"),s=win.sim,cfg=win.settings;
            c.clearRect(0,0,width,height);
            if(cfg.accumulation&&s.cells.length){
                var style=cfg.bottomSnowStyle;
                if(style!=="powder"&&style!=="moonlit"&&style!=="warm")style="classic";
                var gradientTop=style==="classic"?height-45:height-Math.max(8,Math.min(40,Engine.maxHeight(s)+2));
                var gradient=c.createLinearGradient(0,gradientTop,0,height);
                if(style==="powder"){
                    gradient.addColorStop(0,"#fffefd");
                    gradient.addColorStop(.38,"#fbfcfa");
                    gradient.addColorStop(1,"#f0f4f3");
                }else if(style==="moonlit"){
                    gradient.addColorStop(0,"#eaf5fd");
                    gradient.addColorStop(.35,"#d9e9f5");
                    gradient.addColorStop(1,"#abc7d9");
                }else if(style==="warm"){
                    gradient.addColorStop(0,"#fffaf0");
                    gradient.addColorStop(.38,"#f5ecdc");
                    gradient.addColorStop(1,"#e2d5c1");
                }else{
                    gradient.addColorStop(0,"#f9fcff");
                    gradient.addColorStop(1,"#dceaf3");
                }
                c.fillStyle=gradient;c.beginPath();c.moveTo(0,height);
                c.lineTo(0,height-s.cells[0]);
                for(var i=0;i<s.cells.length-1;i++){
                    var x=(i+.5)*8,y=height-s.cells[i];
                    var nx=(i+1.5)*8,ny=height-s.cells[i+1];
                    c.quadraticCurveTo(x,y,(x+nx)/2,(y+ny)/2);
                }
                c.lineTo(width,height-s.cells[s.cells.length-1]);
                c.lineTo(width,height);c.closePath();c.fill();
                c.strokeStyle=style==="classic"?"rgba(255,255,255,.54)":"rgba(255,255,255,.7)";
                c.lineWidth=style==="classic"?2:1.2;
                c.beginPath();c.moveTo(0,height-s.cells[0]);
                for(i=0;i<s.cells.length-1;i++){
                    x=(i+.5)*8;y=height-s.cells[i];nx=(i+1.5)*8;ny=height-s.cells[i+1];
                    c.quadraticCurveTo(x,y,(x+nx)/2,(y+ny)/2);
                }
                c.lineTo(width,height-s.cells[s.cells.length-1]);c.stroke();
            }
            win.metrics.bottomPaints++;win.metrics.paintMs+=Date.now()-begin;
        }
    }
    Item {
        id: plowSprite
        visible: win.plowActive
        transformOrigin: Item.TopLeft
        y: parent.height - 7 - artBaseline * scale
        readonly property real artBaseline: 44
        property real wheelAngle: 0
        property real moundSize: 0
        property real beaconOpacity: .13

        Canvas {
            width: 68
            height: 50
            onAvailableChanged: if (available) requestPaint()
            onPaint: {
                const c = getContext("2d");
                c.clearRect(0, 0, width, height);
                SnowArt.plowBody(c, plowSprite.artBaseline);
            }
        }
        Repeater {
            model: [14, 43]
            Item {
                required property int modelData
                x: modelData
                y: plowSprite.artBaseline - 3
                Rectangle {
                    width: 1.3; height: 4.6
                    x: -width / 2; y: -height / 2
                    color: "#85929a"
                    antialiasing: true
                    rotation: plowSprite.wheelAngle
                }
                Rectangle {
                    width: 1.8; height: width; radius: width / 2
                    x: -width / 2; y: -height / 2
                    color: "#414d54"
                }
            }
        }
        Canvas {
            x: Engine.PLOW_BLADE_X + 5
            y: plowSprite.artBaseline - 2
            width: 26
            height: 16
            visible: plowSprite.moundSize > 0
            transform: Scale {
                xScale: (4 + 22 * plowSprite.moundSize) / 26
                yScale: (2 + 14 * plowSprite.moundSize) / 16
            }
            onAvailableChanged: if (available) requestPaint()
            onPaint: {
                const c = getContext("2d");
                c.clearRect(0, 0, width, height);
                c.fillStyle = "rgba(240,249,255,.93)";
                c.beginPath();
                c.ellipse(0, 0, width, height);
                c.fill();
            }
        }
        Rectangle {
            x: 30.2; y: plowSprite.artBaseline - 42.3
            width: 9.6; height: width; radius: width / 2
            color: "#f7b755"
            opacity: plowSprite.beaconOpacity
        }
        Rectangle {
            x: 33; y: plowSprite.artBaseline - 39.5
            width: 4; height: 2.8
            color: "#efbc65"
        }
    }
    // Decorations on the bar need their own layer above the shell's taskbar.
    PanelWindow {
        id: garlandScene
        screen: win.modelData
        WlrLayershell.namespace: "christmas-garland"
        WlrLayershell.layer: WlrLayer.Overlay
        WlrLayershell.exclusionMode: ExclusionMode.Ignore
        WlrLayershell.keyboardFocus: WlrKeyboardFocus.None
        color: "transparent"
        surfaceFormat.opaque: false
        anchors.top: true
        anchors.bottom: true
        anchors.left: true
        implicitWidth: 70
        mask: Region {}
        visible: {
            const cfg = win.settings;
            if (!win.visible || !cfg.garland || cfg.barEdge !== "left")
                return false;
            const name = win.modelData.name;
            return Array.isArray(cfg.barMonitors) ? cfg.barMonitors.includes(name) : cfg.barMonitor === name;
        }
        // Share the scene's updates when they are frequent enough for the lights.
        readonly property bool usesSceneTimer: visible && renderTimer.running && renderTimer.interval <= garlandTimer.interval
        readonly property var bulbColors: win.settings.garlandStyle === "rainbow"
            ? ["#ff555b", "#ffa344", "#ffe367", "#6de487", "#65bfff", "#ca9cff"]
            : win.garlandPalette.length ? win.garlandPalette : ["#ffbe5d"]
        property double lastTwinkleTime: Date.now()
        property real twinkleTime: 0
        readonly property bool hanging: visible && win.visible
        readonly property real anchorY: 12
        property real extension: 0

        function wireX(y) { return 56 + 2 * Math.sin(y * .018); }
        function updateTwinkle() {
            const now = Date.now();
            const speed = win.settings.garlandTwinkleSpeed ?? 2;
            twinkleTime += Math.max(0, now - lastTwinkleTime) / 1000 * speed;
            lastTwinkleTime = now;
        }
        onHangingChanged: {
            if (!dropAnimation) return;
            if (hanging) {
                lastTwinkleTime = Date.now();
                dropAnimation.restart();
            } else {
                dropAnimation.stop();
                extension = 0;
            }
        }
        Component.onCompleted: if (hanging && !dropAnimation.running) dropAnimation.start()

        NumberAnimation {
            id: dropAnimation
            target: garlandScene
            property: "extension"
            from: 0
            to: 1
            duration: 720
            easing.type: Easing.OutBack
            easing.overshoot: 0.55
        }

        Timer {
            id: garlandTimer
            interval: 67
            repeat: true
            running: garlandScene.visible && win.visible && !garlandScene.usesSceneTimer
            onTriggered: garlandScene.updateTwinkle()
        }
        // Only the brightness animates. Paint the wire again when its geometry changes.
        Canvas {
            id: garlandWire
            anchors.fill: parent
            transform: Scale { origin.y: garlandScene.anchorY; yScale: garlandScene.extension }
            onHeightChanged: requestPaint()
            onAvailableChanged: if (available) requestPaint()
            onPaint: {
                const c = getContext("2d");
                c.clearRect(0, 0, width, height);
                c.strokeStyle = "rgba(29,35,43,.8)";
                c.lineWidth = 1;
                c.beginPath();
                c.moveTo(56, garlandScene.anchorY);
                for (let y = garlandScene.anchorY; y < height - 12; y += 12)
                    c.lineTo(garlandScene.wireX(y), y);
                c.stroke();
            }
        }
        Repeater {
            model: garlandScene.visible ? Math.max(0, Math.ceil((garlandScene.height - 38) / 33)) : 0
            Rectangle {
                required property int index
                readonly property real centerY: 22 + index * 33
                x: garlandScene.wireX(centerY) - radius
                y: garlandScene.anchorY + (centerY - garlandScene.anchorY) * garlandScene.extension - radius
                width: 4.6
                height: width
                radius: width / 2
                color: garlandScene.bulbColors[index % garlandScene.bulbColors.length]
                opacity: Math.min(1, garlandScene.extension * 3)
                    * (.42 + .18 * Math.sin(garlandScene.twinkleTime * 1.1 + centerY * .09)) * 1.16
            }
        }
    }
    Repeater {
        id: snowmanItems
        model: win.snowmanCount
        Canvas {
            id: snowmanSprite
            required property int index
            property var radii: null
            visible: win.settings.snowman && !!radii
            width: radii ? SnowArt.snowmanWidth(radii) : 1
            height: radii ? Engine.snowmanHeight(radii) : 1
            renderTarget: Canvas.Image
            Component.onCompleted: win.positionSnowman(snowmanSprite,index)
            onRadiiChanged: requestPaint()
            onAvailableChanged: if (available) requestPaint()
            onPaint: {
                const c=getContext("2d");c.clearRect(0,0,width,height);
                if (radii) SnowArt.snowman(c,radii,width/2,Engine.snowmanCenters(radii,height));
            }
        }
    }
    Rectangle {
        id: stackGuide
        visible: false
        width: 0; height: width; radius: width/2
        color: "#12e8f5ff"; border.color: "#9bc9e8ff"; border.width: 1
    }
    Repeater {
        id: ballItems
        model: win.ballCount
        Item {
            id: snowballVisual
            property real rollAngle: 0
            Rectangle {
                anchors.fill:parent
                radius: Math.min(width,height)/2
                gradient: Gradient {
                    GradientStop {position:0; color:"#fbfdff"}
                    GradientStop {position:.63; color:"#e9f1f7"}
                    GradientStop {position:1; color:"#aebfce"}
                }
            }
            Item {
                anchors.fill:parent
                rotation:snowballVisual.rollAngle
                Rectangle {x:parent.width*.27;y:parent.height*.26;width:parent.width*.16;height:width*.72;radius:width/2;color:"#d1dce6";opacity:.45}
                Rectangle {x:parent.width*.62;y:parent.height*.56;width:parent.width*.081;height:width;radius:width/2;color:"#a9bcca";opacity:.41}
            }
        }
    }
    Repeater {
        id: fragmentItems
        model: win.fragmentCount
        Rectangle {
            width:0;height:width;radius:width*.40;color:"#eaf2f9";opacity:.85
        }
    }
    Timer {id: hintTimer;interval:6500}
    function showSnowHelp() { if (visible) hintTimer.restart(); }
    Rectangle {
        visible:hintTimer.running
        x:Math.max(80,win.width-width-22);y:22;width:330;height:57
        radius:13;color:"#d51b2a38";border.color:"#668ba3b0";border.width:1
        Column {
            anchors.fill:parent;anchors.margins:10;spacing:5
            Text {text:"Middle-drag snow, snowballs or snowmen";color:"#f5f9fc";font.pixelSize:13;font.weight:Font.DemiBold}
            Text {text:"Lift and throw to break · double middle-click to remove";color:"#cfdee7";font.pixelSize:10}
        }
    }
    IpcHandler {
        target:"overlay_"+win.modelData.name.replace(/[^A-Za-z0-9]/g,"_")
        function flakeDebug(): string {
            var sample=[];
            for(var i=0;i<Math.min(4,flakeItems.count);i++){
                var item=flakeItems.itemAt(i);
                sample.push(item?{engineFlake:win.sim.flakes[i],x:item.x,y:item.y,w:item.width,h:item.height,opacity:item.opacity,
                    visible:item.visible,parent:item.parent?item.parent.toString():"null"}:null);
            }
            const crystals = [];
            for (let i = 0; i < Math.min(8, crystalItems.count); i++) {
                const item = crystalItems.itemAt(i);
                if (item) crystals.push({ x:item.x, y:item.y, w:item.width, h:item.height,
                    rotation:item.rotation, opacity:item.opacity, ready:item.status === Image.Ready });
            }
            return JSON.stringify({screen:win.modelData.name,windowVisible:win.visible,
                configured:win.particleCount,repeaterCount:flakeItems.count+crystalItems.count,
                sample:sample,crystalSample:crystals});
        }
        function resetMetrics(): void {win.metrics={physicsFrames:0,renderFrames:0,bottomPaints:0,physicsMs:0,renderMs:0,paintMs:0,
            physicsIntervalMs:0,renderIntervalMs:0,maxRenderIntervalMs:0,lagMs:0};win.lastRenderTime=Date.now();}
        function stats(): string {
            var windowMass=0;
            for(var i=0;i<win.sim.windowCaps.length;i++)for(var j=0;j<win.sim.windowCaps[i].cells.length;j++)windowMass+=win.sim.windowCaps[i].cells[j];
            return JSON.stringify({monitor:win.modelData.name,flakes:win.sim.flakes.length,
                snowflakeStyle:win.snowflakeStyle,crystals:win.crystalCount,
                depthIntensity:win.sim.depthMix,windPxPerSecond:win.sim.windSpeed,windTime:win.sim.windTime,
                bottomMass:Math.round(Engine.mass(win.sim)*10)/10,meanHeight:Engine.meanHeight(win.sim),
                maxHeight:Engine.maxHeight(win.sim),driftHeight:Engine.driftHeight(win.sim),
                bankReserve:win.sim.bankReserve,fragmentOverflow:win.sim.fragmentOverflow,
                fragmentUnbanked:win.sim.fragmentUnbanked,plowConflict:Engine.plowConflict(win.settings),
                windowCaps:win.sim.windowCaps.length,windowMass:Math.round(windowMass*10)/10,
                windowSnowFalling:win.sim.windowChunks.length,windowSnowLanded:win.sim.windowSnowLanded,
                balls:win.sim.balls.length,ballMass:win.sim.balls.map(function(b){return b.mass;}),
                ballState:win.sim.balls.map(b=>({x:b.x,y:b.y,r:b.r,vx:b.vx,vy:b.vy,held:b.held,grounded:b.grounded,
                    supported:!!b.support,contact:b.contact,squash:b.squash})),
                ballFragments:win.sim.ballFragments.length,ballBreaks:win.sim.ballBreaks,
                ballCollisions:win.sim.ballCollisions,ballFragmentLanded:win.sim.ballFragmentLanded,stackPreview:!!win.sim.stackPreview,
                dragging:!!(win.heldBall||win.heldSnowman||win.snowStart),
                snowmen:win.sim.snowmen.length,snowmanBreaks:win.sim.snowmanBreaks,
                snowmanSavePending:!!win.pendingSnowmen,snowmanSaveError:win.snowmanSaveError,
                usingRecoveryBank:win.usingRecoveryBank,
                snowmanState:win.sim.snowmen.map(man=>({x:man.x,foot:Engine.snowmanFoot(win.sim,man,win.settings),r:man.r,
                    held:!!man.motion?.held,flying:!!man.motion&&!man.motion.held,vx:man.motion?.vx??0,vy:man.motion?.vy??0})),
                plow:win.sim.plow!==null,
                plowPosition:win.sim.plow?win.sim.plow.x:null,plowCarried:win.sim.plow?win.sim.plow.carried:0,
                plowRuns:win.sim.plowRuns,lastPlowRemoved:win.sim.lastPlowRemoved,
                fullscreenPaused:win.fullscreen,displayAsleep:win.displayAsleep,metrics:win.metrics});
        }
        function devFill(value: real): string {
            return Engine.devFill(win.sim,value,win.settings)?"filled":"disabled";
        }
    }
}
