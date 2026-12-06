import QtQuick
import Quickshell
import Quickshell.Io
import "Paths.js" as Paths

Item {
    id: root
    readonly property string directory: Paths.directory(
        Quickshell.env("CHRISTMAS_OVERLAY_CONFIG_DIR"), Quickshell.env("XDG_CONFIG_HOME"),
        Quickshell.env("HOME"), ".config")
    property bool active: false
    readonly property bool toggling: action.running

    function toggle(): void {
        action.running = true;
    }

    FileView {
        path: root.directory + "/mode"
        watchChanges: true
        printErrors: false
        onFileChanged: reload()
        onLoaded: root.active = text().trim() === "on"
        onLoadFailed: root.active = false
    }

    Process {
        id: action
        command: [decodeURIComponent(Qt.resolvedUrl("../bin/christmas-mode").toString().replace(/^file:\/\//, "")),
                  "toggle"]
    }
}
