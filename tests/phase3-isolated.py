#!/usr/bin/env python3
"""Exercise geometry, input, timing and safety on a private two-output compositor."""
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
PHASE2 = runpy.run_path(str(ROOT / "tests/phase2-isolated.py"))
Fixture, wait_for, stop, replace = (PHASE2[name] for name in ("Fixture", "wait_for", "stop", "replace"))
OUTPUTS, WIDTHS, HEIGHTS = (PHASE2[name] for name in ("OUTPUTS", "WIDTHS", "HEIGHTS"))
POSITIONS = PHASE2["fixture_api"]["PLACEMENT"]


def add_probe(project):
    path = project / "src/Overlay.qml"
    text = path.read_text()
    marker = "        function flakeDebug(): string {"
    assert text.count(marker) == 1
    path.write_text(text.replace(marker, """        function phase3FillCap(): void {
            const cap = win.sim.windowCaps[0];
            cap.cells.fill(3);
            cap.revision++;
        }
        function phase3State(): string {
            const chunk = fallingChunks.itemAt(0);
            return JSON.stringify({w:win.sim.w,h:win.sim.h,
                capWidths:win.sim.windowCaps.map(cap => cap.w),
                fallout:win.sim.windowChunks.reduce((mass, chunk) => mass+chunk.mass,0),
                fallingY:chunk && chunk.opacity > 0 ? chunk.y : null,
                renderFrames:win.metrics.renderFrames,
                ballsVisible:win.sim.balls.every((_,i) => ballItems.itemAt(i)?.visible),
                firstManHalfWidth:win.sim.snowmen.length ? SnowArt.snowmanWidth(win.sim.snowmen[0].r)/2 : 0});
        }
        function flakeDebug(): string {""", 1))


