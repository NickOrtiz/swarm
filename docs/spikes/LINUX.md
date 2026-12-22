# Linux and Hyprland: feasibility, architecture and milestones (proposal)

**Status:** approved by the director, 2026-12-17: the milestone order L0 → L1 → L2 → L3, app category, desktop control as a separate permission (L4), and the control socket for shortcuts. Rules updated in `COMPANIONSHIP.md` (items 20, 27, 34). L0 is built (see `docs/IMPLEMENTATION.md`, "L0: host-neutral desktop contracts"). L1 is done (Tauri plus layer shell, merged 2026-12-18): results below, under "L1 results". L2 is built, and the key bindings work by hand; the Waybar module and suspend still need a look: "L2 results". L3 has started: "L3 results so far". Elsewhere the research is from documentation and existing projects.

**Target:** Arch Linux, Hyprland on Wayland, Waybar, Wofi, Hyprpaper, Hyprlock, Hypridle, Ghostty, Fish, Obsidian, on a 2015 MacBook. The director treats Hyprland as a first-class desktop target and is willing to shape the desktop around Mote.

**Goals:**
- Validate the Linux overlay architecture early, so macOS assumptions don't get built into shared code.
- Keep macOS development moving meanwhile.

## Summary

- **Feasible:** keeping the Tauri app and the shared companion page on Linux looks feasible. Hyprland supports the layer-shell protocol, and a Tauri plugin already makes Tauri's GTK windows into layer-shell surfaces (`tauri-plugin-widgets`: hide the window, then initialise layer shell before it is shown). That is the key risk, and the first thing the spike tests.
- **Better than on macOS:** Linux can do click-through properly. A Wayland surface has an input region, so the window can take clicks only where Mote is, and the shell no longer has to poll the cursor. The page already knows Mote's bounds.
- **Hyprland gives far more than macOS:** an event socket for window, workspace, monitor and fullscreen changes, plus queries for exact window geometry. Mote can react to events instead of polling.
- **Needs a director decision first:**
  - Active-application awareness: COMPANIONSHIP.md says Mote uses window positions only, never titles or app names, and never stores app names or titles (items 27, 34).
  - Desktop control: Mote never moves real windows (item 20).

  Both would need rule changes. A proposal is below.
- **Unknown until measured:** WebGL and battery cost on 2015 hardware. On the 2020 MacBook the app uses about 30% of a core while summoned. Older Intel graphics under WebKitGTK may be slower.

## Findings by question

### 1. Native Wayland: layer shell and transparent surfaces

- **Library:** `gtk-layer-shell` is the GTK 3 library for Wayland's layer-shell protocol. Tauri 2 on Linux uses GTK 3 with WebKitGTK, so it fits. A wrapper crate, `gtk-layer-shell`, exists for Rust.
- **Order matters:** the window must be set up as a layer surface *before* GTK realizes it. `tauri-plugin-widgets` does this with a Tauri window: hide it, `init_layer_shell`, set the layer and anchors, then show it. If that fails, it keeps an ordinary frameless window.
- **Where it works:** the protocol is supported on wlroots compositors, Hyprland and KDE, but not GNOME or X11.
- **What Mote would be:** a layer surface on the `overlay` (or `top`) layer, anchored to the screen edges, with no keyboard focus except while Ask is open. It is transparent through an RGBA visual; Hyprland composites it, and no private API is needed (unlike macOS).
- **Spike checks:**
  - transparency;
  - no blur or shadow from Hyprland's decoration rules (layer rules can turn them off for Mote's namespace);
  - placement over every monitor, or one per monitor;
  - behaviour over fullscreen windows and Hyprlock.

### 2. Click-through by input region, without polling

- **Mechanism:** Wayland surfaces have an *input region*. Outside it, input goes to whatever is below. GTK 3 exposes it (`input_shape_combine_region` on the window), and with layer shell it becomes the surface's input region.
- **Plan:**
  - The page sends Mote's padded bounds whenever they change, a few rectangles at most, plus the panel and buttons.
  - The native side sets the input region to those rectangles.
  - Empty space never takes a click, and nothing polls the cursor.
- **Mote's curiosity about the cursor:** this needs the cursor position when it isn't over Mote. Hyprland can be asked for it (`hyprctl cursorpos`) at a low rate, only while Mote wants to look, and only from the Hyprland adapter.
- **On macOS** there is no input region for a window, so the cursor-polling workaround stays there. The bridge gets a capability flag: input region or cursor polling. The page doesn't care which.

