#!/usr/bin/env python3
"""Verify the installed Nexus Christmas page using pointer events on private Wayland."""
import argparse
import json
import math
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
API = runpy.run_path(str(ROOT / "tests/phase1-isolated.py"))
Fixture, stop, wait_for, replace = (API[key] for key in ("Fixture", "stop", "wait_for", "replace"))
OUTPUTS = API["OUTPUTS"]
TITLE = "Christmas Nexus Phase 4"
KEYS = ("snowflakeStyle", "crystalRatio", "crystalRotation", "snowballSoftImpact", "snowballBreakImpact",
        "garlandStyle", "garlandTwinkleSpeed")

NEXUS_ENTRY = """import QtQuick
import Quickshell
import Quickshell.Io
import qs.modules.nexus
ShellRoot {
    FloatingWindow {
        id: win
        title: "Christmas Nexus Phase 4"
        color: "#242329"
        implicitWidth: 1180
        implicitHeight: 940
        screen: Quickshell.screens.find(screen => screen.name === "HEADLESS-1")
        Nexus {
            id: nexus
            anchors.fill: parent
            nState.screen: win.screen
            nState.isWindow: true
        }
    }
    function find(item, match) {
        if (match(item)) return item;
        for (const child of item.children ?? []) {
            const result = find(child, match);
            if (result) return result;
        }
        return null;
    }
    function page() {
        return find(nexus, item => item.title === "Christmas" && item.setting !== undefined);
    }
    function control(key) {
        return find(page(), item => item.settingKey === key);
    }
    function label(item, text) {
        return find(item, child => child.visible && (child.text === text || child.label === text));
    }
    IpcHandler {
        target: "nexusTest"
        function christmasRowJoinsList(): bool {
            const shimeji = find(nexus, item => item.visible && item.text === "Shimeji characters" && item.last !== undefined);
            const christmas = find(nexus, item => item.visible && item.text === "Christmas" && item.last !== undefined);
            return !!shimeji && !!christmas && !shimeji.last && !christmas.first && christmas.last
                && shimeji.bottomLeftRadius === christmas.topLeftRadius;
        }
        function inspect(): string {
            const p = page();
            if (!p) return "{}";
            const state = {};
            for (const key of ["snowflakeStyle", "crystalRatio", "crystalRotation",
                               "snowballSoftImpact", "snowballBreakImpact", "garlandStyle", "garlandTwinkleSpeed"]) {
                const row = control(key);
                state[key] = {active: row.active?.value, enabled: row.enabled, visible: row.visible,
                              disabled: row.disabled,
                              text: row.valueLabel, checked: row.checked, min: row.minimum,
                              max: row.maximum, reset: row.showReset};
            }
            const impactNote = label(p,"Breaking needs at least 20 px/s more than squashing.");
            return JSON.stringify({ready: p.canEdit, controls: state, settings: p.settings,
                defaults: p.defaults, advanced: p.advanced, note: impactNote?.subtext, error: p.operationError});
        }
        function scroll(text: string): void {
            const p = page(), row = label(p, text);
            if (!row) throw new Error("Missing row: " + text);
            const f = p.flickable;
            const y = row.mapToItem(f.contentItem, 0, 0).y;
            f.contentY = Math.max(-f.topMargin, Math.min(y - 25, f.contentHeight - f.height + f.bottomMargin));
        }
        function position(kind: string, key: string, fraction: real): string {
            let item, x;
            if (kind === "label") item = label(win.contentItem, key);
            else if (kind === "menu") item = find(control(key), child => child.expandBtn !== undefined)?.expandBtn;
            else if (kind.startsWith("option:")) {
                const split = find(control(kind.slice(7)), child => child.expandBtn !== undefined);
                if (split.expanded)
                    item = label(split.menu, key);
            }
            else if (kind === "slider") {
                item = find(control(key), child => child.filledWidth !== undefined && child.visualPosition !== undefined);
                if (item) x = Math.max(1, Math.min(item.width - 1, item.width * fraction));
            } else if (kind === "toggle") item = control(key).indicator;
            else if (kind === "reset") item = find(control(key), child => child.visible && child.icon === "restart_alt");
            if (!item || !item.visible || item.width <= 0 || item.height <= 0) return "null";
            const point = item.mapToItem(win.contentItem, x ?? item.width / 2, item.height / 2);
            return JSON.stringify([point.x, point.y]);
        }
    }
}
"""