def check_runtime(fixture, input_only=False):
    project = fixture.copy("runtime-check")
    add_probe(project)
    directory = project / "config"
    config = directory / "settings.json"
    settings = json.loads(config.read_text()) | {
        "accumulation": True, "snowballs": True, "snowman": True, "snowfall": True, "garland": False,
        "windowSnow": False, "snowplow": False, "maxSnowHeight": 34,
        "plowThreshold": 22, "plowCooldownSeconds": 4, "plowSpeed": 300, "devTestMode": True,
    }
    radii = [25, 19, 11]
    for output in OUTPUTS:
        width = WIDTHS[output]
        replace(directory / f"snow-{output}.json",
                {"version": 2, "w": width, "cells": [8] * (width//8), "lastPlowAt": 0})
        replace(directory / f"snowmen-{output}.json", [{"x": width-82, "r": radii}])
    replace(config, settings)

    def edit(**changes):
        settings.update(changes)
        replace(config, settings)
        time.sleep(.25)

    def stats(output):
        return fixture.stats(project, output)

    def debug(output):
        return json.loads(fixture.on_output(project, output, "phase3State"))

    def pointer(output, action, x, y):
        fixture.hyprland.pointer(output, action, x, y)

    process = fixture.launch(project, "phase3-runtime")
    try:
        edit(snowfall=False, windowSnow=True, fps=1)
        clients = []
        for index, output in enumerate(OUTPUTS):
            x, y = POSITIONS[output]
            clients.append({"address": f"0x{1234+index}", "monitor": index,
                            "workspace": {"id": index+1, "name": str(index+1)},
                            "at": [x+250, y+200], "size": [101, 160], "floating": True,
                            "mapped": True, "visible": True, "hidden": False, "pinned": False,
                            "fullscreen": 0, "fullscreenClient": 0, "focusHistoryID": 0,
                            "class": "phase3-floating-fixture", "title": "Private floating window fixture"})
        fixture.hyprland.clients = clients
        fixture.hyprland.event("activewindowv2", "1234")
        for output in OUTPUTS:
            wait_for(lambda: debug(output)["capWidths"] == [65])
            fixture.on_output(project, output, "phase3FillCap")
            fixture.on_output(project, output, "resetMetrics")
        for client in clients:
            client["size"][0] -= 1
        fixture.hyprland.event("activewindowv2", "1234")
        for output in OUTPUTS:
            wait_for(lambda: debug(output)["capWidths"] == [64])
            assert stats(output)["windowMass"] == 24 and math.isclose(debug(output)["fallout"], 3), output
            start = wait_for(lambda: row if (row := debug(output))["fallingY"] is not None else None)
            moved = wait_for(lambda: row if (row := debug(output))["fallingY"] is not None
                             and row["fallingY"] > start["fallingY"] else None)
            assert moved["renderFrames"] == 0, "Falling window snow waited for the 1 FPS snowfall renderer"
        for client in clients:
            client["size"][0] -= 1
        fixture.hyprland.event("activewindowv2", "1234")
        for output in OUTPUTS:
            wait_for(lambda: debug(output)["capWidths"] == [])
            wait_for(lambda: math.isclose(stats(output)["windowSnowLanded"], 27), timeout=5)
        print("PASS C11 private IPC 65→64→63 px on both outputs, fallout moves with a 1 FPS cap, all 27 units settled", flush=True)

        edit(windowSnow=False, fps=24)
        for output in OUTPUTS:
            y = HEIGHTS[output]-5
            pointer(output, "down", 250, y)
            pointer(output, "move", 290, y)
            wait_for(lambda: stats(output)["ballState"] and stats(output)["ballState"][0]["held"])
            pointer(output, "up", 290, y)
            wait_for(lambda: stats(output)["ballState"][0]["grounded"])
        masses = {output: stats(output)["ballMass"] for output in OUTPUTS}
        first = OUTPUTS[0]
        ball = stats(first)["ballState"][0]
        pointer(first, "down", ball["x"], ball["y"])
        wait_for(lambda: stats(first)["ballState"][0]["held"])
        edit(snowballs=False, snowman=False)
        assert stats(first)["ballState"][0]["held"], "Toggling creation cancelled a held ball"
        pointer(first, "up", ball["x"], ball["y"])
        wait_for(lambda: not stats(first)["dragging"])
        for output in OUTPUTS:
            current = stats(output)["ballState"][0]
            assert debug(output)["ballsVisible"], output
            pointer(output, "down", 500, HEIGHTS[output]-5)
            pointer(output, "move", 560, HEIGHTS[output]-5)
            pointer(output, "up", 560, HEIGHTS[output]-5)
            pointer(output, "down", current["x"], current["y"])
            wait_for(lambda: stats(output)["ballState"][0]["held"])
            assert stats(output)["ballMass"] == masses[output]
        print("PASS C13 private middle-button route retains and picks up old balls; blank-bank creation is disabled", flush=True)
        if input_only:
            return

        control = next(fixture.runtime.glob("sway-ipc.*.sock"))
        landscape, portrait = OUTPUTS
        fixture.capture(["swaymsg", "-s", str(control), "output", landscape, "mode", "1280x720"])
        fixture.capture(["swaymsg", "-s", str(control), "output", portrait, "scale", "2"])
        fixture.hyprland.monitors[0].update(width=1280, height=720)
        fixture.hyprland.monitors[1]["scale"] = 2
        fixture.hyprland.event("monitorlayoutchanged", "")
        edit(snowman=True)
        expected = {}
        for output, width, height in [(landscape,1280,720),(portrait,540,960)]:
            wait_for(lambda: (info := debug(output))["w"] == width and info["h"] == height)
            wait_for(lambda: stats(output)["ballState"][0]["grounded"])
            state, info = stats(output), debug(output)
            ball, man = state["ballState"][0], state["snowmanState"][0]
            margin = info["firstManHalfWidth"]
            assert ball["r"] <= ball["x"] <= width-ball["r"] and 0 <= ball["y"] <= height
            assert margin <= man["x"] <= width-margin and man["r"] == radii, (output, man)
            assert not state["dragging"] and not ball["held"] and state["ballMass"] == masses[output]
            path = directory / f"snowmen-{output}.json"
            wait_for(lambda: json.loads(path.read_text()) == [{"x": man["x"], "r": radii}])
            wait_for(lambda: not stats(output)["snowmanSavePending"])
            expected[output] = man["x"]
        print("PASS C12 real private layer surfaces survived a 1280×720 mode change and a portrait 2× scale change", flush=True)
    finally:
        stop(process)

    for output, width in ((OUTPUTS[0], 1280), (OUTPUTS[1], 540)):
        replace(directory / f"snow-{output}.json",
                {"version": 2, "w": width, "cells": [31] * math.ceil(width/8),
                 "lastPlowAt": int(time.time()*1000)+3_600_000})
    settings.update(snowfall=True, snowplow=True)
    replace(config, settings)
    process = fixture.launch(project, "phase3-restart")
    try:
        for output in OUTPUTS:
            state = stats(output)
            assert state["snowmanState"][0]["x"] == expected[output] and state["snowmanState"][0]["r"] == radii
            assert state["balls"] == 0 and state["plowRuns"] == 0
        time.sleep(.6)
        assert all(stats(out)["plowRuns"] == 0 for out in OUTPUTS)
        for output in OUTPUTS:
            wait_for(lambda: stats(output)["plowRuns"] == 1, timeout=6)
            path = directory / f"snow-{output}.json"
            wait_for(lambda: json.loads(path.read_text())["lastPlowAt"] <= int(time.time()*1000))
        print("PASS C12/C14 restart retains both snowmen and accepts a future timestamp after one cooldown", flush=True)
    finally:
        stop(process)


def in_private_session(test, *arguments):
    with tempfile.TemporaryDirectory(prefix="xmas-phase3-tests-") as temporary:
        fixture = Fixture(Path(temporary))
        try:
            test(fixture, *arguments)
        except BaseException:
            for log in sorted(fixture.root.glob("*.log")):
                print(log.name, "\n" + log.read_text()[-2000:], flush=True)
            raise
        finally:
            stop(fixture.compositor)


def benchmark(fixture, before):
    # The Phase 2 helper swaps the core sources after preparing both trees.
    # Phase 3 also changed the cap geometry module, so swap it before the A run.
    prepare_project = fixture.copy

    def prepare(name):
        project = prepare_project(name)
        if name == "baseline":
            shutil.copy2(before / "src/WindowSnow.js", project / "src/WindowSnow.js")
        return project

    fixture.copy = prepare
    PHASE2["benchmark"](fixture, before)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", action="store_true", help="run the private pointer scenario only")
    parser.add_argument("--before", type=Path, help="complete baseline copy for the normalized eight-sample A/B")
    args = parser.parse_args()
    os.umask(0o077)
    in_private_session(check_runtime, args.input)
    if args.before:
        in_private_session(benchmark, args.before.resolve())


if __name__ == "__main__":
    main()