### 3. Hyprland IPC

- **Two Unix sockets:** `$XDG_RUNTIME_DIR/hypr/$HYPRLAND_INSTANCE_SIGNATURE/.socket.sock` for requests (the same as `hyprctl`, with `j/` for JSON), and `.socket2.sock` for events. Older releases used `/tmp/hypr/`.
- **Events** arrive as `EVENT>>DATA` lines. Useful ones:
  - `openwindow`, `closewindow`, `movewindow`;
  - `activewindowv2` (address only);
  - `workspace`/`workspacev2`, `focusedmon`;
  - `monitoradded`/`monitorremoved`;
  - `fullscreen` (0/1, which can repeat, so handle duplicates);
  - `changefloatingmode`.
- **Queries:** `j/clients`, `j/monitors`, `j/workspaces` and `j/activewindow` give geometry (`at`, `size`), workspace, monitor, fullscreen and floating state, plus class and title.
- **Plan:**
  - The adapter subscribes to events and re-queries only what an event touched.
  - It throttles bursts (dragging a window emits many events) and normalises everything before it reaches the runtime.
  - Version differences are handled in the adapter, which is tested against recorded event logs.

### 4. Awareness: windows, active app, workspace, monitor, fullscreen

| Information | Hyprland source | Needs the director's approval? |
|---|---|---|
| Window rectangles, stacking, floating | `j/clients`, move/open/close events | No (positions only, already allowed) |
| Workspace and monitor changes | `workspacev2`, `focusedmon`, `j/monitors` | No |
| Fullscreen (go quiet, step aside) | `fullscreen` event, client `fullscreen` field | No |
| Which window is focused | `activewindowv2` (address only) | No, if only its rectangle is used |
| Active application (class) | `j/activewindow`, `openwindow` data | **Yes**: today's rule is never app names |
| Window titles | same | **Yes**: today's rule is never titles; recommend still no |
| Idle and lock | Hypridle and Hyprlock (D-Bus or hooks) | No (only "away" or "locked", no content) |

**Recommendation:** add only an *app category*, opt-in, mapped locally from the window class by a list the owner edits: `editor`, `terminal`, `browser`, `notes`, `media`, `other`.
- Mote never sees the raw class or title.
- Nothing is stored or sent anywhere.
- This lets Mote behave differently in your editor than in a video, without knowing what you're doing.
- It changes COMPANIONSHIP items 27 and 34, so it needs your approval.

### 5. Hyprland key bindings

- **Recommended:**
  - The app listens on its own local control socket (`$XDG_RUNTIME_DIR/swarm/mote.sock`), owner-only (mode 0600).
  - It accepts a fixed command list: `toggle`, `summon`, `dismiss`, `privacy-stop`, `wander on|off`, `voice on|off`, `status`.
  - A tiny `mote` command-line client sends them, so you bind `SUPER SHIFT, M, exec, mote toggle` in `hyprland.conf`.
  - Explicit, scriptable, and independent of portals.
- **Alternative:** the GlobalShortcuts portal (`xdg-desktop-portal-hyprland`), bound with Hyprland's `global` dispatcher. That's cleaner to configure but has more moving parts. The config syntax also differs by Hyprland version (newer releases use a Lua-style config), so the docs will show both.
- **Tauri's global-shortcut plugin** relies on X11 key grabs, and Wayland doesn't allow those. It isn't used on Linux.

### 6. Waybar

- **Tray:** Tauri's tray uses StatusNotifierItem (libappindicator or Ayatana), which Waybar's `tray` module shows. The menu works as on macOS. The Mac-only template icon becomes a plain icon (light and dark versions).
- **Custom module (richer):**
  - A `custom/mote` module runs `mote status --follow`, which prints one JSON line per change: `{"text": "…", "tooltip": "…", "class": "summoned|away|stopped|listening"}`.
  - `on-click` runs `mote toggle`; `on-click-right` runs `mote privacy-stop`.
  - The class lets your Waybar CSS show privacy and listening indicators, which AGENTS.md requires to be clear.
- Both use the same control socket as the key bindings.

### 7. WebKitGTK: WebGL, resources, battery on a 2015 MacBook

