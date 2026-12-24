# Mote on the desktop (the menu bar app)

Mote lives behind its mark (an open ring and a dot) in the macOS menu bar. Summon it and it comes out onto a transparent layer over your screen, along the top. You can click Mote and its panel; clicks everywhere else go to whatever is underneath. Dismiss it and it goes back into the menu bar: hidden, drawing nothing.

Summoned, Mote comes in from the top-right corner, by its menu bar icon. Every start shows only Mote: its buttons and the captions are there to open. Words and symbols it forms appear under it, right-aligned, rather than in the middle of the screen.

This is M9.1's first build (`COMPANIONSHIP.md` §F; shell chosen in the spike, `docs/spikes/DESKTOP.md` on PR #14). It wraps the companion view and doesn't fork it: the browser build is unchanged.

## Using it

| Do | How |
|---|---|
| Summon or dismiss Mote | ⌘⇧M, or menu → Summon / Dismiss Mote |
| Ask Mote from anywhere | ⌃⌘M, or menu → Ask Mote… (it comes out with the Ask box open) |
| Give it your notes | Settings → Notes folder (see Your notes) |
| See everything it can access | menu → What Mote can access… |
| Change anything else | menu → Settings… (see Settings) |
| Privacy stop (everything stops at once) | ⌥⌘⇧M, or menu → Privacy stop. Summoning resumes |
| Let it wander along the top, or keep it home | Settings → Wander along the top |
| Voice on or off (on to start) | Settings → Voice |
| Show the running captions ("Mote wakes up and stretches.") | Settings → Captions (off at every start). Answers to what you Ask always show |
| Show the buttons (Ask, Hide, Wander, Quiet, Stop) | Right-click Mote, or Settings → Buttons above Mote (off at every start) |
| Answer to its name (ears; off to start) | Settings → Answer to its name. Listens only while Mote is out; say "Mote, …" |
| Open the Habitat | menu → Open the Habitat (its own window) |
| Quit | menu → Quit Mote |

## Settings

Menu → **Settings…** (⌘, while the menu is open) has everything that can be turned on or off, and the paired devices. The menu keeps what you want at hand: Summon, Ask, Privacy stop, Quiet, Settings, What Mote can access, the Habitat, Quit. (Director, 2026-12-22.)

The window shows what's true now, also when something was changed with a key or `mote` on Linux. It holds no settings itself: `src/settings.rs` accepts a fixed list of names.

## Travelling between devices

`TRAVEL.md` has the rules. On each computer, with Tailscale on and signed in to the same account:

1. Menu → **Settings…** → Your devices → **Let Mote travel between my devices**. macOS may ask whether Mote may accept incoming connections: allow it.
2. On one of them, **Show a code**. Type it on the other and press **Pair**.
3. Give them names you'd say. "Linux laptop" also answers to "laptop" and "linux".

4. Optional, on both: **Let it travel on its own**. Now and then it follows you to the computer you're using.

5. Optional, on both: **Share Claude Code updates**. Mote tells you wherever it is, and says which computer. Each one also needs "Tell me when Claude Code is done" on, and its hooks set up.

6. Optional, on both: **Share reminders**. One that's due is shown where Mote is. To have Mote bring it to you, turn on step 4 as well.

7. Optional, on both: **Share what Mote remembers**. The counts and dates listed in Settings become the same on each. **Forget all of this** then forgets on both.

Then summon Mote on either one, or say "go to the laptop" or "tell the laptop: back up the photos". A firewall on Linux has to let the Tailscale interface through (port 46683).

**Check it with two copies on one computer:** `(cd desktop/src-tauri && cargo build) && node desktop/travel-check.mjs`, with `pnpm dev` running and Tailscale on. Development builds only; throwaway settings.

## Your notes

Settings → **Notes folder** → **Choose…**, once. Mote then answers from that folder instead of its sample notes, and remembers it after a restart. **Forget it** undoes the choice; your files stay as they are.

