# Companionship — Mote as a living desktop creature (approved 2026-12-16)

**Status: director-approved direction (2026-12-16).** Most of it is now built (updated 2026-12-23): see Milestones below for what is and isn't. The numbered items are the plan as approved, with later decisions dated. It comes from the owner's proposal "Swarm — Artificial Life & Desktop Companionship" (2026-12-16), checked against the repository and narrowed. The director approved all 58 suggestions below. Item numbers are kept so decisions can be traced. This document fills in the M9 (Desktop presence) and M10 (Expanded presence) rows of `ROADMAP.md`. It does not replace them or the Spatial track.

Mote should be able to live in four places: **A** the browser Habitat, **B** the webcam Stage, **C** the desktop, and later **D** a small physical device. Most of the value is in the shared parts (autonomy, familiarity, objects, events), which work in all four. Desktop is the riskiest piece and serves only one.

> **Guiding principle:** Mote should be entertaining when it knows nothing, useful when it knows something, and recognizable regardless of what it knows. *(Added to the bible, item 3.)*

## What already existed on 2026-12-16 (item 2)

Big parts of the proposal were already built. Extend them rather than rebuilding them.

| Proposal | Already in the repo |
|---|---|
| Behaviour selector, cooldowns, seeded randomness | `CharacterRuntime.maybeAmbientHabit()` (`src/core/runtime.ts`): a seeded, weighted roll among eligible habits; per-gag and global humour cooldowns; a penalty for dismissed gags; a virtual clock; arbitration |
| Spontaneous comedy | Habits in `src/characters/mote/definition.ts`: `stray-particle`, `zoomies`, `escape`, `juggle`, `doze`, `sneeze`, `hiccups`, `constellation`, plus about 20 seasonal and weather habits gated by `HabitWhen` |
| Ball, hourglass | Catch game and focus timer (`src/play/`); the focus hourglass is made from Mote's own dots |
| Objects made of dots | Display library, gallery and props (`DISPLAYS.md`) |
| Ambient signals | Daypart, holidays and weather already feed habit eligibility (`src/perception/calendar.ts`, `weather.ts`) |
| Camera environment | Stage anchors, companion controller, occupancy (`src/spatial/`, `src/stage/`) |
| Laboratory | Triggers any habit; seeded scenarios; replay; presets |
| Persistence | Versioned, sanitised presets and tuning in localStorage (`src/characters/mote/presets.ts`, `tuning.ts`) |
| Repository events | `src/hosts/browser/github.ts` |

## A. Framing and scope

1. Use the proposal as direction, not a spec. It becomes sub-milestones of M9 and M10, and the existing gates stay.
2. The "already exists" map above is part of this document.
3. The guiding principle goes in the bible (`characters/MOTE.md`).
4. The historical companions (eSheep, Neko, Creatures, Dogz, Shimeji, Desktop Goose, Tamagotchi, Cozmo and others) are lessons only: adopt the quality, not the design. No named recreations. Their main lesson: they felt alive through timing, physicality and habits, not intelligence.

## B. Artificial life (M9.3)

5. **Extend `maybeAmbientHabit`; don't build a new selector.** Replace the flat chance roll with a score: context fit + drive influence + novelty − interruption cost. This puts the 2026-12-11 variety rule ("as long as it's not doing the same things over and over again it will feel more alive") into code.
6. **Drives are moods, not traits.** They nudge the bible's fixed traits up or down for a while. They never change the traits. They are simulated behaviour variables, not claims of feeling. *(Bible.)*
7. **Three drives to start:**
   - **Energy:** time of day, recent activity, rest. Sets how big and how frequent movement is.
   - **Boredom:** how often habits have repeated recently. Pushes toward variety.
   - **Social:** time since the owner last interacted. Pushes toward drifting nearer.
8. **Not drives:** familiarity is memory (section E), and mischief is already a trait plus the humour setting.
9. **Social is capped.** Autonomy never lets Mote seek attention beyond attention-seeking 20. Social affects whether Mote drifts toward you or keeps to itself, never whether it calls for you. *(Bible.)*
10. **Arbitration stays as `BEHAVIORS.md` defines it, with one new layer.** Autonomous play goes between music and ambient activity: privacy stop/sleep > intentional interaction > active task > proactive suggestion > music > **autonomous play** > ambient. The proposal's order (touch above active tasks, no music layer) is rejected.
11. **Habit fields grow only as needed.** First: drive weights, novelty decay, interruptible yes/no. Add more fields only when a behaviour needs them.
12. **Habits can be short stories.** Example: the cursor story, which runs notice → approach → it moves away → follow → lose interest → return. This uses the existing timed steps, not a sequencing engine.
13. **Laboratory:**
    - Live drive meters.
    - Eligible habits with their scores.
    - A plain "why this habit" line.
    - Active cooldowns.
    - A fast-forward clock.
    - Sliders for drive weights, saved like presets.
