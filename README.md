# Christmas Overlay

**Bring winter to your Hyprland desktop.**

Christmas Overlay draws a live winter scene over your Wayland desktop. Watch snow gather, send a miniature plow through the drifts, or roll three snowballs into a snowman.

[![Linux](https://img.shields.io/badge/Linux-Arch--based-203c56?style=flat-square&logo=linux&logoColor=white)](#compatibility) [![Hyprland 0.57.x](https://img.shields.io/badge/Hyprland-0.57.x-286881?style=flat-square)](#compatibility) [![Quickshell 0.3.1 or newer](https://img.shields.io/badge/Quickshell-0.3.1%2B-3d5b78?style=flat-square)](#compatibility) [![Open source under MIT](https://img.shields.io/badge/open%20source-MIT-376953?style=flat-square)](LICENSE) [![v0.1.0 beta](https://img.shields.io/badge/release-v0.1.0%20beta-815b36?style=flat-square)](https://github.com/Nazar1Kazakov/christmas-overlay/releases/tag/v0.1.0)

![Winter banner with a snowflake crest over a blue mountain ridge and warm lights](docs/media/winter-banner.webp)

[Demo](#demo) · [Quick start](#quick-start) · [Features](#features) · [Controls](#controls) · [Guides](#guides)

## Demo

Watch snow drift over a live Hyprland desktop, a miniature plow clear the snowbank, and three snowballs become a snowman.

https://github.com/user-attachments/assets/0a5186c0-d529-43f6-9929-3ca9beeb2b76

[Full HD download (MP4)](https://github.com/Nazar1Kazakov/christmas-overlay/releases/download/v0.1.0/christmas-overlay-trailer-draft-04.mp4) · [v0.1.0 beta release](https://github.com/Nazar1Kazakov/christmas-overlay/releases/tag/v0.1.0)

## Quick start

Run these commands from a terminal inside your Hyprland Wayland session. The installer uses your normal user account and leaves the overlay stopped.

```bash
git clone https://github.com/Nazar1Kazakov/christmas-overlay.git
cd christmas-overlay
./bin/install.sh

~/.local/bin/christmas-mode on
~/.local/bin/christmas-mode status
~/.local/bin/christmas-mode off
```

Add `~/.local/bin` to your `PATH` to use the shorter `christmas-mode` command. Choose optional integrations during installation or rerun the installer from the checkout while Christmas Mode is off.

- The **core overlay and CLI** use the install command above.
- For **middle-button interaction**, run `./bin/install.sh --with-input` and reload with `hyprctl reload`.
- For **Caelestia integration**, run `./bin/install.sh --with-nexus`, reload Caelestia, and open **Background elements → Christmas**. Christmas Mode remembers your choice and runs with Caelestia.

The flags can be combined. See the [installation guide](docs/INSTALLATION.md) for a manual Lua hook, storage paths, updates and removal.

## Features

- **Snowfall with depth.** Choose classic flakes or a mix with animated crystals. Adjust density, fall speed, opacity, atmospheric depth, wind and gusts.
- **Snow that accumulates.** Each output has a persistent snowbank. Snow also collects on suitable floating windows by default and sheds powder when they move or resize.
- **A working snowplow.** The plow clears the same bank used for snowballs. It can start automatically when enough snow has built up, or you can call it with `christmas-mode plow`.
- **Snowballs and snowmen.** Gather, roll, lift and throw snowballs with the optional middle-button bridge. Make a snowman by stacking three balls from largest to smallest. Snowmen wear a hat and carrot nose, persist across sessions, and can break on a hard impact.
- **Warm sidebar lights.** Enable the animated garland and choose which outputs show it. The garland follows the left edge.
- **Wayland desktop integration.** Quickshell draws a click-through layer per output, with optional pause for true fullscreen and automatic pause for sleeping outputs. Compatible Caelestia Nexus layouts can expose the same settings as the CLI.

## Controls

| Action | Command |
| --- | --- |
| Start, stop or inspect | `christmas-mode on`, `christmas-mode off`, `christmas-mode status` |
| Adjust snowfall | `christmas-mode configure density 42 opacity 0.7` |
| Choose crystals | `christmas-mode configure snowflakeStyle mixed crystalRatio 0.30` |
| Adjust wind | `christmas-mode configure windStrength 25 windGusts true` |
| Disable snow on windows | `christmas-mode set windowSnow off` |
| Call the plow | `christmas-mode plow` |
| Choose a garland output | `christmas-mode configure barMonitors '["DP-1"]'` |
| Restore factory preferences | `christmas-mode reset-settings` |
| Uninstall and keep saved data | `./bin/uninstall.sh` from the checkout |

Use `hyprctl monitors` for your output names. Settings changes apply live while the overlay is running. Factory reset keeps saved snow and snowmen and clears the garland's output selection.

With the mouse bridge installed, hold the middle button near the bottom snowbank and roll sideways to gather snow. Middle-drag to lift, then release to place or throw. **The application underneath can also receive the middle-click.** Pick a clear edge if it uses middle-click for paste or scrolling. [Interaction details](docs/USAGE.md)

## Compatibility

- The beta **targets Arch-based Linux** with Hyprland **0.57.x** and its Lua API, Quickshell **0.3.1 or newer** with Hyprland support and Qt 6 Wayland, a user systemd instance, Bash, Python 3, coreutils and util-linux. Git is used for cloning and updates.
- The **original desktop build** ran on CachyOS with Hyprland **0.57.2** and Quickshell **0.3.1**. The portable installer and release renderer were checked on a private software Wayland compositor with a simulated Hyprland event stream.
- **Beta testing priorities** include native Hyprland fresh installs and compositor presentation timing. Other distributions, compositors and Hyprland versions are outside the tested target.

## Guides

- [Installation, updates and removal](docs/INSTALLATION.md)
- [Everyday use and mouse controls](docs/USAGE.md)
- [Configuration and saved state](docs/CONFIGURATION.md)
- [Troubleshooting and diagnostics](docs/TROUBLESHOOTING.md)
- [Demo playback and downloads](docs/ADD_VIDEO.md)

## Contributing

Issues and small, focused pull requests are welcome. Read the [contribution guide](CONTRIBUTING.md), [report a bug or suggest an idea](https://github.com/Nazar1Kazakov/christmas-overlay/issues/new/choose), or use the [security reporting instructions](SECURITY.md) for vulnerabilities.

## License and credits

Christmas Overlay is [MIT licensed](LICENSE). The crystal textures, winter banner and demo poster are original project artwork. Hyprland, Quickshell, Qt and optional Caelestia integrations use their respective upstream licenses. [Release notes](CHANGELOG.md)