- **The renderer:** WebKitGTK supports WebGL2. Since the 2.4x releases it renders through DMA-BUF and GPU compositing. The companion already draws with WebGL and falls back to Canvas 2D, which on Linux is also accelerated by WebKitGTK's own engine. The Mac finding (Canvas 2D calls replayed in another process) may not carry over, so measure both.
- **Graphics:** a 2015 MacBook has Intel Broadwell graphics (HD 5300/6000 or Iris 6100), which the `mesa` drivers support. Known WebKitGTK issues on some drivers have workaround environment variables (such as disabling the DMA-BUF renderer). The spike records which ones, if any, are needed.
- **To measure, like `desktop/measure.mjs`:**
  - CPU of the app and its WebKit processes;
  - memory;
  - battery drain from `/sys/class/power_supply/BAT0/power_now`, sampled while summoned, wandering, dismissed and asleep, against a baseline with Mote quit.
- **Expectation, unconfirmed:** above the 2020 Mac's 30% of a core. If it's too high, the levers are the calm frame rate (your call), a lower internal resolution for the canvas, and dropping to 15 fps when Mote is still.

### 8. Tauri everywhere, or a dedicated Linux overlay?

- **Preferred:** Tauri plus layer shell, if the spike passes. One app, one bridge, one menu; the Linux adapter adds layer shell, the input region, the control socket and Hyprland IPC.
- **Fallback:** a small dedicated Linux host in Rust: `gtk` 3 with the `webkit2gtk` crate and `gtk-layer-shell`. It loads the same built companion page and speaks the **same bridge contract**: commands in, status and "over Mote" (input rectangles) out. It can share the Rust IPC, socket and adapter code with the Tauri app as a library crate.
- **Why the fallback stays cheap:** everything Mote-specific is already in the page. Keeping the bridge contract host-neutral is the rule that matters.

## Architecture

```
              shared (TypeScript, no platform code)
  ┌─────────────────────────────────────────────────────────┐
  │ runtime / behaviour ← Environment (normalised snapshot  │
  │                       + events, see below)               │
  │ companion page ← DesktopBridge (commands, status, input)│
  └─────────────────────────────────────────────────────────┘
          ▲ environment             ▲ bridge
  ┌───────┴──────────┐   ┌──────────┴───────────────────────┐
  │ desktop adapters │   │ hosts                            │
  │  macOS: window   │   │  Tauri app: macOS overlay +      │
  │   list helper    │   │   menu bar; Linux layer shell +  │
  │  Hyprland: IPC   │   │   tray + control socket          │
  │  (camera: Stage) │   │  browser: none (tab)             │
  └──────────────────┘   └──────────────────────────────────┘
```

### The normalised environment (what Mote consumes)

This is the M9.2 Environment contract, shared by every place. It is plain rectangles and flags in the overlay's own coordinates, with no platform handles and no titles:

- **`surfaces`:** monitors and work areas.
- **`boundaries`:** screen edges, bars.
- **`occluders`:** windows: id (opaque, per session), rect, stacking, floating, fullscreen, focused.
- **`anchors`:** perchable edges, derived from occluders.
- **`context`:**
  - `workspace` (opaque id);
  - `presenting`, `fullscreen`, `locked` and `away` as flags;
  - optionally `appCategory`, if approved.
- **Events:** `occluder.added`, `removed`, `moved`, `focused`; `surface.changed`; `context.changed`.

The camera Stage already derives anchors from perception (`docs/SPATIAL.md`). Desktop windows are another source for the same model, so behaviours like perching, hiding, stepping aside or going quiet are written once.

**Capabilities are explicit.** Each adapter declares what it can provide (event-driven or polled, input region or cursor polling, fullscreen detection, app category). Behaviours check capabilities, never platform names.

### Observation and control are separate capabilities

- **Observation** (read-only), each part opt-in with an indicator in the menu, the Waybar module and the panel:
  - window geometry;
  - focus;
  - fullscreen;
  - workspaces;
  - optionally the app category.
- **Control** (acting on the desktop) is a separate permission, off by default and granted per action type:
  - focus a window;
  - move it to a workspace;
  - nudge or tile it.

  Every control action is:
  - proposed, not taken, unless that action type is granted;
  - visible as it happens;
  - logged locally;
  - undoable where possible;
  - stopped instantly by privacy stop.

  It sits in its own adapter module with its own fixed command list and never receives generated commands (AGENTS.md: no arbitrary AI-generated executable commands).
