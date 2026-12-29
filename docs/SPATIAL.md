# Spatial embodiment — Mote in the room (proposed 2026-12-10)

**Status: approved direction (2026-12-10); building from S0.** It comes from the owner's milestone draft "Spatial Embodiment" and the "Spatial Embodiment POC" (2026-12-10), merged with the existing architecture and display ideas. Guiding principle (owner): *the character should not appear to be displayed on the screen; it should appear to exist in the room.*

## What the owner wants

- **See it on screen**, and send the same composited picture to OBS for recording and streaming, and to Zoom and Google Meet calls.
- **Mote sees the owner** and interacts with them and the room: it hovers by a shoulder, follows, goes behind them (hidden by their body), explores the background (getting smaller), comes back when called, and turns into Iris or Void in place.
- **Cameras:** the laptop webcam now; later a Sony ZV-E10 or an external webcam. Always stationary.
- **Environment-agnostic:** no hand-placed room anchors needed for the demo. Anchors come from perception; manual anchors are only a production override.
- No projector or physical displays.

## Two drafts, one plan

The milestone draft lists hand-configured anchors (desk, shelf…). The POC says nothing may depend on them. **Proposed resolution:** anchors are **derived from perception by default** (body-relative ones from pose; "background region" ones from scene depth). **Manual anchors are an optional director override** for predictable productions: pin "desk" here and the character goes there when told. Both feed the same spatial model.

## Constraint that shapes everything: this laptop

The current machine is a **2020 Intel MacBook Pro (Core i5-1038NG7, integrated Iris Plus graphics)**, not Apple Silicon. Budget:

- **Pose and person segmentation every frame:** realistic. These are small, real-time models built for this.
- **Scene depth every frame:** not realistic here. But **the camera is stationary**, so the room's depth barely changes. **Scan the room's depth once** (on start and on request, with the person masked out), keep it, and refresh occasionally. The person's own depth comes from their pose every frame (shoulder width and position give a relative distance). This makes the POC feasible on this machine.
- **Measure before committing:** the first spike measures frame rate with camera, pose, segmentation and Mote together.

If a newer (Apple Silicon) machine is planned for streaming, the budget gets much more room; the design doesn't change.

## Architecture (the owner's five layers, mapped onto the repo)

```
Camera (host adapter)            browser getUserMedia; device + resolution chosen by the owner
  │ frames (stay local, never stored, never sent to a model)
Perception (perception/vision)   pose landmarks, person mask, (occasional) scene depth, confidence
  │ normalized events / maps — no DOM, no model objects leak out
Spatial model (spatial/)         camera-relative 2.5D space: image x,y + relative depth;
  │                              user entity, derived anchors, occupancy, character state
Spatial behavior (spatial/)      deterministic controller: intents → destination, path, depth,
  │                              speed; per-character motion profile; resilience rules
Embodiment (characters/*)        unchanged: Mote's body, Iris's eye, Void's black hole,
  │                              faces, displays — now told *where* and *how big*
Compositing (stage/)             video → characters behind the person → person cutout → characters
                                  in front; contrast aid; clean full-frame output for OBS
```

- **Intents, not coordinates.** Character cognition (scripted now, a model later) chooses a spatial intent from the POC's list: `approach_user`, `hover_near_user`, `follow_user`, `navigate_behind_user`, `explore_background`, `observe_region`, `return_to_user`, `hold_position`. The controller resolves the path frame by frame, **with no model in the loop**. This matches the existing rule that a model never controls animation physics.
- **Embodiments barely change.** Mote's body already has a centre, travel, a camera zoom and depth shading. Spatial adds a position in the frame, a depth, and a scale. The figure performances (faces, signs, guests) stay in body-local units.
- **Transformations stay in place for free.** Guests already form where Mote's body is, so Iris and Void appear at Mote's spatial position, depth and scale.
- **Shared core stays clean.** Spatial is a new shared module (like perception), with no imports from Mote or particles. Character spatial profiles live with each character.

## How each POC step would work