# Headless Sway starts with no pointer capability. Register a virtual device on
# its private Wayland socket so the compositor's seat can dispatch test input.
POINTER_DEVICE = """
#include <string.h>
#include <wayland-client.h>

static const struct wl_interface pointer = {"zwlr_virtual_pointer_v1", 1, 0, NULL, 0, NULL};
static const struct wl_interface *create_args[] = {&wl_seat_interface, &pointer};
static const struct wl_message requests[] = {{"create_virtual_pointer", "?on", create_args}};
static const struct wl_interface manager_interface = {
    "zwlr_virtual_pointer_manager_v1", 1, 1, requests, 0, NULL
};
static struct wl_proxy *manager;

static void global(void *data, struct wl_registry *registry, uint32_t name, const char *interface, uint32_t version) {
    if (!strcmp(interface, manager_interface.name))
        manager = wl_registry_bind(registry, name, &manager_interface, 1);
}
static void removed(void *data, struct wl_registry *registry, uint32_t name) {}

int main(void) {
    const struct wl_registry_listener listener = {global, removed};
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) return 1;
    struct wl_registry *registry = wl_display_get_registry(display);
    wl_registry_add_listener(registry, &listener, NULL);
    if (wl_display_roundtrip(display) < 0 || !manager) return 2;
    wl_proxy_marshal_flags(manager, 0, &pointer, 1, 0, NULL, NULL);
    if (wl_display_roundtrip(display) < 0) return 3;
    while (wl_display_dispatch(display) >= 0) {}
    return 0;
}
"""

def start_pointer(fixture):
    source = fixture.root / "pointer.c"
    executable = fixture.root / "pointer"
    source.write_text(POINTER_DEVICE)
    subprocess.run(["cc", str(source), "-lwayland-client", "-o", str(executable)], check=True)
    return fixture.start("pointer", [str(executable)])