14. **Tests:**
    - The same seed gives the same choices.
    - A simulated 8-hour run has no repeat loops: no back-to-back repeats, and a cap on each habit per hour.
    - Quiet mode, focus mode and privacy stop always win.
    - Explicit interaction always interrupts.
    - Works offline with no model.
15. **7-day companionship test after M9.3.** The owner keeps a short daily log:
    - What got repetitive?
    - What was distracting?
    - Did I interact without meaning to?
    - Was quiet mode enough?
    - Would I miss it?

    The log decides whether desktop is worth building and which habits to refine.

## C. Comedy and rituals

16. §10 of the proposal is a menu. Each item picked becomes a proposed habit with a description, listed under BEHAVIORS → Proposed until the director reviews how it feels.
17. **Proposed first:**
    - **Failed jump:** tries to reach a ledge, misses, regroups.
    - **Hide and peek:** slips out of view, then peeks back.
    - **Daydreaming:** while resting, dots drift into a recognizable shape and dissolve.
    - **Shadow boxing:** splits into two small opponents, then rejoins.
18. **Later:**
    - **Gift giving:** needs familiarity.
    - **Mimicry:** needs a drawing input.
    - **Photobombing:** Stage only; public footage needs care.
    - **Fishing:** needs window edges.
19. **Every gag follows setup → anticipation → action → reaction → settle.** This is a rule in `BEHAVIORS.md`. Timing and restraint matter more than the number of gags.
20. **Mischief stays inside Mote's own body.** Mote never:
    - moves real windows,
    - touches files without an authorized request,
    - shows fake errors or system dialogs,
    - interferes with typing or steals focus,
    - blocks controls,
    - makes sound without permission.

    It is suppressed in quiet, focus and presentation modes.

    **Desktop control is separate (director decision, 2026-12-17).** Acting on the desktop (focusing a window, moving it to a workspace, tiling it) is a future capability with its own permission. It is off by default and granted per kind of action. Each action happens only on the owner's explicit request or a granted standing permission, is visible as it happens, logged locally, undoable where possible, stopped at once by privacy stop, and never part of a gag. The mischief rule above still holds for play. See `docs/spikes/LINUX.md`.

## D. Objects and habitat

21. Ball and hourglass already exist as performances. The new part is **objects that stay in the world**. Example: a ball lying in the Habitat that Mote sometimes plays with by itself, and that you can click to start catch.
22. **Nest:** a resting spot Mote goes back to for sleep and quiet mode. *(Director, 2026-12-21: made of its own dots, not a separate object that stays in the world. See `NEST.md`.)*
23. **A tiny object registry:** id, purpose, which existing action it triggers (catch, focus, sleep), and which places support it. Objects call existing actions and never get their own logic.
24. Every object has a plain button or keyboard alternative.
25. The larger list (notebook, radio, telescope, lightbulb, calendar, treasure chest) waits until ball, hourglass and nest prove they help.

## E. Familiarity and persistence

26. **A small versioned store,** separate from presets and from the knowledge vault. It holds a favourite toy, the nest location, rough interaction counts, last-seen date and how recently each habit ran. Everyday events never become notes.
27. **Never stored:** audio, video, frames, screenshots, keystrokes, app names, app categories, window titles, or anything about the owner beyond counts and dates.
28. **Visible and erasable:** a panel shows everything stored, with one reset. Invalid or corrupted data falls back to defaults safely. Migrations are tested.
29. **Preferences form slowly and stay inside limits.** A favourite is earned over days. Familiarity never changes bible traits or identity. *(Bible.)*
30. **Coming back after an absence gets a small greeting.** Absence is never punished: no sadness, no guilt, no decay, no chores. *(Bible.)*

## F. Desktop (C, M9.1)

**Summoned mode (director decision, 2026-12-16).** The desktop app sits in the menu bar. Mote isn't on screen and doesn't render until you summon it (click the icon or press a global shortcut). It comes out onto a transparent layer over your screen and works with you there: questions, focus, tuner, notes, Iris. Dismiss sends it back into the icon. The menu offers summon/dismiss, quiet, ears, privacy stop, open the Habitat, Laboratory, quit. Pouring out of the icon and streaming back would be new rituals: proposed, pending director review. Always-on presence comes later and depends on the 7-day test. Window perching was going to wait for it too; the director chose to build it first (2026-12-21), off by default (M9.2 row below).

