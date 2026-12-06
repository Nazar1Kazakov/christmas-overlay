import QtQuick
import Quickshell
import Quickshell.Io

Item {
    id: root
    function localPath(relativePath): string {
        return decodeURIComponent(Qt.resolvedUrl(relativePath).toString().replace(/^file:\/\//, ""));
    }

    ChristmasMode { id: mode }

    Process {
        command: ["python3", root.localPath("../bin/start-session-overlay.py"),
                  String(Quickshell.processId), root.localPath("shell.qml")]
        running: mode.active
    }
}