| POC step | Approach |
|---|---|
| 1. Perception | Pose landmarks (head, shoulders, upper body) and a person mask every frame; the room's depth scanned once with the person masked out; a confidence value per observation |
| 2. Position near the user | Anchors computed from the shoulders (just outside them, a little above, slightly in front or behind). Mote picks the free side with more room |
| 3. Follow | Spring-damper motion toward a smoothed anchor (One Euro-style filtering on landmarks), so it lags and overshoots naturally, never glued to tracking points |
| 4. Behind the user | The path arcs behind the user's depth. While Mote's depth is behind the person, it is drawn **under** the person cutout, so the body hides it. Scale eases with depth |
| 5. Explore the background | Pick a region from the depth scan: far, inside the frame, not the person, preferably with visual detail ("interesting" without knowing what it is). The path is checked against the depth map, so Mote travels through free air. Where Mote's depth is behind the scene's depth at a pixel, it is hidden, so it can drift behind a monitor or chair. Then a short look-around |
| 6. Recall and transform | Summoned by voice or typed command first, then a gesture (an open palm or a wave). It returns, then becomes Iris or Void with position, depth and scale kept |
| Resilience | Low confidence → hold the last good state, pause navigation, ease to a safe spot near the last known user position, resume when confidence recovers. Never teleport |

## Spatial personalities

Data profiles (speed, acceleration, preferred distance, hover amplitude, wander rate, rest behaviour), each director-tunable in the Laboratory:

- **Mote, exploratory:** springy, curious detours, occasional background trips, hops onto a shoulder, reacts to music.
- **Iris, deliberate:** few moves, fast-then-stopped (controlled ease), holds stable observation points at eye level, minimal idle drift.
- **Void, fluid:** slow drifts, closer conversational distance, long, gentle transitions, breathing sway.

## Looking like it's in the room

