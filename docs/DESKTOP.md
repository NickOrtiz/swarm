# Mote on the desktop (the menu bar app)

Mote lives behind its mark (an open ring and a dot) in the macOS menu bar. Summon it and it comes out onto a transparent layer over your screen, along the top. You can click Mote and its panel; clicks everywhere else go to whatever is underneath. Dismiss it and it goes back into the menu bar: hidden, drawing nothing.

Summoned, Mote comes in from the top-right corner, by its menu bar icon. Its buttons (Ask, Hide, Wander, Stop) sit above it, and words and symbols it forms appear under it, right-aligned, rather than in the middle of the screen.

This is M9.1's first build (`COMPANIONSHIP.md` §F; shell chosen in the spike, `docs/spikes/DESKTOP.md` on PR #14). It wraps the companion view and doesn't fork it: the browser build is unchanged.

## Using it

| Do | How |
|---|---|
| Summon or dismiss Mote | ⌘⇧M, or menu → Summon / Dismiss Mote |
| Privacy stop (everything stops at once) | ⌥⌘⇧M, or menu → Privacy stop. Summoning resumes |
| Let it wander along the top, or keep it home | menu → Wander along the top |
| Voice on or off (on to start) | menu → Voice |
| Show the running captions ("Mote wakes up and stretches.") | menu → Captions (off to start). Answers to what you Ask always show |
| Open the Habitat | menu → Open the Habitat (its own window) |
| Quit | menu → Quit Mote |

Ears are listed in the menu but disabled. The desktop needs a native on-device speech adapter, coming next; the system web view has no on-device speech.

## Running it

- **Development:** run `pnpm dev`, then in another terminal `pnpm desktop`. This loads the companion page from the dev server, so page changes reload live. Use a terminal opened after Rust was installed, or run `source ~/.cargo/env` first.
- **The app:** `pnpm desktop:build` builds the web app and then `desktop/src-tauri/target/release/bundle/macos/Mote.app`. Drag it to Applications if you like. It's unsigned, so the first time, right-click → Open.
- **Self-test:** `MOTE_SELFTEST=1 desktop/src-tauri/target/debug/mote-desktop` (or the binary inside `Mote.app/Contents/MacOS/`). It runs summon → dismiss → summon → privacy stop → summon by itself, prints the page's status and whether the overlay shows, then quits.

## How it's built

- **`desktop/src-tauri/`** (Rust, Tauri 2) is the native side. It owns everything native:
  - the overlay window: transparent, always on top, on every Space, the primary display's work area;
  - the menu bar icon (a template image, so macOS tints it for light and dark menu bars), its menu and the global shortcuts;
  - the cursor.
  The app has no Dock icon (`LSUIElement`).
- **`src/hosts/desktop/bridge.ts`** is the page side. It runs only when the shell is there; in a browser it does nothing. Mote's code never knows it's in a window.
- **They exchange plain facts and fixed commands only:**
  - Shell → page: the cursor position, and commands from a fixed list (summon, dismiss, toggle, privacy stop, wander on/off, voice on/off).
  - Page → shell: "the pointer is over Mote" (true/false) and the menu status (summoned, stopped, wander, voice).
  The page may call only these two commands (`desktop/src-tauri/capabilities/default.json`).
- **Click-through:** Tauri's is all or nothing. While Mote is out, the shell reports the cursor about 30 times a second, and the page answers whether it is over Mote or its panel (the companion's existing hit test). The window takes clicks only then.
- **Dismissed or stopped:** the window is hidden and nothing is reported.
- **Privacy stop** hides the overlay at once, without waiting for the page.
- **Transparency** uses Tauri's macOS private-API flag. That's fine for a personal app, but it rules out the Mac App Store.

## Limits (first build)

- **One display:** the overlay covers the primary display only, sized at launch. Changing displays or resolution needs a relaunch.
- **No native ears or notes folder yet:**
  - The system web view has no on-device speech, so the menu's Ears item is disabled.
  - The notes folder picker isn't available in the system web view either, so the Habitat window can't open a notes folder from the desktop app; it works in the browser.
  Native adapters for both come next.
- **Not tested by hand yet:** click-through feel, transparency, the shortcuts with other apps focused, permission prompts and 8-hour stability. The self-test covers summon, dismiss and privacy stop.
- **CPU:** about half a core while summoned on the 2020 Intel MacBook (the spike's measurement; the cost is Mote's page, not the shell). Dismissed, the window is hidden and the page stops drawing.
- **Unsigned:** macOS asks the first time you open it.

## Icons

Both come from Mote's mark, `public/favicon.svg`. To redraw them after changing the mark, run `node desktop/render-icons.mjs public/favicon.svg <folder>` (it uses headless Chrome). Then copy `app-icon.png` to `desktop/` and `tray.png` to `desktop/src-tauri/icons/`, and run `cd desktop && ../node_modules/.bin/tauri icon app-icon.png -o src-tauri/icons`.