**Shell risks:** ears use Chrome's on-device speech recognition (`processLocally`, `src/hosts/browser/speech.ts`) and the notes folder uses `showDirectoryPicker`. A Safari-engine shell (Tauri on macOS) almost certainly lacks both; Electron likely has the folder picker but probably not on-device speech. The likely fix is native adapters (Apple's on-device recognition; the shell's own file access). Unverified until the spike.

31. **First, a throwaway spike on macOS** (the director's machine). No commitment to a shell. Cross-platform parity waits.
32. **The spike answers:**
    - Can clicks pass through empty space while Mote itself stays clickable?
    - Does transparency work?
    - Can window positions be read without permission prompts?
    - What does checking window positions repeatedly cost? (macOS has no window-move events.)
    - Can fullscreen and presentations be detected? (Probably only by guessing from the window list.)
    - What are idle CPU and memory with Mote running?
33. **Tauri or Electron is chosen from the spike results.** **Decision (director, 2026-12-17): Tauri.** The spike (PR #14, `docs/spikes/DESKTOP.md`, on that branch) found:
    - **Memory:** Tauri uses about a third of Electron's (about 115 MB against 400 MB summoned).
    - **CPU:** about half a core while summoned in either shell. That cost is Mote's page, not the shell, so it has to come down in the page.
    - **What Tauri needs:** a cursor workaround for click-through (built and measured), a private-API flag for transparency, and native adapters for ears and the notes folder.

    Electron remains the fallback if click-through feels wrong in use.
34. **No special macOS permissions.** *(Replaced 2026-12-21, director: special permissions are fine when a feature needs them, as long as the owner can see everything Mote has access to. See `ASSISTANT.md`. Perching still needs none.)* Window *positions* only, never titles, so no Screen Recording prompt. No Input Monitoring.
    - **App category (director decision, 2026-12-17):** opt-in, Mote may know the focused window's *category* (editor, terminal, browser, notes, media, other), mapped locally from the window's class by a list the owner edits. Mote never sees the raw class or the title, and the category is never stored or sent anywhere. See `docs/spikes/LINUX.md`.
35. **A desktop host adapter owns all native code.** It gives the runtime plain rectangles and events. Mote never knows a surface is a window. Native handles stay inside the adapter.
36. **First desktop demo:**
    - Mote floats and is clickable; clicks pass through everywhere else.
    - A global shortcut and menu-bar controls pause or dismiss it at once.
    - It perches on one window edge, if the spike shows that's cheap.
37. **The browser Habitat stays the main build.** Desktop wraps it and doesn't fork it.

## G. Environment and physics

38. **Four environment types to start:** surface, boundary, occluder, anchor. Portal and the rest come only when needed.
39. **Simple rectangles and hand-made test layouts, no physics engine.** Landing, perching, riding a moving support, falling when support disappears, and a safe fallback spot. Every case can be replayed from a numeric test layout.
40. **The Stage is not reworked in advance.** Its anchors get mapped onto these types only when desktop actually needs the same thing.

## H. Context events (M10.1)

41. **A typed event contract:** source, type, summary, priority, timestamp, expiry, an id for removing duplicates, and the permission it needs. Five types to start: started, completed, failed, attention, approval needed. Validated at the boundary like other external input.
42. **First integration: a Claude Code hook** that sends "task done" to a local listener protected by a token. Local only, nothing hosted. It needs the desktop shell or a tiny local process to receive it. Unknown sources are rejected.
43. **Events never authorize actions.** Mote shows a sign; the owner acts in the real app.
44. **Simultaneous events merge into one** (for example "3 done"). Quiet and focus modes hold them until later.
45. **This starts early, with test events in the Laboratory,** before any real integration.

## I. Ambient signals

46. Keep the signals already built (daypart, weather, holidays). Add **"you're back after a while"** based on idle time.
47. **No typing reactions.** On macOS, even counting keystrokes needs Input Monitoring, a keylogger-class permission. Revisit only if "time since last input" proves readable without that permission.
48. Battery and charging come later, desktop only. Low value, and browser support is patchy.
49. **Meetings and presentations:** Mote retreats or goes quiet. On desktop this is detected by a best guess; a manual toggle exists everywhere.

## J. Webcam (B) and device (D)

50. The webcam keeps its own `SPATIAL.md` track and gates, unchanged. M9.3 autonomy lives in the shared runtime, so it should work on the Stage without extra work.
51. **Device: no work now.** The cheap path later is a Raspberry Pi (or similar) running the static browser build in kiosk mode. No syncing between devices until there's a real need.
52. Mote living in several places at once (M10.2) stays "later". It waits until desktop and familiarity have proved useful.

### Wandering (director decisions, 2026-12-17)

- **Home is top right,** under the menu bar icon Mote comes from. Its answer panel hangs below home. Its buttons and the captions start hidden, every time, and open when asked for (director, 2026-12-22): only Mote is there when it starts.
- **It wanders along the top only, for now.** Later, in the spirit of sheep.exe, it walks the screen edges and interacts with windows: perching on title bars, riding a window you drag, falling when one closes. That needs window positions, so it comes after the desktop spike (items 32, 38, 39).
- **Strolling is an approved habit:** now and then it ambles along the top, lingers, maybe ambles on, and goes home. It stays calm: a couple of minutes at home first, and roughly one stroll every few minutes. The 7-day test tunes this.
- **The cursor story is approved (item 12).** A cursor resting near the top gets noticed: Mote turns curious, walks over cautiously, stops short and looks. If the cursor moves away, it follows briefly, gives up and goes back. A long cooldown keeps this a moment, not a chase.
- **The rules still apply.** It goes home at once when summoned, asked, listening, answering, or in focus or tuning. It stays put while handled, and where it's put down becomes its spot for a while. It never wanders with wandering off (R, or the Wander button), with reduced motion, or when not idle. It never covers controls or takes focus (item 20).

### Continuity: desktop → camera → phone (M10.2 plan, director approved 2026-12-16)

> **Changed 2026-12-22 (`TRAVEL.md`):** every device can stand alone, instead of the Mac being the one home. Connected devices still show one Mote between them. The phone is Android, and Tailscale is the approved route.

Mote isn't the window it's drawn in. It's state that one body at a time is lent: who it is, the current conversation, the running task, its mood, its favourites. Moving between places means passing that state over and playing an exit and an entrance.

- **One home.** The menu bar app on the Mac holds the state, the notes and the conversation. Other places are bodies Mote visits, not copies.
- **One body at a time.** Only one place shows Mote. A handoff passes the state and a baton. If a visiting body loses its connection, Mote comes home after a timeout. Never two Motes, never conflicting memories.
- **Travel you can see.** Mote streams off one screen and streams in on the next, timed to feel like a trip (item 38's portal). It may carry something along: a running focus timer, the answer on show, the ball. The exits and entrances are new rituals: proposed, pending director review.
- **What carries over:** the conversation, a running task, mood, favourites. **What never does:** camera frames, audio, or the notes themselves. A visiting body asks home and gets answers back. The camera rule holds: frames never leave the Mac.

| Hop | Difficulty | How |
|---|---|---|
| Desktop → camera | Easy | Same Mac, same app. The Stage becomes a mode of the menu bar app rather than a separate page (today `stage.html` runs its own world). Mote leaves the overlay and enters the camera picture, which OBS already sends to calls |
| Desktop → phone, at home | Medium | The Mac app serves a phone version over Wi-Fi; pair once with a QR code, and a token keeps others out. A home-screen web app: no app store, no hosted service |
| Phone, away from home | Later | Needs a private route back to the Mac. Tailscale (already in ROADMAP's deferred list) would be the observed need that justifies it. No Swarm cloud service |

**Expected limits (unverified):**
- The phone shows Mote only while it's open; phones suspend web apps in the background.
- Phone ears depend on that phone's on-device speech support; typing always works.
- Phone camera AR is a separate later decision.

**Steps, each useful by itself:**
1. Menu bar app (item 55).
2. The Stage inside the app, with desktop ↔ camera hops. This proves the one-body rule and the travel animation on one machine, with no network.
3. Saving Mote's state: M9.5 familiarity plus the conversation and running task.
4. A phone version over Wi-Fi, with pairing and handoff.
5. Away from home, only if it's actually wanted.

## K. Performance

53. **Rendering:** the frame rate drops when idle (target 15–30 fps) and rendering pauses when hidden. CPU and memory are measured on the director's laptop (the 2020 Intel MacBook in `SPATIAL.md`) during the desktop spike. The proposal's numbers (under 2% idle CPU, for example) are targets, not promises. Ordinary autonomous behaviour makes no external requests.
54. **Stability:** desktop gets an 8-hour check (no growing memory) before M9.1 counts as done.

## L. Order and process

55. **Order (revised 2026-12-16, director decision: summoned menu bar app first):**
    1. Browser prep for desktop (**built 2026-12-16**, see `IMPLEMENTATION.md`, Companion view): a companion view (Mote only, transparent background), "is this point on Mote?", keyboard controls for summon, dismiss, quiet and stop, a lower frame rate when idle, a baseline CPU and memory measurement
    2. Desktop spike (M9.1), about a day, pass/fail numbers set in advance: a menu bar app (Tauri vs Electron) that summons and dismisses the companion view, lets clicks through around Mote, and checks whether ears (on-device speech) and the notes folder work in the shell
    3. Menu bar app build (M9.1), plus native ears and notes adapters if the spike shows they're needed
    4. M9.3 artificial life (may run alongside 1–3), then the 7-day test (it now judges staying out, not the summoned helper)
    5. Environment types (M9.2), objects (M9.4), familiarity (M9.5)
    6. Context events (M10.1; test events may start earlier)
    7. Several places at once (M10.2)
56. This document records the approved direction. Later decisions are added here with dates.
57. The proposal's "read these docs first" instructions aren't repeated here; `AGENTS.md` covers them.
58. **Smallest first step (revised 2026-12-16):** the browser prep in item 55, step 1. M9.3 (items 5–7, 13, 14) may run alongside.

## Milestones

| Milestone | Delivers | Gate |
|---|---|---|
| M9.3 — Artificial life (built 2026-12-21: drives, scoring, novelty, caps, Laboratory, quiet mode, proposed gags, social nearness in wandering; see `IMPLEMENTATION.md`; the 7-day log remains) | Scored habit selection, three drives, novelty memory, Laboratory display and tuning, first proposed gags (item 17) | Seeded replay is identical; 8-hour simulation has no repeat loops; quiet, focus and privacy always win; works offline; 7-day log reviewed |
| M9.1 — Desktop presence | Spike report, then a floating overlay that lets clicks through, menu-bar controls, global shortcut | Clicks pass through empty space; pause or dismiss at once; no special permissions; CPU and memory measured; 8-hour stability; browser build unchanged. **Built 2026-12-17 on macOS and Hyprland**; the 8-hour run remains |
| M9.2 — Environment | Surface, boundary, occluder and anchor; perching, riding, falling, fallback | Perches on a window edge, follows it, recovers when it closes; reproducible from test layouts. **Built 2026-12-21 on macOS** (`IMPLEMENTATION.md`, "M9.2 window perching"), and on Hyprland the same day (L3, first slice), inside the top strip only |
| M9.4 — Objects | Registry, ball lying out, hourglass, nest; plain alternatives | Objects trigger existing actions only; Mote uses them by itself and on request. **Built 2026-12-21/22**: the nest, then the ball and object list |
| M9.5 — Familiarity | Versioned store, slow preferences, return greeting, inspect and reset | Preferences survive restart; corruption recovers; nothing beyond counts and dates stored; identity unchanged. **Built 2026-12-22**, except a movable nest; how it feels needs the director's review |
| M10.1 — Context events | Event contract, local listener with a token, Claude Code hook, merging duplicates | An authorized task-done event shows as a sign; unknown sources rejected; duplicates merged; quiet and focus respected; events never act. **Built 2026-12-21 for Claude Code** (`CHANNEL.md`) |
| M10.2 — Several places | Shared identity and familiarity between places | Each new place solves a real need; no hosted service. **Mac ↔ Linux built 2026-12-22** (`TRAVEL.md`); Android on hold |

## Bible and behaviour changes approved with this document (2026-12-16)

- `characters/MOTE.md`: the guiding principle (item 3); drives are moods under fixed traits, with social capped (items 6, 9); familiarity limits and no guilt for absence (items 29, 30).
- `BEHAVIORS.md`: the autonomous-play layer in arbitration (item 10); the gag structure rule (item 19); four proposed gags (item 17), pending review of how they feel once built.

## Known limitations and open questions

- The desktop facts in items 32–34 and 47 were expectations when written. What the spike and the build found is in `spikes/DESKTOP.md` and `DESKTOP.md`.
- Drive weights and novelty decay are guesses until the Laboratory sliders and the 7-day log tune them.
- Charm and timing are the director's call; automated tests only cover determinism, arbitration and loops.
