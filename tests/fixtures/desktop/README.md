# Desktop environment fixtures

Synthetic, hand-written recordings (no real desktop or owner data). One layout is written twice:

- `hyprland-layout.json`: the `hyprctl -j monitors` / `clients` / `activewindow` subset, for a 1440×900 logical display (2880×1800 at scale 2) with a 30 px bar.
- `macos-layout.json`: the same layout as the macOS window helper lists it.

Layout:
- a focused floating terminal at (600, 200), 500×400, in front;
- a tiled editor filling the left of the work area (0, 30), 900×870;
- a third window on another workspace (not visible).

`hyprland-events.txt` is a short event stream (`EVENT>>DATA` lines) for `refreshFor`.

Window titles and classes in the fixtures are deliberately recognisable ("secret-plan"), so the tests can prove they never reach the environment.