- **Contrast:** Mote was designed for a dark stage; pale dots vanish against a bright wall. Proposed: a soft dark backing glow behind the dots, plus contrast that adapts to the local brightness behind Mote.
- **Faces:** the round-rim faces give their own backdrop, so they read well over video.
- **Void's dark centre** becomes a real dark disk over the room, and on the WebGL renderer bends the video around it like gravitational lensing (L toggles; see IMPLEMENTATION.md, Void's gravitational lensing).
- **Later (in the drafts' "future" list):** contact shadow on the shoulder or desk, light spill onto the user, matching the room's colour temperature, depth of field.
- **Rendering:** start with the existing Canvas 2D pipeline plus mask compositing, and measure. Move to WebGL when profiling or Void's lensing needs it (`ARCHITECTURE.md` already says "WebGL only if profiling justifies it"). **Renderer test (2026-12-11):** a WebGL2 Stage renderer and compositor now exist behind `?renderer=webgl` / W. Headless on this laptop it matches the Canvas look and draws faster (results in IMPLEMENTATION.md). That test also found that the GPU pose model makes the page lose its GPU contexts in headless Chrome. Check in a real window before S3.

## Getting the picture to OBS, Zoom and Meet

1. **On screen:** a **Stage** view: the full-frame composited camera picture, no panels, with a small hideable control strip.
2. **OBS:** capture that Stage window (Window Capture) as a scene source. OBS records and streams it.
3. **Zoom and Meet:** **OBS Virtual Camera** turns the OBS scene into a camera that Zoom and Meet can select. One path covers all three.
4. **Cameras:** the browser picks the device (laptop webcam now). The ZV-E10 or an external webcam appears as another camera, either as a USB webcam (USB streaming) or through an HDMI capture card. Verify when that hardware arrives.
5. **Not relied on:** having OBS's own browser source open the camera directly. That's unverified, so the plan doesn't depend on it. A desktop wrapper (M9) or native virtual camera are later options if window capture is not enough.

Latency matters for calls: the target is that tracking and compositing add no more than a frame or two.

## Privacy and the project rules

**Approved 2026-12-10 and added to `AGENTS.md`:**
- Camera access is opt-in, with a clear on-screen indicator and an immediate stop (the privacy stop covers it).
- All vision processing is local. Frames, masks and depth maps are never stored by Swarm and never sent to a model or service.
- No face recognition or identity, and no inferring emotions as fact.
- Recording happens only in OBS, at the owner's command.
- Model files are bundled locally, like the fonts, with no CDN at runtime.

**Tests without personal video:** the spatial controller is tested headlessly on recorded *numbers* (landmark tracks and synthetic depth maps), not video of the owner. Any reference video stays local and git-ignored.

## Proposed slices (smallest first)

| Slice | Delivers | Gate |
|---|---|---|
| S0 — Feasibility spike | Camera in the browser, pose and person mask, Mote composited behind and in front of the person; fps measured on this laptop | Occlusion looks convincing; frame rate is usable (target ≥ 24 fps at 720p) |
| S1 — Stage and output | Stage view, camera picker and resolution, camera privacy controls, OBS window capture → virtual camera checked in Zoom or Meet | Owner sees Mote in a call. **Deferred (2026-12-10):** the owner sets up OBS themselves; the Stage view, camera picker and privacy controls were built in S0; resolution choice is still open |
| S2 — Spatial core | Spatial model and controller; body anchors; `hover_near_user`, `follow_user`, `navigate_behind_user`, `hold_position`; smoothing and resilience; deterministic tests | POC steps 2–4 |
| Touch (added 2026-12-10) | Poke and pet with your hands, via the existing touch events; then landing in an open palm (needs the hand model, measured first, and director approval) | Owner pokes and pets Mote on the Stage; nothing triggers by accident |
| S3 — Room depth | Depth scan, derived background regions, `explore_background`, `observe_region`, `return_to_user`, scene occlusion | POC step 5, in two different rooms |
| S4 — Characters in space | Spatial profiles for Mote, Iris and Void; in-place transformations; summon by voice, key or gesture | POC step 6; the acceptance list |
| S5 — Presence polish | Contrast aid, contact shadow, production controls (manual anchors, scale, depth, autonomy on and off) | Milestone draft's controls and acceptance |

**How earlier ideas fit in:**
- **Gestures:** the 6-7 bit could start from your hand motion.
- **3D objects** make more sense in a real room.
- **Data displays** become captions beside you.
- **Meme bits** suit streaming. Their taste and freshness rules matter more in public.

## S0 results (2026-12-10)

Built: `stage.html` (camera off until **Start camera**; "Camera on · local only" indicator; Esc stops every track), `src/hosts/browser/camera.ts`, `src/hosts/browser/vision-mediapipe.ts` (MediaPipe Tasks Vision 1.3.0, pose landmarker lite and selfie segmenter, served from `public/vision/` by `pnpm vision:setup`, SHA-256 pinned, no CDN), `src/spatial/` (One Euro smoothing, body anchors, a companion controller with `hover_near_user`, `navigate_behind_user` and hold-on-lost; deterministic tests on synthetic landmark tracks), `src/stage/compositor.ts` (video → Mote behind → person cutout → Mote in front, with dark backing), and an **Open Stage** button in the Laboratory.

Measured headless on this laptop (Chrome, ANGLE Metal on Iris Plus, Chrome's fake 1280×720 camera, so **no person in frame**):

| Setup | Vision rate | Pose | Mask |
|---|---|---|---|
| Pose GPU, mask GPU | crashes: the segmenter aborts the WASM runtime on its first frame ("tensor can't fit into OpenGL Texture2D View"); the abort can't be caught | — | — |
| Pose CPU, mask CPU | ~33 fps | ~31 ms | ~23 ms |
| **Pose GPU, mask CPU (chosen)** | 40–59 fps | 5–21 ms | 15–23 ms |

Models alternate one per camera frame, and the mask runs only while Mote is behind (or crossing behind) the person. Vision stays on the main thread: an earlier attempt in this spike found a worker slower here (not re-measured since).

**Owner check (2026-12-10, real webcam):** occlusion "not perfect but convincing enough for a first run". Gate passed for occlusion. **Not yet recorded:** frame rates with a real person in frame (the Stage HUD shows them; pose costs more while tracking). Note them on the next run; if they fall below 24 fps, deal with that before S3.

## S2 results (2026-12-10)

Most of S2 landed with S0 (hover by the roomier shoulder, spring motion, One Euro smoothing, the trip behind, going around at the frame edge, hold-then-ease on tracking loss). Added to finish it:

- **`follow_user`** (Stage key **G**; again → hover): lags more than hover (`followLag`), and when you keep moving across the frame (over 0.06 frame widths/s for 350 ms) it goes round behind you to the trailing side, so it comes after you. Standing still or swaying doesn't set it off.
- **`hold_position`** (key **P**; again → hover): stays where it is in the frame while you move, and keeps holding if tracking drops. Any other intent releases it.
- **Your distance from the camera** (`userDepth`, HUD "distance ×…"): relative to where you were when first seen (median of the first ~20 sightings; **R** takes a new reference). It uses the shoulder width or the nose-to-shoulder height, whichever is larger, so turning sideways isn't read as stepping back. Mote's own `depth` is a little further than yours while it's behind you. Its size uses the same turn-robust cue. This is the "person depth" that S3 compares against the room's depth.
- **Movement tuning in the Laboratory** (Stage section: snap, settle, follow lag, trip time, bob, bob rate, size): saved per character, made safe (clamped), and applied live in an open Stage window. **Reset movement to approved** restores `MOTE_SPATIAL`. `followLag: 0.45` was added to Mote's profile; the other values are unchanged.

- **Fix after the owner's test (two people): it faded through the body coming back from behind.** The order (behind / in front) followed the trip's progress, but Mote lags its target on a spring, so it was still over the person when it came to the front. Now the order changes **only while Mote is clear of the person** (where the change is invisible) and holds while it overlaps. "Clear" comes from the fresh person mask (so a raised arm or a second person counts) and falls back to a pose-based outline (head plus shoulders-and-arms) when no mask is fresh. If Mote overlaps someone when a trip starts, it passes in front instead of fading.

Tests: 10 new deterministic tests on synthetic landmark tracks (18 spatial tests in all); the Stage smoke test covers G, P, the distance readout and live tuning from another window.

**Limitations:** distance is relative, not metric, and assumes the camera doesn't move (press R after moving it or the chair). Looking down while also turning can still read as a little further away. Follow's trailing side comes from head movement only. Not yet tried with the owner at the camera.

## Touch results (2026-12-10, poke and pet)

Hands come from the pose model's wrist, index and pinky points (no extra model). `src/spatial/touch.ts` (`HandTouch`, shared and deterministic) turns them into the touches the Habitat's pointer already makes, so Mote reacts with its existing performances:

- **Poke:** a fingertip going from outside 1.5 character radii to inside 0.85 within 350 ms, at 4 radii/s or more towards the centre → `interaction.poke` (the same as a tap on Mote), plus a physical bump away from the finger that the spring brings back (capped). At most one poke per 0.9 s.
- **Pet:** the flat of the hand stroking over Mote, recognized by the Habitat's `GestureRecognizer` with hand settings (`HAND_GESTURES`: wider speed band, 600 ms to start, tickle off), and only while the palm has travelled at least 0.6 radii in the last 0.6 s, so tracking jitter on a resting hand never reads as stroking (probed: no false pet up to ±0.5 radii of jitter). → `touch.start`/`touch.end` pet (melts and purrs); Mote stays under the hand while petted, then returns to its spot.
- **When it counts:** only while Mote is in front of you, not crossing, with good tracking, and touch is on (Stage key **T**, saved). Stopping the camera (and the privacy stop) ends a touch. The runtime's usual arbitration applies: touch only from resting states.

Tests: 12 deterministic tests on synthetic hand tracks (`tests/touch.test.ts`); the Stage smoke test covers T and the HUD's touch line.

**Limitations:** the pose model's hand points are coarse (no fingers or palm direction), so a poke is "the index-finger area", not a fingertip; a fist jab also pokes. Tickle from hands is off until it can be told apart from jitter. Hands only work in front of Mote (you can't reach it while it's behind you). **Owner check (2026-12-11, real webcam):** poke, pet, pick up, carry and throw "feel good and work well as-is". Keep the current behaviour as the approved baseline; tuning is welcome but optional.

### Watch, pick up, carry, throw (2026-12-10; grab gesture: a fist, director decision)

- **Watching:** a hand within 4 radii goes to the runtime as a pointer over Mote's drawing layer (`pointer.move`, then `pointer.leave`), so Mote watches your hand the way it watches the mouse in the Habitat.
- **Hand model:** MediaPipe's hand landmarker (`hand_landmarker.task`, float16 v1, Apache-2.0, SHA-256 pinned in `pnpm vision:setup`). It gives each hand an **openness**: fingertip reach over palm size, about 2 open and about 1 a fist, with hysteresis (fist below 1.35, open above 1.6). It **aborts on the GPU** here like the segmenter, so it runs on the CPU: **~46–48 ms median, ~100–117 ms worst** per run in the headless test (no hands in the picture, so every run searches the whole frame; with a hand in view it tracks and should be cheaper; not yet measured). So it runs **only while a pose hand is within 3 radii of Mote or Mote is held, at most 10 times a second**, on the frames between pose frames. The HUD shows its cost.
- **Pick up:** an open hand on Mote that closes into a fist → `touch.start` grasp (**in your fist**, below; the Habitat's pointer pick-up stays `hold`, dangling). A fist that arrives already closed, or closes away from Mote, doesn't pick it up; without the hand model nothing does.
- **Carry:** Mote rides **inside** the fist (centred on the hand) on a tighter spring, in front of you, without bobbing.
- **Closing around it (owner feedback, 2026-12-11: "it looks like it disappears into my fist"):** while an open hand on Mote curls (openness from 1.9 down to the fist at 1.35, `HandTouch.cupping` 0 → 1), Mote huddles down to 60% and starts to turn, still fully visible. A fist that arrives closed, or a hand off the body, doesn't do this.
- **In your fist (director request, 2026-12-11):** the dots **swirl in** like water down a drain (inner dots turn further, one way or the other, chosen fresh each time), shrinking into a small ball over ~0.6 s, and fade only as they reach the middle, so Mote looks hidden in your hand. A few strays wriggle out between your fingers and get pulled back in: up to 3 at a time (1 with reduced motion), each try a different dot, direction, length and pause, now and then a near-escape, so it doesn't repeat itself. Seeded per grasp, so tests are deterministic. Text alternative: "You close your hand around Mote; it hides inside, and a few dots wriggle out between your fingers."
- **Escape:** opening the hand ends the grasp with the `escaped` after-effect (1.6 s): every dot gets one straight outward kick (the swirl unwinds slowly afterwards, so it unspools as it regroups) (about 1.2× its size at the peak; gentle with reduced motion), then it overshoots, regroups, shakes itself off and smiles. A throw still wins: a fast open hand is `flung`.
- **Let go / throw:** opening the hand lets go (`touch.end` grasp). If the hand was moving faster than 0.6 frame widths/s, it's a throw: the end carries the hand's velocity (the "thrown" performance) and Mote flies off with it (capped), then springs back. Losing the hand drops it; T, Esc and stopping the camera let go too.

Tests: 7 more in `tests/touch.test.ts` (synthetic tracks with openness values); 12 in `tests/grasp.test.ts` (swirling in rather than fading, the huddle as a hand closes, runtime grasp → escaped or flung, validation, text and voice, hidden with only a few strays, variety, determinism, the burst and settle, carried while hidden, reduced motion, carried inside the fist).

**Owner check (2026-12-11):** approved as-is with the real webcam (see above). Hand-model cost with a real hand still not recorded.

**Limits:** the openness cue is 2D, so a hand seen edge-on can read as half-closed (the hysteresis band absorbs some of it). The hand model's cost with a real hand is unmeasured; if the frame rate drops while a hand is near, it can move to a worker.

### Hand model: crop and measurement (2026-12-11, owner-approved items 1 and 2)

- **Crop (default):** the hand model now reads a 256 px square around the pose hand nearest Mote (`spatial/hand-crop.ts`, `handCrop`: 3.4× the wrist-to-fingertip distance, kept inside the frame), cut from the **full-resolution** camera picture (before, the whole frame downscaled to 640 px), and looks for **one** hand. MediaPipe runs its palm search every frame until it has found as many hands as it was asked for. With 2 and one hand in view, it never settled into its cheaper tracking. `?handcrop=off` restores the old whole-frame, two-hand mode for comparison.
- **Measured (headless, fake camera, no hand, CPU):** the palm search costs the same either way (crop median ~47 ms, whole frame ~48–50 ms; the model resizes to its own input). The crop **halves the worst case** (~57 ms vs ~106–112 ms).
- **Not yet measured:** tracking cost with a real hand, which is where looking for one hand should pay off. The HUD's hand-model line now splits it: runs per second, how often a hand was found, and the **tracking** and **searching** times. Read those at the camera to settle it.
- Touch behaviour is unchanged: same openness rules, same thresholds. Tests: 5 in `tests/hand-crop.test.ts` (square in pixels, holds the hand, grows within limits, stays in frame, maps back correctly mirrored or not).

### Touch check and recorder (2026-12-11, owner-approved)

Pet was hard to trigger at the camera. Touch was tuned on invented hand tracks, so this adds a way to see why it isn't petting and to tune it to real hands.

- **Touch check (J, or the button):** a panel listing each pet condition with its number and ✓/✗: palm on the body (within 1.25 radii), moving enough (0.6 radii in 0.6 s), stroke speed (0.5–10 radii/s, "too fast" or "too slow"), stroking time (pet at 600 ms), the hand's shape and how well it's seen, then a one-line hint ("slower or smaller strokes"). If touch is paused, it says why (off, not tracking, crossing, behind). An outline on the Stage shows where a palm counts as on the body: dashed, solid when your palm is on it, with your palm as a dot. Hidden in clean output (H). `HandTouch.readout` reports the numbers touch decides with; it never changes a decision (tested).
- **Recorder (N, or the panel):** pick a label (pet, rest, wave, pass, poke, grab, throw, other), press N, do it, press N again. Each take keeps **numbers only**: the exact inputs touch received each vision frame (time, where Mote was, body and hand points) and what touch said. Full precision: rounding to 1e-4 already shifted when a pet started on replay. Takes stay in memory until **Save takes** (a file download, `swarm-touch-<date>.json`) or **Discard takes**. The camera indicator shows "● recording hand points" while recording. **Esc drops the take in progress**, stopping the camera ends a take, and a take stops itself after 60 s.
- **Replay and tuning (`spatial/touch-recording.ts`):** `replayTake` feeds a take through a fresh detector (deterministic); `meetsLabel` checks a take against its label; `summarize` gives the tuning numbers. Put saved files in `recordings/` (git-ignored) and run `TOUCH_RECORDINGS=recordings pnpm vitest run tests/touch-recording.test.ts`: it prints, for each take, the touches with the current settings, whether the label was met, and how often each pet condition held. Recordings committed to `fixtures/touch/` (only with the owner's approval) become regression tests that must meet their labels. Recording files are validated when loaded (outside input).
- **A probe on invented strokes:** smooth strokes pet even when wide (±1.6 radii at 0.7 s per cycle). Only very wide and fast ones fail (±2.2 radii at 1 s or faster). So the real-world trouble is probably something only real hands show (jitter, the pose model dropping the hand, a poke on the way in, Mote moving off). The recordings will tell.

Tests: 6 in `tests/touch-recording.test.ts` (round trip replays to the same touches as live, numbers only, bad files rejected, readout reasons and numbers, readout never changes a decision), plus the fixture check and tuning report, which skip when there are no recordings. Stage smoke: J opens the readout, N shows in the camera indicator, N again stops. Checked in Chrome: Esc drops a take, Save writes a valid file.

**Director direction (2026-12-11):** later, Mote should feel **more present** in touch: sitting on your hand, and flourishes when interacted with. Not built. Proposals: `docs/PRESENCE.md` (for approval).

**Next in Touch:** landing in an open palm (palm facing up, held still) uses the same hand model; needs the director's approval of the behaviour. It fits the "sits on my hand" direction above.

### Landing on your palm (2026-12-24, `PRESENCE.md` B1)

Hold out a flat hand, palm up, and keep it still for half a second.

- **It looks first** (0.7 s), then hops over and lands with a squash. With reduced motion it glides instead of hopping.
- **Now and then it would rather not** (1 in 4, never twice running): it shows its "no". It won't consider that hand again until you put it away.
- **It rides your hand**, with a soft shadow under it. Close your hand and it's a grasp, as before.
- **Tilt your hand** and it slides off that way, wobbles, and goes back to its spot. Pull your hand away and it's left in the air.
- **It gets off by itself** after 20–50 s, and then rests at least 4 s before landing again.
- **Only Mote, only when resting:** not while busy, asleep, quiet or behind you, and not while Iris or Void is out. T switches it off with the other touches.

**If it doesn't land,** the HUD shows what it reads: `palm up` (needs 0.5), `flat` (1.45) and `moving` (at most 0.2). The numbers are in `PALM` in `src/spatial/palm.ts`.

**Demo without a camera or a hand:** `pnpm dev`, then `node scripts/palm-demo.mjs`.

## Personalities on the Stage (2026-12-10)

**I** and **O** (or the buttons) ask for Iris or Void, the same as "talk to Iris" / "meet Void" in the Habitat: the guest forms from Mote's dots where Mote is, introduces itself, and hands back. While a guest is at the front (forming, speaking, leaving), the controller uses **that character's spatial profile**; the HUD shows who is moving. Each profile is tunable in the Laboratory (Stage section → "Movement of"), saved per character.

Three settings were added to every profile: **distance out** and **height** (where it sits beside you, in shoulder widths) and **stillness** (a deadband: how far you must move before it relocates). Mote's values keep its approved behaviour (0.55, 0.45, 0).

| | Mote (exploratory) | Iris (deliberate) | Void (fluid) |
|---|---|---|---|
| Motion | springy, a little overshoot | snaps there and stops exactly (critically damped, stiffness 36) | slow, long transitions (stiffness 4.5) |
| Where | by the shoulder | about eye level (height 0.8) | closer and lower (out 0.35, height 0.3) |
| Small moves | follows them | ignores them (stillness 0.35) | follows loosely (0.08) |
| Idle | bobs | almost still | slow breathing sway, about every 7 s (as its breathing light) |

Iris's and Void's values are **proposals for the director** (`src/characters/iris/spatial.ts`, `src/characters/void/spatial.ts`). Tests: 5 in `tests/spatial.test.ts`.

**Limit:** a guest stays only for its turn (its bible: it ends when it finishes speaking, 90 s safety timeout). Keeping a guest on camera longer would be a behaviour change for the director.

## Sound on the Stage (2026-12-10)

Mote's nonverbal voice (and a guest's on-device speech) plays in the Stage window too: **V** or **Sound (V)**, **off until turned on**, as in the Habitat. Each sound's text alternative shows in the HUD (not in the clean output). Esc turns sound off with the camera.

Getting the sound out (not verified here):
- **OBS:** Window Capture carries no audio. Add an application audio capture source for the browser (OBS 30+ on macOS 13+ has "macOS Audio Capture"); it carries all of that browser's audio, so keep other tabs quiet.
- **Zoom / Meet:** the virtual camera carries no audio. Either let the call's microphone hear the speakers (echo cancellation may suppress Mote), or route OBS's audio to a virtual audio device and pick that as the microphone. Decide once tried.

## Technology to evaluate (S0)

- **Pose, person mask and gestures:** Google's MediaPipe Tasks for the web (pose landmarker, image segmenter, gesture recognizer). They run locally in the browser on WASM or WebGL, under the Apache-2.0 licence. The model files would be self-hosted.
- **Room depth:** a small monocular depth model run occasionally, for example Depth Anything V2 Small (Apache-2.0; the larger variants are non-commercial). It runs in the browser via ONNX Runtime Web or Transformers.js. Check WebGPU or WASM speed on this Intel Mac for a one-off scan.
- Check licences and versions at selection time. No paid APIs, no accounts, nothing hosted.

## Director decisions (2026-12-10)

1. **Camera rule:** approved and added to `AGENTS.md`.
2. **Machine:** this 2020 Intel MacBook is the primary. Other machines should work later, so nothing should be hard-wired to it; budget for it as the slowest target.
3. **Summon:** voice and a key, both. A gesture can come later.
4. **Stage:** a separate window for OBS to capture.
5. **Order:** spatial embodiment comes **before** the display-library slices.