- **Rule change needed:** COMPANIONSHIP item 20 ("Mote never moves real windows") is a mischief rule and stays for play. Control would add a separate rule: only on your explicit request or a granted standing permission, and never as a gag.

## Dependencies (Arch)

- **To build:** `rust` (or rustup), `base-devel`, `webkit2gtk-4.1`, `gtk3`, `gtk-layer-shell`, `libappindicator-gtk3` (or `libayatana-appindicator`), `librsvg`, `openssl`, `nodejs` and `pnpm`.
- **Already installed:** `xdg-desktop-portal-hyprland` (only needed if we use the portal for shortcuts), Waybar.
- **Crates:**
  - `gtk-layer-shell` (GTK 3);
  - possibly `tauri-plugin-widgets` as a reference rather than a dependency;
  - a small Hyprland IPC client, written in-house (the protocol is plain lines and JSON) rather than a large dependency.
- **No new services, no root, no special permissions.** Hyprland's sockets belong to your user.

## Proposed milestones

**L0 (macOS, now, keeps momentum): make the contracts host-neutral.**
- The bridge reports Mote's input rectangles as well as "over Mote", and gets a capability flag (input region or cursor polling).
- A first version of the normalised `Environment` type, with recorded fixtures (synthetic Hyprland event logs and macOS window lists), and tests that both adapters produce the same snapshot from equivalent layouts.
- No behaviour change on macOS.

**L1 (Linux overlay spike, on the 2015 MacBook).** A pass/fail table like the Mac spike's:
- The Tauri app builds on Arch.
- Layer-shell overlay: transparent, no blur or shadow, above windows, behaves over fullscreen and Hyprlock.
- Input-region click-through.
- Tray in Waybar.
- WebGL works.
- CPU, memory and battery measured: summoned, wandering, dismissed and asleep.
- **Decision:** Tauri plus layer shell, or the dedicated GTK host.

**L2 (Hyprland controls).**
- Control socket and the `mote` command-line client.
- `hyprland.conf` binding examples.
- Waybar `custom/mote` module with status classes and click actions.
- Docs for setting up your desktop around Mote.

**L3 (Hyprland observation, read-only; M9.2 on Linux first).**
- IPC adapter (events plus targeted queries) feeding the normalised environment.
- Fullscreen awareness: go quiet or step aside.
- Follow monitors and workspaces.
- First perch on a window edge, then follow a moved window and recover when it closes: the M9.2 gate, reproducible from recorded layouts.
- The macOS adapter catches up from its window list.

**L4 (later, needs the rule changes above).**
- App category (opt-in).
- Desktop control as a separate permission, starting with one harmless action ("focus that window" on request).

## L1 results (2026-12-17, branch `l1-hyprland-overlay`)

On the 2015 MacBook Pro (Iris 6100), Arch, Hyprland 0.56.2. Requirements and setup: `docs/DESKTOP.md`, "On Arch Linux (Hyprland)".

