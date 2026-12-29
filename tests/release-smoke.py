#!/usr/bin/env python3
"""Exercise a checkout with private XDG paths and real overlay surfaces."""
import argparse
import json
import os
from pathlib import Path
import runpy
import re
import shutil
import stat
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
API = runpy.run_path(str(ROOT / "tests/phase1-isolated.py"))
OUTPUTS = API["OUTPUTS"]
wait_for = API["wait_for"]
stop = API["stop"]

# The unit parser here is limited to this project's generated unit.
# The separate systemd-analyze check validates systemd's actual parser.
SYSTEMCTL = """#!/usr/bin/env python3
import os, shlex, signal, subprocess, sys
from pathlib import Path
runtime = Path(os.environ["XDG_RUNTIME_DIR"])
pid_file = runtime / "overlay-test.pid"
unit = Path(os.environ["XDG_CONFIG_HOME"]) / "systemd/user/christmas-overlay.service"
assert sys.argv[1] == "--user"
action = sys.argv[2]
assert action in ("show-environment", "show", "daemon-reload", "start", "stop", "is-active")
if action in ("show-environment", "show", "daemon-reload"):
    exit(0)
if action == "is-active":
    exit(0 if pid_file.exists() else 3)
if action == "stop":
    if pid_file.exists():
        try:
            os.kill(int(pid_file.read_text()), signal.SIGTERM)
        except ProcessLookupError:
            pass
        pid_file.unlink()
    exit(0)
if pid_file.exists():
    exit(0)
rows = dict(line.split("=", 1) for line in unit.read_text().splitlines() if "=" in line)
env = os.environ.copy()
env.pop("WAYLAND_DISPLAY", None)
env.pop("HYPRLAND_INSTANCE_SIGNATURE", None)
for item in shlex.split(rows["Environment"]):
    key, value = item.split("=", 1)
    env[key] = value.replace("%%", "%")
for item in (runtime / Path(rows["EnvironmentFile"]).name).read_text().splitlines():
    key, value = item.split("=", 1)
    env[key] = value
command = [arg.replace("%%", "%").replace("$$", "$") for arg in shlex.split(rows["ExecStart"])]
with (runtime / "overlay-test.log").open("a") as log:
    process = subprocess.Popen(command, env=env, stdout=log, stderr=log, start_new_session=True)
pid_file.write_text(str(process.pid))
"""

HYPRCTL = """#!/usr/bin/env python3
import json, sys
from pathlib import Path
import os
args = sys.argv[1:]
if args == ["version"]:
    print(os.environ.get("TEST_HYPRLAND_VERSION", "Hyprland 0.57.2"))
elif args == ["-j", "monitors"]:
    print(Path(os.environ["XDG_RUNTIME_DIR"], "monitors.json").read_text())
elif args == ["-j", "getoption", "decoration:rounding"]:
    print(json.dumps({"int":16}))
else:
    sys.exit(124)
"""


def copy_nexus_fixture(source, destination):
    dest_page = destination / "pages/background"
    dest_page.mkdir(parents=True)
    paths = (source / "pages/background/BackgroundPage.qml", source / "PageCompRegistry.qml",
             source / "pages/background/qmldir")
    # A developer's installed fixture may already contain the Christmas page.
    # Restore the three stock registration sites only in the copied files.
    transforms = (
        r'\n        NavRow \{\n            last: true\n            icon: "ac_unit"\n            text: qsTr\("Christmas"\)\n            onClicked: root.nState.openSubPage\(5\)\n        }\n',
        r'^                Component \{\n                    ChristmasPage \{\}\n                }\n',
        r"^ChristmasPage 1\.0 ChristmasPage.qml\n",
    )
    targets = (dest_page / paths[0].name, destination / paths[1].name, dest_page / paths[2].name)
    for path, target, pattern in zip(paths, targets, transforms):
        stock = re.sub(r"^(?://|#) BEGIN Christmas Overlay\n[\s\S]*?^(?://|#) END Christmas Overlay\n",
                       "", path.read_text(), flags=re.MULTILINE)
        if target == targets[0]:
            stock = stock.replace("last: false // Christmas Overlay", "last: true", 1)
        target.write_text(re.sub(pattern, "\n" if target == targets[0] else "", stock, flags=re.MULTILINE))
    return {path: path.read_bytes() for path in targets}


