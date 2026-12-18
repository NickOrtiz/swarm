# L1: the Linux overlay spike

The approved plan's L1 (`docs/spikes/LINUX.md`), for the Hyprland laptop. Does Mote's desktop app work as a Wayland overlay, and what does it cost on a 2015 MacBook?

## What's prepared (built and checked on macOS)

- **Native side** (`desktop/src-tauri/src/linux.rs`):
  - The overlay is a **layer surface**: overlay layer, anchored to every edge, namespace `mote`, keyboard focus only when clicked. If layer shell isn't available, it says so and keeps an ordinary window. `MOTE_LAYER_SHELL=0` forces that, for comparison.
  - **Click-through by input region:** the page reports what should take clicks and the shell sets the surface's input region. No cursor polling.
  - A **light tray icon** for Waybar.
  - Global shortcuts are tried but never fatal, since Wayland may refuse them; Hyprland binds come in L2.
- **Checking:**
  - The macOS build and self-test are unchanged.
  - The Linux build type-checks from macOS against the same `gtk` and Tauri versions. Linking and running can only be checked on the laptop.

## Run it

1. Charge the laptop, then unplug it for the measurement part.
2. In a Hyprland session, from the repo root, on the `linux-l1-spike` branch:

   ```fish
   bash spikes/linux/l1.sh
   ```

   If anything is missing, it prints the `sudo pacman -S --needed …` line to run, then stops. It never installs anything itself. A first Rust build takes a while on this laptop.
3. When it says, move a window, switch workspace and fullscreen something for 15 seconds. That records which events Hyprland sends: names only.
4. Open the report it names (`spikes/linux/results/L1-….md`), do the hands-on checks at the end, and fill them in.
5. Commit and push the `results/` folder on this branch, and we'll go through it.

## What it records, and what it doesn't

- **Machine:** kernel, Hyprland, WebKitGTK, GTK, layer shell and Mesa versions, the GPU and CPU model.
- **Self-test:** layer shell active or not, the click-through method, whether the page's input region arrived, which renderer draws (and whether WebGL is on the real GPU or software), and summon, dismiss and privacy stop.
- **Hyprland's output shape, redacted:** only the fields the adapter uses. Every window title and class is replaced (`title-0`, `class-0`), and only event *names* are kept. The adapter is then run on it (`tests/hyprland-live.test.ts`) to check the three "L1: check" assumptions:
  - the order of `reserved`;
  - the type of `fullscreen`;
  - stacking.
- **CPU, memory (PSS) and battery power:** summoned (WebGL and Canvas 2D), wandering, and dismissed, against a baseline with Mote not running.

Nothing leaves the laptop. The report is a file you choose to commit.

## Hyprland notes

- **The overlay's namespace is `mote`.** If Mote fades or slides in when summoned, or gets blurred, a layer rule can turn that off. The syntax depends on your Hyprland version, for example `layerrule = noanim, mote` in older configs. Note in the report what you saw before changing anything.
- **It covers the whole monitor, Waybar included** (it ignores bars' exclusive zones). Whether Mote should wander over Waybar or stay below it is one of the hands-on questions.