| Check | Result |
|---|---|
| The Tauri app builds on Arch | ✅ |
| Layer-shell overlay: `overlay` layer, namespace `mote`, below Waybar, sized by its anchors | ✅ first full screen (1280×784 at y=16), now a strip along the top: 1280×420 at y=16 (`hyprctl layers`) |
| Transparent, no blur or shadow | ✅ (screenshot while summoned) |
| Self-test: summon → dismiss → summon → privacy stop → summon | ✅ |
| Input-region click-through: Mote and its controls take clicks, nothing else does | ✅ by hand (director) |
| Typing into Ask | ❌ at first (keyboard mode *none*); changed to *on demand* |
| Tray in Waybar | ✅ menu works; the icon was invisible at first (a black macOS template image on a black bar), now drawn light on Linux |
| Over fullscreen windows | ✅ works, as expected for the `overlay` layer: Mote stays above a fullscreen window, which covers Waybar. The strip keeps its place 16 px down, because Waybar's reserved space still applies while it's hidden. Going quiet or stepping aside over fullscreen is L3's fullscreen awareness |
| Over Hyprlock | ✅ hidden while locked, and now paused: 0% CPU while locked (it was drawing at 60 fps behind the lock before), back as it was on unlock. Tested with a minimal `~/.config/hypr/hyprlock.conf`; there was none before |
| WebGL works | ✅ WebGL2, on the GPU (the web process has the Iris 6100's render node open) |
| Sound | ✅ with `gst-plugins-good`: a `mote-desktop` stream plays through PipeWire, and the output monitor recorded the summon sound (peak about 7,500 of 32,767 at 50% volume). Audio starts without a click (`running`). Without the package, WebKit reports `autoaudiosink not found`, and its audio context stays `suspended` |
| CPU and memory: summoned, wandering, dismissed | ✅ measured, on AC, with the top strip: WebGL about 45% of a core idle and 39–45% wandering, 0.3% dismissed; Canvas 2D about 71%. Full screen it was 54% and 57%. Table in `docs/DESKTOP.md` |
| Battery | ✅ measured (table in `docs/DESKTOP.md`): 12.7 W without Mote, 14.0 W dismissed, 21.2 W summoned idle, 28.8 W wandering. That's 4.7 h of battery without Mote, 2.8 h with it out and idle, and 2.1 h wandering. Dismissed cost 1.3 W, from an audio context left running; that's fixed, and dismissed is now the same as without Mote (12.8 W) |
| Asleep (suspend and resume) | ⏳ not tested; carried into L2. Locking, the nearest case, works |
| **Decision:** Tauri plus layer shell, or the dedicated GTK host | ✅ **Tauri plus layer shell** (director, 2026-12-17). See "L1 decision" below |

**Learned:**
- The `gtk-layer-shell` crate (gtk 0.18) can't link alongside Tauri's gtk 0.19, so the shell declares the few C functions it uses.
- A fixed window size from the builder overrides the anchors (the surface hung 16 px off the screen), so on Linux the builder sets none.
- Linux trays don't tint template images, so the tray icon is recoloured light there.
- A release build needs the Tauri CLI (`pnpm desktop:build --no-bundle`). A plain `cargo build --release` doesn't embed the pages, and its overlay is empty (an early measurement of 0.1% CPU summoned was this).
- **Screen lock:**
  - Hyprland's IPC events have nothing for it, and logind's `LockedHint` stays `no` under Hyprlock.
  - Hyprland's Wayland protocol `hyprland_lock_notify_v1` (the one hypridle uses) reports locks and unlocks reliably.
  - Hiding the overlay makes WebKit mark the page hidden, and the page's loop already stops when hidden.
- **Wandering vs idle:** wandering draws at 60 fps and idle at 30 (`frame-rate.ts`, COMPANIONSHIP item 53), so every stage roughly doubles: about 106% of a core against 62%, and +7.6 W on battery.
  - Earlier `measure.mjs` "wandering" figures were probably of Mote not wandering (before #21, `?wander=quick` was ignored when wandering was saved as off).
  - While Mote is out, Web Audio's threads take about 11% streaming silence between sounds.
- Global shortcuts fail on Wayland, as expected; L2's control socket replaces them.

### Where the CPU goes (2026-12-17)

Per thread, from `/proc`, release build, summoned and idle with WebGL, 20 s samples. This includes Hyprland, which `measure.mjs` doesn't count. Hyprland's baseline is 3.1% without the app.

| Overlay surface (logical px) | App main thread (WebKitGTK UI side) | Web process | Hyprland | Total |
|---|---|---|---|---|
| Full screen, 1280×784 (before) | 32% | 27% | 8.5% | ≈68% |
| **Top strip, 1280×420 (now)** | 19% | 26% | 8.7% | **≈54%** |
| 640×400, top right (experiment) | 11% | 20% | 7% | ≈38% |
| 320×200, top right (experiment) | 8% | 19% | 6.4% | ≈34% |

- **Most of the cost scales with the surface's area, not with Mote.**
  - The app's main thread does almost nothing of its own; its 30% is WebKitGTK putting each frame into the GTK 3 window.
  - The web process has a fixed part, about 19%: Mote's simulation, drawing and WebKit's per-frame work, close to the page's ~16% on macOS.
  - On macOS a smaller canvas gained nothing, because cost followed draw calls. On Linux the surface size is what matters.
- **WebKit's other rendering paths are worse:**
  - `WEBKIT_DISABLE_DMABUF_RENDERER=1`: web process 64%, Hyprland 23%;
  - `WEBKIT_DISABLE_COMPOSITING_MODE=1`: web process 41%.
  
  The default (DMA-BUF) is the one to keep.
- **Dismissed:** 0.1% for the app, and Hyprland back to its baseline.
- **Not yet profiled at the function level:** `perf` isn't installed. The cause inside the UI thread (most likely the GTK 3 path copying each frame through the CPU) is inferred from the size experiment.

**Proposal** (the director approved the top strip, 2026-12-17; it's built):
- Make the layer surface only as big as Mote needs, not the whole screen. Layer-shell margins can move it cheaply.
- **Simplest, now built:** a strip along the top, where Mote lives and wanders (full width, 420 px tall). The page is unchanged.
  - The app's main thread fell from 32% to 19%. The total fell from ≈68% to ≈54%, counting Hyprland.
  - The web process and Hyprland stayed the same: Mote's canvas is 1280×260 either way. In the 640×400 test the canvas itself was smaller too.
- **Tried and reverted:** a box that resized as Mote wandered. It saved CPU (idle ≈50% → 43%), but each resize is animated by Hyprland and shows a blank WebKit frame, so Mote flashed while it walked (`docs/IMPLEMENTATION.md`). Don't resize the overlay while Mote is visible. A separate small surface for the toolbar and panel is the untried alternative.
- Either way, the fixed ~19% in the web process stays. Lowering it is a separate question: frame rate while idle, and the simulation's cost.

## L1 decision: Tauri plus layer shell (director, 2026-12-17)

- **Decided:** keep the one Tauri app on Linux, with the layer-shell overlay, rather than build the dedicated GTK host.
- **Why:** everything L1 asked for works in it:
  - the overlay, transparency and click-through by input region;
  - the tray in Waybar, typing, WebGL on the GPU and sound;
  - fullscreen behaviour, and the lock, with drawing paused.

  The dedicated host would load the same page in the same engine (WebKitGTK), so it wouldn't change the main costs.
- **What it costs:** most of the CPU while Mote is out is the web engine and the canvas, the same in either host:
  - about 50% of a core idle and about 108% wandering, counting Hyprland;
  - on battery, +8.5 W idle and +16 W wandering;
  - nothing measurable while dismissed.

  Lowering it is follow-up work, not a reason to change hosts. The untried ideas are a separate small surface for the controls, and the frame rate and the simulation's cost.
- **Carried into L2:** suspend and resume, and the Linux adapter's Hyprland IPC and control socket.
- **What merging needs:** the shared page changes (audio dozing and resting) checked on macOS. The checklist is in `docs/DESKTOP.md`, "Before merging the Linux branch".

## L2 results (2026-12-21, branch `l2-hyprland-controls`)

On the same machine, built on U2 (`u2-everyday`). Setup: `docs/DESKTOP.md`, "Key bindings and Waybar (L2)". Details: `docs/IMPLEMENTATION.md`, "L2".

| Check | Result |
|---|---|
| U1 (notes) and U2 (everyday actions) build and pass their self-tests on Linux | ✅ no warnings, every `CHECK`. One Linux bug found and fixed: apps on the list didn't open (`gtk-launch` wants `obsidian`, not `Obsidian`). Since the fix, "open Obsidian" opens it (director, 2026-12-22) |
| U2 reminders: the system notification on Linux | ✅ 2026-12-22: a reminder came due and mako showed "Mote: reminder" from `mote-desktop` with its text (director saw it); Mote came out to show it, and the reminder was then cleared |
| Control socket, owner-only, fixed command list | ✅ `$XDG_RUNTIME_DIR/swarm/mote.sock`, folder 0700, socket 0600; unknown commands refused; a live socket isn't taken over, a stale one is cleared |
| `mote` command | ✅ toggle, summon, dismiss, ask, privacy stop, wander/quiet/voice/captions, status; exit statuses for scripts |
| Waybar `custom/mote` with status classes and click actions | ✅ `mote status --follow` streams a line per change and shows "off" while the app isn't running, then picks it up again. ⏳ In the bar itself: hand check |
| `hyprland.conf` binding examples | ✅ in `DESKTOP.md`, in 0.56's Lua and the older syntax. The director's config uses them, and they work (director, 2026-12-21) |
| Docs for setting up the desktop around Mote | ✅ `DESKTOP.md` |
| Asleep (suspend and resume), carried from L1 | ⏳ hand check: summoned and dismissed, then a reminder due during sleep |
| Claude Code's hooks on Linux, over the one channel (after the merge with `main`) | ✅ 2026-12-22. The hooks in `~/.claude/settings.json` call `~/.local/bin/mote hook claude-code`; Claude Code's debug log shows them run on prompt and stop, and the app answers `{"ok":true}`. With "Tell me when Claude Code is done" on and Mote out, the director saw **DONE!** "Claude Code is done in swarm". One bug fixed: turning the setting on failed on a machine with no config folder yet ("Mote can't listen for Claude Code"). "Needs you" too: a `permission_prompt` notification through `mote hook` brought up **YOUR TURN** "Claude Code is asking for permission in swarm" (director). A real session stopping for permission sends the same message, but wasn't tried |

**Learned:**
- The socket's folder mode is the guard, as for Hyprland's own sockets. A peer-credential check would add `unsafe` code for no gain on a one-user laptop.
- The client is a second binary in the same crate (`src/bin/mote.rs`, standard library only). The Tauri CLI builds both, and `default-run` keeps `tauri dev` on the app.
- Privacy stop leaves the socket open on purpose: it's how the owner resumes, as with the tray menu.
- **Testing the hook:** a turn under a minute isn't announced (`WORTH_SAYING_MS`, `src/perception/context-events.ts`), so a quick prompt shows nothing, by design. Use a turn over a minute, or send a bare stop with no start before it: `echo '{"hook_event_name":"Stop","session_id":"test-1","cwd":"'$PWD'"}' | mote hook claude-code`.

## L3 results so far (2026-12-21, branch `l3-hyprland-observation`)

| Check | Result |
|---|---|
| IPC adapter (events plus targeted queries) feeding the normalised environment | ✅ slice 1: `hyprland.rs`, events plus a 4 Hz look (Hyprland sends no event while a window is dragged or resized), only changes sent. Titles and classes never leave it. Seen live: 4 windows |
| L0's assumptions (`reserved` order, `fullscreen` type) | ✅ [left, top, right, bottom]; a number |
| Fullscreen awareness: go quiet or step aside | ⏳ the flag reaches the page, and perching already ignores the desktop over fullscreen. Anything more needs a decision (below) |
| Follow monitors and workspaces | ✅ in the data (workspace switch tested on recorded input). ⏳ Second monitor not tried |
| First perch on a window edge, follow, recover | ✅ enough, by hand (director): within the strip only, by decision (below) |
| macOS adapter catches up | ⏳ |

**Open decisions:**
- **The surface while perching: decided, keep the strip (director, 2026-12-21).** The overlay stays a 420 px strip for CPU (L1), so perching on Linux reaches only edges inside it. The director tried it and found it "working fine enough", and doesn't expect perching to do much on a tiled Hyprland desktop. Growing the surface (about +14 points of a core while Mote is out) isn't planned.
- **Fullscreen awareness outside perching.** Going quiet over a fullscreen video needs the watch running while perching is off: a new kind of observation, so it needs its own opt-in and indicator.

## Decisions (all approved, 2026-12-17)

1. **The milestone order:** approve L0 → L1 → L2 → L3, with L0 done on macOS alongside other work.
2. **Active-app awareness:** approve app *category* (owner-edited list, opt-in, never stored, never titles) as a change to COMPANIONSHIP items 27 and 34, or keep positions only for now.
3. **Desktop control:** approve it as a future, separately permissioned capability (L4), with item 20 kept for play.
4. **Shortcuts:** own control socket plus `exec` bindings (recommended), or the GlobalShortcuts portal.

## Sources

- [tauri-plugin-widgets 0.4.2, Linux source](https://docs.rs/crate/tauri-plugin-widgets/0.4.2/source/src/linux/mod.rs) and [0.5.0](https://docs.rs/crate/tauri-plugin-widgets/0.5.0/source/src/linux/mod.rs)
- [gtk-layer-shell documentation](https://wmww.github.io/gtk-layer-shell), [Rust crate](https://docs.rs/gtk-layer-shell/0.8.2/src/gtk_layer_shell/lib.rs.html), [gtk4-layer-shell (compositor support)](https://github.com/wmww/gtk4-layer-shell)
- [Hyprland IPC](https://wiki.hypr.land/IPC/) ([0.40 page, old socket path](https://wiki.hypr.land/0.40.0/ipc/))
- [Hyprland global shortcuts](https://wiki.hypr.land/0.57.0/configuring/core/binds/globals/), [xdg-desktop-portal-hyprland](https://wiki.hypr.land/hypr-ecosystem/user/xdg-desktop-portal-hyprland/), [Arch wiki: Hyprland](https://wiki.archlinux.org/title/Hyprland)