def check(fixture, nexus_source):
    root, env = fixture.root, fixture.env
    for var, path in (("XDG_CONFIG_HOME","settings % home"), ("XDG_DATA_HOME","data $ home"),
                      ("XDG_STATE_HOME","state & home")):
        (root / path).mkdir()
        env[var] = str(root / path)
    stubs = root / "commands"
    stubs.mkdir()
    for name, script in (("systemctl",SYSTEMCTL),("hyprctl",HYPRCTL)):
        path = stubs / name
        path.write_text(script)
        path.chmod(0o700)
    env["PATH"] = str(stubs) + ":" + env["PATH"]
    (fixture.runtime / "monitors.json").write_text(json.dumps(fixture.hyprland.monitors))
    cfg = Path(env["XDG_CONFIG_HOME"])
    config = cfg / "christmas-overlay/settings.json"
    app = Path(env["XDG_DATA_HOME"]) / "christmas-overlay"
    state = Path(env["XDG_STATE_HOME"]) / "christmas-overlay"
    unit = cfg / "systemd/user/christmas-overlay.service"
    launcher = Path(env["HOME"]) / ".local/bin/christmas-mode"

    def run(*command, expected=None, **extra_env):
        result = subprocess.run(command, env=env | extra_env, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, timeout=16)
        if expected is not None:
            assert result.returncode and expected in result.stdout, (command, result.stdout)
        elif result.returncode:
            raise AssertionError((command, result.returncode, result.stdout))
        return result.stdout

    def stats(out):
        return fixture.stats(app / "current", out)

    install = ROOT / "bin/install.sh"
    remove = ROOT / "bin/uninstall.sh"
    assert stat.S_IMODE(install.stat().st_mode) & 0o111
    run(install, expected="Run the installer from a terminal", WAYLAND_DISPLAY="missing")
    run(install, expected="targets Hyprland 0.57.x", TEST_HYPRLAND_VERSION="Hyprland 0.56.0")
    unit.parent.mkdir(parents=True)
    unit.write_text("# existing unit\n")
    run(install, expected="A different service already uses")
    assert unit.read_text() == "# existing unit\n"
    unit.unlink()
    run(install, "--with-nexus", expected="configuration file")
    assert not app.exists()
    run(install)
    run(install)
    assert unit.is_file() and launcher.is_symlink() and app.joinpath("current").is_symlink()
    status = run(launcher, "status")
    assert "Christmas Mode: off" in status and "windowSnow=on" in status
    assert json.loads(config.read_text())["barMonitors"] == [OUTPUTS[0]]
    assert not list(cfg.rglob("*.wants"))
    run("systemd-analyze", "verify", unit)

    # Launch the installed, unmodified QML and drive the real CLI.
    try:
        run(launcher, "configure", "snowplow", "false", "fps", "30")
        run(launcher, "on")
        wait_for(lambda: all(stats(out)["flakes"] == 87 and stats(out)["crystals"] == 26 for out in OUTPUTS), timeout=8)
        run(launcher, "configure", "snowflakeStyle", "classic")
        wait_for(lambda: all(stats(out)["snowflakeStyle"] == "classic" and stats(out)["crystals"] == 0 for out in OUTPUTS))
        run(launcher, "configure", "snowflakeStyle", "mixed", "garland", "true", "snowplow", "true",
            "plowThreshold", "32", "devTestMode", "true")
        run(launcher, "dev-fill", OUTPUTS[0], "26")
        wait_for(lambda: stats(OUTPUTS[0])["meanHeight"] > 25)
        run(launcher, "plow")
        wait_for(lambda: stats(OUTPUTS[0])["plowRuns"] == 1 and stats(OUTPUTS[0])["meanHeight"] < 25, timeout=8)
        fixture.hyprland.fullscreen(2)
        wait_for(lambda: stats(OUTPUTS[0])["fullscreenPaused"] and not stats(OUTPUTS[1])["fullscreenPaused"])
        fixture.hyprland.fullscreen(0)
        wait_for(lambda: not stats(OUTPUTS[0])["fullscreenPaused"])
        portrait = OUTPUTS[1]
        fixture.hyprland.pointer(portrait, "down", 250, 1915)
        fixture.hyprland.pointer(portrait, "move", 300, 1915)
        wait_for(lambda: stats(portrait)["balls"] == 1)
        fixture.hyprland.pointer(portrait, "up", 300, 1915)
        wait_for(lambda: stats(portrait)["ballState"][0]["grounded"])
        wait_for(lambda: (state / ("snow-" + OUTPUTS[0] + ".json")).is_file(), timeout=6)
        print("PASS fresh XDG install, layer surfaces on both outputs, CLI, plow, fullscreen and pointer routing", flush=True)

        updated = root / "update source"
        updated.mkdir()
        for folder in ("bin","config","hyprland","src","systemd"):
            shutil.copytree(ROOT / folder, updated / folder)
        shutil.copy2(ROOT / "LICENSE", updated)
        art = updated / "src/SnowArt.js"
        art.write_text(art.read_text() + "\n// Simulated update.\n")
        prefs_before = config.read_bytes()
        old_revision = os.readlink(app / "current")
        run(updated / "bin/install.sh", expected="Stop Christmas Mode")
        assert os.readlink(app / "current") == old_revision
        run(launcher, "off")
        run(updated / "bin/install.sh")
        assert os.readlink(app / "current") != old_revision and config.read_bytes() == prefs_before
        assert "Christmas Mode: off" in run(launcher, "status")
    finally:
        if unit.exists():
            run("systemctl", "--user", "stop", "christmas-overlay.service")

    hypr = cfg / "hypr/hyprland.lua"
    hypr.parent.mkdir()
    base = "-- Test Hyprland configuration\n"
    hypr.write_text(base)
    run(install, "--with-input")
    run(install, "--with-input")
    assert hypr.read_text().count("BEGIN Christmas Overlay") == 1
    lua_test = root / "bridge-test.lua"
    lua_test.write_text("""local binds, events = {}, {}
local monitor = {name = "test-output"}
local position = {x = 10, y = 70}
local tick, enabled
hl = {
    layer_rule = function(options)
        assert(options.match.namespace == "^christmas-overlay$" and options.animation == "fade")
    end,
    bind = function(key, fn, options)
        if key == "CTRL+SUPER+C" then
            assert(fn == '"$HOME/.local/bin/christmas-mode" toggle')
            binds.toggle = fn
            return
        end
        assert(key == "mouse:274" and options.non_consuming)
        binds[options.release and "up" or "down"] = fn
    end,
    timer = function(fn)
        tick = fn
        return {set_enabled = function(_, value) enabled = value end}
    end,
    get_monitor_at_cursor = function() return monitor end,
    get_layers = function(filter)
        assert(filter.namespace == "christmas-overlay")
        return {{monitor = monitor}}
    end,
    get_cursor_pos = function() return position end,
    dsp = {event = function(message) return message end, exec_cmd = function(command) return command end},
    dispatch = function(message) table.insert(events, message) end,
}
dofile(arg[1])
assert(not enabled and binds.toggle)
binds.down()
assert(enabled and events[1] == "christmas-pointer|down|10.00|70.00")
position.x = 20
tick()
assert(events[2] == "christmas-pointer|move|20.00|70.00")
binds.up()
assert(not enabled and events[3] == "christmas-pointer|up|20.00|70.00")
""")
    run("lua", lua_test, hypr)
    # A user edit outside the installer block survives cleanup.
    with hypr.open("a") as handle:
        handle.write("-- A user edit\n")

    # The session hook works independently of the optional Nexus page.
    caelestia = cfg / "quickshell/caelestia/shell.qml"
    caelestia.parent.mkdir(parents=True)
    stock_shell = "import QtQuick\nimport Quickshell\nShellRoot {\n}\n"
    caelestia.write_text(stock_shell)
    run(launcher, "on")
    wait_for(lambda: (fixture.runtime / "overlay-test.pid").exists())
    run(install)
    assert "Christmas Mode: on" in run(launcher, "status")
    assert not (fixture.runtime / "overlay-test.pid").exists()
    run(install)
    assert caelestia.read_text().count("BEGIN Christmas Overlay") == 1
    assert "Christmas Mode: on" in run(launcher, "status")

    nexus_files = {}
    if nexus_source:
        nexus = cfg / "quickshell/caelestia/modules/nexus"
        nexus_files = copy_nexus_fixture(nexus_source, nexus)
        nexus_files[caelestia] = stock_shell.encode()
        quick_toggles = nexus.parent / "utilities/cards/Toggles.qml"
        quick_toggles.parent.mkdir(parents=True)
        quick_toggles.write_text("""import QtQuick
Item {
    id: root
    property var available: [].filter(item => {
            return true;
        });
    ColumnLayout {
        DelegateChooser {
                role: "id"
        }
    }
}
""")
        nexus_files[quick_toggles] = quick_toggles.read_bytes()
        run(install, "--with-nexus")
        installed = {path: path.read_bytes() for path in nexus_files}
        assert all(text.count(b"BEGIN Christmas Overlay") == 1
                   for path, text in installed.items() if path != quick_toggles)
        assert installed[quick_toggles].count(b"BEGIN Christmas Overlay") == 2
        assert b'roleValue: "christmas"' in installed[quick_toggles]
        background = nexus / "pages/background/BackgroundPage.qml"
        joined = b"last: false // Christmas Overlay"
        assert joined in installed[background]
        # A previous installation already has the Christmas row but still rounds Shimeji.
        background.write_bytes(installed[background].replace(joined, b"last: true", 1))
        page = nexus / "pages/background/ChristmasPage.qml"
        assert page.is_symlink() and page.resolve() == (app / "current/src/ChristmasPage.qml").resolve()
        run(install, "--with-nexus")
        assert all(path.read_bytes() == text for path, text in installed.items())
    assert "Christmas Mode: on" in run(launcher, "status")
    overlay_path = app / "current/src/shell.qml"

    def overlay_running():
        return subprocess.run(["quickshell", "-p", str(overlay_path), "ipc", "call", "christmas", "status"],
                              env=env, capture_output=True, text=True, timeout=2).stdout.strip() == "running"

    def launch_caelestia():
        return fixture.start("caelestia-session", ["quickshell", "--path", str(caelestia), "--no-color"])

    desktop = launch_caelestia()
    try:
        wait_for(overlay_running, timeout=8)
        assert not (fixture.runtime / "overlay-test.pid").exists()
        overlay_pid = re.search(r"Process ID: (\d+)", run("quickshell", "-p", overlay_path, "list"))[1]
        desktop.kill()
        desktop.wait(timeout=5)

        def overlay_exited():
            process = Path("/proc") / overlay_pid / "stat"
            try:
                return process.read_text().rsplit(")", 1)[1].split()[0] == "Z"
            except FileNotFoundError:
                return True

        wait_for(overlay_exited)
        assert "Christmas Mode: on" in run(launcher, "status")
        desktop = launch_caelestia()
        wait_for(overlay_running, timeout=8)
        run(launcher, "off")
        wait_for(lambda: not overlay_running())
        stop(desktop)
        desktop = launch_caelestia()
        wait_for(lambda: "Process ID:" in run("quickshell", "-p", caelestia, "list"))
        assert "Christmas Mode: off" in run(launcher, "status") and not overlay_running()
    finally:
        stop(desktop)
    print("PASS Caelestia owns the overlay process and restores both saved choices on restart", flush=True)
    if nexus_source:
        run(install, "--with-nexus")
        assert all(path.read_bytes() == text for path, text in installed.items())

    if (artifact := state / "unrelated-document").exists():
        raise AssertionError(artifact)
    artifact.write_text("keep")
    safe_copy = config.read_bytes()
    saved = {p.name: p.read_bytes() for p in state.iterdir() if p.is_file()}
    run(remove)
    assert not launcher.exists() and not (unit.exists() or unit.is_symlink()) and not app.exists()
    assert config.read_bytes() == safe_copy
    assert {p.name:p.read_bytes() for p in state.iterdir() if p.is_file()} == saved
    assert hypr.read_text() == base + "-- A user edit\n"
    assert caelestia.read_text() == stock_shell
    if nexus_files:
        assert all(path.read_bytes() == text for path, text in nexus_files.items()) and not page.is_symlink()
        print("PASS optional Nexus installation and exact removal on copied registrations", flush=True)
    run(install)
    assert config.read_bytes() == safe_copy
    run(remove, "--remove-data")
    assert not config.exists() and artifact.read_text() == "keep"
    assert sorted(p.name for p in state.iterdir()) == ["unrelated-document"]
    print("PASS idempotence, unit validation, Lua configuration, stopped update, uninstall and reinstall", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--nexus-fixture", type=Path, help="read-only path to a compatible modules/nexus tree")
    args = parser.parse_args()
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="xmas-release-") as directory:
        fixture = API["Fixture"](Path(directory))
        try:
            check(fixture, args.nexus_fixture)
        except BaseException:
            log = fixture.runtime / "overlay-test.log"
            if log.is_file():
                print(log.read_text()[-5000:])
            raise
        finally:
            API["stop"](fixture.compositor)
