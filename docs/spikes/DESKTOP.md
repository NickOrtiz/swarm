# Desktop spike (M9.1): Electron vs Tauri on macOS

This is a throwaway spike, not the menu bar app. It answers the questions in `COMPANIONSHIP.md` §F (items 31–34) on the director's machine, so the shell can be chosen from evidence. The spike code lives in `spikes/` with its own dependencies, so the browser build is unchanged.

**Machine:** 2020 13" MacBook Pro, Intel i5-1038NG7 (4 cores), built-in Retina display, macOS 26.7.

## Pass/fail, set before measuring

| Question | How it's tested | Pass |
|---|---|---|
| Clicks pass through empty space, Mote stays clickable | The director clicks a window behind the overlay, then clicks Mote | Both work every time, with no lag you'd notice |
| Transparency | The overlay over a busy desktop | No backdrop, frame or shadow; only Mote and its panel show |
| Window positions without permission prompts | A native helper lists on-screen windows (bounds and layer only, never titles or app names) | Works with no macOS permission prompt |
| Cost of polling window positions | The helper times each call, and its own CPU at 4 polls a second is sampled | ≤ 2 ms a call; ≤ 1% of one core at 4 Hz |
| Fullscreen and presentations | A guess from the window list: a normal-layer window covering a whole display | Detects a fullscreen app the director opens; no false alarm on the ordinary desktop |
| Idle CPU and memory | Every shell process sampled for 30 s each, summoned (idle, wandering off) and dismissed | Summoned ≤ 12% of one core; dismissed ≤ 1%; memory ≤ 350 MB in total |
| Summon, dismiss, privacy stop | Menu bar menu and a global shortcut | Each acts at once; privacy stop stops everything |
| Ears in the shell | Probe: does on-device speech recognition exist and say it's available? | Recorded either way: decides whether a native ears adapter is needed |
| Notes folder in the shell | Probe: does the folder picker exist? | Recorded either way: decides whether a native folder adapter is needed |

The CPU budget is relative to the browser baseline on this machine (`IMPLEMENTATION.md`, "Companion view": summoned busy 9–17% of the main thread in headless Chrome). The proposal's "under 2% idle" target is for later, after the simulation cost is reduced.

## Results: Electron (2026-12-17)

Electron 45.8.1 (Chromium 156). Shell: `spikes/desktop-electron/`. Automatic numbers come from `npm run probe` (30 s each), memory from macOS `footprint` (Activity Monitor's measure) with the shell running alone. The machine was under heavy unrelated load during the run (load average 30–100), so CPU and timing figures are pessimistic.

| Question | Result | Verdict |
|---|---|---|
| Clicks pass through, Mote clickable | Built: the window ignores clicks with forwarded mouse moves; the page reports when the pointer is over Mote or its panel (the companion's existing `hitTest`) and the shell takes clicks only then | **Pending:** director to try |
| Transparency | Built: transparent, frameless, no shadow, always on top (floating level), on every Space including fullscreen ones | **Pending:** director to look |
| Window positions without prompts | The Swift helper reads 11 on-screen windows (rectangles and layers only); no prompt appeared when run from the terminal, and it returned data when run from the shell | **Likely pass:** director to confirm no prompt appeared |
| Polling cost (4 Hz, 30 s) | Median 1.42 ms a call, 95th percentile 9.85 ms, worst 126 ms (one stall under load); helper CPU 0.2% of one core | **Pass on CPU; mixed on time:** typical calls pass, the tail doesn't under this load. Polling off the main thread (in the helper) keeps stalls away from Mote |
| Fullscreen guess | Built: a normal-layer window covering a whole display. No false alarm on the ordinary desktop | **Pending:** director to test with an app in fullscreen (menu: "Check: is an app fullscreen?") |
| Idle CPU | Summoned, idle: mean 11.1%, peak 19.3% of one core. Summoned, wandering: mean 9.0%, peak 16.0%. Dismissed: mean 0.3%, peak 0.5% | **Pass** (≤ 12% summoned, ≤ 1% dismissed), barely when summoned |
| Memory | Full work-area window: 459 MB, of which 103 MB graphics (the Retina full-screen transparent surface). Top-strip window: 371 MB, 18 MB graphics | **Fail** (≤ 350 MB), close with the strip window. Most of it is Chromium's own baseline |
| Summon, dismiss, privacy stop | Menu bar item (◍) and shortcuts: ⌘⇧M summon/dismiss, ⌥⌘⇧M privacy stop. Each calls the companion's existing functions | **Pending:** director to try |
| Ears | `SpeechRecognition` exists, and so do the on-device `available`/`install` calls, but on-device English reports **unavailable**. `install()` was not tried (it would download a language pack) | **A native ears adapter is likely needed** (Apple's on-device recognition), unless `install()` works in Electron |
| Notes folder | `showDirectoryPicker` exists | **Pass:** no native folder adapter needed in Electron |

## Results: Tauri

Not run yet: building Tauri needs the Rust toolchain, which isn't installed on this machine.

## Trying the Electron shell

1. In the repo root: `pnpm dev`.
2. In `spikes/desktop-electron/`: `npm install`, `npm run helper` (builds the window helper with Xcode's Swift), then `npm start`.
3. Look for ◍ in the menu bar. Mote appears along the top of the screen.
4. Check, and note anything odd:
   - Click a window behind the empty parts of the overlay: it should get the click.
   - Click Mote, then its panel buttons: they should respond.
   - Look for any backdrop, frame or shadow.
   - Press ⌘⇧M twice (dismiss, summon) and ⌥⌘⇧M (privacy stop), with another app focused.
   - Put an app in fullscreen, then choose "Check: is an app fullscreen?" from the ◍ menu.
   - Did macOS ask for any permission at any point?
5. Quit from the ◍ menu. `SWARM_WINDOW=strip npm start` tries the smaller window.
