# Installation and removal

[Back to the README](../README.md)

## Requirements

Install these dependencies from your distribution or use the relevant upstream build instructions.

| Required | Detail |
| --- | --- |
| Hyprland | Version 0.57.x with the Lua configuration API. The installer uses `Hyprland` and `hyprctl`. |
| Quickshell and Qt | Quickshell 0.3.1 or newer with Hyprland support and a working Qt 6 Wayland runtime. |
| User services and tools | A running systemd user manager, Bash, Python 3, coreutils (including `realpath`) and util-linux (including `flock`). |
| Git | For cloning or updating the checkout. |

The intended beta target is Arch-based Linux. The original implementation ran on CachyOS with Hyprland 0.57.2 and Quickshell 0.3.1. The portable installer and renderer were tested in an isolated software Wayland session with a simulated Hyprland event stream. See [Compatibility](../README.md#compatibility) for the limits of testing.

The middle-button bridge uses Hyprland's Lua API. Caelestia is optional and its Nexus registration requires a compatible existing background-page layout.

## Choose a setup

Run the installer as your regular user from a terminal inside your Hyprland session.

```bash
git clone https://github.com/Nazar1Kazakov/christmas-overlay.git
cd christmas-overlay
./bin/install.sh
~/.local/bin/christmas-mode on
```

The installer creates a user service and the controller link. When a compatible Caelestia shell configuration is present, it also installs a session hook automatically. Reload Caelestia after installing. The overlay then follows Caelestia's lifetime and remembers the last `on` or `off` choice, even without the optional Nexus page. On other desktops, `on` and `off` control the current session. Add `~/.local/bin` to your shell's `PATH` to use the shorter command in the examples below.

### Middle-button input

```bash
christmas-mode off
./bin/install.sh --with-input
hyprctl reload
christmas-mode on
```

The installer appends one marked hook in your regular `hyprland.lua`. The hook also adds **Ctrl+Super+C** to toggle Christmas and gives the overlay a fade animation. For a custom or symlinked Lua configuration, install the core overlay and put the following hook in the Lua file you manage, then run `hyprctl reload`. Use one hook.

```lua
local data = os.getenv("XDG_DATA_HOME")
if not data or data:sub(1, 1) ~= "/" then
    data = os.getenv("HOME") .. "/.local/share"
end
dofile(data .. "/christmas-overlay/current/hyprland/christmas-pointer.lua")
```

Remove a hand-written hook before uninstalling. To unload a hook, run `hyprctl reload` after removing it.

### Caelestia Nexus

```bash
christmas-mode off
./bin/install.sh --with-nexus
caelestia shell --restart --daemon
christmas-mode on
```

Find the Christmas page under **Nexus → Background elements → Christmas**. Compatible Caelestia Utilities panels also show a snowflake button in **Quick Toggles**. With this integration, Caelestia starts and stops the overlay. The Christmas Mode switch and the CLI commands `on`, `off`, and `toggle` save your choice for future Caelestia sessions, including after a reboot. If the installer flags an unsupported layout, use the core installation and the CLI. You can combine `--with-input` and `--with-nexus` in a single install command. [Nexus troubleshooting](TROUBLESHOOTING.md#nexus-page-missing)

## Update

Run these commands from your original checkout. The installer switches versioned payloads while the service is stopped and retains preferences, snowbanks and previously installed optional integrations.

```bash
christmas-mode off
git pull --ff-only
./bin/install.sh
christmas-mode on
```

For an existing Caelestia integration, you can leave your saved choice as it is. Run the installer, then reload Caelestia to pick up the new version.

## Uninstall

Run the uninstaller from the checkout.

```bash
./bin/uninstall.sh
```

The uninstaller stops the managed service and removes its files, links and marked integration blocks. Preferences and saved snow remain available for reinstall. If you enabled input, remove any hand-written hook and reload Hyprland. The Nexus page is removed when Caelestia next loads Nexus.

To remove your preferences, snowbanks and snowmen as well, run `./bin/uninstall.sh --remove-data`. Back up your settings and state first if you want to restore them later. [Storage locations](CONFIGURATION.md#files-and-persistence)
