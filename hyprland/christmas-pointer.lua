-- Hyprland 0.57 Lua bridge. The overlay keeps an empty Wayland input region.
-- Hyprland sorts higher order values first, so snow renders before other top-layer surfaces.
hl.layer_rule({ match = { namespace = "^christmas-overlay$" }, animation = "fade", order = 1 })
hl.bind("CTRL+SUPER+C", hl.dsp.exec_cmd('"$HOME/.local/bin/christmas-mode" toggle'), {
    description = "Christmas Overlay: Toggle Christmas Mode",
})

local held, ticks, previous_x, previous_y = false, 0, nil, nil
local drag_timer
local sample_ms = 16
local hold_timeout_ticks = math.ceil(50400 / sample_ms)
local heartbeat_ticks = math.ceil(448 / sample_ms)

local function publish(kind, point)
    local message = string.format("christmas-pointer|%s|%.2f|%.2f", kind, point.x, point.y)
    hl.dispatch(hl.dsp.event(message))
end

local function finish(kind)
    if not held then return end
    held = false
    drag_timer:set_enabled(false)
    publish(kind, hl.get_cursor_pos())
end

drag_timer = hl.timer(function()
    ticks = ticks + 1
    if ticks >= hold_timeout_ticks then
        finish("cancel")
        return
    end
    local point = hl.get_cursor_pos()
    if point.x ~= previous_x or point.y ~= previous_y or ticks % heartbeat_ticks == 0 then
        publish("move", point)
        previous_x, previous_y = point.x, point.y
    end
end, { timeout = sample_ms, type = "repeat" })
drag_timer:set_enabled(false)

hl.bind("mouse:274", function()
    if held then finish("cancel") end
    local monitor = hl.get_monitor_at_cursor()
    if not monitor then return end
    local visible = false
    for _, layer in ipairs(hl.get_layers({ namespace = "christmas-overlay" })) do
        if layer.monitor and layer.monitor.name == monitor.name then visible = true; break end
    end
    if not visible then return end
    local point = hl.get_cursor_pos()
    held, ticks, previous_x, previous_y = true, 0, point.x, point.y
    publish("down", point)
    drag_timer:set_enabled(true)
end, { non_consuming = true, description = "Christmas Overlay: middle-button drag" })

hl.bind("mouse:274", function() finish("up") end, {
    release = true, non_consuming = true, ignore_mods = true,
    locked = true, submap_universal = true,
    description = "Christmas Overlay: release middle-button drag",
})
