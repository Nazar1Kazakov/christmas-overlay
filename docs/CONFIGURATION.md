# Configuration and saved state

[Back to the README](../README.md)

Use `christmas-mode configure KEY VALUE [KEY VALUE ...]` or the [optional Nexus page](INSTALLATION.md#caelestia-nexus). The controller validates typed values, and changes apply live while the service is running.

## Examples

```bash
# Snowfall and crystals
christmas-mode configure snowflakeStyle mixed crystalRatio 0.30 crystalRotation true
christmas-mode configure density 42 fallSpeed 1.0 opacity 0.7

# Wind and atmospheric depth
christmas-mode configure atmosphericDepth true depthIntensity 50 windStrength 25 windGusts true

# Bottom snow and floating-window snow
christmas-mode snow-style powder
christmas-mode set windowSnow on

# Sidebar garland. Replace the names with your hyprctl monitors output.
christmas-mode set garland on
christmas-mode configure barMonitors '["DP-1","HDMI-A-1"]'
```

| Setting | Default | Detail |
| --- | --- | --- |
| `snowflakeStyle` | `mixed` | `classic` or `mixed` |
| `crystalRatio`, `crystalRotation` | `0.30`, `true` | Mixed mode's crystal proportion (0–1) and rotation |
| `density`, `maxParticles`, `fps` | `42`, `120`, `24` | Density, particle cap and snowfall rendering cadence |
| `windStrength`, `depthIntensity` | `25`, `50` | Integer percentages from 0 to 100 |
| `bottomSnowStyle` | `powder` | `classic`, `powder`, `moonlit` or `warm` |
| `windowSnow` | `true` | Let snow collect on suitable floating windows. |
| `plowThreshold`, `plowCooldownSeconds` | `29`, `360` | Automatic trigger height in logical pixels and minimum delay in seconds |
| `pauseOnFullscreen` | `true` | Pause per output when it shows a true fullscreen window |
| `barMonitors` | `[]` at factory reset | JSON list of outputs for the left-edge garland. A fresh install selects the focused output when available. |
| `garlandStyle` | `caelestia` | Use the active Caelestia accents, with warm amber when no palette is available, or choose `rainbow` for multicoloured lights. Also available in Nexus under Christmas → Effects. |
| `garlandTwinkleSpeed` | `2` | Garland twinkle speed from `0.5`× to `4`×, where `1`× is the original speed. |

The shipped [defaults](../config/defaults.json) and [validation schema](../src/settings-schema.json) define the available settings and limits. `barEdge` is fixed at `left`. Set `barMonitors` to `'[]'` to clear the output selection.

Keep `atmosphericDepth` enabled to use the depth controls, `windStrength` and `windGusts`. The basic drift setting (`wind`) also works with atmospheric depth off.

The automatic plow threshold must fit within `maxSnowHeight` and stay more than one pixel above any nonzero `plowResidualHeight`. `initialBallMass` must be at least `minimumBallMass`.

## Files and persistence

| Purpose | User location |
| --- | --- |
| Versioned application | `${XDG_DATA_HOME:-$HOME/.local/share}/christmas-overlay` |
| Settings | `${XDG_CONFIG_HOME:-$HOME/.config}/christmas-overlay/settings.json` |
| Saved snowbanks and snowmen | `${XDG_STATE_HOME:-$HOME/.local/state}/christmas-overlay` |
| User unit | `${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/christmas-overlay.service` |

The overlay can fall back to last-known-good settings or factory defaults if it encounters damaged preferences. Back up the configuration and state directories before a reset if you want to recover your current setup. Stop the overlay before copying saved state for a consistent snapshot.

- `christmas-mode reset-settings` restores factory preferences and keeps snowbanks and snowmen.
- `christmas-mode reset-snow --yes` stops the overlay and clears saved snow and snowmen. Start Christmas Mode again when wanted.

The [normal uninstall](INSTALLATION.md#uninstall) keeps saved data.
