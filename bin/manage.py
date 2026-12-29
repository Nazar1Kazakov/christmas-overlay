#!/usr/bin/env python3
"""Install or uninstall a user-owned Christmas Overlay payload."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
NAME = "christmas-overlay"
UNIT = NAME + ".service"
MARKER = "# Managed by Christmas Overlay\n"
PAYLOAD = (
    "bin/christmas-mode", "bin/start-session-overlay.py", "bin/update-settings.py", "config/defaults.json",
    "hyprland/christmas-pointer.lua", "src/ChristmasMode.qml", "src/ChristmasPage.qml",
    "src/ChristmasSession.qml", "src/Engine.js",
    "src/Overlay.qml", "src/OverlaySettings.qml", "src/Paths.js", "src/SnowArt.js",
    "src/WindowSnow.js", "src/settings-schema.json", "src/shell.qml", "LICENSE",
    *(f"src/snowflakes/crystal-{i}.png" for i in range(1, 5)),
)


def xdg(key, fallback):
    path = Path(os.environ.get(key) or ".")
    return path if path.is_absolute() else Path.home() / fallback


def safe_path(path):
    if not path.is_absolute() or any(ord(char) < 32 or ord(char) == 127 for char in str(path)):
        raise ValueError(f"Expected an absolute path without control characters: {str(path)!r}")
    return path


def present(path):
    return path.exists() or path.is_symlink()


def run(*command):
    result = subprocess.run(command, capture_output=True, text=True, timeout=10)
    if result.returncode:
        raise RuntimeError(f"{' '.join(command[:3])} failed. {result.stderr.strip() or result.stdout.strip()}")
    return result.stdout


def active():
    result = subprocess.run(["systemctl", "--user", "is-active", "--quiet", UNIT],
                            capture_output=True, text=True, timeout=10)
    if result.returncode not in (0, 3, 4):
        raise RuntimeError(result.stderr.strip() or "Cannot query the user service.")
    return result.returncode == 0


def desktop_check():
    for tool in ("quickshell", "Hyprland", "hyprctl", "systemctl", "bash", "flock", "realpath"):
        if not shutil.which(tool):
            raise RuntimeError(f"Missing dependency: {tool}. See the README.")
    runtime = Path(os.environ.get("XDG_RUNTIME_DIR", "."))
    display = os.environ.get("WAYLAND_DISPLAY", "")
    if not display or not runtime.is_absolute() or not (runtime / display).is_socket():
        raise RuntimeError("Run the installer from a terminal in your Hyprland Wayland session.")
    version = run("hyprctl", "version")
    if not re.search(r"\bHyprland 0\.57\.", version):
        raise RuntimeError("This beta targets Hyprland 0.57.x with the Lua configuration API.")
    version = re.search(r"\b(?:Quickshell|quickshell)\s+(\d+)\.(\d+)\.(\d+)", run("quickshell", "--version"))
    if not version or tuple(map(int, version.groups())) < (0, 3, 1):
        raise RuntimeError("Quickshell 0.3.1 or newer is required.")
    monitors = json.loads(run("hyprctl", "-j", "monitors"))
    if not isinstance(monitors, list) or not any(isinstance(m, dict) for m in monitors):
        raise RuntimeError("No Hyprland outputs found in this session.")
    run("systemctl", "--user", "show-environment")
    usable = [m for m in monitors if isinstance(m, dict) and
              re.fullmatch(r"[A-Za-z0-9_.-]+", str(m.get("name", "")))]
    return next((m["name"] for m in usable if m.get("focused")), usable[0]["name"] if usable else None)


def systemd_arg(value):
    # Unit parsing expands % specifiers and ExecStart expands dollar signs.
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%") + '"'


def write(path, content, mode=0o600):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        os.fchmod(temporary.fileno(), mode)
        temporary.write(content)
    try:
        os.replace(temporary.name, path)
    finally:
        Path(temporary.name).unlink(missing_ok=True)


def link(path, target):
    if path.is_symlink() and os.readlink(path) == str(target):
        return
    path.symlink_to(target)


def check_link(path, target):
    if present(path) and (not path.is_symlink() or os.readlink(path) != str(target)):
        raise RuntimeError(f"Existing file is not owned by this installation: {path}")


def block(style, body):
    return f"{style} BEGIN Christmas Overlay\n{body}\n{style} END Christmas Overlay\n"


def hook_edit(path, inserted, enable, anchor=None, before=False):
    if path.is_symlink() or not path.is_file():
        raise RuntimeError(f"Expected a regular configuration file at {path}. See the manual setup in the README.")
    raw = path.read_bytes()
    source = raw.decode("utf-8")
    if inserted in source:
        target = source if enable else source.replace(inserted, "", 1)
    elif "BEGIN Christmas Overlay" in source or "END Christmas Overlay" in source:
        raise RuntimeError(f"The managed block in {path} was edited. Restore or remove it manually.")
    elif not enable:
        target = source
    elif anchor is None:
        if source and not source.endswith("\n"):
            raise RuntimeError(f"Add a trailing newline to {path} before enabling the hook.")
        target = source + inserted
    else:
        matches = list(re.finditer(anchor, source, flags=re.MULTILINE))
        if len(matches) != 1:
            raise RuntimeError(f"Unsupported Nexus layout in {path}. Core installation works without --with-nexus.")
        index = matches[0].start() if before else matches[0].end()
        target = source[:index] + inserted + source[index:]
    return path, raw, target.encode("utf-8")


def background_hook_edit(path, inserted, enable, anchor, before):
    path, raw, target = hook_edit(path, inserted, enable, anchor, before)
    last_flag = b"            last: true\n"
    joined_flag = b"            last: false // Christmas Overlay\n"
    if not enable:
        target = target.replace(joined_flag, last_flag, 1)
    elif joined_flag not in target:
        shimeji_label = b'            icon: "pets"\n            text: qsTr("Shimeji characters")\n'
        last_row = last_flag + shimeji_label
        if target.count(last_row) != 1:
            raise RuntimeError(f"Could not identify the last Nexus row in {path}.")
        target = target.replace(last_row, joined_flag + shimeji_label, 1)
    return path, raw, target


def quick_toggle_edit(path, source, enable):
    if path.is_symlink() or not path.is_file():
        return None
    raw = path.read_bytes()
    text = raw.decode("utf-8")
    # Recent Caelestia layouts already provide a Christmas toggle of their own.
    if 'component ChristmasToggle: Toggle {' in text and 'roleValue: "christmasMode"' in text:
        legacy_icon = '        icon: "park"\n'
        managed_icon = '        icon: "ac_unit" // Christmas Overlay: previously park\n'
        start = text.index('component ChristmasToggle: Toggle {')
        end = text.index('\n    }', start)
        component = text[start:end]
        if enable and component.count(legacy_icon) == 1:
            component = component.replace(legacy_icon, managed_icon, 1)
        elif not enable:
            component = component.replace(managed_icon, legacy_icon, 1)
        return path, raw, (text[:start] + component + text[end:]).encode("utf-8")
    loader = block("//", f"    Loader {{ id: christmasMode; source: {json.dumps(source)} }}")
    button = block("//", """                DelegateChoice {
                    roleValue: "christmas"
                    delegate: Toggle {
                        icon: "ac_unit"
                        checked: christmasMode.item?.active ?? false
                        enabled: !!christmasMode.item && !christmasMode.item.toggling
                        Accessible.name: qsTr("Christmas Mode")
                        onClicked: christmasMode.item.toggle()
                    }
                }""")
    config_model = "            return true;\n        });\n"
    edits = (
        ("    ColumnLayout {\n", loader + "    ColumnLayout {\n"),
        (config_model, "            return true;\n        }).concat(christmasMode.item ? [{ id: \"christmas\" }] : []); // Christmas Overlay\n"),
        ("                role: \"id\"\n", "                role: \"id\"\n\n" + button),
    )
    if enable:
        if all(new in text for _, new in edits):
            return path, raw, raw
        if "Christmas Overlay" in text:
            raise RuntimeError(f"The managed Christmas Quick Toggles entry in {path} was edited.")
        if not all(text.count(old) == 1 for old, _ in edits):
            return None
        for old, new in edits:
            text = text.replace(old, new, 1)
    elif "Christmas Overlay" in text:
        if not all(new in text for _, new in edits):
            raise RuntimeError(f"The managed Christmas Quick Toggles entry in {path} was edited.")
        for old, new in edits:
            text = text.replace(new, old, 1)
    return path, raw, text.encode("utf-8")


class Installation:
    def __init__(self):
        cfg = safe_path(xdg("XDG_CONFIG_HOME", ".config"))
        self.app = safe_path(xdg("XDG_DATA_HOME", ".local/share") / NAME)
        self.config = cfg / NAME
        self.state = safe_path(xdg("XDG_STATE_HOME", ".local/state") / NAME)
        self.current = self.app / "current"
        self.owner = self.app / ".installed"
        self.unit = cfg / "systemd/user" / UNIT
        self.hypr = cfg / "hypr/hyprland.lua"
        self.nexus = cfg / "quickshell/caelestia/modules/nexus"
        self.caelestia = self.nexus.parents[1] / "shell.qml"
        self.quick_toggles = self.nexus.parent / "utilities/cards/Toggles.qml"
        self.background = self.nexus / "pages/background"
        self.launcher = safe_path(Path.home() / ".local/bin/christmas-mode")
        self.links = {self.launcher: self.current / "bin/christmas-mode",
                      self.config / "defaults.json": self.current / "config/defaults.json"}

    def native_nexus(self):
        return ((self.nexus / "pages/ChristmasPage.qml").is_file()
                and (self.nexus / "PageCompRegistry.qml").is_file()
                and "ChristmasPage {}" in (self.nexus / "PageCompRegistry.qml").read_text())

    def preflight(self):
        if self.app.is_symlink() or self.config.is_symlink() or self.state.is_symlink():
            raise RuntimeError("The Christmas Overlay application, configuration and state directories must be real directories.")
        if self.app.exists() and (self.owner.is_symlink() or not self.owner.is_file()
                                  or self.owner.read_text() != MARKER):
            raise RuntimeError(f"Unmanaged application directory: {self.app}")
        if present(self.unit) and (self.unit.is_symlink() or not self.unit.is_file()
                                   or not self.unit.read_text().startswith(MARKER)):
            raise RuntimeError(f"A different service already uses {self.unit}. Remove that installation separately.")
        for path, target in self.links.items():
            check_link(path, target)
        if present(self.current) and (not self.current.is_symlink()
                                      or not re.fullmatch(r"releases/[a-f0-9]{64}", os.readlink(self.current))):
            raise RuntimeError(f"Unmanaged payload link: {self.current}")

    def edits(self, enable, use_input, use_nexus, use_session):
        results = []
        if use_input:
            if self.hypr.is_symlink() or not self.hypr.is_file():
                raise RuntimeError(f"Expected a regular Lua configuration file at {self.hypr}. See the manual setup in the README.")
            module = json.dumps(str(self.current / "hyprland/christmas-pointer.lua"), ensure_ascii=False)
            entry = block("--", f"dofile({module})")
            if enable and entry not in self.hypr.read_text() and "christmas-pointer" in self.hypr.read_text():
                raise RuntimeError("A Christmas pointer hook already appears in hyprland.lua.")
            results.append(hook_edit(self.hypr, entry, enable))
        if use_nexus and not self.native_nexus():
            page = self.background / "ChristmasPage.qml"
            target = self.current / "src/ChristmasPage.qml"
            check_link(page, target)
            contents = self.background / "BackgroundPage.qml"
            registry = self.nexus / "PageCompRegistry.qml"
            modules = self.background / "qmldir"
            for path in (contents, registry, modules):
                if path.is_symlink() or not path.is_file():
                    raise RuntimeError(f"Expected a regular Nexus configuration file at {path}.")
            rows = (
                (contents, block("//", """        NavRow {
            last: true
            icon: "ac_unit"
            text: qsTr("Christmas")
            onClicked: root.nState.openSubPage(5)
        }"""), r"^    }\s*\n}\s*$", True),
                (registry, block("//", "                Component { ChristmasPage {} }"),
                 r"^                Component \{\n                    ShimejiPage \{\}\n                }\n", False),
                (modules, block("#", "ChristmasPage 1.0 ChristmasPage.qml"), None, False),
            )
            if enable and "BEGIN Christmas Overlay" not in contents.read_text():
                source = contents.read_text()
                if "Christmas" in source or "Shimeji characters" not in source or re.findall(
                        r"root\.nState\.openSubPage\((\d+)\)", source) != ["1", "2", "3", "4"]:
                    raise RuntimeError("The Nexus Background elements registration is not the supported layout.")
                registered = list(re.finditer(rows[1][2], registry.read_text(), flags=re.MULTILINE))
                if len(registered) != 1 or not re.match(r"            }\n", registry.read_text()[registered[0].end():]):
                    raise RuntimeError("The Nexus background page stack already has another subpage after Shimeji.")
            for path, text, anchor, before in rows:
                edit = background_hook_edit if path == contents else hook_edit
                results.append(edit(path, text, enable, anchor, before))
        if use_nexus:
            toggle = quick_toggle_edit(self.quick_toggles, (self.current / "src/ChristmasMode.qml").as_uri(), enable)
            if toggle:
                results.append(toggle)
        if use_session:
            source = json.dumps((self.current / "src/ChristmasSession.qml").as_uri())
            session = block("//", f"    Loader {{ source: {source} }}")
            results.append(hook_edit(self.caelestia, session, enable, r"^ShellRoot \{\n"))
        return results

    def write_edits(self, edits):
        done = []
        try:
            for path, before, after in edits:
                if before == after:
                    continue
                if path.read_bytes() != before:
                    raise RuntimeError(f"The configuration changed during setup: {path}")
                mode = stat.S_IMODE(path.stat().st_mode)
                write(path, after, mode)
                done.append((path, before, mode))
        except BaseException:
            for path, before, mode in reversed(done):
                write(path, before, mode)
            raise

    def install(self, use_input, use_nexus):
        output = desktop_check()
        self.preflight()
        page = self.background / "ChristmasPage.qml"
        use_nexus = use_nexus or (page.is_symlink() and os.readlink(page) == str(self.current / "src/ChristmasPage.qml"))
        shell_source = self.caelestia.read_text() if self.caelestia.is_file() and not self.caelestia.is_symlink() else ""
        had_session = "// BEGIN Christmas Overlay\n" in shell_source
        use_session = use_nexus or had_session or bool(re.search(r"^ShellRoot \{\n", shell_source, re.MULTILINE))
        edits = self.edits(True, use_input, use_nexus, use_session)
        for folder in (self.config, self.state, self.unit.parent, self.launcher.parent):
            folder.mkdir(parents=True, mode=0o700, exist_ok=True)
        for filename in ("settings.json", "settings.json.last-good", "mode"):
            path = self.config / filename
            if present(path) and (path.is_symlink() or not path.is_file()):
                raise RuntimeError(f"Use a regular file for {path}")

        files = {name: (ROOT / name).read_bytes() for name in PAYLOAD}
        revision = hashlib.sha256()
        for name in sorted(files):
            revision.update(name.encode() + b"\0" + hashlib.sha256(files[name]).digest())
        identifier = revision.hexdigest()
        relative = f"releases/{identifier}"
        release = self.app / relative
        old_revision = os.readlink(self.current) if self.current.is_symlink() else None
        template = (ROOT / "systemd/christmas-overlay.service.in").read_text()
        # The user's current session env is supplied separately at each start.
        values = {
            "CONFIG_ENV": systemd_arg("CHRISTMAS_OVERLAY_CONFIG_DIR=" + str(self.config)),
            "STATE_ENV": systemd_arg("CHRISTMAS_OVERLAY_STATE_DIR=" + str(self.state)),
            "QUICKSHELL": systemd_arg(safe_path(Path(shutil.which("quickshell")))).replace("$", "$$"),
            "SHELL": systemd_arg(safe_path(self.current / "src/shell.qml")).replace("$", "$$"),
        }
        service = re.sub(r"@([A-Z_]+)@", lambda m: values[m[1]], template).encode()
        old_service = self.unit.read_bytes() if self.unit.is_file() else None
        if old_service is None:
            fragment = run("systemctl", "--user", "show", UNIT, "--property=FragmentPath", "--value").strip()
            if fragment and Path(fragment).resolve() != self.unit.resolve():
                raise RuntimeError(f"A different user unit already uses {UNIT}: {fragment}")
        service_active = active()
        if service_active:
            if use_session and not had_session:
                run("systemctl", "--user", "stop", UNIT)
            elif old_revision != relative or old_service != service:
                raise RuntimeError("Stop Christmas Mode before changing the installed version, then run the installer again.")

        if not self.app.exists():
            self.app.mkdir(parents=True, mode=0o700)
            write(self.owner, MARKER.encode())
        releases = self.app / "releases"
        if releases.is_symlink():
            raise RuntimeError(f"Expected a real release directory: {releases}")
        releases.mkdir(mode=0o700, exist_ok=True)
        if present(release):
            if release.is_symlink() or not release.is_dir() or any(
                    not (release / name).is_file() or (release / name).read_bytes() != value
                    for name, value in files.items()):
                raise RuntimeError(f"The existing release payload has local changes: {release}")
        else:
            with tempfile.TemporaryDirectory(dir=releases) as directory:
                temp = Path(directory) / "payload"
                for name, data in files.items():
                    path = temp / name
                    path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
                    path.write_bytes(data)
                    path.chmod(0o700 if name == "bin/christmas-mode" else 0o600)
                temp.rename(release)
        if old_revision != relative:
            with tempfile.TemporaryDirectory(dir=self.app) as directory:
                next_link = Path(directory) / "current"
                next_link.symlink_to(relative)
                next_link.replace(self.current)
        if old_service != service:
            write(self.unit, service, 0o644)
        run("systemctl", "--user", "daemon-reload")
        settings = self.config / "settings.json"
        if not settings.exists():
            defaults = json.loads(files["config/defaults.json"])
            if output:
                defaults["barMonitors"] = [output]
            with settings.open("x") as handle:
                json.dump(defaults, handle, indent=2)
                handle.write("\n")
        for path, target in self.links.items():
            link(path, target)
        if use_nexus and not self.native_nexus():
            link(page, self.current / "src/ChristmasPage.qml")
        if use_session:
            mode = self.config / "mode"
            if not had_session and service_active:
                write(mode, b"on\n")
            elif not mode.exists():
                write(mode, b"off\n")
        self.write_edits(edits)
        print(f"Installed source in {self.current}\nSettings in {self.config}\nSnow state in {self.state}\nController at {self.launcher}")
        if use_input:
            print("Run hyprctl reload to load the optional middle-button bridge.")
        else:
            print("Run the installer with --with-input to add the optional middle-button bridge.")
        if use_session:
            print("Reload Caelestia to apply the integration. Christmas Mode follows its saved preference.")
        if not use_nexus and self.background.is_dir():
            print("Caelestia Nexus detected. Use --with-nexus to install its optional page.")
        if not use_session:
            print("Run christmas-mode on to start this session.")

    def uninstall(self, remove_data):
        self.preflight()
        if not self.owner.is_file():
            raise RuntimeError("No installation found for these XDG paths.")
        target = self.current / "src/ChristmasPage.qml"
        page = self.background / "ChristmasPage.qml"
        has_nexus = page.is_symlink() and os.readlink(page) == str(target)
        has_input = self.hypr.is_file() and "BEGIN Christmas Overlay" in self.hypr.read_text()
        has_session = self.caelestia.is_file() and "BEGIN Christmas Overlay" in self.caelestia.read_text()
        managed_toggle = self.quick_toggles.is_file() and "// Christmas Overlay: previously park" in self.quick_toggles.read_text()
        edits = self.edits(False, has_input, has_nexus or (managed_toggle and self.native_nexus()), has_session)
        if self.unit.exists():
            run("systemctl", "--user", "stop", UNIT)
        self.write_edits(edits)
        if has_session:
            subprocess.run(["quickshell", "--path", str(self.current / "src/shell.qml"), "kill"],
                           capture_output=True, timeout=10)
        if has_nexus:
            page.unlink()
        for path in self.links:
            path.unlink(missing_ok=True)
        self.unit.unlink(missing_ok=True)
        run("systemctl", "--user", "daemon-reload")
        self.current.unlink(missing_ok=True)
        self.remove_payloads()
        if remove_data:
            for path in [self.config / "settings.json", self.config / "settings.json.last-good", self.config / "mode",
                         *(p for p in self.state.glob("snow*") if re.fullmatch(
                             r"snow(?:men)?-[A-Za-z0-9_.-]+\.json(?:\.recovery)?", p.name))]:
                if path.is_file() and not path.is_symlink():
                    path.unlink()
        else:
            print(f"Kept preferences in {self.config} and snow state in {self.state}.")
        if has_input:
            print("Run hyprctl reload to unload the optional bridge.")
        if has_nexus:
            print("The Christmas page will be removed when Caelestia next loads Nexus.")

    def remove_payloads(self):
        releases = self.app / "releases"
        if releases.is_symlink():
            raise RuntimeError(f"Refusing a symlinked release directory: {releases}")
        for folder in releases.iterdir():
            if folder.is_symlink() or not folder.is_dir() or not re.fullmatch(r"[a-f0-9]{64}", folder.name):
                continue
            entries = list(folder.rglob("*"))
            if any(path.is_symlink() or not (path.is_dir() or path.is_file()) for path in entries):
                print(f"Left a locally modified payload at {folder}.", file=sys.stderr)
                continue
            files = sorted(path.relative_to(folder).as_posix() for path in entries if path.is_file())
            revision = hashlib.sha256()
            for name in files:
                revision.update(name.encode() + b"\0" + hashlib.sha256((folder / name).read_bytes()).digest())
            if revision.hexdigest() != folder.name:
                print(f"Left a locally modified payload at {folder}.", file=sys.stderr)
                continue
            for name in files:
                (folder / name).unlink()
            for path in sorted(entries, key=lambda p: len(p.parts), reverse=True):
                if path.is_dir() and not any(path.iterdir()):
                    path.rmdir()
            if not any(folder.iterdir()):
                folder.rmdir()
        if not any(releases.iterdir()):
            releases.rmdir()
            self.owner.unlink()
            if not any(self.app.iterdir()):
                self.app.rmdir()


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    subcommands = parser.add_subparsers(dest="action", required=True)
    installer = subcommands.add_parser("install", allow_abbrev=False)
    installer.add_argument("--with-input", action="store_true", help="add a marked hook to hyprland.lua")
    installer.add_argument("--with-nexus", action="store_true", help="add a page to a compatible Caelestia Nexus")
    remover = subcommands.add_parser("uninstall", allow_abbrev=False)
    remover.add_argument("--remove-data", action="store_true", help="also delete saved settings, snow and snowmen")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        runtime = Path(os.environ.get("XDG_RUNTIME_DIR", "."))
        if not runtime.is_absolute() or not runtime.is_dir() or runtime.stat().st_uid != os.getuid():
            raise RuntimeError("Run from a logged-in user session with XDG_RUNTIME_DIR set.")
        manager = Installation()
        with (runtime / (NAME + ".lock")).open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.action == "install":
                manager.install(args.with_input, args.with_nexus)
            else:
                manager.uninstall(args.remove_data)
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"Christmas Overlay: {error}")


if __name__ == "__main__":
    main()