def verify(fixture, artifacts, installed_shell, scheme):
    private = Path(fixture.env["XDG_DATA_HOME"]) / "christmas-overlay/current"
    private.mkdir(parents=True)
    for folder in ("src", "bin", "config"):
        shutil.copytree(ROOT / folder, private / folder)
    config = private / "config/settings.json"
    defaults = json.loads((private / "config/defaults.json").read_text())
    settings = defaults | {"snowfall": True, "snowplow": False, "barMonitors": list(OUTPUTS)}
    for key in KEYS:
        settings[key] = defaults[key]
    replace(config, settings)
    for output, width in zip(OUTPUTS, (1920, 1080)):
        replace(config.parent / f"snow-{output}.json", {"version": 2, "w": width,
            "cells": [8] * (width // 8), "lastPlowAt": 0})
    for name in ("shell.qml", "Overlay.qml"):
        source = private / "src" / name
        text = source.read_text()
        if name == "Overlay.qml":
            marker = "        function flakeDebug(): string {"
            assert text.count(marker) == 1
            text = text.replace("            model: garlandScene.visible ?", "            id: bulbs\n            model: garlandScene.visible ?")
            text = text.replace("        property real extension: 0", """        property real extension: 0
        property bool observedDrop: false
        onExtensionChanged: {
            if (extension === 0) observedDrop = false;
            else if (extension < 1) observedDrop = true;
        }""")
            text = text.replace(marker, """        function phase4Impact(): string {
            return JSON.stringify([win.settings.snowballSoftImpact,win.settings.snowballBreakImpact,
                Engine.hardImpactSpeed(win.settings)]);
        }
        function phase4Bulbs(): string {
            return JSON.stringify(Array.from({length: Math.min(bulbs.count, 6)},
                (_, i) => bulbs.itemAt(i).color.toString()));
        }
        function phase4Twinkle(): string {
            return JSON.stringify([garlandScene.lastTwinkleTime, garlandScene.twinkleTime]);
        }
        function phase4Drop(): string {
            const last = bulbs.itemAt(bulbs.count - 1);
            return JSON.stringify({count: bulbs.count, landed: garlandScene.extension === 1,
                moved: garlandScene.observedDrop, aligned: last && Math.abs(last.y + last.radius - last.centerY) < .001});
        }
        function flakeDebug(): string {""")
        source.write_text(text)
    controller = private / "bin/christmas-mode"
    shell = fixture.root / "nexus"
    shutil.copytree(installed_shell, shell, symlinks=True)
    page = shell / "modules/nexus/pages/background/ChristmasPage.qml"
    assert page.is_symlink()
    page.unlink()
    page.symlink_to(private / "src/ChristmasPage.qml")
    (fixture.root / "state/caelestia").mkdir()
    scheme_path = fixture.root / "state/caelestia/scheme.json"
    shutil.copy2(scheme, scheme_path)
    stubs = fixture.root / "stubs"
    stubs.mkdir()
    systemctl = stubs / "systemctl"
    systemctl.write_text('#!/bin/sh\n[ "$*" = "--user is-active --quiet christmas-overlay.service" ] || exit 125\n')
    systemctl.chmod(0o700)
    entry = shell / "shell.qml"
    entry.write_text(NEXUS_ENTRY)
    control = next(fixture.runtime.glob("sway-ipc.*.sock"))

    def sway(*command):
        return json.loads(fixture.capture(["swaymsg", "-s", str(control), *command]))

    def rectangle():
        def find(container):
            if container.get("name") == TITLE:
                return container["rect"]
            return next((r for node in container["nodes"] + container["floating_nodes"] if (r := find(node))), None)
        return find(sway("-t", "get_tree"))

    def ipc(method, *args):
        return json.loads(fixture.capture(["quickshell", "ipc", "-p", str(entry),
                                          "call", "nexusTest", method, *args]) or "null")

    def click(kind, key, fraction=0):
        def stable_position():
            first = ipc("position", kind, key, str(fraction))
            time.sleep(.10)
            second = ipc("position", kind, key, str(fraction))
            if first and first == second:
                return second

        x, y = wait_for(stable_position)
        rect = rectangle()
        assert 0 <= x < rect["width"] and 0 <= y < rect["height"], (key, x, y, rect)
        sway(f"seat seat0 cursor set {round(rect['x']+x)} {round(rect['y']+y)}")
        time.sleep(.04)
        sway("seat seat0 cursor press button1")
        sway("seat seat0 cursor release button1")
        time.sleep(.20)

    def start_nexus():
        sway("focus output " + OUTPUTS[0])
        process = fixture.start("nexus", ["quickshell", "-p", str(entry), "--no-color"],
                                QT_QUICK_BACKEND="rhi", QSG_RHI_BACKEND="opengl",
                                PATH=f"{stubs}:{fixture.env['PATH']}", CHRISTMAS_OVERLAY_CONFIG_DIR=str(config.parent))
        try:
            wait_for(rectangle, timeout=9)
            click("label", "Background elements")
            wait_for(lambda: ipc("christmasRowJoinsList"))
            capture("nexus-background-elements.png")
            click("label", "Christmas")
            wait_for(lambda: ipc("inspect").get("ready"), timeout=9)
            time.sleep(.4)
            return process
        except BaseException:
            stop(process)
            raise

    def saved(**expected):
        try:
            wait_for(lambda: all(json.loads(config.read_text()).get(key) == value for key, value in expected.items()))
            wait_for(lambda: all(ipc("inspect")["settings"].get(key) == value for key, value in expected.items()))
        except AssertionError:
            actual = json.loads(config.read_text())
            raise AssertionError((expected, {key: actual.get(key) for key in expected},
                                  ipc("inspect").get("error"))) from None

    def appearance(style, ratio):
        wait_for(lambda: all(
            (s := fixture.stats(private, output))["snowflakeStyle"] == style
            and s["crystals"] == (math.floor(s["flakes"]*ratio+.5) if style == "mixed" else 0)
            for output in OUTPUTS))

    def assert_rotation(moving):
        def angles(output):
            return json.loads(fixture.on_output(private, output, "flakeDebug"))["crystalSample"]
        first = {out: angles(out) for out in OUTPUTS}
        time.sleep(.45)
        for out in OUTPUTS:
            second = angles(out)
            assert len(first[out]) == len(second) == 8 and all(flake["ready"] for flake in second)
            assert (any(a["rotation"] != b["rotation"] for a,b in zip(first[out], second))) == moving
            assert any(a["y"] != b["y"] for a,b in zip(first[out], second))

    def assert_impact(expected):
        wait_for(lambda: all(json.loads(fixture.on_output(private, output, "phase4Impact")) == expected
                              for output in OUTPUTS))

    def assert_bulbs(colors):
        wait_for(lambda: all(json.loads(fixture.on_output(private, output, "phase4Bulbs")) ==
                              [colors[index % len(colors)] for index in range(6)] for output in OUTPUTS))

    def assert_twinkle_speed(speed):
        def samples():
            return [json.loads(fixture.on_output(private, output, "phase4Twinkle")) for output in OUTPUTS]

        def check_speed():
            before = samples()
            time.sleep(.2)
            after = samples()
            return all(end > start and math.isclose((after_time - before_time) * 1000 / (end - start), speed)
                       for (start, before_time), (end, after_time) in zip(before, after))

        wait_for(check_speed)

    def capture(name):
        rect = rectangle()
        region = f"{rect['x']},{rect['y']} {rect['width']}x{rect['height']}"
        fixture.capture(["grim", "-g", region, str(artifacts / name)])

    assert all(r["success"] for r in sway(f'for_window [title="^{TITLE}$"] floating enable'))
    overlay = fixture.launch(private, "overlay")
    nexus = None
    try:
        nexus = start_nexus()
        ipc("scroll", "Appearance")
        controls = ipc("inspect")["controls"]
        assert all(controls[key]["visible"] for key in KEYS[:3])
        assert all(not controls[key]["visible"] for key in KEYS[3:5])
        assert controls["snowflakeStyle"]["active"] == "mixed"
        assert controls["crystalRatio"]["text"] == "30%" and controls["crystalRotation"]["checked"]
        appearance("mixed", .30)
        capture("nexus-appearance.png")

        click("menu", "snowflakeStyle")
        capture("nexus-styles.png")
        click("option:snowflakeStyle", "Classic")
        saved(snowflakeStyle="classic")
        appearance("classic", .30)
        controls = ipc("inspect")["controls"]
        assert not controls["crystalRatio"]["enabled"] and not controls["crystalRotation"]["enabled"]
        assert controls["crystalRotation"]["disabled"]
        click("slider", "crystalRatio", .90)
        click("toggle", "crystalRotation")
        time.sleep(.30)
        saved(crystalRatio=.30, crystalRotation=True)
        capture("nexus-classic.png")
        click("menu", "snowflakeStyle")
        click("option:snowflakeStyle", "Mixed")
        saved(snowflakeStyle="mixed")
        assert all(ipc("inspect")["controls"][key]["enabled"] for key in KEYS[1:3])
        for fraction in (0, .30, 1):
            click("slider", "crystalRatio", fraction)
            saved(crystalRatio=fraction)
            assert ipc("inspect")["controls"]["crystalRatio"]["text"] == f"{fraction:.0%}"
            appearance("mixed", fraction)
        assert_rotation(True)
        click("toggle", "crystalRotation")
        saved(crystalRotation=False)
        assert_rotation(False)
        click("reset", "crystalRatio")
        saved(crystalRatio=.30)
        appearance("mixed", .30)
        print("PASS Nexus Classic/Mixed, disabled controls, 0/30/100%, rotation and slider reset on both outputs", flush=True)

        ipc("scroll", "Garland colours")
        assert ipc("inspect")["controls"]["garlandStyle"]["active"] == "caelestia"
        scheme_data = json.loads(scheme_path.read_text())
        roles = ("primary", "secondary", "tertiary")
        accents = ["#" + scheme_data["colours"][role].lstrip("#").lower() for role in roles]
        assert_bulbs(accents)
        def drops():
            return [json.loads(fixture.on_output(private, output, "phase4Drop")) for output in OUTPUTS]

        controller_env = fixture.env | {"CHRISTMAS_OVERLAY_CONFIG_DIR": str(config.parent)}
        subprocess.run([str(controller), "set", "garland", "off"], env=controller_env, check=True, timeout=5)
        wait_for(lambda: all(d["count"] == 0 and not d["moved"] for d in drops()))
        subprocess.run([str(controller), "set", "garland", "on"], env=controller_env, check=True, timeout=5)
        wait_for(lambda: all(d["moved"] and d["landed"] and d["aligned"] for d in drops()))
        updated_accents = ["#55ffff", "#aa33ee", "#b6c23e"]
        scheme_data["colours"].update(dict(zip(roles, (color[1:] for color in updated_accents))))
        replace(scheme_path, scheme_data)
        assert_bulbs(updated_accents)
        click("menu", "garlandStyle")
        click("option:garlandStyle", "Rainbow")
        saved(garlandStyle="rainbow")
        rainbow = ["#ff555b", "#ffa344", "#ffe367", "#6de487", "#65bfff", "#ca9cff"]
        assert_bulbs(rainbow)
        print("PASS both garland palettes on both outputs, live Caelestia updates, and Rainbow selection in Nexus", flush=True)

        ipc("scroll", "Twinkle speed")
        key = "garlandTwinkleSpeed"
        assert ipc("inspect")["controls"][key]["text"] == "2.0×"
        assert_twinkle_speed(2)
        click("slider", key, 1)
        saved(garlandTwinkleSpeed=4)
        assert_twinkle_speed(4)
        click("reset", key)
        saved(garlandTwinkleSpeed=2)
        assert_twinkle_speed(2)
        click("slider", key, 0)
        saved(garlandTwinkleSpeed=.5)
        assert_twinkle_speed(.5)
        print("PASS Nexus twinkle speed slider and reset on both outputs", flush=True)

        ipc("scroll", "Show advanced settings")
        click("label", "Show advanced settings")
        wait_for(lambda: ipc("inspect")["advanced"])
        ipc("scroll", "Breaking needs at least 20 px/s more than squashing.")
        expected = [230, 650, 650]
        assert_impact(expected)
        for key, lo, hi in (("snowballSoftImpact",60,600),("snowballBreakImpact",120,880)):
            row = ipc("inspect")["controls"][key]
            assert row["visible"] and row["enabled"] and (row["min"],row["max"]) == (lo,hi)
            for fraction,value in ((0,lo),(1,hi)):
                click("slider", key, fraction)
                saved(**{key:value})
                assert ipc("inspect")["controls"][key]["text"] == f"{value} px/s"
                if key == "snowballSoftImpact":
                    expected[0] = value
                else:
                    expected[1] = value
                expected[2] = max(expected[0]+20, expected[1])
                assert_impact(expected)
                if expected[1] == 120:
                    assert ipc("inspect")["note"] == "Effective break speed: 620 px/s"
                    capture("nexus-impact.png")
        for key, bad in (("snowballSoftImpact","59"),("snowballSoftImpact","601"),
                         ("snowballBreakImpact","119"),("snowballBreakImpact","881"),("crystalRatio","1.01"),
                         ("garlandTwinkleSpeed", "0.49"), ("garlandTwinkleSpeed", "4.01")):
            before = config.read_bytes()
            rejected = subprocess.run([str(controller), "configure", key, bad], env=fixture.env,
                                      capture_output=True, text=True, timeout=5)
            assert rejected.returncode and f"Invalid value for {key}" in rejected.stderr
            assert config.read_bytes() == before
        print("PASS all impact limits, effective break speed on both outputs, and validator rejections", flush=True)

        stop(nexus)
        stop(overlay)
        overlay = fixture.launch(private, "overlay-restart")
        nexus = start_nexus()
        saved(snowflakeStyle="mixed", crystalRatio=.30, crystalRotation=False, garlandStyle="rainbow", garlandTwinkleSpeed=.5,
              snowballSoftImpact=600, snowballBreakImpact=880)
        assert_bulbs(rainbow)
        assert_twinkle_speed(.5)
        appearance("mixed", .30)
        assert_rotation(False)
        assert_impact([600,880,880])
        click("label", "Reset all settings")
        saved(**{key: defaults[key] for key in KEYS})
        assert json.loads(config.read_text()) == defaults
        appearance("mixed", .30)
        assert_rotation(True)
        assert_impact([230,650,650])
        legacy = defaults.copy()
        del legacy["snowflakeStyle"]
        del legacy["garlandStyle"]
        del legacy["garlandTwinkleSpeed"]
        legacy["barMonitors"] = list(OUTPUTS)
        replace(config, legacy)
        wait_for(lambda: ipc("inspect")["controls"]["snowflakeStyle"]["active"] == "classic")
        wait_for(lambda: ipc("inspect")["controls"]["garlandStyle"]["active"] == "caelestia")
        assert_bulbs(updated_accents)
        assert_twinkle_speed(2)
        appearance("classic", .30)
        assert not ipc("inspect")["controls"]["crystalRotation"]["enabled"]
        print("PASS restart, actual Nexus factory reset, and Classic fallback for missing legacy style", flush=True)
    except BaseException:
        for log in sorted(fixture.root.glob("*.log")):
            print(log.name, log.read_text()[-4000:], flush=True)
        raise
    finally:
        if nexus:
            stop(nexus)
        stop(overlay)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifacts", type=Path, required=True)
    parser.add_argument("--caelestia", type=Path, default=Path.home()/".config/quickshell/caelestia")
    parser.add_argument("--scheme", type=Path, default=Path.home()/".local/state/caelestia/scheme.json")
    args = parser.parse_args()
    os.umask(0o077)
    args.artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="xmas-phase4-nexus-") as directory:
        fixture = Fixture(Path(directory))
        pointer = None
        try:
            pointer = start_pointer(fixture)
            control = next(fixture.runtime.glob("sway-ipc.*.sock"))
            wait_for(lambda: json.loads(fixture.capture(
                ["swaymsg","-s",str(control),"-t","get_seats"]))[0]["capabilities"] & 1)
            verify(fixture, args.artifacts.resolve(), args.caelestia, args.scheme)
        finally:
            if pointer:
                stop(pointer)
            stop(fixture.compositor)


if __name__ == "__main__":
    main()
