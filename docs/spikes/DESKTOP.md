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

## Results (2026-12-17)

Electron 45.8.1 (Chromium 156), in `spikes/desktop-electron/`. Tauri 2 (the system WebKit; a debug build of the tiny Rust side), in `spikes/desktop-tauri/`. Both shells are built the same way: a menu bar item (◍) with no Dock icon; the companion view in a transparent, always-on-top window on every Space; ⌘⇧M to summon or dismiss and ⌥⌘⇧M for privacy stop.

**Measured with one script for both** (`node spikes/measure-shells.mjs`). Each shell is launched on the companion page, left 15 s to settle, then measured for 30 s:
- **CPU:** CPU time used by all of the shell's processes, including Tauri's WebKit helper processes, divided by wall time.
- **Memory:** macOS `footprint` across those processes, the measure Activity Monitor uses.

Load average was 3–7 during these runs.

| | Electron, work-area window | Tauri, work-area window | Electron, top-strip window | Tauri, top-strip window |
|---|---|---|---|---|
| Summoned, idle | 50.9% CPU, 464 MB | 63.6%, 147 MB | 47.3%, 409 MB | 49.3%, 119 MB |
| Summoned, wandering | 50.3%, 456 MB | 54.4%, 117 MB | 44.8%, 387 MB | 46.2%, 111 MB |
| Dismissed | 2.6%, 230 MB | 8.5%*, 86 MB | 1.3%, 147 MB | 0.3%, 88 MB |

CPU is % of one core; this Mac has 4.

\* Tauri's dismissed figure in the first run included its cursor reports, which ran while Mote was hidden. They now pause while dismissed (the strip run).

**Correction:** the first Electron run reported 11% summoned from Electron's own `getAppMetrics`. That figure appears to be divided across the 4 cores; counting CPU time gives about 4× as much. All CPU figures here use CPU time.

| Question | Electron | Tauri | Verdict |
|---|---|---|---|
| Clicks pass through, Mote clickable | Built: clicks pass through while mouse moves are still forwarded, and the page's `hitTest` says when to take clicks | Built with a workaround: Tauri's click-through is all or nothing (the page gets no mouse moves), so the shell reads the cursor about 30 times a second and asks the page. Its cost is in the CPU figures | **Pending:** director to try both |
| Transparency | Built | Built; needs Tauri's macOS private-API flag (fine for a personal app; rules out the Mac App Store) | **Pending:** director to look |
| Window positions without prompts | Shared Swift helper, rectangles and layers only. No prompt when run from the terminal; returned data when run from the shell | Same helper | **Likely pass:** director to confirm no prompt appeared |
| Polling cost (4 Hz) | Median 1.42 ms a read, 95th percentile 9.85 ms, worst 126 ms (a stall under heavy load); helper 0.2% CPU | Same helper | **Pass on CPU;** rare slow reads under load, out of process |
| Fullscreen guess | Built (menu item "Check: is an app fullscreen?"); no false alarm on the ordinary desktop | Same helper, no menu item yet | **Pending:** director to test |
| CPU, summoned | 45–51% of one core | 46–64% of one core | **Fail for both** (≤ 12%). The shell isn't the cause: a strip window barely helps, so the cost is Mote's page itself (the 120 Hz simulation and drawing). See below |
| CPU, dismissed | 1.3–2.6% | 0.3% | **Tauri passes; Electron is just over** (≤ 1%) |
| Memory | 387–464 MB summoned, 147–230 MB dismissed | 111–147 MB summoned, 86–88 MB dismissed | **Electron fails** (≤ 350 MB); **Tauri passes,** at about a third of Electron's memory |
| Summon, dismiss, privacy stop | Menu and shortcuts built | Menu and shortcuts built | **Pending:** director to try |
| Ears | `SpeechRecognition` and the on-device calls exist, but on-device English reports **unavailable** (`install()` not tried: it downloads a language pack) | A `webkitSpeechRecognition` exists, with no on-device mode | **Native ears adapter needed in either shell** (Apple's on-device recognition) |
| Notes folder | `showDirectoryPicker` works | Not available | **Tauri needs a native folder adapter;** Electron doesn't |

### What this means

- **CPU is Mote's cost, not the shell's.** About half a core while summoned, in either shell, on this 2020 Intel MacBook, so neither shell is the fix. The fix is in the page, probably by running the 120 Hz simulation less often when Mote is calm, plus drawing cost. Changing that rate is a director decision (`IMPLEMENTATION.md`, "Companion view").
- **Memory is the difference between the shells.** Tauri uses about a third of Electron's (roughly 115 MB against 400 MB summoned; 88 MB against 150–230 MB dismissed).
- **Electron is simpler where Tauri needs work:** real click-through with forwarded mouse moves, and a folder picker. Tauri needs the cursor workaround (built and costed here), a native folder adapter, and the private-API flag for transparency.
- **Both need a native ears adapter.**

**First look (director, 2026-12-17):** the Tauri shell shows Mote and the ◍ menu bar item, and the motion looks smooth.

**Decision (director, 2026-12-17): Tauri.** Chosen for its memory: about a third of Electron's.

What the choice brings with it:
- **Native code:** an ears adapter (Apple's on-device recognition) and a notes-folder adapter.
- **Click-through:** the cursor workaround.
- **Transparency:** the macOS private-API flag (no Mac App Store).

Still to check by hand, in the real menu bar app: click-through feel, transparency, the shortcuts, fullscreen detection and permission prompts. If click-through turns out laggy or unreliable, Electron (about 400 MB) is the fallback.

## Trying the Tauri shell

1. In the repo root: `pnpm dev`.
2. In `spikes/desktop-tauri/src-tauri/`: `cargo run` (a few minutes the first time). Use a terminal opened after Rust was installed (or run `source ~/.cargo/env` first); an older one says `command not found: cargo`. `SWARM_WINDOW=strip cargo run` tries the smaller window.
3. Do the same checks as for Electron below, except the fullscreen menu item, which only the Electron shell has. Quit from the ◍ menu.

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
