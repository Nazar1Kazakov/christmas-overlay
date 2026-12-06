pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Io
import Caelestia.Config
import qs.components.controls
import qs.modules.nexus.common

PageBase {
    id: root

    title: qsTr("Christmas")
    isSubPage: true

    function appDirectory(override, xdg, fallback) {
        const requested = Quickshell.env(override);
        if (requested?.startsWith("/")) return requested;
        const base = Quickshell.env(xdg);
        return (base?.startsWith("/") ? base : Quickshell.env("HOME") + "/" + fallback) + "/christmas-overlay";
    }
    readonly property string project: appDirectory("CHRISTMAS_OVERLAY_APP_DIR", "XDG_DATA_HOME", ".local/share") + "/current"
    readonly property string configDirectory: appDirectory("CHRISTMAS_OVERLAY_CONFIG_DIR", "XDG_CONFIG_HOME", ".config")
    readonly property string controller: project + "/bin/christmas-mode"
    readonly property bool resetting: actionProcess.running && actionProcess.command[1] === "reset-settings"
    readonly property bool canEdit: settings !== null && !settingsError && !resetting
    readonly property var garlandScreens: {
        const selected = setting("barMonitors", null);
        if (Array.isArray(selected))
            return selected;
        const legacy = setting("barMonitor", "");
        return legacy ? [legacy] : [];
    }
    readonly property var settings: settingsLoader.item?.settings ?? null
    readonly property var defaults: settingsLoader.item?.defaults ?? null
    readonly property bool mixedSnowflakes: setting("snowflakeStyle", "classic") === "mixed"
    readonly property var physicsNotices: settingsLoader.item?.physicsNotices(
        Object.assign({}, settings, writing, pending)) ?? ({ plow: "", gathering: "" })
    property var pending: ({})
    property var writing: ({})
    readonly property string settingsError: settingsLoader.item?.settingsError ?? ""
    readonly property string defaultsError: settingsLoader.item?.defaultsError ?? ""
    property string operationError
    property bool serviceKnown
    property bool serviceActive
    property bool advanced

    function setting(key: string, fallback: var): var {
        return pending[key] ?? writing[key] ?? settings?.[key] ?? fallback;
    }

    function change(key: string, value: var, immediate: bool): void {
        if (!canEdit)
            return;
        if (setting(key, undefined) !== value)
            pending = Object.assign({}, pending, { [key]: value });
        if (immediate) {
            saveTimer.stop();
            save();
        } else if (Object.keys(pending).length) {
            saveTimer.restart();
        }
    }

    function save(): void {
        if (saveProcess.running || !Object.keys(pending).length)
            return;
        const args = [controller, "configure"];
        for (const [key, value] of Object.entries(pending))
            args.push(key, Array.isArray(value) ? JSON.stringify(value) : String(value));
        writing = pending;
        pending = {};
        saveProcess.command = args;
        saveProcess.running = true;
    }

    function run(action: string): void {
        operationError = "";
        actionProcess.command = [controller, action];
        actionProcess.running = true;
    }

    readonly property Loader settingsSource: Loader {
        id: settingsLoader
        Component.onCompleted: setSource(
            "file://" + root.project.split("/").map(encodeURIComponent).join("/") + "/src/OverlaySettings.qml",
            { directory: root.configDirectory })
        onStatusChanged: {
            if (status === Loader.Error)
                root.operationError = qsTr("Could not load the Christmas Overlay settings reader.");
        }
    }

    readonly property Timer saveDelay: Timer {
        id: saveTimer
        interval: 220
        onTriggered: root.save()
    }

    readonly property Process settingsWriter: Process {
        id: saveProcess
        stderr: StdioCollector { id: saveError }
        onExited: code => {
            if (code === 0) {
                settingsLoader.item?.acceptEdit(root.writing);
                root.operationError = "";
            } else {
                root.operationError = saveError.text.trim() || qsTr("Could not save Christmas settings.");
            }
            root.writing = {};
            settingsLoader.item?.reload();
            if (!saveTimer.running)
                Qt.callLater(root.save);
        }
    }

    readonly property Process statusReader: Process {
        id: statusProcess
        command: [root.controller, "is-enabled"]
        onExited: code => {
            root.serviceActive = code === 0;
            root.serviceKnown = true;
        }
    }

    readonly property Timer statusRefresh: Timer {
        interval: 3000
        running: root.visible
        repeat: true
        triggeredOnStart: true
        onTriggered: {
            if (!actionProcess.running)
                statusProcess.running = true;
        }
    }

    readonly property Process overlayAction: Process {
        id: actionProcess
        stderr: StdioCollector { id: actionError }
        onExited: code => {
            const action = command[1];
            if (code !== 0) {
                root.operationError = actionError.text.trim() || qsTr("Christmas Overlay command failed.");
            } else if (action === "on" || action === "off") {
                root.serviceActive = action === "on";
            } else if (action === "reset-settings") {
                settingsLoader.item?.reload();
                return;
            }
            statusProcess.running = true;
        }
    }

    component EffectSwitch: ToggleRow {
        id: control
        required property string settingKey
        property bool defaultValue: false

        enabled: root.canEdit
        checked: root.setting(settingKey, defaultValue)
        onToggled: root.change(control.settingKey, checked, true)
    }

    component NumberSetting: SliderRow {
        id: control
        required property string settingKey
        required property real minimum
        required property real maximum
        required property real defaultValue
        property real step: 1
        property int decimals: 0
        property string unit
        readonly property real current: root.setting(settingKey, defaultValue)
        readonly property var resetValue: root.defaults?.[settingKey]

        enabled: root.canEdit
        showReset: enabled && resetValue !== undefined && current !== resetValue
        onReset: root.change(settingKey, resetValue, true)
        value: Math.max(0, Math.min(1, (current - minimum) / (maximum - minimum)))
        valueLabel: current.toFixed(decimals) + unit
        onMoved: fraction => {
            if (!control.enabled)
                return;
            const raw = control.minimum + fraction * (control.maximum - control.minimum);
            const rounded = Math.round(raw / control.step) * control.step;
            const next = Math.max(control.minimum, Math.min(control.maximum, rounded));
            root.change(control.settingKey, Number(next.toFixed(control.decimals)), false);
        }
        onReleased: {
            saveTimer.stop();
            root.save();
        }
    }

    component ChoiceSetting: SelectRow {
        id: control
        required property string settingKey
        property string defaultValue
        readonly property MenuItem selectedChoice: menuItems.find(item => item.value === root.setting(settingKey, defaultValue)) ?? null

        enabled: root.canEdit
        Component.onCompleted: active = selectedChoice
        onSelectedChoiceChanged: active = selectedChoice
        onSelected: item => root.change(control.settingKey, item.value, true)
    }

    ColumnLayout {
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.top: parent.top
        width: root.cappedWidth
        spacing: Tokens.spacing.extraSmall / 2

        SectionHeader { first: true; text: qsTr("Christmas Overlay") }

        ToggleRow {
            first: true
            text: qsTr("Christmas mode")
            subtext: qsTr("Show the winter overlay on your screens")
            enabled: root.serviceKnown && !actionProcess.running && root.settings !== null
            checked: actionProcess.running && ["on", "off"].includes(actionProcess.command[1])
                ? actionProcess.command[1] === "on" : root.serviceActive
            onToggled: root.run(checked ? "on" : "off")
        }

        EffectSwitch {
            text: qsTr("Pause over fullscreen apps")
            settingKey: "pauseOnFullscreen"
            defaultValue: true
        }

        RowButton {
            last: true
            icon: "restart_alt"
            text: qsTr("Reset all settings")
            subtext: qsTr("Restore Christmas defaults and keep saved snow and snowmen")
            disabled: actionProcess.running || saveProcess.running || Object.keys(root.pending).length > 0
            onClicked: root.run("reset-settings")
        }

        InfoRow {
            first: true
            last: true
            visible: !!(root.settingsError || root.defaultsError || root.operationError)
            icon: "error"
            label: root.settingsError || root.defaultsError || root.operationError
        }

        SectionHeader { text: qsTr("Appearance") }

        EffectSwitch { first: true; text: qsTr("Atmospheric depth"); settingKey: "atmosphericDepth"; defaultValue: true }
        NumberSetting {
            label: qsTr("Depth intensity"); settingKey: "depthIntensity"
            minimum: 0; maximum: 100; defaultValue: 50; unit: "%"
            enabled: root.canEdit && root.setting("atmosphericDepth", true)
        }
        NumberSetting {
            label: qsTr("Wind strength"); settingKey: "windStrength"
            minimum: 0; maximum: 100; defaultValue: 25; unit: "%"
            enabled: root.canEdit && root.setting("atmosphericDepth", true)
        }
        EffectSwitch {
            last: true
            text: qsTr("Wind gusts"); settingKey: "windGusts"; defaultValue: true
            enabled: root.canEdit && root.setting("atmosphericDepth", true)
        }

        ChoiceSetting {
            first: true
            label: qsTr("Snowflake style")
            settingKey: "snowflakeStyle"
            // Older settings without this key use the classic renderer.
            defaultValue: "classic"
            menuItems: [
                MenuItem { text: qsTr("Classic"); value: "classic" },
                MenuItem { text: qsTr("Mixed"); value: "mixed" }
            ]
        }
        NumberSetting {
            label: qsTr("Crystal ratio")
            settingKey: "crystalRatio"
            minimum: 0; maximum: 1; defaultValue: 0.30; step: 0.01; decimals: 2
            valueLabel: (current * 100).toFixed(0) + "%"
            enabled: root.canEdit && root.mixedSnowflakes
        }
        EffectSwitch {
            last: true
            text: qsTr("Crystal rotation")
            subtext: root.mixedSnowflakes ? "" : qsTr("Available with Mixed snowfall")
            settingKey: "crystalRotation"
            defaultValue: true
            disabled: !root.canEdit || !root.mixedSnowflakes
            enabled: !disabled
        }

        ChoiceSetting {
            first: true
            label: qsTr("Bottom snow colour")
            settingKey: "bottomSnowStyle"
            defaultValue: "classic"
            menuItems: [
                MenuItem { text: qsTr("Powder white"); value: "powder" },
                MenuItem { text: qsTr("Classic"); value: "classic" },
                MenuItem { text: qsTr("Moonlit"); value: "moonlit" },
                MenuItem { text: qsTr("Warm"); value: "warm" }
            ]
        }

        NumberSetting { label: qsTr("Snowfall density"); settingKey: "density"; minimum: 0; maximum: 150; defaultValue: 42; unit: qsTr(" flakes/MP") }
        NumberSetting { label: qsTr("Falling speed"); settingKey: "fallSpeed"; minimum: 0.1; maximum: 3; defaultValue: 1; step: 0.05; decimals: 2; unit: "×" }
        NumberSetting { last: true; label: qsTr("Snowflake opacity"); settingKey: "opacity"; minimum: 0; maximum: 1; defaultValue: 0.7; step: 0.01; decimals: 2 }

        SectionHeader { text: qsTr("Effects") }

        EffectSwitch { first: true; text: qsTr("Falling snow"); settingKey: "snowfall"; defaultValue: true }
        EffectSwitch {
            text: qsTr("Bottom snow")
            subtext: qsTr("Keeps the saved bank when off. Plowing and gathering pause.")
            settingKey: "accumulation"
            defaultValue: true
        }
        EffectSwitch { text: qsTr("Snow on floating windows"); settingKey: "windowSnow"; defaultValue: true }
        EffectSwitch { text: qsTr("Snowplow"); settingKey: "snowplow"; defaultValue: true }
        EffectSwitch { text: qsTr("Make new snowballs"); settingKey: "snowballs"; defaultValue: true }
        EffectSwitch { text: qsTr("Snowmen"); settingKey: "snowman"; defaultValue: true }
        EffectSwitch { text: qsTr("Sidebar garland"); settingKey: "garland"; defaultValue: true }
        ChoiceSetting {
            label: qsTr("Garland colours")
            settingKey: "garlandStyle"
            defaultValue: "caelestia"
            enabled: root.canEdit && root.setting("garland", true)
            menuItems: [
                MenuItem { text: qsTr("Caelestia"); value: "caelestia" },
                MenuItem { text: qsTr("Rainbow"); value: "rainbow" }
            ]
        }
        NumberSetting {
            last: true
            label: qsTr("Twinkle speed")
            settingKey: "garlandTwinkleSpeed"
            minimum: 0.5; maximum: 4; defaultValue: 2; step: 0.5; decimals: 1; unit: "×"
            enabled: root.canEdit && root.setting("garland", true)
        }

        SectionHeader { text: qsTr("Actions") }

        RowButton {
            first: true
            last: true
            icon: "local_shipping"
            text: qsTr("Call snowplow")
            disabled: !root.serviceActive || actionProcess.running || !root.setting("snowplow", true)
                || !root.setting("accumulation", true)
            onClicked: root.run("plow")
        }

        SectionHeader { text: qsTr("Advanced") }

        RowButton {
            first: true
            last: !root.advanced
            icon: "tune"
            text: root.advanced ? qsTr("Hide advanced settings") : qsTr("Show advanced settings")
            trailingIcon: root.advanced ? "expand_less" : "expand_more"
            onClicked: root.advanced = !root.advanced
        }

        ColumnLayout {
            Layout.fillWidth: true
            visible: root.advanced
            spacing: Tokens.spacing.extraSmall / 2

            SectionHeader { text: qsTr("Garland screens") }

            Repeater {
                model: Quickshell.screens
                delegate: ToggleRow {
                    id: screenRow
                    required property int index
                    required property ShellScreen modelData

                    first: index === 0
                    last: index === Quickshell.screens.length - 1
                    text: modelData.name
                    enabled: root.canEdit
                    checked: root.garlandScreens.includes(modelData.name)
                    onToggled: {
                        const name = screenRow.modelData.name;
                        const selected = root.garlandScreens;
                        const next = checked ? [...selected, name] : selected.filter(screen => screen !== name);
                        root.change("barMonitors", next, true);
                    }
                }
            }

            SectionHeader { text: qsTr("Snow and performance") }
            NumberSetting { first: true; label: qsTr("Base horizontal drift"); settingKey: "wind"; minimum: -3; maximum: 3; defaultValue: 0.15; step: 0.05; decimals: 2 }
            NumberSetting { label: qsTr("Particle limit per screen"); settingKey: "maxParticles"; minimum: 1; maximum: 300; defaultValue: 120 }
            NumberSetting { label: qsTr("Frame rate limit"); settingKey: "fps"; minimum: 1; maximum: 30; defaultValue: 24; unit: " FPS" }
            NumberSetting { label: qsTr("Accumulation rate"); settingKey: "accumulationRate"; minimum: 0; maximum: 10; defaultValue: 3.5; step: 0.1; decimals: 1 }
            NumberSetting { label: qsTr("Initial blanket on fresh snow"); settingKey: "initialSnowHeight"; minimum: 0; maximum: 40; defaultValue: 8; unit: " px" }
            NumberSetting { last: true; label: qsTr("Maximum snow height"); settingKey: "maxSnowHeight"; minimum: 1; maximum: 40; defaultValue: 34; unit: " px" }
            InfoRow {
                first: true
                last: true
                icon: "info"
                label: qsTr("Lowering the maximum redistributes snow and reserves any excess.")
                subtext: qsTr("Raise the maximum to return reserved snow to the bank.")
            }

            SectionHeader { text: qsTr("Snowplow") }
            InfoRow {
                first: true
                last: true
                icon: root.physicsNotices.plow ? "warning" : "info"
                label: root.physicsNotices.plow || qsTr("Automatic plowing needs Bottom snow.")
                subtext: qsTr("Threshold ≤ maximum height and > residual + 1 px unless residual is 0.")
            }
            NumberSetting { first: true; label: qsTr("Automatic plow threshold"); settingKey: "plowThreshold"; minimum: 1; maximum: 40; defaultValue: 29; unit: " px" }
            NumberSetting { label: qsTr("Plow cooldown"); settingKey: "plowCooldownSeconds"; minimum: 0; maximum: 1200; defaultValue: 360; step: 15; unit: " s" }
            NumberSetting { label: qsTr("Plow speed"); settingKey: "plowSpeed"; minimum: 25; maximum: 300; defaultValue: 115; step: 5; unit: " px/s" }
            NumberSetting { label: qsTr("Plow size"); settingKey: "snowplowScale"; minimum: 0.8; maximum: 1.5; defaultValue: 1.18; step: 0.01; decimals: 2; unit: "×" }
            NumberSetting { label: qsTr("Snow left after plowing"); settingKey: "plowResidualHeight"; minimum: 0; maximum: 20; defaultValue: 4.5; step: 0.5; decimals: 1; unit: " px" }
            NumberSetting { last: true; label: qsTr("Plow mound capacity"); settingKey: "plowMoundCapacity"; minimum: 0; maximum: 250; defaultValue: 95; step: 5 }

            SectionHeader { text: qsTr("Snowballs") }
            InfoRow {
                first: true
                last: true
                icon: root.physicsNotices.gathering ? "warning" : "info"
                label: root.physicsNotices.gathering || qsTr("Starting mass must be at least the minimum.")
                subtext: qsTr("Gathering also requires enough nearby Bottom snow.")
            }
            NumberSetting { first: true; label: qsTr("Snow left after gathering"); settingKey: "gatherFloor"; minimum: 0; maximum: 10; defaultValue: 1.5; step: 0.1; decimals: 1; unit: " px" }
            NumberSetting { label: qsTr("Gathering radius"); settingKey: "gatherRadius"; minimum: 8; maximum: 120; defaultValue: 44; unit: " px" }
            NumberSetting { label: qsTr("Starting snowball mass"); settingKey: "initialBallMass"; minimum: 1; maximum: 20; defaultValue: 5.5; step: 0.1; decimals: 1 }
            NumberSetting { label: qsTr("Minimum snowball mass"); settingKey: "minimumBallMass"; minimum: 0.1; maximum: 10; defaultValue: 2.2; step: 0.1; decimals: 1 }
            NumberSetting { last: true; label: qsTr("Snow collected while rolling"); settingKey: "rollingGatherRate"; minimum: 0; maximum: 0.5; defaultValue: 0.13; step: 0.01; decimals: 2 }

            InfoRow {
                first: true
                readonly property real effectiveBreakSpeed: settingsLoader.item?.effectiveSnowballBreakSpeed(
                    squashSpeed.current, breakSpeed.current) ?? breakSpeed.current
                icon: "info"
                label: qsTr("Breaking needs at least 20 px/s more than squashing.")
                subtext: effectiveBreakSpeed > breakSpeed.current
                    ? qsTr("Effective break speed: %1 px/s").arg(Number(effectiveBreakSpeed.toFixed(2)))
                    : qsTr("Break speed also applies to thrown snowmen.")
            }
            NumberSetting {
                id: squashSpeed
                label: qsTr("Snowball squash speed")
                settingKey: "snowballSoftImpact"
                minimum: 60; maximum: 600; defaultValue: 230; step: 5; unit: " px/s"
                valueLabel: Number(current.toFixed(2)) + unit
            }
            NumberSetting {
                id: breakSpeed
                last: true
                label: qsTr("Snowball break speed")
                settingKey: "snowballBreakImpact"
                minimum: 120; maximum: 880; defaultValue: 650; step: 5; unit: " px/s"
                valueLabel: Number(current.toFixed(2)) + unit
            }
        }
    }
}
