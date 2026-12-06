import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import "Paths.js" as Paths

ShellRoot {
    id: root
    readonly property string stateDirectory: Paths.directory(
        Quickshell.env("CHRISTMAS_OVERLAY_STATE_DIR"), Quickshell.env("XDG_STATE_HOME"), Quickshell.env("HOME"), ".local/state")
    property var dragOverlay: null
    readonly property var settings: overlaySettings.effectiveSettings ?? ({})
    readonly property bool windowSnowEnabled: !!settings.windowSnow
    property int windowRounding: 16
    property var garlandPalette: []
    onWindowSnowEnabledChanged: if (windowSnowEnabled) roundingProbe.running = true

    FileView {
        path: Paths.directory("", Quickshell.env("XDG_STATE_HOME"), Quickshell.env("HOME"),
                              ".local/state", "caelestia") + "/scheme.json"
        watchChanges: true
        printErrors: false
        onFileChanged: reload()
        onLoaded: {
            try {
                const colors = JSON.parse(text())?.colours;
                root.garlandPalette = [colors?.primary, colors?.secondary, colors?.tertiary]
                    .filter(color => typeof color === "string" && /^#?[a-f0-9]{6}$/i.test(color))
                    .map(color => color.startsWith("#") ? color : "#" + color);
            } catch (error) {
                root.garlandPalette = [];
            }
        }
        onLoadFailed: root.garlandPalette = []
    }

    Process {
        id: roundingProbe
        command: ["hyprctl", "-j", "getoption", "decoration:rounding"]
        stdout: StdioCollector {
            onStreamFinished: {
                try {
                    const rounding = JSON.parse(text).int;
                    if (Number.isInteger(rounding) && rounding >= 0) root.windowRounding = rounding;
                } catch (error) { /* Keep the conservative inset if the option is unavailable. */ }
            }
        }
    }

    Connections {
        target: Hyprland
        function onRawEvent(event) {
            if (event.name === "configreloaded") {
                root.finishPointer(true);
                if (root.windowSnowEnabled) roundingProbe.running = true;
            }
            if (event.name === "custom" && event.data.startsWith("christmas-pointer|"))
                root.onSnowPointer(event.data);
        }
    }
    Timer {id: pointerWatchdog; interval: 1250; onTriggered: root.finishPointer(true)}

    function finishPointer(cancelled) {
        pointerWatchdog.stop();
        if (dragOverlay) dragOverlay.finishSnowDrag(cancelled);
        dragOverlay=null;
    }
    function onSnowPointer(message) {
        const parts=message.split("|");
        if (parts.length!==4) return;
        const type=parts[1], x=Number(parts[2]), y=Number(parts[3]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (type==="down") {
            finishPointer(true);
            for (const overlay of overlays.instances) {
                if (!overlay.beginSnowDrag(x,y)) continue;
                dragOverlay=overlay;pointerWatchdog.restart();break;
            }
        } else if (dragOverlay && (type==="move" || type==="up")) {
            const valid=dragOverlay.moveSnowDrag(x,y);
            if (!valid || type==="up") finishPointer(!valid);
            else pointerWatchdog.restart();
        } else if (type==="cancel") {
            finishPointer(true);
        }
    }
    OverlaySettings {
        id: overlaySettings
        directory: Paths.directory(
            Quickshell.env("CHRISTMAS_OVERLAY_CONFIG_DIR"), Quickshell.env("XDG_CONFIG_HOME"), Quickshell.env("HOME"), ".config")
        cacheSettings: true
    }
    Variants {
        id: overlays
        model: overlaySettings.effectiveSettings !== null ? Quickshell.screens : []
        Overlay {
            settings: root.settings
            garlandPalette: root.garlandPalette
            stateDirectory: root.stateDirectory
            windowRounding: root.windowRounding
            Connections { target: root; function onPlowRequested() { callPlow(); } }
        }
    }
    Timer {
        // Hyprland's workspace-move event does not report a drag within a workspace.
        // Share one geometry sample across monitors and slow it down when no cap is visible.
        interval: overlays.instances.some(overlay => overlay.hasVisibleWindowCaps) ? 250 : 4000
        running: !!root.settings.windowSnow && overlays.instances.some(overlay => overlay.visible)
        repeat: true
        onTriggered: {
            Hyprland.refreshToplevels();
            applyWindowGeometry.restart();
        }
    }
    Timer {
        id: applyWindowGeometry
        interval: 45
        onTriggered: {
            for (const overlay of overlays.instances) {
                if (overlay.visible) overlay.refreshWindowCaps();
            }
        }
    }
    IpcHandler {
        target: "christmas"
        function plow(): void {
            root.plowRequested();
        }
        function interact(): void {
            for (const overlay of overlays.instances) overlay.showSnowHelp();
        }
        function exitInteraction(): void { root.finishPointer(true); }
        function status(): string {
            const errors = [overlaySettings.settingsError, overlaySettings.defaultsError].filter(Boolean);
            for (const overlay of overlays.instances) {
                if (overlay.snowmanSaveError)
                    errors.push(overlay.snowmanSaveError);
            }
            return errors.length ? "running — " + errors.join(" ") : "running";
        }
    }
    signal plowRequested()
}