- **Save:** "Note: …", "Idea: …", "Take a note that …", "Remember that …". It becomes a new file in `Inbox/`. Mote says so only after the write; **Undo** (or "undo that") takes it back, unless you've changed it since.
- **Open:** "Open it" after an answer (or the button under it), or "Open my note about …". Obsidian must know the folder as a vault: in Obsidian, Open folder as vault, once.
- **What did you do today?** shows the action log. "Clear the action log" empties it.
- **Limits:** see the table in `ASSISTANT.md`. Edits show up within a second or so while Mote is out, and on the next summon otherwise.

## Everyday actions

- **Open things:** "Open GitHub". Mote opens only what's on your list: Settings → What Mote can open → **Edit the list**. One line each, `name = target`: an app, a website, or a folder (optionally `with` an app, for a project in your editor). Saving the file is enough. "What can you open?" lists the names.
  - On Linux an app is found by its desktop file, by file name or by the name it shows (`Obsidian` is `obsidian.desktop`, `Files` is `org.gnome.Nautilus.desktop`), and opened with `gtk-launch`. Websites and folders open with `xdg-open`.
- **Reminders:** "Remind me to stretch in 20 minutes", "Remind me tomorrow at 9 to call the shop". Mote repeats the time it understood; **Cancel** takes it back. "My reminders" lists them; "cancel the reminder about …" removes one.
  - When one is due you get a system notification, and Mote comes out and shows it, with **Snooze 10 min**. It doesn't take the keyboard.
  - During privacy stop or behind the lock screen it waits. If the app was closed or the Mac asleep, it shows late and says when it was due.
  - "Remind me in 10 minutes", with nothing to remember, is still the plain timer.
- **Clipboard:** "Save my clipboard" makes an Inbox note of the copied text.

## Claude Code

Mote can show a sign when Claude Code finishes, gets stuck or needs you.

1. Settings → **Tell me when Claude Code is done**.
2. Add Mote's hooks to Claude Code's settings (`~/.claude/settings.json` for every project). Print them with:
   `desktop/src-tauri/target/release/bundle/macos/Mote.app/Contents/MacOS/mote claude-hooks`
   On Linux: `mote claude-hooks`.

If the app moves, print and replace them again: they hold its full path.

- **"Done" only after a minute or more** of work, so quick replies you're watching don't set it off. Needing you, or stopping with a problem, always shows.
- **Several at once become one sign** ("3 DONE").
- **It waits** through quiet mode, focus, games and answers, and while Mote is away. It never comes out for this. News expires after an hour (15 minutes for "needs you"), or when you return to that session.
- **Privacy stop** refuses news and forgets any that was waiting.
- The hook runs in the background, prints nothing and always succeeds, so it can't hold up Claude Code.

## Ears

Mote can answer to its name in the desktop app, through a small native helper (`desktop/src-tauri/ears/main.swift`, bundled as `mote-ears`). The system web view has no on-device speech of its own.

