.pragma library

function directory(override, xdg, home, fallback, application = "christmas-overlay") {
    if (override?.startsWith("/")) return override;
    const base = xdg?.startsWith("/") ? xdg : home + "/" + fallback;
    return base + "/" + application;
}