- **Opt-in:** off until you turn on Settings → Answer to its name (the same setting as the Habitat's ears switch, saved in the app).
- **First use:** macOS asks once for Speech Recognition and once for the Microphone, in Mote's words.
- **When it listens:** only while Mote is out. Dismissing it, putting it to sleep, a privacy stop (⌥⌘⇧M), turning the setting off, saying "Mote, stop listening" and quitting each stop the microphone at once. A privacy stop kills the helper from the native side, without waiting for the page.
- **Indicators:**
  - the "listening" chip by Mote (click it to stop);
  - the menu item reading "Answer to its name: listening";
  - macOS's own orange microphone dot in the menu bar.
- **On-device only:** the helper requires on-device recognition. If this Mac can't recognize the language on-device, it refuses and says why. It never falls back to Apple's servers.
- **Nothing leaves or is kept:**
  - Audio goes from the microphone to the recognizer and nowhere else. Nothing is written to disk.
  - Only text reaches the app. The app rebuilds each event from known fields, cuts text to 300 characters, and hands it to the page as data.
  - The page (`World`) drops every phrase without Mote's name unread, as in the browser.
- **How the pieces fit:**
  - `src/hosts/desktop/ears.ts` fills the same `OpenListener` slot as the browser's on-device listener; `src/app/world.ts` is unchanged.
  - The helper ends a phrase after a 0.9 s pause, and starts the next recognition before ending the last, so there is no deaf gap.
  - `mote-ears --check` reports availability and permissions without asking for any.
- **Linux:** not yet. The menu item says so; a local recognizer is future work.

## Natural voices

Iris and Void can speak with a local speech model (Kokoro) instead of the system's voices. The director chose the voices by ear (2026-12-23): George (`bm_george`) for Iris, Bella (`af_bella`) for Void. Mote has no voice of this kind: it stays nonverbal.

1. Once per computer: `pnpm voice:setup`. It needs [uv](https://docs.astral.sh/uv/) and about 500 MB. `pnpm voice:speed` then says whether the computer is fast enough.
2. Settings → **Natural voices for Iris and Void**. On to start on a Mac, off on Linux. Each computer keeps its own choice.

To hear them: "talk to Void", or "talk to Iris".

- **All on this computer.** The text goes to a helper process and the sound comes back. No network, and nothing is written.
- **The model loads when you open Ask,** and is let go after two quiet minutes (it holds about 470 MB). Privacy stop and quitting end it at once.
- **If it fails or isn't set up,** the system's voice speaks instead.
- **The app only:** a browser tab, the Habitat window and the Stage keep the system's voices.
- **License:** the setup downloads its packages to your computer. One step, turning text into phonemes, uses GPL code (phonemizer, espeak-ng). None of it is in this repository or in the app. Sort that out before ever bundling it.
- **Check it:** `(cd desktop/src-tauri && cargo build) && node desktop/voice-check.mjs`, with `pnpm dev` running. Silent, under a minute.

## Running it

- **Development:** run `pnpm dev`, then in another terminal `pnpm desktop`. This loads the companion page from the dev server, so page changes reload live. Use a terminal opened after Rust was installed, or run `source ~/.cargo/env` first.
- **The app:** `pnpm desktop:build` builds the web app and then `desktop/src-tauri/target/release/bundle/macos/Mote.app`. Drag it to Applications if you like. It's unsigned, so the first time, right-click → Open.
- **Soak test (8 hours, M9.1's stability check):** build the app, close Safari and Mail, then run `caffeinate -dimsu node desktop/soak.mjs`.
  - The release app runs summoned and wandering. Every 20 minutes it dismisses, summons, privacy-stops and summons again, and checks the page answers (the app's `MOTE_SOAK` mode).
  - CPU, memory and processes are sampled every minute.
  - It writes a CSV and a pass/fail summary to `desktop/soak-results/` (git-ignored): the app stayed up, every cycle worked, memory didn't keep growing (after the first hour), CPU didn't drift up, the web process didn't restart, and Mote kept wandering.
  - `SOAK_HOURS=0.1` does a 6-minute trial.
- **Self-test:** `MOTE_SELFTEST=1 desktop/src-tauri/target/debug/mote-desktop` (or the binary inside `Mote.app/Contents/MacOS/`). It runs summon → dismiss → summon → privacy stop → summon by itself, prints the page's status and whether the overlay shows, then quits.

## On Arch Linux (Hyprland)

On Linux the same app runs as a Wayland *layer surface*. This is the L1 spike (`docs/spikes/LINUX.md`), first run on 2026-12-17.

**Tested on**
- 2015 MacBook Pro (MacBookPro12,1): i5-5287U, Intel Iris 6100, 2560×1600 at scale 2.
- Arch Linux, kernel 7.2.11.
- Hyprland 0.56.2 with Waybar.
- Node 26.12, pnpm 12, Rust 1.100.1 (stable, through rustup), WebKitGTK 4.1 2.54.1, gtk-layer-shell 0.10.1.

**Requirements**

| Package | For |
|---|---|
| `nodejs`, `npm`, `pnpm` | the web app (`pnpm install`, `pnpm dev`, `pnpm check`) |
| `rustup`, then `rustup default stable` | building the desktop app |
| `base-devel` | the C toolchain Rust links with |
| `webkit2gtk-4.1`, `gtk3`, `librsvg`, `openssl` | Tauri on Linux |
| `gtk-layer-shell` | the overlay surface (linked directly; the Rust crate doesn't match Tauri's gtk) |
| `libappindicator` (provides `libappindicator-gtk3`) | the tray icon and menu |
| `gst-plugins-base`, `gst-plugins-good` | sound: WebKit plays audio through GStreamer, and without `-good` it reports `autoaudiosink not found` |

All in one go:

```sh
sudo pacman -S --needed nodejs npm pnpm rustup base-devel webkit2gtk-4.1 gtk3 librsvg openssl \
  gtk-layer-shell libappindicator gst-plugins-base gst-plugins-good
rustup default stable
```

**The desktop:**
- A Wayland compositor with the layer-shell protocol is required: Hyprland, another wlroots compositor or KDE. Not GNOME, not X11.
- For the menu, the bar needs a system tray (Waybar's `tray` module).

**Running it:**
- **Development:** the same as on macOS: `pnpm dev`, then `pnpm desktop` (or `desktop/src-tauri/target/debug/mote-desktop`).
  - `MOTE_SUMMON=1` summons Mote 5 s after it starts.
  - `MOTE_SELFTEST=1` works too. It also prints whether the page loaded.
- **The app:** `pnpm desktop:build --no-bundle` builds `desktop/src-tauri/target/release/mote-desktop`. The bundle target, `app`, is macOS-only.
  - Build it through the Tauri CLI like this, not with a plain `cargo build --release`. Without the CLI the web pages aren't embedded: the overlay shows up empty, and the page says `asset not found: companion.html`.

**CPU and memory** (release build, `node desktop/measure.mjs "" 3`, medians of 3, on AC power, 2026-12-17). With the 420 px top strip (now), and the full-screen overlay it replaced:

| | WebGL, strip (now) | Canvas 2D, strip | WebGL, full screen (before) | Canvas 2D, full screen |
|---|---|---|---|---|
| Summoned, idle | 45.4% CPU, 311 MB | 71.2%, 331 MB | 53.9%, 312 MB | 80.7%, 337 MB |
| Summoned, wandering | 39.2%, 303 MB | 70.5%, 327 MB | 56.7%, 325 MB | 79.7%, 336 MB |
| Dismissed | 0.3%, 254 MB | 0.3%, 238 MB | 0.3%, 253 MB | 0.3%, 239 MB |

- **Spread between runs:** wandering with WebGL ranged 38–45% across runs.
- ⚠️ **The "wandering" rows above are probably of Mote not wandering.** They were measured before #21, when `?wander=quick` was ignored if wandering was saved as off. They match idle too closely. Remeasured since (below): wandering draws at 60 fps and costs about 106% of a core against 62% idle.
- **A lost run:** one strip run measured 0.2% "summoned", because Mote never came out. `MOTE_SUMMON` summons at a fixed 5 s after launch, and when the page hasn't loaded by then, the command is lost. The median excludes it. This affects measuring only: summoning from the tray happens long after the page has loaded.

- **What's counted:** CPU is a percentage of one core for the app and every process it started (WebKitGTK's web and network processes). Memory is their PSS.
- **WebGL runs on the GPU:** the web process has the Iris 6100's render node open. WebKit reports the renderer only as "Apple GPU".
- **Not counted:** Hyprland's own cost of compositing a full-screen transparent surface every frame.
**Battery** (release build with the top strip, on battery, screen at full brightness, 2026-12-17):
- **Method:** system power from the battery's current × voltage, every 2 s for 90 s per case. Two rounds in alternating order, which agreed within 0.2 W. The battery is 59 Wh (1,032 cycles, 79% of its design capacity).

| | System power (mean, 2 rounds) | Over Mote not running | Battery life at that rate |
|---|---|---|---|
| Mote not running | 12.7 W | | 4.7 h |
| Dismissed | 12.8 W (14.0 W before the audio fix) | none measurable (+1.3 W before) | 4.6 h |
| Summoned, idle | 21.2 W (median 19.3) | +8.5 W | 2.8 h |
| Summoned, wandering | 28.8 W | +16.1 W | 2.1 h |

- **Why wandering costs much more than idle:** the frame rate. `src/app/frame-rate.ts` draws at 30 fps when Mote is awake and still, and at the full 60 whenever it moves; the page's own counter confirms it.
  - Remeasured per thread (release, summoned, after #21):
    - page JavaScript 18% → 38%;
    - WebKit's compositor 6% → 12%;
    - the app's main thread 17% → 40%;
    - Hyprland 8.5% → 12%.
  - The hardware agrees: CPU clock 2.6 → 2.95 GHz, GPU clock about 500 → 670 MHz, and the GPU asleep (RC6) 36% → 19% of the time.
  - Idle also includes about 11% for Web Audio threads streaming silence between sounds. The audio rests only while Mote is away.
- **Dismissed used to cost 1.3 W,** although its CPU was 0.3%. The cause was the audio context, left running while Mote was away. It streamed silence nonstop, and three WebKit audio threads woke about 350 times a second each.
  - Now the audio rests while Mote is away (`SoundPlayer.rest()`): on dismiss, privacy stop, and while the page is hidden. Wakeups while dismissed fell from 1,118 a second to 28.
  - Remeasured, two alternating rounds: 12.79 W dismissed against 12.74 W without Mote.
  - While summoned, the audio still streams silence between sounds (about 800 wakeups a second); resting it between sounds isn't built.

- **Compared with macOS:** the 2020 Intel MacBook used about 30% with WebGL. This 2015 machine uses about 40–45% while summoned with the strip, plus about 5.5% in Hyprland. Dismissed, it is as cheap as on the Mac.


**How it differs from macOS**
- **The overlay:** a layer surface on the `overlay` layer, namespace `mote` (for `layerrule`s), on the focused monitor below Waybar. Nothing sizes it from a "primary display" (Wayland has none).
  - It's a strip along the top, 420 px tall, not the whole screen. Mote and everything it shows live there: its canvas is 260 px tall, and its panel ends by about 360 px at its tallest.
  - The strip is for CPU: on Linux the overlay's cost grows with its area (`docs/spikes/LINUX.md`, "Where the CPU goes").
- **Click-through:** by input region (`?clicks=region`). Only Mote and its visible controls take clicks; the shell never polls the cursor.
- **The screen lock:** while the session is locked (Hyprlock, or any lock screen), the overlay is hidden and Mote draws nothing: 0% CPU, against about 50% summoned. It comes back as it was on unlock. The app learns of locks from Hyprland's `hyprland_lock_notify_v1` protocol (`desktop/src-tauri/src/lock.rs`); on other compositors Mote keeps drawing while locked.
- **The keyboard:** *on demand*. The surface takes the keyboard when you click into it (Ask's text box) and gives it back when you click elsewhere.
- **Shortcuts:** the global shortcuts (⌘⇧M, ⌥⌘⇧M) don't work on Wayland. Bind keys in Hyprland to the `mote` command instead (below).

### Key bindings and Waybar (L2)

The app listens on a local socket, `$XDG_RUNTIME_DIR/swarm/mote.sock` (`CHANNEL.md`). Only your user can open it: the folder is 0700 and the socket 0600, and a folder open to others is refused. The `mote` command sends it one command and prints the answer.

| Command | Does |
|---|---|
| `mote toggle` | Summon or dismiss (as the tray's first item; after privacy stop, it resumes and summons) |
| `mote summon`, `mote dismiss` | One way only, for scripts |
| `mote ask` | Summon with the Ask box open |
| `mote privacy-stop` | Privacy stop |
| `mote wander on\|off`, `quiet on\|off`, `voice on\|off`, `captions on\|off`, `buttons on\|off` | As the tray's check items |
| `mote status` | One JSON line in Waybar's format |
| `mote status --follow` | A line now and one at each change. Keeps running, and shows "off" while the app isn't running |

- **Nothing else is accepted.** No command opens, reads or runs anything, and no text is passed on to Mote.
- **Privacy stop doesn't close the socket:** it's how you resume, as the tray menu is.
- **Exit status:** 0 done, 1 refused, 2 not a command, 3 Mote isn't running.
- **The socket after a crash:** if the app is killed, the socket file stays until the next start, which clears it. A second copy of the app doesn't take over a socket that still answers.

**Install** (once, after `pnpm desktop:build --no-bundle`). Links, so a rebuild needs no reinstall:

```sh
ln -sf "$PWD/desktop/src-tauri/target/release/mote" ~/.local/bin/mote
ln -sf "$PWD/desktop/src-tauri/target/release/mote-desktop" ~/.local/bin/mote-desktop
```

**Hyprland** 0.56 and later (`~/.config/hypr/hyprland.lua`):

```lua
hl.on("hyprland.start", function ()
   hl.exec_cmd("mote-desktop")
end)

hl.bind("SUPER + SHIFT + M",       hl.dsp.exec_cmd("mote toggle"))
hl.bind("SUPER + CTRL + M",        hl.dsp.exec_cmd("mote ask"))
hl.bind("SUPER + SHIFT + ALT + M", hl.dsp.exec_cmd("mote privacy-stop"))
```

Older releases (`hyprland.conf`):

```ini
exec-once = mote-desktop
bind = SUPER SHIFT, M, exec, mote toggle
bind = SUPER CTRL, M, exec, mote ask
bind = SUPER SHIFT ALT, M, exec, mote privacy-stop
```

- These match the macOS shortcuts. Check for a clash first: the stock config binds SUPER + M to exiting Hyprland, so a missed Shift ends the session. Moving the exit bind is worth it.
- `mote ask` brings Mote out with the keyboard in Ask, on the surface's *on demand* keyboard.

**Waybar** (`~/.config/waybar/config.jsonc`): add `"custom/mote"` to a `modules-` list, and:

```jsonc
"custom/mote": {
  "exec": "mote status --follow",
  "return-type": "json",
  "on-click": "mote toggle",
  "on-click-middle": "mote ask",
  "on-click-right": "mote privacy-stop",
  "tooltip": true
}
```

- **The text** is ● out, ○ away, ⊘ privacy stop, ◉ listening, and empty while the app isn't running.
- **The classes** are for your CSS. The first is one of `summoned`, `away`, `stopped`, `listening` or `off`; `quiet` and `locked` are added when they apply. AGENTS.md wants privacy and listening to be clear, so give those two a look of their own:

```css
#custom-mote { padding: 0 8px; }
#custom-mote.away { color: #767676; }
#custom-mote.stopped { color: #000000; background: #e6e6e6; font-weight: bold; }
#custom-mote.listening { color: #ffffff; font-weight: bold; }
```

- The tray icon still works alongside it, for the full menu.

**Status:** see the L1 table and the L2 results in `docs/spikes/LINUX.md`.

## Before merging the Linux branch (macOS check)

**Done 2026-12-21 on the 2020 Intel MacBook (after the merge): passed.** `pnpm check` (55 files, 658 tests), `pnpm desktop:build` with no Rust warnings, the self-test (all 8 `CHECK` lines), and the director's hand checks (menu bar icon, summon/dismiss, Wander, Ask, click-through, sound after the 1.5 s doze, privacy stop). The list stays for later shared changes.

The Linux work (`l1-hyprland-overlay`) changes code the Mac app shares. What to check, about 10 minutes:

1. **Build and tests:** `git pull`, `pnpm install`, `pnpm check`, then `pnpm desktop:build`. It should build with no new Rust warnings. The Linux-only code is behind `cfg(target_os = "linux")`, but the tray icon and the window setup were touched.
2. **Self-test:** run `MOTE_SELFTEST=1` with the binary inside `Mote.app/Contents/MacOS/`. Every `CHECK` line should pass; the lock steps run only on Linux.
3. **By hand, in the app:**
   - The menu bar icon looks as before (a template image, dark or light with the menu bar).
   - Summon, dismiss, Wander, and Ask (typing) work. Clicks pass through everywhere except Mote and its controls.
4. **Sound, the main change for the Mac:** the audio now switches off 1.5 s after each sound, and while Mote is dismissed.
   - Summon: the sound plays.
   - Wait 5 s, then click Mote or Ask: the next sound plays in full, not clipped at the start.
   - Dismiss, then summon again: the sound plays.
   - Privacy stop: any sound stops at once.
5. **In a browser tab** (`pnpm dev`, open `/companion.html`): after a click, sounds play. Hide the tab and come back: sounds still play.

If a sound is clipped after the pause in step 4, the 1.5 s doze is too short for macOS's audio wake-up. Tell me and I'll lengthen it or turn it off on the Mac.

## How it's built

- **`desktop/src-tauri/`** (Rust, Tauri 2) is the native side. It owns everything native:
  - the overlay window: transparent, always on top, on every Space, the primary display's work area;
  - the menu bar icon (a template image, so macOS tints it for light and dark menu bars), its menu and the global shortcuts;
  - the cursor.
  The app has no Dock icon (`LSUIElement`).
- **`src/hosts/desktop/bridge.ts`** is the page side. It runs only when the shell is there; in a browser it does nothing. Mote's code never knows it's in a window.
- **They exchange plain facts and fixed commands only:**
  - Shell → page: the cursor position, commands from a fixed list (summon, dismiss, toggle, privacy stop, wander, voice, captions and ears on/off), and what the ears heard (see Ears).
  - Page → shell: "the pointer is over Mote" (true/false), the menu status (summoned, stopped, wander, voice, captions, ears, listening), and start or stop the ears.
  The page may call only these commands (`desktop/src-tauri/capabilities/default.json`).
- **Two click-through methods,** declared by the shell with `?clicks=`. The page doesn't care which:
  - `cursor`: the default, used on macOS (described next);
  - `region`: for Wayland. The page reports the rectangles that should take clicks (Mote and its visible controls), rounded outward to an 8 px grid, sent only on change and at most 20 times a second. The shell makes them the surface's input region, with no cursor polling (`docs/spikes/LINUX.md`).
- **Click-through on macOS:** Tauri's is all or nothing. While Mote is out, the shell reports the cursor about 30 times a second, and the page answers whether it is over Mote or its panel (the companion's existing hit test). The window takes clicks only then.
- **Dismissed or stopped:** the window is hidden and nothing is reported.
- **Privacy stop** hides the overlay at once, without waiting for the page.
- **Transparency** uses Tauri's macOS private-API flag. That's fine for a personal app, but it rules out the Mac App Store.

## Limits (first build)

- **One display:** the overlay covers the primary display only, sized at launch. Changing displays or resolution needs a relaunch.
- **Notes in the Habitat window:** the notes folder reaches Mote on the desktop only; the app's Habitat window still shows the sample notes.
- **Ears:** macOS only. The helper is unsigned (fine for a personal build).
- **Not tested by hand yet:** click-through feel, transparency, the shortcuts with other apps focused, ears with a real microphone (the permission prompts, recognition, the orange dot), and the full 8-hour soak. The self-test covers summon, dismiss and privacy stop.
- **CPU:** about 30% of one core while summoned on the 2020 Intel MacBook, idle or wandering (it was about 46% before Mote drew with WebGL; see below). Dismissed: about 0.2%, the window hidden and nothing drawn.
- **Unsigned:** macOS asks the first time you open it.

## CPU and how to measure it

`node desktop/measure.mjs [binary] [runs]` launches the app summoned (`MOTE_SUMMON=1`), idle and wandering, with WebGL and with Canvas 2D (`MOTE_QUERY` passes page options such as `&renderer=canvas`). It alternates runs and prints medians: CPU time of the app and its WebKit processes, and memory. By default it measures the release `Mote.app`.

Release app, 3 runs each (2026-12-17):

| Summoned | WebGL (now) | Canvas 2D (before) |
|---|---|---|
| Idle | 30.4% CPU, 164 MB | 46.5%, 130 MB |
| Wandering | 30.6%, 167 MB | 45.4%, 129 MB |

**Where it went (debug build, per process):**
- **Canvas 2D:** WebKit's GPU process took about 20% and the page about 17%. Every Canvas 2D call (several per dot, thousands per frame) is recorded in the page and replayed in the GPU process.
- **WebGL:** the GPU process fell to about 7%.

**What's left:**
- **Mote's simulation:** about 4% (timed inside the page).
- **Planning and drawing:** about 2–3%.
- **WebKit's per-frame work:** the rest of the page's ~16%.
- **The app process:** about 8%.

**Tried and dropped (measured, no gain):**
- **A canvas only as big as Mote:** no gain, because cost follows draw calls, not pixels.
- **Sleeping on a timer between slow frames:** clearly worse (≈43% against ≈30%). WebKit pays more to stop and restart its display timer than to wake every frame.
- **Fewer cursor reports while the pointer is still:** no difference.

## Icons

Both come from Mote's mark, `public/favicon.svg`. To redraw them after changing the mark, run `node desktop/render-icons.mjs public/favicon.svg <folder>` (it uses headless Chrome). Then copy `app-icon.png` to `desktop/` and `tray.png` to `desktop/src-tauri/icons/`, and run `cd desktop && ../node_modules/.bin/tauri icon app-icon.png -o src-tauri/icons`.

## Perching

Off by default. Turn it on in Settings with "Perch on window edges" (macOS only for now). While it's on and Mote is out, the app runs `mote-windows`, a small helper bundled next to the ears. It lists on-screen window rectangles about 4 times a second. It sees no titles and no app names, and it needs no permission. The page gets those rectangles as plain numbers. Dismissing Mote, privacy stop, turning perching off, or quitting stops the helper. While perching, the overlay's drawing surface covers the screen instead of the top strip. Clicks still pass through everywhere except Mote. Details and what has been checked are in `IMPLEMENTATION.md` under "M9.2 window perching".

**On Linux (Hyprland, L3, first slice).** The same menu item works under Hyprland. No helper is involved: the app reads Hyprland's own sockets (`desktop/src-tauri/src/hyprland.rs`). It reads windows, monitors and workspaces, and which window has focus. It never reads titles or app classes, and it ignores event contents.
- **Updates:** a window opening or closing, fullscreen or a workspace switch refreshes at once. Hyprland sends no event while a window is dragged or resized, so it also looks 4 times a second, and the page hears only when something changed.
- **Mote perches only inside the top strip** (420 px). The overlay doesn't grow while perching on Linux, which saves CPU (decided 2026-12-21, `docs/spikes/LINUX.md`, "L3"). On a tiled desktop that's the top row of windows.
- Off by default, and it stops with dismiss, privacy stop, turning perching off or quitting, as on macOS.
