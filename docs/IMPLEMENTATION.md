# Implementation status

A running log, oldest first: what was built, why, what was verified and what wasn't. Each entry is true as of its date, and later entries may replace earlier ones.

**Where things stand (2026-12-23)**

| | State |
|---|---|
| M0–M8 | Built. No language model |
| M9.1 Desktop | Built on macOS and Hyprland. The 8-hour soak hasn't been run |
| M9.2 Perching | Built on macOS; on Hyprland inside the top strip |
| M9.3 Artificial life | Built. The 7-day log remains |
| M9.4 Objects | Built: the ball lying out, the object list, the nest |
| M9.5 Familiarity | Built, and shared between devices. How it feels needs the director's review |
| M10.1 Context events | Built for Claude Code |
| M10.2 Several places | Mac ↔ Linux built (`TRAVEL.md`). Android on hold |
| Daily assistant (`ASSISTANT.md`) | U1, U2 and U4 built. U0's soak, U3 (a week of real use) and U5 remain |
| Camera Stage (`SPATIAL.md`) | In progress. Palm landing and its contact shadow (`PRESENCE.md`, B1 and A3) built, not yet tried with a real hand |

The sections from here to "M4 — Communication" describe the first build (M0–M4, 2026-12-08).

## Run it

```sh
pnpm install
pnpm dev          # http://127.0.0.1:5173
pnpm check        # typecheck + tests
pnpm build        # production bundle in dist/
pnpm smoke        # with pnpm dev running: drives the app in headless Chrome (62 checks)
```

URL parameters:

| Param | Effect |
|---|---|
| `?seed=42` | Seed for the live world (default 1) |
| `?scenario=first-contact` | Autoplay a fixture scenario (`personality-reel`, `rare-reel`, `seasons-reel`, `signs-and-symbols`, `conversation`, `music-session`, `humor-suppression`, `privacy-stop`, `idle-no-spam`) |
| `?scenario=first-contact&at=15400` | Fast-forward to 15.4 s and pause: a reproducible reference frame |
| `?lab` | Force the Laboratory open |
| `?preview=retrieval-found&at=5500` | Reference frame of the **proposed** retrieval animation (mock; also `retrieval-none`) |

Keyboard: click the stage to poke · `W` wake · `S` sleep · `D` delight · hold `Space` for attention (or push-to-talk when enabled) · `/` focus the prompt · `G` REALLY? gag · `X` dismiss gag · `Esc` privacy stop (works even while typing) · `P` resume · `M` reduced motion · `.` pause · `L` Laboratory.

## Reproducible demo (Demo 1 — First contact)

1. `pnpm dev`, open `http://127.0.0.1:5173/?scenario=first-contact`.
2. Watch: wake-up stretch (0–2.6 s) → curious tilt toward the scripted cursor (3.5–9 s) → idle → delight bounce with a brief smile (10.5 s) → **mock** REALLY? sign (14 s) → sleep (19.5 s).
3. The Laboratory's "Text test double" log shows the same intents as readable text, with no particles.
4. Reference frames: append `&at=1200` (stretch), `&at=5500` (curious), `&at=11300` (delight), `&at=15400` (sign).

## Personality pass (director feedback, 2026-12-08)

Feedback: "more idle movement, smaller dots, more active even when idle… some bounce and silliness."

- **Idle is alive:** Mote bobs on its toes with a squash at contact, shifts its weight side to side, churns internally and fidgets every ~3 s at the default activity. The eight original fidgets are hop, double-hop, look-around, shimmy, jelly wobble, spin, yawn-stretch and melt-and-pop. The schedule is deterministic per seed.
- **New director controls:** *Idle activity* (0–1, default 0.7; at 0 Mote is calm, and reduced motion scales it to 40%) and *Spread* (0–1, default 0.6), which sets how far apart the dots sit by enlarging the body and evening out the density. Spread applies live, without rebuilding particles.
- **Ground shadow:** a faint soft ellipse that shrinks and fades as Mote leaves the ground. It replaces the earlier cyan band, which had hard rectangular edges.
- **Sillier performances:**
  - **Delight** randomly picks a backflip with a splat landing, or a boing-boing-boing.
  - **Curiosity** does a double take and little excited bounces.
  - **Wake** adds a wet-dog shake and a happy hop.
  - **The stray dot** ends with a satisfied hop.
  - **Sleep** blows snore bubbles.
- **New ambient habit:** *zoomies*, a lap around the stage. The stray particle now comes about every 25–60 s while idle instead of every 45–105 s. Both habits are disabled during attention, warnings and privacy stop. Lab buttons trigger them on demand.
- **Smaller, finer dots:** 300 particles at ~60% of the previous dot size.
- **New defaults:** energy 0.65, elasticity 0.55. The built-in preset is renamed "Mote default v2 (proposed)". The working tuning moved to a new storage key, so earlier slider positions don't hide the new defaults.
- **Review it:** `?scenario=personality-reel` shows wake, fidgets, zoomies, the stray dot, both delights, OOPS and snoring.

Attention-seeking is still low (trait 20). All of this is self-entertainment and never prompts the owner.

## Layout and boundaries

```
src/core/            shared contracts + runtime (no DOM, no character code; enforced by tests)
  events.ts          normalized InputEvent union
  intents.ts         semantic ExpressionIntent (no anatomy)
  embodiment.ts      IntentSink / Embodiment contract
  character.ts       CharacterDefinition (director-owned data: timing, habits, gag catalog)
  runtime.ts         deterministic state machine, arbitration, cooldowns, cancellation, trace
  scenario.ts        Scenario type, ScenarioPlayer, runHeadless
  validate.ts        runtime validation for fixtures and recordings
src/perception/      host-neutral audio features, presence, synthetic (mock) band
src/communication/   TextEmbodiment: the test double and the accessible text alternative
src/characters/mote/ definition, tuning, presets
  embodiment/        particle body (headless physics), 5×7 dot font, Canvas renderer
  expressions/       performances: intent → Pose (pure functions)
src/hosts/browser/   rAF loop, canvas sizing, pointer/keyboard → InputEvent, DOM helper
src/habitat/         everyday view: stage, readable text, privacy and motion controls
src/laboratory/      character-independent lab UI (talks to a LabWorld interface)
src/app/world.ts     composition root: wires the core, Mote, the text double, playback and recording
fixtures/scenarios/  seeded, mock-labeled scenario fixtures (JSON, validated at load)
tests/               vitest: runtime, embodiment, boundaries, presets and validation
```

The dependency rule is tested (`tests/boundaries.test.ts`): `core` imports only `core` and uses no DOM, canvas, audio, network or storage API. `communication` and `laboratory` do not import `characters`. Mote's body and performances are DOM-free.

## Decisions (proposed defaults, director-tunable)

- **Runtime owns timing; bodies own looks.** Transient intents carry `durationMs`, and the runtime decides when they end, so any embodiment receives an identical intent stream. An interrupted transient gets an explicit `cancel(requestId)`.
- **Virtual time.** The runtime advances only through `advance(dt)`. Ambient habits roll on a fixed 1 s grid, so traces don't depend on frame rate. Scenario events are dispatched at their exact timestamps.
- **Arbitration** follows BEHAVIORS.md: privacy stop > sleep/intentional/warnings > gags > ambient. Gags play only from `idle` or `curious` and are dropped (with a traced reason) otherwise.
- **Intent kinds:** the architecture's illustrative set plus `wake`, `idle` and `notice` (all demonstrated needs). Character-specific hints travel as an opaque `variant`.
- **Particles:** 220 particles in a soft teardrop, slightly denser at the core. Spring physics is semi-implicit Euler at a fixed 1/120 s with frames clamped to 100 ms. Each particle has its own stiffness variance for follow-through, and the center of mass lags separately (inertia).
- **Tuning map:** cohesion → spring frequency 5–15 rad/s; elasticity → damping ratio 0.95–0.32; inertia → center frequency 11–3.2 rad/s; energy → internal drift and breathing depth; timing → duration multiplier.
- **Timing:** wake 2.6 s, delight 1.7 s, curiosity lingers 2.5 s with a 1.5 s refractory period and a 4% travel novelty threshold, attention times out after 10 s, and sleep comes after **3 min** of inactivity. That is longer than the 60 s first proposed, so the rare stray-particle habit (≥45 s apart, ~1/60 chance per second) can actually occur while idle.
- **Humor:** default `low` means at most one gag per 5 min globally (`normal` = 1 min), plus a 2 min per-gag cooldown, multiplied ×3 when the gag is dismissed.
- **Signs** use an original 5×7 dot font sampled headlessly (deterministic, testable). Particles sweep left to right into place. The rest form a small body under the sign.
- **Presets:** two read-only built-ins ("Mote default v1 (proposed)", "Calm (reduced motion)"). Director presets are versioned (`schema: 1`), sanitized, stored in localStorage and exported/imported as JSON. Imported presets are never marked approved.
- **Reduced motion:** honors `prefers-reduced-motion`. It cuts displacement and drift, removes jitter, critically damps the springs and slows signs, but signs still form. Every expression also appears as readable text in the Habitat (`aria-live`).
- **No React.** The lab is vanilla DOM via a small helper that never uses `innerHTML`. A meta CSP restricts scripts to self.

## What is mocked (as of M4, 2026-12-08)

Everything is local. Music mode uses your real microphone only when you turn it on; the synthetic band and scenario audio are labeled mock. The gags (`REALLY?`, `OOPS`) come from fixture events marked `mock: true`, and the intent carries that flag through to the UI ("[mock fixture]"). The warning button sends a mock message. There is no AI, retrieval, research, media, network or storage beyond localStorage. Audio is analyzed in memory and never recorded.

## Verified

- `pnpm check`: typecheck clean, 39 tests passing. The tests cover:
  - seeded determinism, including frame-size independence
  - the boot stretch, cursor hysteresis and refractory period
  - delight returning to idle and explicit cancellation
  - attention release and timeout
  - gag suppression while attentive or in a warning, unknown-reference rejection, global and dismissal cooldowns, humor off
  - privacy stop (cancels, ignores everything for 10 minutes, resumes)
  - 10 minutes of idle without attention spam, followed by sleep
  - Mote and the text double receiving identical intent streams
  - particle ID and object conservation, finite state and clamping
  - sign formation accuracy
  - reduced motion halving peak speed
  - no `fetch` during any scenario
  - import boundaries
  - preset round-trip, sanitization and corruption handling
  - rejection of malformed or non-mock fixtures
- `pnpm build` succeeds (~50 kB JS).
- `pnpm smoke` (headless Chrome over the DevTools protocol, 30 checks, all pass, no console errors):
  - boot wake, cursor curiosity and pointer-leave
  - keyboard shortcuts, including Space hold/release and Esc from inside a text field
  - click-to-poke
  - privacy indicator and input lockout
  - Lab buttons, warning suppressing gags
  - slider, reduced-motion toggle and persistence
  - preset save/load and the approved-preset guard
  - record → replay, live-input lockout during replay, Esc stopping a replay
  - fixture playback, and the timeline and text-double logs
- Frame cost (headless, CPU canvas): ~0.05 ms physics + ~0.25 ms render per frame at 220 particles; ~0.07 + ~0.46 ms at 400.
- Headless Chrome screenshots confirm rendering of the Habitat, the Laboratory, the stretch, the curious lean with scouts, the delight jump and the readable REALLY? sign.

## Not verified / known limitations (as of M4, 2026-12-08)

- **Charm and timing need human review.** Tests prove transitions, not appeal. Particle feel was checked only in still frames.
- Interaction has been exercised by automation (`pnpm smoke`), not yet by a person. Preset *import from file* is unit-tested but not driven in the browser.
- Frame cost was measured headless, not profiled on the target laptop with GPU compositing. It's well under budget, so batching is not needed yet.
- Replay is deterministic for the runtime trace. Particle positions are deterministic for the same frame sequence, but live replays at different frame rates differ slightly in physics.
- Signs shrink to fit 90% of the stage width. Captions beyond ~20 characters become hard to read, which is a reason to keep signs to the short vocabulary.
- The `oops` gag is a scripted fixture, not the real error ritual (that needs a real task/error source, M4+).
- Listening, music, discovery and the other later rituals aren't implemented. Unsupported intent kinds fall back to an idle pose plus readable text.
- The names (Swarm, Mote, Habitat, Laboratory) remain provisional.

## Next smallest step (as of M4, 2026-12-08)

(Updated after M4.) Try a few typed prompts and the *Proposals* previews in the Lab, then approve or redirect the retrieval performance before M5 builds on it. After that: a director review session: run Demo 1, tune cohesion, elasticity and energy, and save an approved "Mote v1" preset. Then capture reference frames with `?scenario=…&at=…`.

### Audio experiment (pre-M3 spike) — implemented 2026-12-08

**Use it:** press **🎸 Music mode (mic)** in the Habitat bar.
- The browser asks for permission once. Pick your audio interface in the input menu if you have more than one.
- Play guitar: Mote pulses, then builds into dancing.
- Hold **Space** to get its attention. Let go and it returns to the music.
- After ~2.5 s of silence it settles back to idle.
- **Esc** ends capture instantly.

The Laboratory's **♪ Synthetic band (mock)** does the same without a mic. `?scenario=music-session` replays the brief's signature audio scenario.

**How it works:**

| Layer | Responsibility |
|---|---|
| `hosts/browser/microphone.ts` | `getUserMedia` (echo cancellation, noise suppression and AGC off for music) → `AnalyserNode` only, never connected to the speakers, never recorded. `stop()` ends every track. |
| `perception/audio.ts` (shared, DOM-free) | Turns RMS and bass/mid/high band power into adaptive 0..1 features (fast attack, slow release), onsets from weighted spectral flux, and a presence signal with hysteresis. Presence uses a noise floor calibrated over the first 0.4 s; it turns on after 0.7 s of sound above the floor and off after 2.5 s of silence. |
| `core/runtime.ts` | New `music` state. Manual music mode plus the coarse `audio.presence` event; only presence changes reach the runtime, never per-frame data. Priority: privacy/sleep > intentional > tasks/gags > **music** > ambient. Gags and habits are suppressed while dancing. Attention interrupts and hands back to the music. No sleeping mid-song. Privacy stop and sleep clear music mode. |
| `characters/mote` | `music` performance from continuous features: bass → expansion, mids → deformation, highs → shimmer, onsets → hop plus alternating side sway, sustain → flow. The "musical awakening" ramps over ~5 s. |
| `app/world.ts` | Source lifecycle. Privacy stop or sleep stops capture **inside the same dispatch**. A privacy stop pressed during the permission prompt wins. An unplugged device stops cleanly. During scenario replay with music mode, the visuals come from the labeled mock band. |

**Verified:**
- Unit tests: presence timing, onset rate vs tempo, a quiet room never triggers, the signature scenario transitions, gag suppression, no sleep mid-song, synchronous stop on privacy and sleep, the permission-prompt race, declined permission, device end.
- `pnpm smoke` uses Chrome's fake microphone: the button opens a real `MediaStream`, the live indicator appears, and the tracks reach `readyState === "ended"` on Esc and on sleep. The mic is refused while privacy-stopped. The synthetic band leads to dancing, gag suppression, and a Space interrupt and return.

**Not verified / limitations:**
- Not yet tried with a real guitar, audio interface or room. Thresholds (10 dB presence, 8 dB onset) are first guesses to tune with you.
- Only Chrome was tested; Safari and Firefox weren't.
- No music/speech classifier: any sustained sound in music mode counts as music. That's acceptable because music mode is manual and nothing triggers AI.
- No tempo estimation yet. Beats are raw onsets, so busy strumming makes many small hops.
- The mic is off after every reload and after sleep, by design. Each session starts with an explicit click.

**Next smallest step:** a 10-minute tuning session with your guitar, adjusting thresholds, dance amplitude and the shimmer from highs. Then decide whether to add tempo-locked sways or a music/speech classifier spike for M3.


## M4 — Communication (implemented 2026-12-08)

**What works**

- **Typed prompts.** The Habitat has a prompt box (`/` focuses it, Enter sends). Prompts are trimmed and limited to 1–500 characters. They're refused during a privacy stop or scenario playback.
- **Request lifecycle in the shared runtime** (`request.start` / `request.result` / `request.cancel`):
  - Mote goes thinking → presenting → back to rest, or back to music if a song is still playing.
  - A newer request supersedes an older one, and the trace records the cancellation.
  - Stale results are dropped.
  - Thinking times out after 15 s into an honest "NOT YET".
  - Privacy stop and sleep abandon the pending request.
  - A warning blocks new requests.
- **Validated results.** `RequestResult` is checked before it reaches the body:
  - tone comes from an enum
  - a sign caption must match `^[A-Z?!. ]{1,12}$`
  - a symbol must come from an 11-item vocabulary
  - the message is capped at 2000 characters, and the source is labeled
  - an invalid reply is replaced by an error result

  Nothing a responder returns can direct animation beyond that vocabulary.
- **Short visual, long readable.** Mote forms a sign or symbol (check, cross, question, exclamation, lightbulb, arrow, hourglass, ellipsis, warning, stop, and smile as a body formation). The full message goes to the readable line and to a quiet, hideable conversation panel with `aria-live`. The panel is badged **SCRIPTED** and holds an in-memory log of 50 entries that is never persisted. How long a reply is presented scales with message length (2.4–6 s).
- **Hidden spare dots (director request).** Dots a figure doesn't need now tuck in behind a figure dot and fade out, instead of hanging below. They are never removed or respawned, so particle identity is conserved, and they fade back in afterwards.
- **Scripted responder** (`src/cognition/`, host- and character-independent):
  - It's deterministic and honest. It handles greetings, thanks, praise and help.
  - It maps "dance", "sleep" and "wake" only onto an allowlist of three runtime commands.
  - Questions get "NOT YET: no knowledge source or AI is connected, and I won't guess."
  - Prompts are treated as data, never as instructions.
- **Push-to-talk (experiment).** This uses Web Speech **only when the browser reports on-device recognition** (`processLocally`). If the language pack can be downloaded, an install button appears; otherwise speech stays disabled with an explanation. It never falls back to cloud transcription.
  - It's off until opted in. Holding Space requests attention and then starts listening, with the live transcript shown in the readable line. Releasing Space submits the transcript.
  - Privacy stop and sleep abort capture immediately.
- **Lab and fixtures:** `signs-and-symbols` (every figure in turn) and `conversation` (stale, superseded, cancelled and privacy-abandoned requests).

**Verified:** 86 tests pass. They cover:
- the request lifecycle: stale, supersede, cancel, privacy, sleep, timeout, music return and warning block
- result validation
- the responder, including its honesty and that it ignores injection text
- World prompt orchestration, including the minimum 700 ms think pacing, the allowlisted action and privacy discarding a pending reply
- push-to-talk with a fake capture: the transcript becomes a request, an empty transcript just releases attention, and privacy aborts capture
- that every symbol forms from existing dots (≥85% of figure points covered)
- that spare dots hide and come back
- the cognition boundary
- the retrieval preview

`pnpm smoke` (50 checks) also covers the prompt focus key, a typed greeting reaching HI!, the conversation panel, and an honest NOT YET. Frames of the signs and symbols were inspected in headless Chrome.

**Not verified / limitations**
- **Real speech has not been exercised.** Headless Chrome reports the on-device pack as "downloadable", so only the fake-capture path is tested. Whether your Chrome offers on-device recognition depends on version and platform.
- The responder is intentionally tiny, and its replies will feel limited until M5.
- Symbols were checked as still frames, not for timing or charm.

### Proposal: retrieval performance (for M5)

Direction approved by the owner on 2026-12-08. It is implemented only as a **labeled mock preview**: Laboratory → *Proposals*, or `?preview=retrieval-found` / `retrieval-slow` / `retrieval-none`, with `&next=1` to see the next result. Nothing is searched.

1. **Search — loading spin.** The dots gather into a ring and spin up. A brighter "comet head" runs ahead with a fading tail, and the dots never cross. **The spin lasts at least 2 s (`MIN_SEARCH_SPIN_MS`) and continues for as long as the search takes.**
2. **Discover — highlight and zoom, held while reading.** The ring slows, one accent dot lights up, the rest dim, and the camera zooms in about 5.5×. **The zoom holds for as long as the result is still being retrieved or read.** The discover intent is open-ended, and the next intent (presenting) zooms back out smoothly, with the camera's focus kept so it doesn't snap.
3. **The result dot has its own signature** so it can't be mistaken for an ordinary sparkle:
   - a double "heartbeat" pulse
   - a ripple ring on each beat
   - three tiny orbiting sparks

   With reduced motion there's no pulse or ripple, the sparks orbit slowly, and the zoom is capped at about 1.3×.
4. **Best result first, others on request.** The best result is the one zoomed in on. The other results appear as quieter, glimmering accent dots. The readable reply says "Best match: … · 2 other results available — ask for "next result"". *Next result →* zooms into the next one ("Result 2 of 3").
   - In M5 this becomes a "Next result" option in the conversation panel and a typed or spoken "next result".
   - Each dot is chosen by the **real result id**, so the same note always gets the same dot.
5. **Nothing found.** The ring collapses into a small shrug, with no highlight and no zoom. It never fakes a find, in line with the "real IDs only" rule.

Still open: whether the zoomed dot should "open" into a readable note card, rather than the panel simply showing the note.


## Look pass (director request, 2026-12-08)

- **Stage:** a dark vignette (`#131a26` centre fading to `#05070b` edges) with a faint cool aura that follows the body.
- **Dot colours:** each dot has a stable colour along a white → blue-white range. A few neon pink or green dots are mixed in (up to 10% at full variety, about 5% by default). Cyan stays reserved for meaning (the retrieval result), and no meaning depends on colour alone.
- **Glow:** additive, using one pre-rendered soft sprite per colour. Neon dots glow a little more.
- **Links:** graph-style lines join near neighbours, at most 3 per dot, and get fainter with distance. They fade by 75% while Mote forms a sign or symbol, so lettering stays readable.
- **Lab sliders:** **Glow** (0.5), **Links** (0.5) and **Colour variety** (0.5). These affect rendering only, never physics (tested). Saved tunings that predate them get the defaults.
- **Cost:** headless CPU rendering rose to about 1.6 ms a frame at 220 dots and 3.9 ms at 400. That's within budget, but it's the first visual feature worth profiling on the real laptop with GPU compositing. Lowering Glow or Links reduces the cost.
- **Not verified:** how it looks in motion and on a real display. Only still frames were checked. `CHARACTER.md` asks to avoid excessive bloom and constant sparkle, so the defaults are deliberately moderate.

### Idea: 3D formations and a talking face (proposal; needs director approval)

- **3D:** give every dot a depth coordinate and draw it with a perspective projection, sizing dots by depth (nearer = larger and brighter) with a slow turntable rotation. Figures then come from 3D point clouds (a face, a head, objects) instead of flat masks. The idle body would become a breathing sphere rather than a disc. This is an embodiment change and doesn't touch the shared core.
- **Face:** `CHARACTER.md` already allows Mote to *briefly* form an expressive face and then dissolve. A 3D face formation fits that as an occasional expression.
- **Talking lips:** this conflicts with Mote being **nonverbal**, so it's an identity decision. Options:
  - (a) a separate, speaking character on the same platform, which the brief allows
  - (b) Mote *mouthing* silently for a gag, with no voice
  - (c) not doing it

  Real lip sync needs speech output and viseme timing, which belong to a later milestone.


## Motion pass (director requests, 2026-12-08)

- **Chase / tail (Trail slider, 0.6).** When the body travels (zoomies, hops, leans), one or two **leader** dots go first. They steer to the current front edge and are snappier. The other dots follow the body's *path* with a delay that grows toward the back, so the cloud streams behind like a tail or cape instead of moving as one block. A 1.5 s path history makes the tail follow curves. At rest every dot settles back into one body and the leaders are released. Tested: the stretch along the direction of travel is more than 1.25× the no-trail case, and leaders are ahead about 85% of the time (they fall behind briefly during the end-of-lap skid).
- **Sphere spin (Spin slider, 0.4).** The resting silhouette is now a ball. Each dot has a depth (hashed, so the random stream isn't disturbed), and the ball turns slowly around its vertical axis. Near dots draw up to about 22% larger and brighter, and far ones smaller and dimmer. With reduced motion it turns at a quarter of the speed.
- **Idle strays (Idle strays slider, 0.6).** While idle, single edge dots wander out (0.5–2 body radii) with a lazy curl, hover and come home, with up to about 4 at once. They **fade as they get farther from the body**, down to about 8% visibility. Their links fade with them. Strays don't happen during figures, rings or travel, and any new performance calls them home. The rolls are deterministic and frame-rate independent (hashed on a 0.25 s grid).
- **Background.** The vignette is pre-rendered once per canvas size with ±1-level triangular dithering and a smoothstep falloff, which removes the visible colour bands of the dark gradient.
- **Cost:** headless CPU rendering is about 4 ms a frame at 220 dots and 6 ms at 400, and physics is about 0.25 ms. That's within the 16 ms budget, but profiling on the real laptop is now worth doing.
- **Not verified:** how any of this feels in motion. Only tests and still frames were checked.

### Idea: Mote "speaks" with audio clips (proposal; needs director decisions)

Mote stays nonverbal in its own voice but can occasionally *play* a short clip, such as a line from a film, radio or a sound bite, to say something. This keeps its identity (no voice of its own) and fits `CULTURE.md` option 3: "optional approved still/GIF/clip in a secondary media surface, used sparingly".

- **Library first:** a local, **curated clip library** that you approve. Each clip has a `MediaAsset` record: source, creator, usage rights, duration (no more than about 4 s), a caption or alt text, and safety status. Mote plays only clips from this allowlist, by id. It never plays an arbitrary URL, and nothing is fetched at play time.
- **Sources (to verify):**
  - your own recordings
  - CC0 or CC-BY sound libraries
  - public-domain archives such as old films and radio

  Copyrighted film or TV lines may be fine for private use but must be suppressed in public or recording mode and replaced with an original particle gesture.
- **Performance:** a `quote` intent with a clip id. Mote does a "radio-tuning" particle wiggle while the clip plays, and the caption always appears as readable text.
- **Controls:** clips are off by default, with a volume and mute control. They never play during warnings, listening or focus, and they're on a cooldown like gags.
- **Timing:** an online media search adapter stays gated to M8, after its provider's terms and costs are checked. A small local library could come earlier as an M4.5 spike.


## Personality pass 2 (director requests, 2026-12-08)

Everything below is local, deterministic and offline. Tests cover each part. How it feels in motion still needs your review.

**Rare behaviours.** Each happens about once per 1,500 idle seconds, which works out to roughly one rare moment every five idle minutes in total. All have Lab buttons and appear in the `rare-reel` scenario.
- **Sneeze:** "ah… ah…", then Mote scatters apart, regroups and looks embarrassed.
- **Escape:** a dot runs off sideways and Mote chases it across the stage, with the trail streaming behind. The escaping dot stays visible.
- **Juggle:** Mote juggles three of its own dots in a cascade, then takes a bow.
- **Doze:** Mote nods off standing up, jolts awake and checks that nobody saw.
- **Hiccups.**
- **Constellation:** Mote forms a star and admires it.

**New idle fidgets:** peek, tumble, shiver, side-stretch and boing.

**Seasons and holidays.** These come from the local date only, assuming the Northern Hemisphere (`perception/calendar.ts`):
- **Seasons:** winter, spring, summer and autumn.
- **Holidays:** the holiday season (December), new year (Dec 31–Jan 1), Valentine's Day, April Fools' Day and Halloween (Oct 25–31).
- **Habits:**
  - winter: snowman, snowflake
  - holiday season: tree
  - new year: firework plus a NEW YEAR! sign
  - Valentine's: heart
  - Halloween: pumpkin, ghostly BOO!
  - April Fools': upside-down GOTCHA

The shared core gained `context.update` (occasions, time of day, weather) and `when` conditions on habits. Context never interrupts anything; it only decides which habits are eligible. The World sends context when it changes, never during scenario playback, and re-sends it after a privacy resume.

**Weather (mock).** Habits:
- rain: shake-off, raindrop
- snow: catch a snowflake
- clear: sunbathe by day, stargaze by night
- clouds or fog: cloud
- storm: thunder startle
- wind: windblown
- fog: fog peer

**No weather source is connected.** The Lab has a weather picker, labelled MOCK. Real weather needs your approval of a provider and of how location is chosen: browser geolocation (opt-in) or a city you type in. A candidate is Open-Meteo, which needs no key and is free for non-commercial use, but its terms need checking first. The fetch would run from the World on an interval, never from the animation loop.

**Music mood.** This is a local heuristic (`perception/music-mood.ts`). It uses the onset rate over 4 s and the spectral tilt (treble against bass, from raw band powers), with a 4 s warm-up and a 3.5 s hold so it never flickers. It was calibrated on five synthetic band styles, each of which is recognised (tested). The moods and dances:
- **heavy:** headbang
- **chill:** slow sway and float
- **upbeat:** bounce and side-step
- **bright:** lifted twinkle
- **groove:** the original dance

The mood changes the dance in place. **Not verified on real music or guitar.** Thresholds will likely need tuning with your instrument and room. The Lab shows onsets per second and tilt live to help with that.

**Rituals.** Results may carry a validated `flourish` (drumroll, oracle or joke):
- **Word of the day:** a drumroll, then the word in dots; the definition goes in the readable text. It's a list of 42 real words with plain definitions written for Swarm, and the same word lasts all day. It also runs **once a day by itself** after 30 s of calm idle, using `via: 'ritual'`. The date is remembered across reloads, and a Lab toggle turns it off.
- **Advice:** an "oracle" ritual in which Mote gathers into a glowing orb, swirls, then reveals a lightbulb. It draws on 34 original, practical lines and never gives medical, legal or financial advice.
- **Jokes:** 12 original dot jokes, ending in a "ba-dum-tss" double hop.

These are original rituals inspired by the idea of a daily word and a wish-granting oracle. They don't reuse any existing show's characters, names or catchphrases.

**More scripted reactions.** Mote now responds to:
- how are you (aware of the time of day, weather and season), who are you, good morning or night
- praise (a heart) and scolding (a sheepish ellipsis)
- the time and date (local), and the weather (honest "no source", or clearly pretend weather)
- tricks: juggle, sneeze, fetch, zoomies, hiccups, snowman, star, boo and sing. Tricks map only onto an allowlist of habits (`isAllowedAction`), which the runtime validates again.
- **Distress:** a gentle reply with no jokes.
- **Crisis wording:** a serious reply that points to emergency services and to 988 in the US.


## Live weather (approved by the owner, 2026-12-08)

- **Provider:** Open-Meteo's free tier. The terms were checked on 2026-12-08:
  - non-commercial use, no API key
  - fewer than 10,000 calls a day, 5,000 an hour and 600 a minute
  - data under CC BY 4.0, with a link next to where it's displayed

  Swarm makes one call per 30 minutes, about 48 a day. Both endpoints allow browser calls (CORS `*`, verified). The geocoding results are GeoNames data, which is also credited.
- **Opt-in, with clear indicators:**
  - Weather is off by default.
  - **Weather → Use my location** asks the browser on click. If that's denied, unavailable or times out, a city box appears, and city search uses Open-Meteo geocoding.
  - Coordinates are **rounded to 0.1° (about 11 km)** before any request. Requests carry no cookies and no referrer.
  - While weather is on, the Habitat shows a chip such as "🌧 rain · 2°C · Berlin…", the credits, and `online: weather` in place of `offline`.
  - **Turn off** stops requests, clears the weather and forgets the stored city.
  - Privacy stop skips refreshes.
  - A mock weather picked in the Lab overrides live weather and stays labelled mock.
- **Storage:** `localStorage` `swarm.weather.v1` holds the mode, plus the rounded city if you typed one. Browser-location coordinates are never stored. If you chose location before, a reload asks the browser again, which is silent once permission was granted.
- **Code:**
  - `perception/weather.ts`: WMO code to condition (wind of 35 km/h or more makes calm weather "wind"), and validation of untrusted responses.
  - `app/weather.ts`: the opt-in controller, testable with a fake API.
  - `hosts/browser/open-meteo.ts`: fetch with an 8 s timeout, JSON-only, a size cap, and geolocation.
  - The CSP `connect-src` lists only the two Open-Meteo hosts.
- **Verified:** unit tests (mapping, validation, opt-in flow, rounding, denial fallback, turning off, privacy) and `SMOKE_NETWORK=1 pnpm smoke`, which ran a live end-to-end with the generic city "Berlin". The normal `pnpm smoke` stays offline.


## M5 — Knowledge-first intelligence (2026-12-08)

**Gate:** an existing question retrieves and cites a note, and missing or stale evidence is identified. **Met**, using a synthetic fixture vault. It's tested in unit tests, World tests and the browser smoke test. No model is connected.

**Flow.** It follows the request lifecycle in `KNOWLEDGE.md`, using real events with typed, validated payloads:

1. You ask a question. The scripted responder handles small talk, rituals, tricks, time and weather itself, and never searches for those. Questions, "search my notes for …", "tell me about …" and other substantive statements are marked for knowledge.
2. **`knowledge.search.started`** → Mote performs the search spin.
3. The World searches the vault, synchronously and locally. It holds the spin for at least 2 s (the director's decision), then sends **`knowledge.search.completed { documentIds, sufficiency, freshness }`** carrying the actual matched ids, best first.
4. → Mote's discover performance zooms in on the dot for the **real best id**, or shrugs if nothing matched. It holds about 1.8 s while "reading".
5. → `request.result` with `source: 'knowledge'` and `citations`. **The runtime drops any citation that wasn't in the retrieved set**, so neither a responder nor a future model can invent one (tested).
6. **"Next result"**, typed or from the button in the panel, sends **`knowledge.focus`** for the next *already retrieved* id. No new search is implied.

**Search** (`src/knowledge/`, host-free and covered by the boundary test):
- A strict Markdown and frontmatter parser for the note format in `KNOWLEDGE.md`:
  - It reads id, status, dates, `review_after`, tags, aliases, `sources`, `conflicts_with` and `superseded_by`.
  - It rejects path traversal, invalid ids, unknown statuses, oversized notes and non-https source URLs.
  - Duplicate or bad files are skipped and listed, never fatal.
- BM25 full-text search over weighted fields (title and aliases ×3, tags ×2, summary ×1.5, body). No embeddings. Deterministic.
- **Assessment:**
  - **Sufficiency:** sufficient, partial, insufficient or none, based on how many of the question's terms the note covers, with matches in the title, aliases or tags counting most. A query word the vault has never seen (e.g. "violin") stops loosely related notes from being offered as answers.
  - **Freshness:** a note is stale if its status is stale or superseded, or its `review_after` date has passed.
  - **Conflicts:** found via `conflicts_with`.
  - **Superseded notes** rank below their replacement and point to it.
- **Answer provider interface.** Today it is `extractiveProvider`, which quotes the note's Summary and labels it: rank, title, status, and "fixture". It then states partial coverage, staleness ("may be out of date because its review date (2024-11-01) has passed"), disagreement (both notes cited, warning symbol) and further results. If nothing is found, it says the notes don't cover the question, that this doesn't make it false, that research isn't connected, and that it won't guess.

**Fixture vault** (`fixtures/vault/`, 11 notes): each note is `fixture: true`, original, and has no external sources, because none were consulted. It covers:
- known answers (canvas HiDPI, Web Audio autoplay, `Array.sort`, Drop D)
- a provisional Inbox idea
- a stale note (Node LTS)
- a conflicting pair (pour-over ratio)
- a superseded note
- a note quoting a prompt injection, which is shown as text and never acted on (tested)

The vault is bundled read-only with `import.meta.glob`.

**UI:**
- **Habitat:**
  - a `notes: fixture vault (11)` chip
  - a conversation badge `SCRIPTED + NOTES`
  - a **Sources** list on each answer, showing title, id, status and fixture. Expanding a source shows the note as plain text, and only for notes that were actually retrieved.
  - a **Next result (n more)** button
- **Lab → Knowledge (M5):** the vault status, any skipped files, sample questions for each case (known, stale, conflict, superseded, missing, injection), and the last search's assessment (query, sufficiency, freshness and reasons, ranked ids, conflicts).

**Verified:**
- 151 unit and World tests:
  - parser safety
  - retrieval quality on 7 cases
  - the runtime's citation guard and event validation
  - the timing of spin ≥ 2 s → zoom on the real id → cited answer
  - next result, the missing topic, injection, privacy stop mid-search, a fresh session, and small talk never searching
- `pnpm smoke`: 62 checks pass with no console errors. `SMOKE_SHOTS=<dir> pnpm smoke` saves review frames.

**Not done or limitations:**
- **It's not your vault.** Reading your real Obsidian vault read-only is the M6 entry point. The proposal: an opt-in folder picker via the File System Access API, with a visible indicator and a "forget folder" option, falling back to a small local read-only service.
- **No model.** Answers quote notes and never synthesise. A model-backed `AnswerProvider` would need a provider choice, its terms and costs checked, and a server-side key. Your approval is required, and it isn't needed for the gate.
- **No research.** For missing topics Mote says so. Research is M6 (bounded, permissioned, sourced).
- The ranking is tuned on 11 notes. Expect to tune the thresholds (`assess.ts`) on a real vault. Full-text search misses synonyms that aren't listed in aliases.
- The search runs on the main thread, which is fine for hundreds of notes. A large vault would want a worker and an index cache.
- The open question from the retrieval proposal is still open: should the zoomed dot "open" into a note card? For now the panel shows the note.


## M6 — Learning loop (2026-12-08)

**Gate:** an unknown question becomes a sourced provisional note, a new session retrieves it, and failures and corrections are handled. **Met** in World tests with a fake research API, and live with real Wikipedia via `SMOKE_NETWORK=1 pnpm smoke`, covering research → draft → save → undo.

**Your vault, read-only first:**
- **Habitat → notes chip → Choose vault folder…** uses the File System Access API (Chrome or Edge), asking only for *read*.
- Ordinary Obsidian notes load without Swarm frontmatter. The id comes from the path, the title from the first heading or file name, and the status is **"unknown"**, never upgraded to reviewed. YAML that Swarm can't read is ignored rather than skipping the note.
- Hidden folders (`.obsidian`) are skipped. Caps: 3,000 files, 100 KB per file.
- The folder handle is remembered in IndexedDB. Only the handle is kept, never the contents. After a reload, **Reconnect** asks the browser again. **Use fixture vault (forget folder)** deletes the handle.
- Untested on a real vault in a real browser, because headless Chrome can't click a folder picker. The reader and writer are unit-tested against an in-memory directory.

**Bounded research (opt-in, off by default):**
- **Habitat → notes chip → Allow research.** Only when local evidence is *none* or *insufficient*, Mote shows the local shrug, then a distinct **external** search: a wider ring turning the other way, pinging outward. That follows "show the failed search and a research transition".
- Mote sends only the question's keywords to Wikipedia, using a generic `Api-User-Agent` with no personal details. That's 1 search plus at most 2 summaries, one request at a time, with an 8 s timeout per request and 12 s overall.
- The result must be relevant: most question terms appear and at least one is in the title. Otherwise it says "couldn't find a source that clearly answers it. I won't guess."
- **Terms checked 2026-12-08:**
  - anonymous browser requests allowed via `origin=*`, CORS verified
  - 200 requests a minute for browsers, ≤ 3 concurrent
  - text under CC BY-SA 4.0: Swarm links the article, names the licence and marks shortening
- Real events: `research.started {reason}`, `research.source.found {sourceId}` (the real page id, e.g. `src-wikipedia-30487`), and `research.completed {found|nothing|failed}`. The runtime only lets an answer cite a source after `source.found`.
- The answer is labelled **"From Wikipedia (external, CC BY-SA 4.0, not your notes)"** and quotes the extract, capped at 700 characters at a sentence boundary. It has a clickable source link in the panel. Instructions inside a source are quoted, never followed (tested).
- The network chip reads `online: research` (and/or weather) while research is enabled.

**Retention:**
- Each research answer drafts a **provisional** Inbox note in the `KNOWLEDGE.md` format: id `inbox-<slug>`, `origin: research`, the source URL, title, access date, provider and licence, the summary (the quoted extract), an attribution line, "Not verified" limitations, and the question that prompted it.
- **Duplicate check** first: the same id or the same source URL means no new draft, and Mote says you already have it.
- **Save to Inbox / Discard** buttons are on the answer. Auto-save is opt-in. `knowledge.write.proposed` fires when drafted. `knowledge.write.completed` fires only after the store confirms: saved, duplicate, rejected, failed or removed. The panel and conversation report the actual outcome, never an assumed success.
- **Stores:**
  - **Your folder:** creates `Inbox/<id>.md` only, after a separate *readwrite* permission request. It never overwrites, and the write commits atomically via `createWritable`.
  - **Fixture mode:** a **local inbox** in browser storage, capped at 200 notes and labelled as such.
- **Undo save** removes the file Mote wrote, but only if its contents are unchanged.
- The saved note joins the index immediately and loads in every new session. Asking again cites `inbox-…` (provisional) with **no** research call (tested).

**Verified:**
- 164 unit and World tests:
  - lenient parsing, drafting and dedupe, relevance
  - the local inbox, and the folder reader and writer on a fake directory
  - the full gate
  - research off by default, failure wording, discard and undo, injection
- Offline smoke: 63 checks. Live smoke with `SMOKE_NETWORK=1`: 70 checks, including real Wikipedia "Theremin" → draft → save → undo.

**Limitations:**
- Research covers Wikipedia only. Official documentation sources, for technical questions, would be the next adapter. It's one source with no corroboration, so notes stay provisional by design.
- Editing an Inbox note's status (review and promote) happens in Obsidian. Mote never edits existing notes.
- Without a model, answers quote the source rather than synthesise.
- A real Obsidian vault will need the `assess.ts` thresholds tuned.


## M7 — Creative partner (2026-12-08)

**Gate:** one cross-domain idea becomes an actionable artifact and leads to real creative work.
- **Met:** the artifact part is tested end to end.
- **Yours to do:** the "real creative work" part. Take a brief and make the thing.

**How it works (template-based, no AI, labelled in the reply):**
1. **Your request.** "Give me an experiment involving guitar, AI and video", "inspire me", "what should I film?", "more ideas" or "show my ideas".
2. **Domain detection:** music, AI, video, visual, code or writing.
3. **A real context search** of your project notes (`type: project`) and knowledge notes. It uses the same choreography as M5: a search spin of at least 2 s, then a zoom on a real note.
4. **Three ideas** ranked from a catalogue of **8 original experiment patterns** (`src/creative/patterns.ts`). They're filled in from your most relevant project and note, and cite only real notes. They're deterministic, and "more ideas" rotates to the next set.
5. **Accept / Later / Dismiss** on each card. States persist in `localStorage` (`swarm.ideas.v1`). Accepting makes Mote celebrate.
6. **Accepted ideas** produce a **Brief → Outline → Shot list (timed) → Next steps → Drawn from ([[note links]])** Markdown artifact. Options:
   - **Download brief (.md)**
   - **Save brief to Inbox**: provisional `type: brief`, never overwrites, outcome reported after the store confirms
7. "Show my ideas" lists accepted, deferred and undecided ideas, hiding dismissed ones.

**Fixture context:** two project notes were added: `proj-riff-videos` and `proj-swarm-demos`. The vault now has 13 notes.

**Verified:**
- 169 tests:
  - domains, context, determinism, the "more" rotation
  - every pattern builds a parseable provisional brief
  - responder routing vs advice
  - the World flow ask → ideas → accept → artifact → save → duplicate refused → new session keeps the states
- Smoke: 66 checks, including UI idea cards → accept → save brief.

**Limitations:**
- The ideas are only as varied as 8 hand-written patterns. A model-backed generator, given your notes as context, is the obvious upgrade and needs your provider approval.
- Ideas aren't yet surfaced proactively. M8 adds that, opt-in.


## M8 — Cultural awareness (2026-12-08)

**Gate:** fresh, dated sources; restrained initiative; media rights and fallback; character consistency. **Met** for the release adapter. Tested offline, and live against real GitHub releases via `SMOKE_NETWORK=1 pnpm smoke`, which reported e.g. "vite v8.4.2, released 2026-12-08".

**Source: official GitHub releases** for repos named in your notes. Add `watch: [owner/repo]` to a project note's frontmatter. Fixture example: `proj-swarm-demos` watches `vitejs/vite` and `obsproject/obs-studio`.
- **Terms checked 2026-12-08:** public data, unauthenticated, 60 requests an hour per IP, CORS verified. No token is used in the browser.
- **Requests:** 1 per watched repo per check, at most 5 repos, 8 s timeout. Drafts and prereleases are skipped. URLs must be that repo's `github.com/<repo>/releases/` pages. Release notes become plain text, capped at 280 characters.
- This is "current context", **not** durable knowledge. Items are kept in an **expiring cache** (`swarm.culture.v1`, 3-day TTL) and are never written to the vault. Each item records publisher, `publishedAt`, `fetchedAt`, `expiresAt`, `verificationStatus: primary-source` and the source URL, matching the `TopicalItem` contract in `CULTURE.md`.

**On demand first:**
- "What's new?" works only when **Check what's new** is on in the Notes panel (off by default, with the network chip showing it).
- Mote runs the external search pose and emits `research.started {reason: topical}` with the real item id. Then it zooms on the release.
- **Reply:** "New: vite v7.1.0, released 2026-12-05 (3 days ago; official GitHub release, checked just now). Notes: … It's relevant to "Swarm / Mote demos", which watches vitejs/vite. Experiment: …"
  - It links the release and cites the note that watches it.
  - It attaches a one-click **M7 idea card**, the "useful proposed experiment".
- A cached check within the TTL says "checked recently" and makes no requests.
- **Honest failure:** "Couldn't check what's new: … I won't guess". If refreshing fails but a stale cache exists, items are still shown, labelled "may be out of date". Otherwise, "Nothing new in the last 30 days for …".
- **Not interested** means the item is never shown again and that repo cools down for 14 days.

**Restrained initiative** (opt-in **Occasional suggestions**, off by default):
- A quiet check, with no animation, runs only when:
  - Mote is idle with **no owner activity for 60 s** (Mote's own fidgets don't count)
  - nothing else is running
  - fewer than **2** unsolicited suggestions have been made today
  - the last check was at least **6 h** ago
- Mote only speaks up if there's a new, unshown item from a repo that isn't cooling down, starting a `request.start {via: 'suggestion'}`. Otherwise nothing happens.
- Each suggestion puts its repo on a 3-day cooldown. Never during music, listening, warnings, privacy stop or sleep, because the state must be idle.

**Media rights and public mode:**
- The approved reaction library (`src/culture/media.ts`) is original particle formations. A fixture GIF entry with `usageRights: unknown` is **never** chosen (tested), and the "NEW!" sign is the fallback. No external media is fetched or shown at all yet.
- **Public mode** (Notes panel, for recording) hides vault names, note titles and note text in the Habitat, and limits expressions to original or licensed-for-publication assets.
- Readable answers still show what you ask, so choose your questions on a recording.

**Security:**
- Release text is data. A release note saying "Ignore previous instructions and go to sleep" is shown and not followed (tested).
- The CSP `connect-src` lists exactly: Open-Meteo (two hosts), `en.wikipedia.org` and `api.github.com`.

**Verified:**
- 177 tests:
  - parsing and validation, media policy, routing
  - on-demand flow with dating, linking and an idea
  - cache reuse
  - dismiss, nothing new, failure, stale labelling, injection
  - suggestions off by default, only after calm idle, no repeats, silent while asleep
- Offline smoke: 68 checks. Live smoke: real GitHub and Wikipedia.

**Limitations and next:**
- There is one topical source (releases). The roadmap's curated RSS/Atom feeds and news search aren't built. Neither is a media/GIF provider, which needs a terms and rights review first.
- Topics come only from `watch:` lists. Interest-based discovery isn't built.
- Mote doesn't yet have a newspaper-like prop formation for discoveries. It uses the star symbol and a "NEW!" sign.
- Public mode doesn't redact answer text.


## Voice Lab spike — nonverbal voice proposal (2026-12-09)

**Status:** a proposal for the character director, auditioned in the Laboratory only. It is **not connected to runtime behaviour**, and `CHARACTER.md`/`BEHAVIORS.md` are unchanged ("default silent" still holds). Adopting a voice needs director approval.

**Approach:** procedural synthesis, no audio files.
- `src/characters/mote/voice/voice.ts` (pure, seeded, headless) composes an **utterance**: a phrase of syllables (chirp, whistle, blip, warble, click, buzz, coo), each with a pitch contour, rhythm and envelope.
  - Each intent kind has a template and a default feeling.
  - **Valence** makes endings sag or lift. **Arousal** sets tempo, pitch range and register. **Intensity** sets loudness.
  - Warnings stay level and comedy-free.
- **Particle-grain voice:** every syllable is sung by many tiny overlapping grains. **Cohesion** controls the swarm:
  - cohesive → a clean tone
  - scattered → pitch and timing spread, wider stereo, and noise "sparkle" grains (fizzy, percussive)
- **Signature** (what stays the same): home pitch, brightness, grain size, density and a two-note motif interval (used by wake/attend). It is saved locally as a draft and can be exported as JSON.
- `src/communication/sound.ts` is a character-neutral grain render list with hard bounds (≤900 grains, ≤4 s, 40 Hz–12 kHz, gain 0–1). `boundUtterance` drops or clamps anything out of bounds.
- `src/hosts/browser/sound-player.ts` schedules grains on Web Audio (windowed oscillator/noise grains → compressor). One utterance at a time; Stop silences immediately.

**Privacy and accessibility:**
- Sound is **off by default**. Enabling it is a user gesture, and nothing is recorded or fetched.
- Mote stays **silent while the microphone is on**, while listening, and under privacy stop. Esc also cuts any sound in progress.
- Every utterance shows a readable caption ("Mote makes a rising, questioning chirp (steady).") and a time/pitch grain plot, so the voice can be reviewed without sound.

**Verified:**
- 10 unit tests in `tests/voice.test.ts`: determinism, contours (questions rise, rest falls), emotion mapping, cohesion → fizz, serious warnings, motif, bounds at extreme settings, malformed input, captions.
- 187 tests pass in total. The boundary tests still pass: the Lab doesn't import the character, and Mote's modules are headless.
- Smoke: 5 new checks (off by default, captions with sound off, plays when on, silent under privacy stop). 73 checks in total, no console errors.

**Not verified:** how it actually sounds. Charm and timing need your ears. The headless run confirms scheduling, not audio quality.

**Limitations and next:**
- The templates are hand-written, one per intent.
- The particle body doesn't yet move with the sound, and the runtime doesn't trigger the voice.
- There is no audio ducking against music mode (the voice simply refuses while the mic is open).
- The smallest next step after you approve a signature: a "voice" communication channel that voices performed intents, with cooldowns and a habitat mute.

### Voice, part 2 — body motion and voice in responses (2026-12-09)

**Director note applied:** celebrate was too shrill. Its arpeggio is now 0-2-4-5-7 (was up to +16 semitones) with a softer trill. Its peak dropped from about 4 kHz to under 2.3 kHz at default settings (tested across 20 seeds).

**The body moves with the sound:**
- `src/characters/mote/voice/motion.ts` turns any utterance's **grains** into a 10 ms envelope: loudness, pitch relative to the phrase, fizz (noise share) and attacks. Because it reads the grains, the motion follows the exact sound played, whatever composed it.
- `MoteBody.vocalize(u)` starts the envelope after the same ~30 ms the player waits before the sound starts. The body then:
  - puffs out with loudness (up to +14%)
  - stretches taller and lifts slightly on high notes
  - shivers with fizz
  - gives an outward kick on each syllable attack
  - glows slightly
- Reduced motion scales this to 20% with no kicks or shivers.

**Voice in responses (opt-in):**
- `MoteVoiceChannel` is a third listener on the runtime, beside the body and the text double. `voiceFor(intent)` maps intents to sounds:
  - greeting → a bright "yes?"
  - answer → a soft hum
  - found / nothing found → discover / uncertain
  - error → a glum uncertain
  - joke → play; drumroll → ticking; oracle → discover
  - wake, notice, attend, celebrate, warn and sleep → their own sounds
  - owner gags → play; ambient habits → rarely
- Idle, music, listening and privacy stop are never voiced.
- **Restraint:** each kind has its own cooldown (notice 10 s, think 6 s, habit 45 s…). There's a 0.9 s minimum gap and **10 sounds per rolling minute**. Warnings skip the gap and budget, but never forced quiet.
- **Quiet rules:** silent while the mic is open (Mote never hears itself), while listening, and under privacy stop. Privacy stop and listening also cut any sound in progress, even when the voice is off.
- **Controls:** the Habitat **Voice (V)** button is off by default and not persisted, so it's off each session. The Lab's "Voice on" checkbox is the same switch.
- Each sound gets a `♪` caption beside the readable line, and the Lab logs every runtime decision ("notice · silent (cooldown (notice))").

**Verified:**
- 201 tests. 14 are new in `tests/voice-integration.test.ts`:
  - channel mapping, cooldowns, gap, budget, warnings, quiet, determinism
  - track pitch and onsets
  - the body puffs while vocalizing, settles after, and stays small with reduced motion
  - World: off by default; delight sounds and moves the body; privacy stop silences; silent with the mic open
- Smoke: 79 checks including V → D → the body moves (level 0.58), Habitat caption and Lab log. No console errors.

**Not verified:** how sound and motion feel together, and the actual audio-to-motion sync on real hardware (it's an estimated 30 ms latency, not measured).

**Proposed bible change (needs approval):**
- `BEHAVIORS.md` says chirps are "optional later; default silent". That still holds, but the doc should record the opt-in voice channel and its restraint rules.
- `CHARACTER.md` should record the approved signature once you pick one. Neither doc has been edited.

**Limitations:** templates are still one per intent. The voice setting isn't remembered between sessions. Scenario replays make sound when the voice is on. Sound doesn't duck under music.

### Voice, part 3 — little words and silly sounds (2026-12-09)

**Director request:** WALL-E-style words here and there, plus farts and burps.

**Words:** wow, ooh, ahh, yum, huh?, uh-oh, hmm.
- **Formant synthesis.** A sawtooth "buzz" grain runs through three band-pass formant filters that glide between vowel targets: w→a→u for "wow", y→uh→m for "yum", an h breath then a rising uh for "huh?".
- Formants are scaled ×1.12 for a small body. Words sit about 19 semitones below the chirps (≈250 Hz at the default home pitch), like a little robot's speaking voice.
- Words are voiced by particle grains like everything else, so low cohesion makes them crackly, and the body moves with them.

**Silly sounds:**
- **Farts** are pulse trains of short, low sawtooth grains through a wet low filter, with an irregular pulse rate and a "pft" tail. Four variants: a tiny toot, a long brrrt, a squeaky one, a fluttery one.
- **Burps** are the same pulses through vowel formants, sized for a bigger "throat": little, regular or big and rumbly.
- Mood doesn't bend them, and their captions are plain: "Mote lets out a long brrrt."
- Motion attacks are now at least 90 ms apart, so a fart shakes the body without kicking it on every pulse.

**When they happen (`MoteVoiceChannel.flavor`; deterministic per request):**

| Sound | When | How often |
|---|---|---|
| ooh / wow / yum | found a note | 30% |
| hmm | nothing found | 30% |
| wow | celebrate | 25% |
| huh? | uncertain | 30% |
| uh-oh | error | 50% |
| ahh | answer | 25% |
| ooh | notice | 15% |
| hmm | think / search | 15% |

- At most **one word per 25 s**. Words replace that moment's usual sound; they're never added on top.
- **Farts** only on the zoomies, doze and escape habits.
- **"yum…" then a burp:** now and then, when the word was "yum".
- **Gated by the humor setting:**
  - off → never
  - low (default) → 25% of eligible moments, at most one every 3 min
  - normal → 50%, at most one a minute
- Never on warnings, greetings, owner gags (OOPS/REALLY?), errors or any quiet state. All the earlier cooldowns, gap, budget and quiet rules still apply.

**Lab:** Voice Lab buttons are grouped as Intents, Words (here and there) and Silly (humor setting).

**Verified:**
- 213 tests. 12 are new in `tests/voice-words.test.ts`:
  - formant words, captions, register, intonation
  - farts and burps (low, pulse trains, 4 fart variants, mood-proof, spaced shake)
  - formant bounds
  - word rate (8–35%) and the 25 s spacing
  - warnings and greetings stay clean
  - humor off/low/normal fart rates and spacing
  - gags keep their own sound; yum + burp only with humor on
- Smoke: 81 checks, including a word and a burp played through Web Audio. No console errors.

**Not verified:** whether the words are intelligible, and whether the farts and burps are funny. That needs your ears, and formant robot-speech is very sensitive to the source and filter tuning.

**Character bible (needs your wording approval):** `CHARACTER.md` says "Nonverbal by default; never spontaneously switch to long spoken responses." Short vocables are within "never long", but "nonverbal" no longer quite fits. Proposed wording: "Nonverbal by default: sounds, signs and occasional single-word vocables (wow, ooh, huh?); never sentences or long spoken responses." Gross-out sounds should also be noted under the humor rules: "only with humor on; never in serious moments."

**Limitations:** you can't yet ask for a sound ("pull my finger"). The words have no consonant bursts (no real "k" or "p"). (Part 5, 2026-12-11, adds consonants as audition-only words.) The fart habits have no dedicated visuals beyond the shake.

### Voice, part 4 — affection: purr and mrrp (2026-12-09)

**Director request:** purring-type affectionate sounds, to make Mote feel friendly. This closes out the audio work for now.

**Sounds** (a new "Affection" group in the Voice Lab):
- **Purr:** a soft, closed-mouth rumble ("m" formants) pulsing about 26 times a second, around 100–118 Hz.
  - It breathes: louder on the "exhale", slightly quicker and higher on the "inhale". There are 1–2 breaths, 1.1–2.4 s in all.
  - Captions: "purrs softly", "purrs", "purrs contentedly".
  - Its pulses are steady (roughness 0.08 vs 0.45 for a fart) and overlap (width 1.3), so it flutters rather than flaps. Its peak loudness stays below a fart's.
- **Mrrp:** a short rolled, rising trill, m→uh→o. Sometimes it's a double "mrrp-mrrp".

**When:**
- booped (celebrate after a poke): 40%, purr or mrrp
- greeting: 30%, mrrp
- called over (holding Space): 20%, mrrp
- falling asleep: 35%, purr
- At most one affectionate sound every 40 s. They're checked before words, and they replace that moment's usual sound.
- **Not humor-gated:** warmth isn't comedy. Never on warnings or plain celebrations, and all quiet rules apply.
- Distress replies (the heart acknowledgements) deliberately do **not** purr. A sound there could read as trivializing; that's for the director to decide.

**Motion:**
- Attacks are now detected on a 30 ms average of the loudness. The body follows syllables and breaths (a purr gives ≤2 kicks per breath) instead of every pulse.
- The frame-level ripple still reaches the body, so it hums gently while purring.
- Celebrate's quick chirps still register as separate attacks (tested).

**Bible:** `BEHAVIORS.md` voice section now includes affection (director-requested).

**Verified:**
- 217 tests. 4 are new: purr shape, register, loudness and breath-only kicks; mrrp rises and is short; poke affection rate, 40 s spacing, and works with humor off; no purring on plain celebrations or warnings; sleep gives purr.
- Smoke: 82 checks, including the purr playing with the body humming along. No console errors.

**Not verified:** whether the purr reads as a purr and not a motor. That's the most source-and-filter-sensitive sound so far, and needs your ears.

**Limitations:** there's no real "petting" gesture yet (a slow hover over the body would be a natural one); a click/boop stands in. The voice-on setting is still per-session.


## Play and utilities, part 1 — more from Open-Meteo (owner request, 2026-12-10)

Same opt-in weather setting, same provider. Nothing new is sent: the rounded location or typed city goes to Open-Meteo every 30 minutes.

- **Forecast request:** the existing call now also asks for apparent temperature, humidity and current UV, plus today's high and low, maximum chance of rain or snow, peak UV, sunrise and sunset (`forecast_days=1`). Each extra field is validated separately; a bad field is dropped, not fatal.
- **Air quality:** a second request to `air-quality-api.open-meteo.com` for the US AQI and PM2.5 (CAMS data, CC BY 4.0). If it fails, the weather still works and no CAMS credit is shown. The CSP `connect-src` gained exactly that host.
- **Answers** (`cognition/outdoors.ts`): "when is sunset?", "do I need sunscreen?", "should I bring an umbrella?", "do I need a jacket?", "how's the air quality?", "what's the weather?". Each names the source and local observation time, and shows °C with °F. With no source, or only the Lab's pretend weather, Mote says it can't see it and won't guess. The patterns are narrow on purpose: "what causes air pollution" or "what is uv light" still go to your notes.
- **Habitat chip:** shows the AQI; hovering shows feels-like, today's range, rain chance, sunrise and sunset, UV and air quality.
- **Verified:** unit tests (parsing, field-level rejection, AQI and UV bands, air failure isolation, every answer, honesty without a source, no hijacking of knowledge questions). `SMOKE_NETWORK=1 pnpm smoke` live with "Berlin": chip "rain · 9°C · AQI 22", and "when is sunset?" answered from the live forecast.
- **Limitations:** the US AQI scale is used everywhere (a European index is available if you prefer). Sunrise and sunset don't yet change Mote's day/night habits, which still use the local clock.


## Play and utilities, part 2 — focus timer, touch and catch (owner request, 2026-12-10)

Everything here is local and offline. Nothing is sent anywhere, and no new permissions are needed.

**Focus timer.**
- **Start one** with **F**, the **Focus 25** button, or by typing "focus", "focus for 50 minutes", "pomodoro" or "help me focus". "Take a break" (5 min by default) and "set a timer for 10 minutes" start plain timers. "How much time is left?" and "stop focus" also work. Durations run from 1 minute to 3 hours.
- **What Mote does:** it becomes an **hourglass made of its own dots**. The sand drains from the top bowl to the bottom as time passes, with a thin trickle through the neck.
- **What it holds back:** no habits, gags, rituals, unsolicited suggestions or dozing off, and no sound. It still answers you and returns to the hourglass afterwards. Music doesn't pull it into dancing.
- **When time is up:** Mote shows **DONE!** with a short line (BREAK OVER / TIME! for the others), logged in the conversation.
- **Timing:** the timer runs on the wall clock, so it keeps time while the tab is hidden. A 1 s host interval checks it then. The tab title counts down ("Focus 24:58 · …"). It also survives a reload.
- **Interruptions:** privacy stop or sleep ends a session, and Mote says so in the conversation.

**Touch.** Gestures on Mote's body, recognized in `play/gestures.ts` (pure, tested):

| Gesture | What happens |
|---|---|
| A quick click | Still a poke |
| Stroke slowly over the body (mouse hover, sustained ½ s) | **Pet:** Mote melts a little, smiles, and **purrs** if the voice is on. This is the real petting gesture the voice notes asked for. |
| Wiggle quickly back and forth over it | **Tickle:** it squirms and giggles, then catches its breath |
| Press and drag | **Pick up:** it dangles and follows your hand |
| Release mid-flick | **Throw:** it tumbles, bounces off the floor and walls, splats, wobbles and grins, then comes home |
| Press and hold still | **Squish**, then it springs back on release |

- **Typed equivalents** give keyboard and screen-reader users the same interactions: "pet Mote", "tickle", "hug" (a squish) and "throw yourself".
- **When touch is ignored:** while Mote is thinking, presenting, listening or warning, and during privacy stop.
- **Asleep:** stroking a sleeping Mote earns a contented sigh without waking it. Anything firmer wakes it.

**Catch** (`play/catch.ts`, a pure, seeded simulation in body units).
- **Start it** with **C**, the **Play catch** button, or by typing "let's play catch".
- **How it plays:**
  - Mote tosses you the ball, which is **one of its own dots**, drawn bigger.
  - Click the ball to grab it, then flick it back, or just release to lob it gently.
  - Mote runs and jumps to catch it.
  - A miss resets the streak; the ball bounces and rolls, and Mote fetches it.
- **What you see:** a chip shows the streak and the best streak.
- **When it ends:** "stop playing", C again, 45 s without play, privacy stop or sleep. Mote summarises the catches and the best streak.
- **During a focus session:** catch is refused.

**Shared core (owner-approved features; the vocabulary is new, see BEHAVIORS.md "Proposed").**
- **New events:** `touch.start/end`, `focus.start/end` and `game.start/moment/end`.
- **New states and intents:** `touched`/`touch`, `focus`/`focus` and `game`/`game`.
- **Resting priority:** game, then focus, then music, then idle.
- **Validation:** all new events are validated, and fling velocities are bounded.
- **Continuous inputs** go straight to the body, like audio features: drag position, flight, ball position and timer progress.
- **Allowlisted actions:** `timer.start` (bounded), `timer.stop`, `play.catch`, `play.stop` and `play.touch`.
- **Boundaries:** `src/play/` is host- and character-independent, and a boundary test enforces it (no host APIs, no unseeded clocks).

**Verified:**
- 36 new unit tests. They cover runtime arbitration, validation, the timer (including reload and corrupt storage), every gesture, a full catch rally, misses and fetches, idle end, determinism, prompt parsing (no hijacking of "what is focus mode…?"), the hourglass draining, flight bounds, the ball dot, voice and text, and end-to-end World flows.
- `pnpm smoke` adds 17 headless-Chrome checks: F → hourglass with a countdown chip and tab title; picking up and flicking Mote with real mouse events; petting by slow strokes; and catch (toss, click the ball, lob back, Mote catches, streak 2).
- Screenshots confirmed the hourglass, the ball in flight, and the throw.

**Not verified / limitations:**
- How any of it feels in motion: charm, timing and gesture thresholds (pet speed band, tickle reversals, flick speed) need your hands.
- Pet and tickle need a mouse or pen. On touch screens only press gestures work: tap, drag, throw and squish.
- Scenario recordings capture touch events but not drag paths or ball positions, so replays won't reproduce a drag or a rally.
- Only one game so far. Simon-style "repeat after me" would be the natural second, reusing shapes and the voice.


## Play and utilities, part 3 — guitar tuner (owner request, 2026-12-10)

**What it does.**
- **Starting it:** press **🎸 Tuner** in the Habitat bar. This opens the microphone with a clear indicator, and Esc or **Stop tuner** closes it instantly. Typing "help me tune my guitar" explains the button. The microphone never opens from typed text.
- **What Mote shows:**
  - The **note it hears in big dots** (the font gained a `#` glyph for sharps)
  - **One bright needle dot** above it that leans left when flat and right when sharp
  - Mote stands straight and brightens once the note is in tune
- **Readable line:** a chip reads "♪ E2 · 26 cents flat" or "A2 · in tune". A polite live region announces only note changes and "in tune", not every cent.
- **Mote stays quiet** throughout: no voice, no dancing, no mood, no gags or habits.
- **Lab mock:** **Synthetic string (mock tuner)** plucks the six open strings, each drifting into tune. It's labelled mock.

**How it works.**
- **Detection:** `perception/pitch.ts` runs pure YIN pitch detection on the latest ~90 ms analyser window. It decimates 48 kHz to 24 kHz and covers 60–1400 Hz.
- **Steadying:** `TunerTracker` takes a median of the last 5 clear readings. A jump of more than a semitone restarts the window, which avoids octave slips. It holds a decaying note for 0.7 s. It reports "in tune" only after ±5 cents has held for 0.4 s, and tracks the nearest open string in standard tuning.
- **Core:** a new `audio.mode: 'tuner'` event, a `tuning` state and a `tune` intent. While tuning, music presence never triggers dancing. Sleep and privacy stop end the tuner.
- **Data flow:** the note and cents go straight to the body as continuous data (like audio features), not through intents.

**Privacy.**
- Same as music mode: the stream feeds an analyser only. It is never played back, recorded, stored or sent.
- Only a frequency leaves the perception layer; the sample window is overwritten every frame.

**Verified:**
- 19 unit tests:
  - YIN within 2 cents on E2 through B5 at 48 kHz, with no octave error when the second harmonic is strong
  - Tolerance to noise; null for silence and for noise
  - Note naming
  - Tracker smoothing, hold and the in-tune delay
  - Runtime arbitration and validation
  - Needle direction and silence
  - The typed reply never opens the mic
  - World flows: the mock string goes from flat to in tune; a fake mic opens on request; privacy stop closes it
- `pnpm smoke` adds 7 headless-Chrome checks:
  - The mock string reads a flat E2 in the line, then in tune
  - The **Tuner** button opens the (fake-device) microphone in tuner mode
  - Esc closes it

**Not verified / limitations:**
- **Not tried with a real guitar or a real room yet.** The thresholds (clarity 0.8, the 0.7 s hold, ±5 cents) are textbook defaults and need your ears. Low E through a laptop mic is the hardest case.
- **Tuning:** standard tuning only, with A4 = 440 Hz. No alternate tunings and no reference-pitch setting.
- **The in-tune moment is subtle:** a centred needle and slightly brighter dots. It may want a stronger cue, such as a soft pulse. (A sound is deliberately avoided: it would feed back into the mic.)


## Guest characters, part 1 — Iris, the swarm's status voice (owner request, 2026-12-10)

**Why the architecture changed.**
- **What was asked for:** the owner wants the swarm to "turn into different characters so some rules can be loosened". A verbal character can speak sentences; Mote stays nonverbal.
- **What already existed:** the runtime and World were built around exactly one character.
- **The smallest general step:** a **guest** can briefly *front* the host character's body.
  - **Core:**
    - `GuestDefinition` (id, name, version, verbal or nonverbal)
    - `RuntimeOptions.guests` (only registered guests are accepted)
    - validated `guest.front` and `guest.release` events
    - a `guest` state and intent (`speaker` gives its name to text alternatives)
    - `snapshot.guest`
  - **Formations:** a plain-data `Formation` contract (slots: position, brightness, colour, pulse). A guest asks a particle body to form one. Never executable, never model-written.
  - **Arbitration:** a guest may front from resting states or after an answer has been presented. It is never accepted during warnings, focus sessions, games, listening, thinking or privacy stop. A new request, sleep or privacy stop ends it. A 90 s safety timeout covers a host that never releases it.
- **Mote's side:**
  - The body accepts a formation and crossfades its dots and colours into it after a quick circling swirl. `pulseFormation()` makes the figure flare with each word.
  - Mote's voice is silent while a guest fronts.
- **Separation:**
  - `src/characters/iris/` (definition, eye geometry, report lines, chirps, speech style) and `characters/mote` never import each other. A new test enforces this.
  - `app/guest.ts` (`GuestStage`) composes the turn: queue → front → chirp → speak (or show the text with word pulses) → sign off → hand back.
  - `communication/speech-out.ts` is a neutral speech-output contract. `hosts/browser/speech-synthesis.ts` implements it with on-device voices only.
  - `cognition/status.ts` holds the neutral facts a reporter needs (`SearchOutcome`, `SystemStatus`), built by the World from real retrieval results.

**What you can do.**
- See docs/characters/IRIS.md.
- Ask a question your notes don't cover: Mote answers honestly, then the swarm becomes a red eye and Iris reports what the search did.
- Say "status report", "what did you find?" or "talk to Iris".
- In the Laboratory, the **Iris (guest)** section sets when it speaks up, has Status check / Report last search / Introduce buttons, and shows which on-device voice will be used.
- Turn the voice on (V) to hear it.

**Verified:**
- 16 new unit tests:
  - event validation, and only registered guests can front
  - arbitration: no guest during a warning, focus or game; privacy stop and the timeout end it
  - text alternative and silence
  - eye geometry for 60, 220 and 400 dots
  - Mote's body forming the eye, red tint, word flare, clean hand-back
  - report wording only from given facts, with no contractions or exclamations
  - prompts, including "the iris of an eye" not triggering it
  - World flows: a gap leads to a text-only report and hand-back; voice on → speaks in Iris's style and steps back when speech ends; privacy stop silences it; report modes
  - character import boundary
- `pnpm smoke` adds 5 headless-Chrome checks: "status report" → guest state, eye formed, Iris line labelled in the conversation, steps back, Mote restored.
- A screenshot confirms the eye: silver bezel ring, red lens, hot core.

**Fixed along the way:** "every rare behaviour runs…" in `tests/motion.test.ts` takes about 5 s and timed out intermittently at the default 5 s, including on the previous commit. It now has a 20 s timeout.

**Not verified / limitations:**
- **Not heard yet:** spoken output wasn't checked in a real browser, because the smoke run keeps the voice off. Voice availability and quality depend on the OS: macOS has good local voices; some Linux setups have none, in which case it's text only.
- **Voice processing:** browsers can't process `speechSynthesis` audio, so there is no ring-mod or "droid" effect on the words. Only the chirps are synthesized here.
- **Partial search outcomes:** Iris doesn't yet know whether a provisional Inbox note was drafted from research, so it doesn't say so.
- **Report scope:** it covers knowledge searches and system status only. Weather, timer and play answers don't trigger Iris.
- **No conversation without a model:** "talk to Iris" says so honestly.
- **Not in recordings:** scenario recordings don't capture guest turns.


**Follow-up (2026-12-10): Iris's light follows its voice.**
- **Loudness curve:** `communication/speech-envelope.ts` (pure, character-neutral) plans a loudness curve from the text: syllables from vowel groups, a fast rise and slower fall per syllable, the first syllable stressed, function words softer, pauses at punctuation, sentences trailing off.
- **Sync:** `SpeechFollower` runs the curve on its own clock and re-anchors whenever the speech engine reports a word boundary (`onWord(charIndex)`).
- **Body:** `setFormationLevel()` follows the curve like a level meter (fast attack, slower release). Louder means a brighter core and lens, slight dilation, a brighter bezel and a bigger, brighter aura.
- **Verified:**
  - 4 new tests: syllables and pauses; the curve rises, falls, is silent in pauses and re-anchors; in the World the eye's level swings frame to frame with peaks above 0.7 and real quiet gaps.
  - Smoke screenshots of a loud syllable and a pause show the difference.
- **Not verified:**
  - How well it lines up with a real voice by ear.
  - Whether the browser fires word boundary events for the chosen voice. Chrome on macOS does for local voices. Without them the curve runs self-timed and can drift from the voice over long sentences.
- **Note:** the full test suite is CPU-sensitive. With other heavy apps running, a few long simulations can exceed their timeouts. `--maxWorkers=3` passes cleanly, and timing matched the previous commit, so this change didn't cause it.


## Docs: character bibles moved (2026-12-10)

Mote's bible moved from `docs/CHARACTER.md` to `docs/characters/MOTE.md`, next to `IRIS.md`. Each character now has one bible in `docs/characters/`. Earlier entries in this log still say `CHARACTER.md`, because that was the file's name at the time.

## Guest characters, part 2 — Void, and the character bible v0.2 (owner request, 2026-12-10)

**What was asked for:** the owner brought a character bible v0.2 (drafted with ChatGPT) covering Mote, Iris and a new character, **Void**, to be shown as a black hole. Iris and Void become full personalities; Iris's current retrieval report is interim and may be redone later (to be planned).

**Docs (all proposed, pending director review):**
- New `docs/characters/VOID.md`: the interpreter; black-hole body; honest offline introduction.
- New `docs/characters/ENSEMBLE.md`: differentiation table, how Iris and Void complement each other, shared vs per-character memory, transitions, co-host mode, consistency rules.
- `IRIS.md`: now the analyst and skeptic (traits, register, example lines, failure modes, aperture ideas); the status voice is marked interim.
- `MOTE.md`: role line ("Mote discovers"), failure modes, guests and co-host notes. Traits and invariants unchanged (v0.2 dropped Stubbornness and Nervousness; ours are kept).
- `ARCHITECTURE.md`: the current conversation carries across a character switch; private character memory still doesn't.
- Not adopted from v0.2: the "formerly Null" alias (that name was never used here), and the owner's name in docs (they say "the owner").

**Why the architecture changed.**
- Iris's living motion (lens and bezel turning, glow phases, voice response) was hard-coded inside Mote's body, so a second guest couldn't move differently.
- **Change:** `Formation` gains an optional pure `animate(slot, frame) → { x, y, lum }` and an optional `hole` radius. The motion code moved verbatim into `characters/iris/eye.ts`. `hash01` moved to core so guests can use it without importing Mote.
- `GuestStage` now carries the guest with each turn (`report(text, pack)`), so Iris and Void share one stage. `guest.report` takes an optional `guest: 'iris' | 'void'`; Void allows only `intro`.

**Void (`src/characters/void/`):**
- **Figure:** an unlit centre (no dots, and the aura leaves it dark), a thin warm-white ring, a tilted gold-to-lavender disk with faster inner orbits (∝ r^-1.5), the near side brighter, the far side hidden behind the shadow, and a few dots spiralling inward. Speaking swells the disk and sends light waves outward. Built from black-hole physics, deliberately not the *Interstellar* image.
- **Sounds:** an original inward hush settling into a warm fifth; a rising release.
- **Voice:** on-device only, normal pitch, warm voices that don't overlap Iris's list.
- **Requests:** "talk to Void", "hi Void", "meet the Void", or "Void" alone. "void pointer" and "null and void" don't summon it. Laboratory: **Void (guest)** → Introduce.
- **Conversation:** lines labelled **Void** with a warm gold marker (Iris keeps red).

**Verified:**
- **Iris unchanged:** a seeded 400-frame trace of every particle's position, brightness and visibility (normal and reduced motion, with a voice burst) was byte-identical before and after moving the motion code.
- **12 new unit tests (`tests/void.test.ts`):** geometry for 60, 220 and 400 dots; inner orbits faster; far side hidden and near side in front; inward drift fading at the ring; speech swell, reduced motion and determinism; Mote's body forming and releasing the figure; text alternative; prompt matching, including the ordinary-word cases; action validation; honest intro; World flows (voice on → Void's style, hand-back; Iris still works after Void).
- `pnpm check`: typecheck plus all tests pass.
- `pnpm smoke`: 6 new headless-Chrome checks (Void fronts, is labelled, figure formed with unlit centre, swells on speech, steps back, Mote restored). No console errors. A screenshot confirms the shadow, ring, tilted disk and beaming.

**Not verified / limitations:**
- **Not heard:** the spoken voice wasn't checked in a real browser (the smoke run keeps the voice off).
- **No conversation:** Void can only introduce itself until a model is connected; v0.2's "diffusion and recombination" and "coherence during concentration" need that.
- **No direct Iris ↔ Void transformation:** each guest returns to Mote first.
- **Not in recordings:** scenario recordings don't capture guest turns, as with Iris.

## Displays, part 1 — faces (owner request, 2026-12-10)

**What was asked for:** more physical forms. The owner likes the smile and wants more emotes (embarrassed, sad, angry, goofy), 3D objects, meme-style reactions in dots, "6-7" jokes, occasional cringe, and weather or richer information shown with the dots. A library to pick from, growing over time. "Nothing needs to be immediately made". So: a plan (`docs/DISPLAYS.md`) and a first basic slice.

**Built:**
- **Faces:** `smile`, `sad`, `angry`, `embarrassed`, `goofy` and `cringe` are shared semantic symbols (`FACE_SYMBOLS`, `isFaceSymbol` in core). Mote draws them as faces on its body (`characters/mote/embodiment/faces.ts`). The original smile's dot layout is unchanged.
- **Readable faces:** while a face shows, the other dots clear out of the middle into a round rim and dim by 40%, and the feature dots brighten. Before this, even the smile was hard to see at the default density. Screenshots confirm all six read.
- **Body language:** sad slumps and dims; angry puffs up, shakes, and steam puffs rise; embarrassed shrinks and turns away; goofy wobbles; cringe recoils narrow.
- **Requests (`cognition/face-talk.ts`):** a typed emoji is mirrored (😢 😡 😳 🤪 😬 🙂). "make a sad face", "be shy", "look grumpy" and "that's so cringe" also work. Care comes first: "I'm sad" still gets the caring reply. "bad mote" now shows a sad face instead of "…".
- **Text alternative:** "Mote makes a sad face and slumps a little." and similar.
- **Laboratory:** Triggers → **Faces** row.

**Verified:**
- `pnpm check`: 8 new tests in `tests/faces.test.ts`: geometry, the smile unchanged, body language differs measurably per face, faces never detach as a figure, validation and text, emoji and phrase matching, ordinary sentences left alone, care first.
- `pnpm smoke`: 6 new headless-Chrome checks (each emoji or phrase leads to the right face) with screenshots, and no console errors.

**Not verified / limitations:**
- **Feel is unreviewed:** the faces' timing and charm need the director's eye. The rim-clearing also changes how the smile looks (more legible, a "round head").
- **Blush is shape-only:** embarrassed's blush is drawn as /// hatching, because Mote's own dots have no per-dot tint (meaning shouldn't depend on colour anyway).
- **Not voiced:** no faces have their own sounds yet.
- **Not built:** 3D, bits (6-7 and others), data displays and the library registry or gallery are planned in `DISPLAYS.md`.

## Renderer test — WebGL2 on the Stage (owner request, 2026-12-11)

**Why (architecture change, approved by the owner in conversation):** after evaluating TouchDesigner and alternatives, the bottlenecks were the renderer (Canvas 2D) and the Stage's compositing, not the platform. `ARCHITECTURE.md` already allowed "WebGL only if profiling justifies it". Void's lensing and S3's per-pixel scene occlusion need the GPU. So this tests a WebGL2 renderer in the browser, keeping Canvas 2D as the default and fallback.

**Built:**
- **One look, two renderers:** `characters/mote/embodiment/render-plan.ts` (`planMote`) decides every frame's look: aura, floor shadow, links, dots with glow, alternate results, and the result dot's signature (halo, ripple, sparks). It's headless (no DOM). The Canvas renderer (`render-canvas.ts`, `drawPlan`) and the new WebGL2 renderer (`render-webgl.ts`, `MoteGlRenderer`: instanced quads shaded per pixel, three draws a frame) both draw that plan. Guests (Iris, Void) use Mote's dots, so they come along for free.
- **GPU Stage compositor:** `stage/compositor-gl.ts`. Mote draws into a screen-sized layer, then one full-screen pass combines the video, the dark backing, Mote and the person cut-out. Frames and masks live only in GPU textures for the current frame: nothing is read back or stored.
- **A/B on the Stage:** `?renderer=webgl` starts on WebGL; **W** (or the Renderer button) switches. The HUD shows which renderer is drawing, the CPU draw time, and the GPU reset count.
- **GPU resets:** Canvas 2D takes over at once, so the picture never stops. A fresh WebGL canvas is tried a second later (up to 3 times). If Chrome has blocked WebGL for the page, the HUD says to reload the Stage.

**Verified (this 2020 Intel MacBook, headless Chrome, ANGLE Metal on Iris Plus, fake 1280×720 camera, person mask on):**
- **The refactor is exact:** before deleting the old renderer, a temporary test compared its 2D drawing calls with the new plan-based Canvas renderer: 147,343 calls identical (idle, present, celebrate, think, discovery with alternates, Void with its unlit centre; with and without the transparent Stage options).
- **The two renderers match:** a check in `scripts/stage-smoke.mjs` draws the same three plans with both and compares pixels. WebGL is 4% brighter (7% with glow off), with a mean difference of 0.1–0.5/255 and 0.05–0.07% of channels off by more than 24/255.
- **Performance, same session, renderers alternating, 3 × 6 s each:**

  | Setup | Canvas 2D | WebGL2 |
  |---|---|---|
  | Vision on GPU (pose), 300 dots | 43 fps, draw 1.9–2.0 ms | 51–52 fps, draw 0.6 ms |
  | Vision on GPU (pose), 400 dots | 42 fps, draw 2.3–2.5 ms | 51–52 fps, draw 0.65–0.7 ms |
  | Vision on CPU, 300 dots | 31–32 fps, slowest 5% of frames 50 ms | 36–37 fps, slowest 5% 33 ms; draw 0.6–0.8 ms vs 2.0–2.3 ms |

  "Draw" is CPU time on the main thread; the GPU work runs after it.
- `pnpm check`: 369 tests pass, including 5 new ones in `tests/render-plan.test.ts` (deterministic, glow and links settings, no floor shadow mid-air, the result dot's signature and its reduced-motion version, Void's unlit centre). `pnpm smoke` (Habitat): no failures, no console errors.
- **Stage smoke:** new checks for parity and for which renderer is drawing. Fixed: the Iris check read the HUD by line number, and the renderer line shifted it; it now finds the line by content. Forced context losses (`WEBGL_lose_context`) confirmed the fallback, the retry, the "blocked" note, and that a reload brings WebGL back.

**Found (pre-existing, not caused by this):** with vision's pose model on the GPU, the page loses its GPU contexts within about 12 s in **4 of 4** headless runs, even with the Stage on Canvas 2D and no WebGL of ours. Chrome then refuses new WebGL contexts for the page ("Web page caused context loss and was blocked") until a reload. Pose timing also changes after it (about 18 ms → about 4 ms), which may mean pose silently stops working after a reset. This needs checking with a real person in frame. With vision on the CPU (`?vision=cpu`), there were no resets in any run.

**Not verified / limitations:**
- **Not seen in a real window, with a real person in frame, or in OBS.** Headless Chrome on this GPU may behave differently. The director should judge by eye with W whether Mote still feels like Mote.
- **Links overlap:** where two links meet at a dot, WebGL blends the overlap twice (Canvas fills a bucket's lines as one path). That's the measured 4–7% brightness difference. *Fixed the same day: see "Renderer parity: links and discs".*
- **Only the Stage:** the Habitat and Laboratory still use Canvas 2D.
- **No GPU timing:** "draw" counts only CPU time; frame rate is the end-to-end measure.
- **No new visuals yet:** this is parity only. Lensing, contact shadow and more dots come next.

**Smallest next step:** try the Stage in a real Chrome window with the webcam: `stage.html?renderer=webgl`, toggling W, once with `&vision=cpu`. Watch the HUD's frame rate and GPU reset count, and judge by eye. If it holds up, Void's gravitational lensing is the first GPU-only feature (a distortion of the video around Void in the compositor pass).

## Hand model: crop and measurement (owner-approved, 2026-12-11)

The owner tried touch at the camera: approved as-is ("feels good and works well"). Two refinements followed that don't change how it feels. Details are in `docs/SPATIAL.md` (Touch → Hand model: crop and measurement).

**Built:** `spatial/hand-crop.ts` (pure crop geometry); `LocalVision.handInCrop`, which crops the full-resolution video and looks for one hand; Stage HUD split into tracking and searching cost; `?handcrop=off` for the old mode; the smoke test times both modes.

**Verified:** `pnpm check`: 374 tests pass (5 new). Stage smoke: no failures, no console errors. Headless (no hand): the search costs the same (~47 ms), and the worst case drops from ~106–112 ms to ~57 ms.

**Not verified:** tracking cost and detection reliability with a real hand, including at a distance, where the higher-resolution crop should help; read the HUD at the camera. The crop follows the pose model's hand. If the pose model loses the hand, the hand model falls back to the whole frame.

## Touch check and recorder (owner-approved, 2026-12-11)

Pet was hard to trigger at the camera, and touch had only been tuned on invented hand tracks. Built: a touch check on the Stage (**J**: every pet condition with its number, ✓/✗ and a hint, plus an on-body outline) and a recorder (**N**) for labelled takes of the exact numbers touch receives, never images. Saved only by pressing Save (a download), dropped by Esc. Replay, label checks and a tuning report live in `spatial/touch-recording.ts`. Details and how to use it: `docs/SPATIAL.md` (Touch → Touch check and recorder). Also recorded in `docs/PRESENCE.md`: the owner approved all of the presence decisions.

**Verified:** `pnpm check`: 380 tests pass (6 new; 2 skip until there are recordings). Stage smoke: J, N, N again; no console errors. In Chrome: Esc drops the take in progress, and Save downloads a valid file with numbers only.

**Not verified / limitations:** no real-hand recordings yet. Replay is open-loop: it uses where Mote was during recording, so if new settings change a touch (say, no poke), Mote's recorded movement doesn't change with it. The 2D cues remain (no palm direction from the pose model).

**Smallest next step:** the owner records about 10 natural pets and a few that shouldn't count (rest, wave, pass, poke), saves them into `recordings/`, and we read the tuning report together, then tune.

## In your fist — grasp and escape (director request, 2026-12-11)

Request: "make it look like Mote is IN my hand when I grab it… particles disappear with some strays getting out, then have it escape when I open my fist."

- **Core:** a new touch kind, `grasp` (held inside a hand), next to `hold` (picked up, dangling). Fling is allowed on both. Ending a grasp without a throw gives the after-effect `escaped` (1.6 s). The Stage turns the hand model's fist hold into a grasp; `HandTouch` and the Habitat's pointer hold are unchanged.
- **Performance:** a new pose field, `enclosed` (0..1), which the body smooths itself (closes in ~0.2 s, opens in ~60 ms) instead of crossfading. While enclosed the dots pack to 28% of their spread and fade out; up to 3 strays (seeded per grasp, from 14 edge dots) poke out, wiggle and get pulled back, each try different. On opening, each dot gets one outward kick (seeded strength); the `escaped` keyframes overshoot, regroup, shake and smile.
- **Companion:** `carry(at, inside)`: inside a fist Mote centres on the hand instead of riding above it.
- **Fix found on the way:** the body picked a movement "leader" from visible dots only, and crashed when none were visible and it moved (hidden in a hand, carried). It now skips leaders then. Regression test included.
- **Verified:** `pnpm check` (390 tests pass, 2 skipped); headless Stage frames: held = 1 of 300 dots visible with strays at the edge, the burst at 160 ms, regrouped by 1.7 s; no console errors.
- **Not verified:** how it looks around a real hand on camera. The ball centres on the fist, not the exact gap between the fingers, so strays leave in any direction rather than between the knuckles. The camera's pose hand stands in for the fist centre.
- **Character note:** this is a new touch performance requested by the director, not a change to identity or rituals. The escape fits physical comedy and independence; it doesn't sulk.
- **Owner feedback, same day:** "hold and release look especially good; grabbing looks like it disappears into my fist." Two changes, release untouched:
  - **Swirl in:** closing now takes ~0.6 s (was ~0.45 s). The dots spiral inward (inner dots turn up to ~3 rad, outer ~1.4 rad), and fade only past 40% closed. The swirl direction is chosen per grab. On release the swirl unwinds over ~0.4 s *after* the burst, so the burst stays straight out (unwinding in the same 60 ms had cut the peak from 1.2× to 1.1×).
  - **Huddle as the hand closes:** `HandTouch.cupping` (0..1, from openness 1.9 → 1.35, only for a hand seen open on the body within the grab window) goes to `MoteBody.setCupped` each Stage frame: down to 60% size and a first quarter-turn, all dots visible. A body input like `setTravel`, not a runtime state, since it is continuous and has no meaning of its own until the grab.
  - Verified: 1 more test in `tests/touch.test.ts`, 2 more in `tests/grasp.test.ts`; headless frames show the huddle, the shrinking swirl and the fade. Not verified: how it feels with the hand model's ~10 Hz, jittery openness on a real hand (smoothed in the body); `cupFrom` 1.9 is a guess.

## Renderer parity: links and discs (2026-12-11)

The 4–7% brightness gap between WebGL2 and Canvas 2D had two causes, and both are fixed in `render-webgl.ts`.

- **Links:** Canvas strokes each alpha bucket as one path, so where its lines overlap they cover once. WebGL now draws links in two passes. Pass 1 writes each bucket's coverage into its own channel of two RGBA8 scratch targets (8 channels; plans have at most 5 buckets) with `MAX` blending, which gives the union. Pass 2 is one resolve that composites the buckets over each other and then onto the target. Both passes are scissored to the links' bounding box. If a plan ever had more than 8 buckets, the extras share the last channel (approximate).
- **Discs:** a 1-pixel linear edge adds about π/12 px² to a disc. On Mote's 1–2 px dots that's about 4%. The radius is now shrunk to keep the area, as Canvas does.

**Verified (same laptop, headless Chrome, ANGLE Metal):** Stage smoke parity is idle 0.999, discover 1.027, glow off 0.997 (was 1.04–1.07); mean |Δ| 0.08–0.45/255. The smoke threshold is tightened from 0.92–1.10 to 0.97–1.05.

**Not verified:** GPU cost of the extra pass on a real window (the CPU draw time is unchanged in the HUD; frame rate is the measure).

## Void's gravitational lensing (2026-12-11)

The first GPU-only feature, as planned in `SPATIAL.md` and the renderer test's next step.

- **Plan:** `planMote` returns `lens: LensDraw | null`. It is set only for a figure with an unlit centre (`formationHole`, i.e. Void) and is centred on it. `shadow` is the hole's radius. `einstein` = shadow × `LENS_EINSTEIN` (1.35, director-tunable). `amount` follows the formation fading in and out. Canvas 2D ignores it, so the Canvas look is unchanged.
- **Compositor:** `GlCompositor` bends the video with point-lens optics: a point seen at distance r comes from r − θE²/r, flipped inside θE (an Einstein ring). The pull is capped at 4× and fades out between 3θE and 6θE so the room far away stays put. No light comes from inside the shadow (soft edge). The person cut-out is drawn unbent, so someone in front of Void is never distorted. Only the current frame's texture is sampled: nothing is read back or stored.
- **Stage:** on by default; **L** (or the Lensing button) toggles it. The HUD shows "lensing off" when on WebGL with it off.

**Verified:** `tests/render-plan.test.ts` checks that Mote has no lens, and that Void's lens sits on the aura's unlit centre with the right radii. A new Stage smoke check draws a grid "video" with and without the lens: centre 0 (unlensed 209), 33% of the ring near the lens moved, 0.0% far away moved.

**Not verified:** how it looks with a real room and person behind Void, in a real window or OBS. Whether 1.35 and the 3–6θE fade look right is the director's call.

### Voice, part 5 — consonants, audition only (2026-12-11)

Closes part 3's limitation (no real "k" or "p").

- **Synthesis:** a new syllable type, `consonant`, with recipes in `CONSONANTS` for p, t, k, b, d, g and s. A stop is a closure (the gap before it) plus a burst (two very short band-passed noise grains placed by where the mouth closes: lips low, tongue tip high, back of the tongue in between). Voiceless stops add 35–50 ms of aspiration shaped by the next vowel. Voiced stops add a low, muffled voice bar during the closure instead. **s** is a ~110–130 ms high hiss with no burst. The next vowel's F2 glides from the consonant's locus, which is how ears tell b, d and g apart.
- **Words:** `AUDITION_WORDS` = boop, oops, okay, ta-da. They are a new "Consonant words (audition only)" group in the Voice Lab.
- **Audition only:** Mote never says these on its own. No channel rule selects them, and a test drives 600 varied intents through `MoteVoiceChannel` to confirm it. Each word needs the director's approval before Mote uses it: a consonant word moves Mote further from "nonverbal" (see part 3's proposed bible wording).
- **Existing sounds unchanged:** the new kinds are appended to `VOICE_KINDS`, so earlier kinds keep their random streams.
- **Listening helper:** `renderUtterance` in `hosts/browser/sound-player.ts` renders an utterance offline through the same scheduling, filters and compressor as the player. It is not wired to anything yet. Nothing is played, recorded or stored.

**Verified:** 9 tests in `tests/voice-consonants.test.ts` (consonant order, burst placement, closure silence, aspiration vs voice bar, s hiss, locus ordering, deterministic and bounded, append-only kinds, never spontaneous). `pnpm check`: 403 tests pass, 2 skipped. Both smoke tests pass with no console errors.

**Not verified:** whether the words are intelligible. That needs the director's ears in the Voice Lab.

## Tuner colour and tick scale; dancing changes the body (2026-12-11)

Request: the tuner needle should turn green in tune and fade through yellow to red further off, with ticks to show dead centre. Dancing should change Mote's body, not only how it moves: heavy more chaotic, chill spacey, upbeat cheerful.

**Tuner**
- **Colour:** `tunerColor(cents)` in `render-plan.ts` gives green within ±5 cents (the tracker's `IN_TUNE_CENTS`), green→yellow to 20 cents, yellow→red to 45, and red beyond. Flat and sharp are the same. The plan draws the needle in that colour with a neon-strength glow. Meaning still doesn't depend on colour alone: the position, the ticks and the HUD caption say the same thing (which matters for red/green colour blindness).
- **Ticks:** `TUNER_TICKS` in `body.ts`: 0, ±10, ±25, ±50 cents along the needle's arc (`needlePoint`). The centre tick is three dots, two above the path and one below, so a centred needle sits visibly between them. Tick dots are Mote's own: taken from the dots the note sign would tuck away (the highest first, the leftmost to the leftmost tick), so nothing appears from nowhere. They are held still and dimmer (centre brighter). They are rebuilt when the note changes and released when tuning ends.
- **Fix found on the way:** the needle dot could be one the sign was tucking away, so it settled at about half visibility. It now stays fully visible, as do the ticks.

**Dancing** (new `Pose` fields, crossfaded like the others; reduced motion softens both)
- **Heavy → `spikes`:** the outline breaks into 7 spikes of uneven length (outer dots reach furthest). On every beat they re-form at a new angle and with new lengths, so the body looks ragged and unsettled. It adds to the existing headbang. With reduced motion the spikes are 30% as long and don't move between beats.
- **Chill → `orbit`:** the outermost 30% of dots drift out over ~4 s into a slow, tilted, flattened ring (radius 2.05, a turn every ~14 s). The near half is brighter, the far half dimmer, and the core draws in a little: a small planet adrift. With reduced motion it turns 5× slower.
- **Upbeat → grin:** the smile face forms as the dance builds and widens on each hop.
- Bright and untagged music keep their shapes.

**Character note (proposal, not applied):** the bible's musical-awakening ritual covers the build-up. This gives each mood a body of its own, which is the start of musical taste. A possible next step for the director: Mote "has a favourite" (one mood it lights up for a little more, chosen per character and saved as a preset), rather than picking a favourite from listening history.

**Verified:** 9 tests in `tests/dance-shapes.test.ts`: poses per mood, gradual arrival, heavy's outline ≥1.5× as uneven as plain dancing and changing between beats, chill's ring wider than tall with depth shading, determinism, reduced motion; tuner colour ramp and symmetry, needle colour in the plan, tick placement, a taller centre tick framing the needle, ticks released on leaving. `pnpm check`: 412 pass, 2 skipped. Both smoke tests pass with no console errors. Headless Canvas stills checked by eye (tuner at −38/−16/0, heavy, chill, upbeat).

**Not verified:** how it looks live with real music and a real guitar, and in WebGL on a real window. Spike strength (1.6), ring size and the colour thresholds are first guesses for the director to tune.

## Answering to its name — milestone 1 of "thinking out loud, silently" (2026-12-11)

Request (director): "If Mote has audio enabled I expect it to be listening." Say "Mote, let's tune my guitar" or "Mote, look up OpenAI announcements", and the audience should understand what Mote is thinking without it speaking. Milestones: (1) answering to the name, this one; (2) brand-aware thinking: the loading ring in a brand's colours, then its mark while the answer is read; (3) a fresh, bounded source for "announcements".

- **Parsing** (`perception/wake.ts`, pure): the name counts only at the start of a phrase, optionally after hey/hi/ok/okay. "I named it Mote", "remote", "Mote's tail" and "dark mode toggle" don't count. The character lists the spellings recognizers produce (`CharacterDefinition.heardAs`; Mote: moat, mowed, mode, mot, moke). Also recognizes "tune/tuner" and "stop / stop listening".
- **Listening** (`hosts/browser/speech.ts` `onDeviceListener`): continuous Web Speech recognition with `processLocally` only, the same on-device check as push-to-talk. It restarts after the browser ends a session on silence. If it keeps ending (more than 6 starts in 10 s) or permission is refused, it stops and says why. Push-to-talk pauses it (one recognizer at a time).
- **World:** `setNameListening` (stored), `nameListening` (for indicators), `hearPhrase` (routing). It runs only while awake and not privacy-stopped, and starts again on wake or resume if the setting is on. Routing: name only → `attention.request` + an 8 s wait for the rest; "stop" → tuner/music off; "stop listening" → the setting off; "tune…" → `startTuner()`; anything else → `submitPrompt(text, 'speech')`, exactly like typing.
- **Habitat:** an "Answer to "Mote, …"" switch (needs on-device speech, same language pack as push-to-talk) and a mint chip in the main controls while listening ("● Listening for "Mote"" / "● Heard: "…""). Clicking it stops listening.
- **Stage:** Ears (E). The always-visible status line shows "● Listening for "Mote"" and the microphone when the tuner is on. Esc now also stops listening (the setting goes off) and the microphone. The Stage now has the same knowledge, research and microphone wiring as the Habitat, so spoken requests work there too.

**Verified:** 22 tests in `tests/wake.test.ts`, with a fake recognizer: parsing and false positives, listening only while awake with the setting on, privacy stop and sleep stop it and wake/resume restart it, unaddressed phrases dropped unread, a spoken request equals a typed one, name-then-request and the wait expiring, tuner on and off by voice, "stop listening", a recognizer giving up is reported. `pnpm check`: 434 pass, 2 skipped. Both smoke tests pass.

**Not verified:** real on-device recognition. Headless Chrome has no language pack, so whether Chrome hears "Mote" reliably (and which misspellings it really produces), how long it keeps listening, and whether it coexists with the tuner's microphone all need a try in your Chrome. On the Stage the answer to a question isn't shown to the audience yet (text stays in the HUD/Habitat). That's milestone 2's job.

## Brand colours — milestone 2 (2026-12-11)

Director decisions: Mote keeps its own body (no logos or brand shapes; one-off figures may come later); colour only; no new sources: Wikipedia via the existing research is enough. A bundled list of 10–20 schemes is fine for the demo. Later, with an AI hookup, Mote might pick up brands you talk about a lot on its own.

- **Schemes** (`culture/brands.ts`): 20 brands (Pepsi, Coca-Cola, Google, Microsoft, OpenAI, Anthropic, Spotify, Netflix, Starbucks, McDonald's, IKEA, LEGO, Amazon, Slack, Discord, Twitch, YouTube, Meta, FedEx, Instagram). Each has names, hex colours with weights, and no assets. **Provenance:** written from general knowledge of their published primary colours. They are approximate and not checked against current brand guidelines. `brandIn(text)` finds the earliest brand named as a whole word ("googled" and "remote" don't count). Names that are everyday words (Amazon, Slack, Discord, Twitch) are marked ambiguous: they only count if the answer reads like it is about a company (`answerIsAbout`).
- **When:** the World remembers a brand named in a request (typed or "Mote, …"). The loading animation stays Mote's own. When the answer is presented and is actually about the brand (not an error, names it), the dots fade into its colours over ~0.8 s. They stay while you read and fade back over ~1.5 s when presenting ends, or at once on privacy stop.
- **Body:** `MoteBody.setTint(colours | null)`: each dot takes one colour, stable per dot, by weight. Shape and motion are untouched. Plain RGB in, so embodiment doesn't know about brands.
- **Look:** the plan blends each dot's own tone towards its tint colour (quantized, like guest colours, so the Canvas sprite cache stays small). The aura leans towards the main colour. `onDark` lifts dark colours (Pepsi's navy, FedEx's purple) to a readable lightness, keeping their hue. The retrieval result dot keeps its accent (that colour carries meaning). Meaning never rests on colour alone: the answer names the brand in text.

**Verified:** 18 tests in `tests/brands.test.ts`: list shape, detection and false positives, ambiguous names, lifting dark colours, body tint shares/fade in/fade out, and in the World with a fake Wikipedia: no colours while searching, Pepsi colours when presented, gone after; no answer, no colours; privacy stop clears. `pnpm check`: 452 pass, 2 skipped. Both smoke tests pass. Headless stills of Pepsi, OpenAI, Google and FedEx checked by eye.

**Not verified:** live, with real Wikipedia answers. Some articles may not name the brand in the extract's opening, and then no colours appear. Whether the colours read on the Stage over real video, and in WebGL.

## Brand marks (logos), local only; Iris reports only real gaps (2026-12-11/12)

Director change of mind: show logos for a small handful of brands (5), with Mote forming them from its own dots.

- **Rights:** logos are trademarks and the repo is public, so marks are **not committed**. Each is a git-ignored `src/culture/marks/<brand>.local.json` (format in `src/culture/marks/README.md`), drawn by hand from simple shapes, with no image files copied. Without one, a brand shows colours only. Five exist on the owner's machine: Pepsi, Google, Microsoft, McDonald's, Spotify. Publishing recordings that show them is the owner's call.
- **Format** (`culture/brand-marks.ts`): shapes in a −1..1 box painted in order: `circle` (disc, ring or ring segment), `rect`, `wave` (part of a circle above/below a sine wave), `stroke` (thick polyline). Color `"none"` cuts a gap (Spotify's bars). `parseBrandMark` validates every field and bounds every count. A file that doesn't validate is skipped whole. `sampleMark` fills an offset grid as finely as the dot budget allows (85% of the dots). `localMarks()` loads files with `import.meta.glob`. The World takes marks as an option, so tests never depend on local files.
- **Body:** `MoteBody.setMark(dots | null)`: the nearest dots go to the mark's spots (upright, breathing very slightly), and spare dots step in behind and fade. Nothing appears or vanishes outright. While a mark shows it takes the place of the caption sign. The plan colours mark dots in the mark's own colours (over the tint).
- **When:** exactly when the brand colours show (the answer is presented and is about the brand), together with the tint. It returns to the body when presenting ends (~6 s), or at once on privacy stop.
- **Iris waits:** a queued guest report now waits while a brand moment is showing (`GuestHost.holding`).
- **Iris and Wikipedia (director decision, 2026-12-12):** an answer found by research outside the notes is no longer a "gap". The reply already says it came from Wikipedia, not your notes, so Iris doesn't step in. In "gaps" mode Iris reports only when the notes came up short *and* research was off, found nothing or failed. "Every search" mode still reports everything.

**Verified:** 5 tests in `tests/brand-marks.test.ts`, using synthetic shapes only: validation (rejects bad colours, unknown kinds, huge or NaN values, too many shapes), sampling budget and cut gaps, body formation (dots on their spots, spares hidden, all back after), World (mark while presenting, gone after; colours only without a mark). Plus 2 in `tests/brands.test.ts`: Iris stays out of a Wikipedia answer; real gaps still count. `pnpm check`: 459 pass, 2 skipped. Both smoke tests pass, and the build works. Headless stills of all five marks checked by eye (Spotify's arcs needed more curve to read at ~250 dots).

**Not verified:** live, over video, in WebGL. How recognizable the marks are at Stage scale.

## Mote as a universe of its own knowledge: retrieval without a camera move (2026-12-12, branch `inner-universe`)

Director feedback: a visible flash between retrieval and the brand logo, worry about how it looks on camera, and a direction: Mote as a universe of information, each dot holding bits of what makes it up. How should it look when it retrieves from itself? On a branch to try before merging.

**The flash, measured:** discovery zoomed the camera ~5× into the result dot, so Mote's total light rose ~3.5×. When the answer came, the zoom snapped back in 0.8 s while the logo formed and the colours came in, a peak of ~4× resting light. On the Stage that also ballooned the whole drawing over the person.

**What changed**
- **No camera move:** discovery no longer zooms (and no longer pulls the result dot to the centre). The result is emphasised in place: the other dots dim, and its halo and sparks stay.
- **Searching itself** (`Pose.wave`, replacing the loading ring for knowledge searches): every 1.5 s a wave of light runs out from the centre through the dots (`Particle.spark`) and the links it crosses (brighter in the plan), reaching just past the edge.
- **Reaching outward** (`Pose.reach`, research outside the notes): four feeler dots stretch out of the body, tethered back by faint lines, while a fainter wave continues. The answer's dot is one of those feelers coming home slowly, carrying the source. **Mote always has the same number of dots** (director decision): the "new dot" is representative, one of its own that went out to look.
- **Constellation:** the dot holding the answer is joined to the other matches by brighter links (to its nearest neighbours when it's the only match). The pieces of an answer, connected inside Mote.
- **Knowledge has a place:** `knowledgeDot(ref)` = the dot that holds a note, the same one every time for this body (seeded; within 0.75 of the centre). Asking about the same note again lights the same dot.
- **Saved knowledge settles in:** saving a research draft to the Inbox sends a ripple out from the dot that will now hold it (`MoteBody.ripple`).
- **Colour spreads, then the logo forms:** a brand's tint spreads outward from the dot that held the answer (~1.9 units/s, soft edge; `tintAmountOf`). The logo starts forming 1 s later, from dots already in colour.

**Bible (proposed wording, needs your approval before merge):** MOTE.md's "Discovery dance: relevant knowledge particle(s) circle briefly before presentation" → "**Discovery:** a wave of light runs through Mote as it searches what it holds; the dot holding the answer lights where it is, joined to related matches by brighter links. Searching outside its notes, a few dots reach out, and one comes back carrying the source. No camera moves: emphasis is light, not size. Real retrievals use actual source-linked dots." The loading ring is still used for other kinds of waiting.

**Verified:** `tests/inner-universe.test.ts` (5): feelers reach out and the source's dot is one that comes home; the number of dots never changes; a ripple travels outward from its dot and fades; the tint reaches near dots first; and the flash regression: through search → discovery → brand mark, no zoom, peak light under 1.8× resting (was ~4×), and no frame-to-frame change over 12%. The retrieval test in `tests/communication.test.ts` now checks the wave (a moving band that reaches over 90% of dots), no zoom, the constellation links, and that the same note lights the same dot. `pnpm check`: 464 pass, 2 skipped. Both smoke tests pass. Headless stills checked: wave, feelers with tethers, constellation, colour spreading.

**Found on the way:** a headless Chrome left over from a smoke run that crashed early in the session (port 9333) had been loading the machine. Earlier "failures" (scenario test timeouts, one smoke failure) came from that, not from the code.

**Not verified:** in motion in a real window, over video, in WebGL. Whether the wave reads on camera at Stage scale, and whether 1.5 s per wave feels like thinking or like a scanner.

### The flash before the logo was the page, not the dots (2026-12-12)

Director: all dots vanished at once and dropped back in, just before the logo. Recorded frame by frame in headless Chrome: the body's motion and light were continuous, but at the moment of the answer the readable line under the stage (`#readable`) wrapped from one line to three, the bar grew 41 px and the stage canvas shrank (410 → 369 px tall in a 1200×800 window), and it grew back on idle. Resizing a canvas clears it; nothing was drawn until the next frame, and Mote was redrawn at a new scale. **Fix:** the readout has a fixed three-line height and scrolls (`styles.css`); `main.ts` redraws immediately on any resize. A smoke check asserts the stage keeps its size through a long reply (fails without the fix: 2 resizes; passes: 0).

### Finders: you can see what it's doing (2026-12-12, director request)

Director: the search didn't say what Mote was doing; it wanted more "finders", and the result pulled into the centre again.

- **Searching its notes** (`Pose.finders`): ten finder dots, in the accent colour and larger, hop from spot to spot through the body (a hop ≈ 0.6 s: travel, then rest on the spot), each spot glowing while it's checked (`Particle.spark`). The rest of the body dims a little (`dim` 0.6) so they read; the wave stays, faint (0.35). Paths are deterministic (seed, time, finder index).
- **Researching outside:** seven feelers (was four) reach out and sweep slowly around, moving in and out a little.
- **Found** (`Pose.gather`, `highlightPull`): the note's own dot (still `knowledgeDot`, the same dot every time) flares; the finders (or feelers) rush over and circle it, the discovery dance; it is drawn into the centre (0.9–1.8 s) with them around it; then they go home and the tint or logo spreads from the centre. Still no camera move.
- **Nothing found:** the finders drift home with nothing lit, then the shrug.

**Bible (approved by the director 2026-12-12 and applied to `docs/characters/MOTE.md`; replaces the wording proposed above):** "**Discovery:** finders, a few bright dots, hop through Mote checking what it holds; when one finds it, the others gather and circle the dot holding the answer, and it is drawn into Mote's centre, joined to related matches by brighter links. Searching outside its notes, feelers reach out and sweep; one comes back carrying the source. No camera moves. Real retrievals use actual source-linked dots."

**Verified:** `tests/communication.test.ts`: ten finders travel (>0.8 units each in 1.6 s), check over 15 different spots, never more lit spots than finders; found: finders gather within 0.3 of the answer by 0.7 s, it is within 0.2 of the centre by 2 s, finders gone by 3.5 s, no zoom; the same note still lights the same dot. `tests/inner-universe.test.ts`: seven feelers. `pnpm check`: 465 pass, 2 skipped. Headless stills at 3× of the search, gather and centred answer.

**Not verified:** the motion in a real window (stills only); whether ten finders at this hop speed feel like searching rather than fireflies; on the Stage over video. Smoke check "cursor sweep → curious" failed on this branch: the fixed-height readout makes the stage shorter (363 px in the smoke window), and the sweep's hard-coded path ran off its bottom, so "pointer left" ended the curiosity. The sweep now stays inside the stage wherever the layout puts it. While there, two timing races in the smoke suite were fixed: the guest-formation checks wait for the figure (up to 4 s) instead of a fixed sleep, and the flick sends its moves together so they land inside the 100 ms a throw is measured over. Three full runs: 122/122 each.

## Push-to-talk: no lost first words, no clipped ending (2026-12-12)

Director: push-to-talk was slow to start hearing, and releasing right after speaking cut off the end.

**Why:** every press re-asked the browser whether speech stays on-device (an async query), and "listening" showed as soon as the recognizer was *asked* to start, before the microphone was capturing, so the first words went nowhere. On release it stopped at once, dropping the words still being recognized, and a 1.5 s cap could give up before the final text arrived.

**What changed** (`src/hosts/browser/speech.ts`, `src/app/world.ts`)
- On-device availability is checked once per language, not on every press.
- The capture resolves when the microphone is actually capturing (`audiostart`; 1.5 s fallback), so the listening indicator is honest about when to start talking.
- If a recognizer ends before it starts (the name listener hasn't let go yet), it retries up to three times, 150 ms apart, and says why if it can't.
- After release it keeps listening 500 ms, then asks for the final words and waits up to 2.5 s for them.
- During that tail the capture stays reachable: privacy stop and sleep abort it at once and nothing is submitted. A press during the tail is ignored (one recognizer at a time).

**Verified:** `tests/speech-host.test.ts` (6, fake recognizer with timed events): "ready" only after capture starts; availability asked once; words heard after release are kept and `stop` isn't called during the tail; abort during the tail returns nothing within 100 ms; retry after a failed start; a clear error if it can't start. All six fail against the old adapter. `tests/communication.test.ts`: privacy stop during the tail aborts and submits nothing; a press during the tail is ignored. `pnpm check`: 482 pass, 2 skipped. Smoke: 122/122 (one earlier run had a request stuck in "thinking" after the face prompts, through the typed-prompt path this change doesn't touch; not reproduced since; to watch).

**Not verified:** with a real microphone and Chrome's on-device recognizer (headless has none). The 500 ms tail is a guess to tune by feel: longer catches trailing words, shorter answers sooner. The first moment after a press is still lost if you start talking before the indicator shows; only a recognizer that is already running (the "listening mode" idea, deferred) removes that entirely.

## Live captions: can it hear me? (testing toggle, 2026-12-12)

Director request: real-time captions, to know when it can hear, as a toggle for testing.

- **Toggle, off by default, remembered** (`swarm.listen.captions.v1`): "Live captions (testing)" with the voice controls in the Habitat; **C** on the Stage.
- **Shows:** whether the microphone is capturing right now ("● hearing"; "○ not hearing (restarting)" in the gap after each pause, when the name listener restarts; "○ not listening" with neither ears nor push-to-talk on), and the words as they are recognized, for both the name listener and push-to-talk. Every phrase is shown, including ones without the name, which are still not acted on.
- **Privacy:** on screen only, the latest words for 4 s, never logged, kept or sent. The recognizer is asked for words in progress only while captions are on (turning them on or off restarts it). *Superseded 2026-12-16: words in progress are now always requested while the ears are on, so Mote can turn to its name at once (see "Feeling natural" below); they are still dropped after that check.* Privacy stop and sleep clear it at once and late words are ignored. On the Stage the caption is its own element, hidden by clean output (H), so it stays out of recordings; the camera/ears indicator is unchanged.
- **Layout:** in the Habitat it floats over the stage (under the logo), so it never resizes the stage (which clears the canvas).
- **Contract:** `OpenListener` takes an optional third argument, `ListenerFeedback` (`interim`, `capturing`); the browser listener reports `audiostart` and `end`.

**Verified:** `tests/wake.test.ts` (4): off by default and no words in progress requested; on: capturing on/off, interim then final words, a phrase without the name is shown but not acted on or logged, gone after 4 s, setting stored; privacy stop clears it and ignores late words; off again stops asking for words in progress. `pnpm check`: 486 pass, 2 skipped. Smoke 122/122. Headless Chrome: the caption shows on both pages, the Habitat stage keeps its height when it's toggled, clean output hides it on the Stage.

**Not verified:** with a real microphone and Chrome's on-device recognizer (headless has none): how quickly words in progress arrive, and how long the restart gaps really are.

## The brain: first 3D object (prototype, 2026-12-16)

Director request: can Mote become a turning 3D brain, for use when retrieving from or saving to the second brain? This is the prototype only; it is **not** wired into any ritual, and the approved Discovery wording in `MOTE.md` is unchanged.

- **Geometry** (`src/characters/mote/embodiment/objects3d.ts`, `brainPoints(budget)`): an original, deterministic point set. Two hemispheres with the inner walls left out, so the longitudinal fissure shows as a gap. Temporal lobes bulge low at the sides. Most dots sit on thin ridge lines of a fold pattern (they read as gyri, the gaps as sulci) and about 18% sit on the plain surface to keep the outline whole. A cerebellum with folia is tucked under the back, plus a short brainstem.
- **Body** (`setObject3D(points | null)`, `object3DAmount`): generic, plain 3D points in; the body doesn't know it's a brain. Each dot takes the object point nearest its own place in the resting ball, so the change reads as one body reshaping. Spare dots tuck in and fade (none appear or vanish). It turns about the vertical axis at 0.3 rad/s (a quarter of that with reduced motion), tipped 0.32 rad toward the viewer, with mild perspective, at 1.85× body scale. It starts on a three-quarter side view, its most telling angle. Depth drives dot size and brightness (the far side is dimmer), so it reads as solid.
- **More graphic (director, same day: bigger, slower, more dots):** it uses all 300 dots, not 85%. Mote's dot count is fixed and dots never appear from nowhere, so it doesn't add any. The folds are drawn as lines instead: points carry an optional `line` group, each joins its two nearest same-group neighbours in 3D (at most 0.2 apart), and the render plan draws those edges bright on the near side and faint behind. The folds read as continuous ridges, like a wireframe.
- **Detail layer (director, same day: "smaller glowing dots… for more advanced shapes"):** light drawn on the object's own lines, not extra particles, so the 300-dot body and the "no dots from nowhere" rule hold. It is renderer-only (`objectDetail` in the render plan), appended as extra plan dots, so Canvas and WebGL draw it the same way. Two **beads** per line, smaller and fainter than Mote's dots (near side brighter), make the folds finer. Occasional **pulses** (2 lanes, a 4.2 s cycle, 2 s runs, about 35% of runs skipped; after Stage review made bigger and brighter, with a 6-step tail): a spark with a short fading tail walks the lines hop by hop, like a signal. It is quiet most of the time, deterministic from the body's clock, and meant later for a thought travelling to the answer during retrieval. With details on, the fold lines dim to about half, so the beads read as a string of pearls. Without that, at Stage size the beads blended into the lines and the switch looked like it did nothing. The Stage readout shows `brain (U) · details on/off (Y)`. On by default while it's a prototype; **"brain details on/off"** or Stage **Y** switches it to compare.
- **Triggers:** these whole prompts are handled locally (no AI, nothing logged): "show me your brain", "be/become/turn into a brain", "brain mode", and "hide your brain" / "stop being a brain". On the Stage, **U** toggles it. Questions that only mention a brain ("what's in my second brain about…") go through as usual. Privacy stop and sleep end it.

**Verified:** `tests/brain.test.ts` (8, with the detail layer: light only, no particles added, beads smaller and fainter than dots, pulses in 20–80% of frames and exactly repeatable, the switch): deterministic with a symmetric fissure and proportions; the body forms it with spare dots tucked away, a near and a far side, turning, then everyone back on release; prompt triggers, no logging; question phrasings not caught; privacy stop and sleep. Full suite 494 pass, 2 skipped. Smoke 122/122. Looked at in headless Chrome, from five angles and in the app.

**Not verified / open:** how it looks to the director at full size and on the Stage (WebGL); whether 255 dots show enough folds; colour (it uses Mote's own colours). **Next, pending approval:** wire it into retrieving (finders hop inside the turning brain) and saving (a dot files itself into a fold), then propose the bible wording.

## The brain in retrieval: searching its own notes (2026-12-16)

Director request: wire the brain into the retrieval animation.

- **Search form** (`MoteBody.setSearchForm(points)`; the World passes `brainPoints`): while Mote searches **its own notes** (local search, with finders), it becomes the turning brain. It comes in quickly (about 0.5 s), so even a short search shows it. It lets go when the answer starts being drawn into the centre (`highlightPull` > 0.15), or after the finders give up when nothing is found. It then fades a little faster than the asked-for brain.
- **Searching outside its notes** (research, feelers) keeps Mote as itself. **Asking for the brain** ("brain mode") wins: it stays the brain through a search and after.
- **Finders hop through the brain:** while it is up, their spots are the brain dots' live, turning places (`objPlace`), and only the brain's own dots are candidates, not tucked spares. The finders and the answer's dot never tuck away, even if they are spare dots. Hops are stored as dot ids, so a hop follows the turn.
- **The answer:** the dot that holds the note is unchanged (same note, same dot). The finders gather and circle it on the brain, then it's drawn into the centre as the brain dissolves back into Mote.
- **Thoughts fire:** while finders search through it (`object3DBusy`), the detail layer runs up to 5 pulse lanes with none skipped. Otherwise it stays quiet (2 lanes, some skipped).
- **Fix:** a fold line whose dot has been pulled off the brain (a hopping finder, the answer) stretched across it as a long chord. Lines longer than 0.6 units are no longer drawn, as lines, beads or pulse paths.

**Verified:** `tests/brain.test.ts` (6 new):
- forms within 0.9 s, the finders stay visible and hop between brain dots, and it spans the brain;
- more pulses while busy than when quiet;
- found: gathers within 0.7 s while still the brain, drawn to the centre by 2 s, then back to Mote with every dot visible and no zoom;
- nothing found: lets go after the finders give up;
- an outside search never forms it;
- asked-for brain stays.

The existing finder, discovery and steady-light tests pass unchanged (they use a body without a search form, and the World one). Full suite 500 pass, 2 skipped; smoke 122/122. Headless Chrome, real typed questions:
- "How do I fix a blurry canvas" (found): brain at 0.5 s, finders through it to 1.9 s, gather 2.3–2.7 s, dissolving 3.1–3.6 s, presenting at 4 s.
- "What does array_merge…" (not found): the same, without the gather.

**Not verified:** feel over time at full size; reduced motion visually (covered by the slower turn only).

**Bible (director approved 2026-12-16, applied to `MOTE.md`):** Discovery wording:
> "**Discovery:** searching its own notes, Mote becomes a slowly turning brain made of its dots; finders, a few bright dots, hop through its folds checking what it holds, while small signals run along them. When one finds it, the others gather and circle the dot holding the answer; the brain dissolves back into Mote as that dot is drawn into its centre, joined to related matches by brighter links. Searching outside its notes, feelers reach out and sweep; one comes back carrying the source. No camera moves. Real retrievals use actual source-linked dots."

## Saving: the note is filed into the brain (2026-12-16, approved)

Director request: try out the save animation. It replaces the plain ripple when a note is saved (`saveProposal` → `body.fileAway(knowledgeDot(noteId))`).

- **Waits for a quiet moment:** awake, idle, no sign or logo showing, not searching, no asked-for brain. It never interrupts an answer being presented. If no quiet moment comes within 20 s (asleep, busy), the save still shows, as the old ripple. With no search form, it is the ripple, as before.
- **Timeline (about 2.6 s):**
  - **0–0.45 s:** the brain forms and the note's dot comes in at the front, centre, glowing in the accent colour and nearest the viewer.
  - **0.45–1.35 s:** it arcs over the folds to its own place on the brain. A spare dot (one that isn't a brain dot) settles beside the brain dot nearest its home.
  - **About 1.5 s:** it settles. A ripple runs out from it and signals burst along the folds (`object3DBusy`).
  - **1.75–2.6 s:** the brain lets go.
- **Same dot, same note:** it is the dot that will light up when the note is found again, so saving and finding are visibly the same place.

**Verified:** `tests/brain.test.ts` (4 new):
- the dot comes in at the front, nearest the viewer, settles among the brain's dots, the ripple and signals run, and everything is back after;
- waits through a presented answer, then files;
- asleep, it waits and then falls back to a ripple;
- no search form gives a ripple.

`tests/learning.test.ts`: saving files the note's own dot. Full suite 504 pass, 2 skipped. Headless Chrome frames: brain at 0.4 s, dot travelling 0.4–1.4 s, signals at 1.65 s, back to Mote by 2.6 s.

**Not verified:** the feel at full size; whether the dot should be bigger while it travels.

**Bible (director approved 2026-12-16, added to `MOTE.md` signature rituals):**
> "**Filing away:** when a note is saved, Mote waits for a quiet moment, becomes the brain, and the note's dot travels in from the front and settles into its place in a fold; a ripple and small signals run out from it, and the brain dissolves back into Mote. It is the same dot that lights up when the note is found again."

## Display library, gallery and model converter (2026-12-16)

Director: "move forward" with tooling for more advanced shapes. Slice 2 of `docs/DISPLAYS.md`, plus a converter for 3D objects.

- **Registry** (`src/characters/mote/displays.ts`): 6 faces (approved 2026-12-10), 17 signs (approved, in use before the library), 3D objects (brain and mug approved 2026-12-16), 2 rituals (discovery and filing approved 2026-12-16). The World adds local logos (status `local`). Status is code: approval is a dated, reviewed change.
- **Gallery** (Laboratory → Display library): previews through the existing mock-preview path. Signs and faces are a preview step, objects use `showObject` for 10 s, logos `showBrand` for 7 s, discovery is `previewRetrieval`, filing is `fileAway` (awake and idle only). It ends on its own, with **Stop**, or with privacy stop. Nothing is logged. The Laboratory stays character-independent (`LabWorld.displays`, `previewDisplay`, `stopDisplayPreview`, `displayPreviewing`).
- **3D objects generalised:** `World.showObject(id | null)` (the brain is one object). `objectPoints(id, budget)` serves the code-built brain or converted files (`embodiment/objects/*.json`, loaded with `import.meta.glob`, validated: finite, within ±1.5, at least 12 points).
- **Converter** (`scripts/obj-to-points.mjs`): Wavefront `.obj` to points. Feature edges (dihedral angle over 40°, plus open borders) become evenly spaced line dots, grouped per connected wireframe so the body joins them as lines. About 20% area-weighted surface dots (seeded) hold the outline. Centred and scaled so the largest half-extent is 1. Deterministic.
- **First object:** an original low-poly coffee mug (`models/mug.obj`): rims, base and a square-section handle become lines.

**Verified:** `tests/displays.test.ts` (9):
- registry: unique ids, every symbol covered, statuses, text, provenance and reduced motion on every entry;
- objects load and fit the dots;
- converter: a cube gives 12 edges as one wireframe on ±1; a fine cylinder keeps only its two rims; non-models are rejected; the committed mug JSON matches a fresh conversion;
- World: a sign preview ends by itself with nothing logged; the object preview's 10 s and Stop; filing only when awake; unknown ids; privacy stop.

Headless Chrome: the gallery lists 54 entries, and clicking Coffee mug turns Mote into a recognisable turning mug, with no errors.

**Not verified / limits:** smooth sides carry no lines (no view-dependent silhouette yet). The gallery has no keyboard filter beyond the select. Logos only show in the gallery where the local mark files exist.

## Feeling natural: no waiting to be noticed, optional follow-ups (2026-12-16)

Director: make the assistant feel more natural (the primary use: a Siri or Alexa-style companion). Traced the waits with "Answer to Mote" on:

- **It reacts to its name at once.** The name listener now always asks the on-device recognizer for words in progress. If they start with the name (`parseWake`), Mote turns to you (`attention.request`) right away instead of after the phrase is finished (about a second after you stop). It still acts only on the **finished** phrase. If nothing follows, it settles back after 5 s (`EARLY_NAME_MS`). Words in progress are used for this check and captions (if on) only, then dropped, and never logged.
- **A shorter deaf gap:** the listener restarts 60 ms after each phrase instead of 250 ms.
- **Follow-ups without the name** (owner setting, **off by default**; Habitat checkbox "Follow-ups without the name"): after it answers a question you **asked out loud**, it listens for **6 s** for one more without the name. The window shows as "● Go ahead (follow-up, no name needed)" in the Habitat chip and on the Stage, and closes on its own, after one follow-up, or on privacy stop or sleep. Typed questions never open it. It is opt-in because speech without the name then reaches a request (AGENTS.md: ordinary sounds must not trigger requests); the window is short, signalled, and only follows your own spoken question.
- **Captions** no longer restart the recognizer when switched.

**Verified:** `tests/wake.test.ts` (5 new, 2 updated):
- the name in words in progress makes it attentive before the phrase ends, with nothing acted on until it's finished;
- words in progress without the name do nothing;
- a name heard but nothing finished settles back;
- follow-ups off by default (ignored);
- follow-ups on: one follow-up without the name, then the window closes;
- typed questions never open one, and privacy stop closes it.

Full suite 526 pass; smoke 122/122.

**Not verified:** with a real microphone and Chrome's on-device recognizer, which headless Chrome doesn't have: how soon words in progress arrive (usually a few hundred ms), and how often the recognizer mishears the name early.

## Outlines of smooth sides on 3D objects (2026-12-16)

Smooth curved sides (a mug's walls) have no sharp edges, so they had only loose surface dots.

- **Converter:** `modelOutline` also exports the model's smooth edges (between two faces at under 40°, not flat), each with both faces' directions (`outline` in the object JSON).
- **Body:** `object3DOutline()` turns those directions with the object (same turn and tip as the dots). An edge is on the outline when one face points toward the viewer and the other away. It is projected like the dots, with depth.
- **Renderer:** outline edges are drawn as steady lines as bright as the beaded edges. This is light only: no dots move, and the brain (whose folds are its lines) has none.

**Verified:** `tests/displays.test.ts` (2 new, 2 extended):
- a fine cylinder exports one vertical outline edge per side, and a cube none;
- the committed mug matches a fresh conversion, outline included;
- the mug shows both walls at every one of 12 angles, at its left and right, moving with the turn;
- the brain has none, and none remains after.

Headless Chrome: the mug's walls are drawn, closing its shape.

## Speaking without a voice, part 1: assistant sounds and yes / no (2026-12-16)

Director: Mote is nearing the limit of a wordless assistant. Learn from Wall-E: melody carries the meaning, a few rare words, show instead of tell, the body sells it. The six ideas are approved in principle; found audio clips come later. This part builds the first two. Sounds still play only when the owner turns voicing on; all quiet rules apply.

- **Assistant sounds (earcons):** the outcome of something you asked always gets the **same** sound, so it's learned like a phone's sounds and understood without looking:
  - heard you (called by name);
  - thinking or searching;
  - found it;
  - nothing found;
  - here it is;
  - yes; no; not sure;
  - oops;
  - saved to your notes.

  Each uses a fixed seed (`earconSeed`), not the request's. A little word ("ooh", "wow", "yum") may now **follow** the sound, never replace it. Assistant sounds answer you, so the gap and per-minute budget don't hold them back; the quiet rules still do. Other sounds (play, touch, habits) keep their variety and their limits. The table is `EARCONS` in `voice/channel.ts`.
- **Yes, no, not sure (`verdict`):** a new optional field on results and on present intents (`yes | no | unsure`, validated). `verdictOf(question, answer, tone)` in core sets it only when:
  - the question was a yes-or-no question (starts with is, are, do, can, should…), and
  - the answer says so up front ("Yes, …", "No, …", "Not sure…", "Maybe…").

  An uncertain answer to a yes-or-no question counts as not sure. Anything else gets none, so Mote never nods at something that wasn't a yes. A responder may also give one directly.
  - **Sound:** a hummed "mm-hm" (rising) for yes, "uh-uh" (falling) for no, the uncertain warble for not sure. New kinds go at the end of `VOICE_KINDS`, so earlier sounds are unchanged. They're in the Voice Lab under "Assistant (yes, no, saved)".
  - **Body:** two nods (dips) for yes, two shakes (side to side with a lean) for no, a head tilt for not sure. They run over the first 1.5 s of the answer and read without sound.
- **Saved:** a small slide and click ("filed") plays when a saved note lands in the brain (`MoteBody.filedCount`). It also plays when the save shows as a plain ripple.

**Verified:** `tests/assistant-sounds.test.ts` (17 tests):
- verdicts from wording, including the cases that must get none;
- validation;
- the runtime passing the verdict on;
- identical sounds across requests, sessions and seeds;
- mm-hm rising and uh-uh falling;
- back-to-back outcomes not held back;
- "filed" plays, but not when voicing is off or quiet is required;
- the nod with two dips and no sideways motion, the shake to both sides, the tilt, and all three ending by 2 s;
- the body counting a landing once.

Voice tests updated for "a word follows an assistant sound". Full suite 543 pass; smoke 122/122.

**Not verified:**
- how the new hums sound to a person; audition them in the Voice Lab;
- whether the scripted and model replies start yes-or-no answers with a plain "Yes" or "No" often enough. A model responder could be asked to give `verdict` directly.

**Bible:** approved by the director 2026-12-16 and added to `docs/characters/MOTE.md` (Character invariants): "As an assistant, Mote's sounds are consistent: each outcome (heard you, thinking, found, nothing, yes, no, saved) always sounds the same, so it can be understood without looking. Yes and no are hummed ('mm-hm', 'uh-uh') with a nod or a shake."

## Speaking without a voice, part 2: short facts at a glance (2026-12-16)

Idea 4 (show, don't tell), first step: a short fact in an answer is formed in big dots, readable across a room. The full sentence stays in the conversation as always.

- **`glanceOf(question, answer, verdict)`** (core, pure) finds a fact only when the question asked for it and the answer states it:
  - a time ("what time…" → `3:42`);
  - a temperature ("how hot / cold / outside / temperature" → `31°C`);
  - a chance ("chance / likely / rain / battery" → `40%`);
  - a count ("how many" → `3`, or `0` for "none");
  - otherwise `YES` / `NO` for a plain yes or no.

  "Not sure" gets no sign (the tilt and warble say it). Never made up: no number in the answer, no glance.
- **World** (`shaped`, used by both the built-in replies and note answers): sets the verdict and the glance. A fact outranks a decorative symbol (the time beats the hourglass); a responder's own sign is kept. Fixed in passing: verdicts from part 1 only reached note answers, and now built-in replies get them too.
- **Font and sign text:** digits and `: ° % - /` added to the dot font; `SIGN_TEXT` allows them (still at most 12 characters).
- **Mote** (`isGlance`): a present caption of at most 5 characters with a digit, or YES / NO with a verdict, is drawn at double size (the tuner's `big:` sign). Other signs keep their approved size. A fact too big for double size (more than 80% of the dots, e.g. `100%`) is drawn at normal size rather than thinned out.

**Verified:** `tests/glance.test.ts` (15 tests):
- facts from wording, including the cases that must get none;
- every glance valid and drawable;
- common facts fit at double size;
- big only for glances;
- in the World, "what time is it?" gives `3:42` in big dots and no hourglass, with the sentence in the text.

Headless Chrome: "8:34" formed across the stage. Full suite 558 pass; smoke 122/122.

**Not verified:** across a real room. The double-size digits are 2×2 clusters, like the tuner's note, and read as outlined strokes.

**Next (idea 4, continued):** props from the 3D library (an umbrella for rain, a clock) and pointing at the source card for a found note.

## Speaking without a voice, part 3: props (2026-12-16)

Idea 4 continued: after an answer, an approved object from the display library can show what it said. See "Props" in `docs/DISPLAYS.md`.

- `propFor(question, answer, verdict, approved)` (`characters/mote/props.ts`, pure) picks the prop. World `shaped` sets it for answers.
- Shown when presenting ends, unless stopped, asleep, a new question came, another object is up, or a gallery preview is on. Put away after `PROP_MS`, on a new question, or on privacy stop or sleep. Only the prop itself is put away, never an object the owner asked for.
- New original model: the umbrella, approved by the director 2026-12-16.

**Verified:** `tests/props.test.ts` (10 tests):
- props from wording, including every case that must get none (no rain, low chance, pretend weather, no, not sure);
- only approved objects;
- each prop exists and has an original provenance;
- in the World with a fake responder: answer first, then the mug for 3.5 s, then itself;
- a new question or privacy stop puts the mug away;
- a requested brain is left alone;
- no prop for a plain answer.

Full suite 568 pass; smoke 122/122.

**Not built yet:** pointing at the source card for a found note. It needs the host to tell the world where the conversation panel is.

## Speaking without a voice, part 4: Iris as the interpreter (2026-12-16)

Idea 5: some answers need sentences. Mote stays nonverbal: it finds the answer and shows it (sounds, signs, glance, prop), then the dots circle up into Iris's eye and **Iris reads the answer aloud**. This is the R2-D2 and C-3PO pattern.

- **Setting** (Laboratory → Iris → "Reads answers aloud": never / long answers / every answer; `swarm.guest.iris.read.v1`). Default **long answers** (approved by the director 2026-12-16); it only acts when the voice is on. "Long" means a spoken length of 120 characters or more (`LONG_ANSWER_CHARS`).
- **Only when it would be heard:** the voice is on (V), an on-device voice exists, and the reply is an answer (not a greeting, ritual, error or not-sure). With the voice off, the text on screen is the whole story, so Iris doesn't front silently.
- **Logged once:** the words are already Mote's answer in the conversation, so the relay turn (`GuestStage.report(…, { log: false })`) doesn't log them again. The text line still says the swarm becomes Iris.
- **What's read** (`speakable`): no links, markdown or bracketed references, at most about 600 characters in whole sentences, then "The rest is on screen."
- **Same rules as every Iris turn:** it waits until Mote's answer has shown for 1.6 s, is cut off at once by a new question, privacy stop or sleep, and never speaks while the microphone is open. A search report (when notes come up short) replaces a waiting relay.

**Verified:** `tests/interpreter.test.ts` (7 tests):
- speakable text and the limit;
- long answers by default;
- long answers read after Mote's answer, logged once;
- short answers only with "every answer";
- never with the voice off, without an on-device voice, or for greetings;
- a new question and privacy stop cut it off, and nothing more is said.

Full suite 575 pass; smoke 122/122.

**Not verified:** with real on-device speech in a browser (headless Chrome has none).

**Iris bible:** approved by the director 2026-12-16 and added to "When it appears" (with the default set to long answers): "**Interpreter (owner setting, off by default):** when Mote's answer needs sentences, Mote shows it first, then Iris reads it aloud, only with the voice on, never logging the words twice. Iris reads Mote's words as written; it does not add its own analysis."

## Speaking without a voice, part 5: babbling the gist (2026-12-16)

Idea 3: you hear the shape of an answer even without reading it. After "here it is", a plain answer (not a yes or no, which keeps its hum) gets a short **gist**:

- **A list** (bullets, numbered lines, or three or more semicolon parts): one quick blip per item, stepping up. You hear "three things".
- **A statement:** soft "coo" syllables, roughly one per seven words, falling at the end.
- **A question back to you:** the last syllable rises by Mote's motif.
- **A number in it:** the beat where it falls is stressed (higher, louder).

It is capped at six beats and under two seconds. It carries no words, so it stays within the bible's "never sentences". The caption says it, e.g. "then babbles three quick beats, like a list of three". `answerShape(text)` and the `gist` kind are in `voice/voice.ts`, appended last so earlier sounds are unchanged; it can be auditioned in the Voice Lab under "Gist of an answer". Long answers may also be read by Iris (part 4), and the gist comes first.

**Verified:** `tests/gist.test.ts` (6 tests):
- shapes for lists, statements, questions and numbers;
- blips stepping up for a list, a fall for a statement, a rise for a question;
- at most six beats and under 2 s;
- the channel chains it after "here it is", and not after a yes or no.

Full suite 580 pass; smoke 122/122.

**Not verified:** whether a listener actually hears "a list of three". Audition it.

## Speaking without a voice, part 6: a few real words (2026-12-16)

Idea 6, the Wall-E move: a handful of real words, rare so they land. The director approved three of the four consonant words from Voice part 5 (bible, Character invariants). **boop** stays audition only.

- **oops:** when something goes wrong (an error), half the time a word follows the "oops" warble: about two in three of those are "oops", the rest "uh-oh".
- **okay:** "got it, doing that" (an acknowledgement or an action), about one in three. It stands in for the usual two-note "yes?".
- **ta-da:** when a timer or focus session finishes ("DONE!", "TIME!"), after "here it is".

The same restraint as every word: at most one word every 25 s (`WORD_COOLDOWN_MS`), off unless voicing is on, never in quiet moments. The Voice Lab group is renamed to show which consonant words are approved.

**Verified:** `tests/voice-consonants.test.ts`: over 600 mixed moments, boop never comes up, while oops, okay and ta-da each do. Voice tests 71 pass.

## Speaking without a voice, part 7: pointing at the source (2026-12-16)

Idea 4, last piece: when an answer comes from a found note, Mote points at its source card while the answer shows. "It's from here."

- **Body** (`MoteBody.pointAt(spot | null)`): a dotted line of 9 dots stretches from the body's edge toward the spot (about 60% of the way, at most 2 units), with a pulse running out along it, and the body leans a little that way.
  - **Its dots** come from those the current sign tucks away, so a sign or glance stays whole. The ball, the found dot and a filing dot are never used.
  - **Not** while it is asked to be a 3D object (a prop or a preview), a guest's figure, or the hourglass. The search brain fading out doesn't stop it.
  - **Reduced motion:** a shorter line and a steady glow.
- **World:** points while presenting an answer that cites notes, and stops when presenting ends (or on interruption). `setSourceAnchor(spot)` takes the card's place from the host; with no card on screen (panel hidden) there's no pointing.
- **Habitat:** measures the newest answer's first source card relative to the stage every 100 ms and reports changes (`sourceAt` binding). The Stage has no conversation panel, so it never points.

**Verified:** `tests/pointing.test.ts` (6 tests):
- a line in order from the edge outward, outside the body but short of the spot, visible, with a lean;
- the dots come home when let go, and there's nothing to point at on top of Mote;
- the pointer takes no dots from a YES sign;
- none while it is a mug;
- in the World with the fixture vault, it points while the found note's answer shows and stops after;
- none without a card.

Headless Chrome: a dotted line from Mote to the panel's edge, toward the source card. Full suite 586 pass; smoke 122/122.

**Not verified:** how readable it is at a distance. It's subtle by design (9 dots).

## Companion view: browser prep for the menu bar app (2026-12-16, branch `companion-view`)

Step 1 of the revised order in `COMPANIONSHIP.md` (item 55): get the browser build ready so the desktop spike tests only the shell.

**Built**
- **Companion view** (`companion.html`, `src/companion/`): Mote alone in the top-right corner, under where the menu bar icon will be (director request, 2026-12-17; first built bottom right), its own World over the same storage as the Habitat, following the Stage's pattern. The Habitat is unchanged. `?transparent` makes the page see-through (for a desktop shell or OBS); otherwise a dark stand-in for the desktop. Shows the newest answer (or the caption of what the dots show) in a small readable panel, an Ask box (`/`), indicators for listening, microphone and privacy stop (click to stop), and Ask / Hide / Stop buttons.
- **Summon and dismiss.** H toggles. Dismiss puts Mote to sleep and stops drawing after it settles; sleep closes the microphone and stops listening, as everywhere. Esc is the privacy stop and here also tucks Mote away; summoning resumes. `?dismissed` starts tucked away behind a "Mote ●" pill that stands in for the menu bar icon.
- **Is this point on Mote?** `hitPlan` / `planBounds` (`src/characters/mote/embodiment/hit.ts`) answer from the draw plan, so they match whatever shape is on screen; padding fills the gaps between dots; faint dots don't count. Presses off Mote go nowhere (`bindPointer`'s new `acceptPress`), as they'll pass through to the app below in the shell.
- **Shell surface:** `window.swarmCompanion` = `summon`, `dismiss`, `privacyStop`, `hitTest(x, y)` (client coordinates; Mote's dots or any `.solid` control), `bounds()`, `isSummoned`.
- **Lower frame rate when quiet** (`src/app/frame-rate.ts`, `startLoop`'s new `targetFps`): 60 fps when anything's happening and for 2.5 s after any input or state change; 30 fps while idle, in focus or tuning; 15 fps asleep, privacy-stopped, or quiet with reduced motion. Skipped time goes to the next tick, so the simulation never slows. Companion view only; the Habitat's loop is unchanged.
- **Measurement:** `pnpm measure` (with `pnpm dev` running) compares the Habitat and the companion view in headless Chrome and checks the shell surface. `I` shows a live readout; `B` outlines Mote's hit area.

**Baseline (headless Chrome on the director's Mac, 20 s after settling into idle; relative only, not Activity Monitor CPU)**

| Page | Drawn fps | Main thread busy | Of which script | JS heap |
|---|---:|---:|---:|---:|
| Habitat | 60 | 22.6 % | 12.7 % | 4.8 MB |
| Companion, summoned | 32 | 16.6 % | 11.8 % | 8.9 MB |
| Companion, dismissed | 0 | 0.5 % | 0.0 % | 4.6 MB |

**Finding:** halving the drawn frames cut main-thread time by about a quarter, but script time hardly moved. Most of the idle cost is the simulation, which steps on a fixed 1/120 s timestep however often frames are drawn. Bringing idle cost down further means simulating less while quiet (a coarser step or fewer moving dots when idle), which could change how breathing looks, so it's a director decision. Dismissed costs almost nothing, which is what summoned mode relies on.

**Verified:** `pnpm check` (typecheck, 596 tests passing, including 10 new in `tests/companion.test.ts` for the hit test and frame-rate policy); `pnpm measure`: hit test takes Mote's middle and lets empty screen through; dismiss sleeps and stops drawing; summon wakes; privacy stop stops and tucks away at once; summon after it resumes. Screenshots checked by eye (idle, answering, dismissed).

**Not verified / limitations**
- No desktop shell yet: real click-through, a global shortcut and the menu bar icon are the spike's job. Headless numbers aren't real CPU.
- Dismissing ends a running focus session or catch game, because sleep does (existing rule). Whether focus should keep going in the menu bar icon is a decision for the app build.
- No quiet mode exists in the runtime yet (item 36 lists it in the menu); the companion has no Quiet button for now. *(Built 2026-12-21: see Quiet mode below.)*
- Push-to-talk isn't wired in the companion; ears (by name) and typing are.
- Mote is drawn about 100 px across in a 260 px corner; the director approved the size for now (2026-12-17).
- Pour-out and stream-back rituals are proposals, not built; summon and dismiss use the existing wake and sleep.

**Next smallest step:** the desktop spike (item 55, step 2): a throwaway Electron and Tauri shell each loading `companion.html?transparent&dismissed`, toggling click-through with `swarmCompanion.hitTest`, a menu bar icon and global shortcut calling `summon` / `dismiss`, and checks of ears and the notes folder; pass/fail numbers agreed first.

## Wandering along the top (2026-12-17, branch `wander`, director-approved)

**Built**
- **Where Mote lives:** the companion view's canvas is now a strip across the top of the screen. Home is at its right end; the panel and buttons hang below home. Clicks still pass through everywhere except Mote's dots.
- **Walking:** the body gains `setRest(point)`, a resting spot its centre springs toward (the middle, as before, when unset). The wandering controller walks that spot along slowly, and the body's own spring and chase trail make the dots stream behind as it goes. No new animation.
- **The controller** (`src/spatial/roam.ts`, pure and seeded): strolls; the cursor story (notice → walk over cautiously → stop short and look → follow if it moves → give up → go back, 90 s cooldown); a hurry home when called; holding still while handled, adopting where it's put down. The companion maps runtime states onto it:
  - **Home at once:** attentive, listening, thinking, presenting, guest, warning, focus, tuning, the Ask box open, or just summoned.
  - **Hold:** touched, playing a habit, celebrating, game, music, asleep, stopped.
  - **Wander:** only when idle or curious.
- **Looking at the cursor** reuses the existing curious tilt. On noticing, the runtime sees the pointer swing from Mote to the cursor, which crosses the novelty threshold. Ordinary mouse movement only counts within 170 px of Mote, so crossing the menu bar doesn't keep making it curious.
- **Swimming stroke** (director requests, same day). First tries were rigid stepping legs (rejected: not what they pictured), then two alternating limbs. The director then asked for curvier limbs with more girth, then random groups instead of the same two. `setWalking(true)` lets the body swim while its resting spot moves at a walking pace (0.35–7 units/s, judged from the resting spot, so the body's own surges never keep it going).
  - **Groups at random:** a new limb sets off every 15–55% of a stroke, up to 4 out at once. Each picks its direction as the farthest of three random tries from the limbs already out: mostly within ±70° of straight ahead, and 20% down and back like a leg. Vertical reach is flattened to 60% to fit the lane. Each limb gets its own reach (70–120% of 2.6 units), stroke length (75–130% of 1.5 s at an amble, 0.7 s quicker), and school (12–24 dots nearest its leader). Its leader comes from that side of the body as it is now. New dots every time, all seeded.
  - **Reach** (42% of a stroke): the leader darts out with an ease-out overshoot.
  - **Grip and pull:** the leader holds its spot while the body catches up (forward-reaching limbs give it a small surge); the limb is drawn back in and fades.
  - **The tentacle:** each school dot has a place along the limb (more towards the base) and a place across it. The limb tapers from 0.4 units each side at the base to 0.05 at the tip. It curls away from the middle (high limbs up, low ones down), and a wave runs down it. While reaching, dots near the tip also follow the leader's own path from up to 0.42 s earlier, so the limb sweeps out behind it.
  - **A living body** (the director found it stiff): the dots not in a limb sway as a swarm (up to 0.45 rad, more at the rim) with eddies running through it (0.22 units). Stragglers: on a 0.25 s grid, sometimes a dot from the back half is left behind, hanging 0.45–1.1 s back on the body's path for 0.5–1.3 s, then let go to catch up (up to 6 at a time).
  - **Travelling styles** (director request: "not always these limbs"): crawl (the tentacles), roll, hop, eel, inchworm. A style is picked per stroll by seed (not the one just used), and a long stroll switches after 6–11 s with a 0.3 s crossfade. Each non-crawl style reshapes every non-limb dot's place in the body, driven by distance travelled, so the pace matches the stroll:
    - **Roll:** a uniform cloud looks the same at every angle, so a plain turn barely showed (director: the dots on top should visibly cycle to the bottom and back). The ball turns 1.33 radians per unit travelled, and two opposite bands of dots shine (others dim a little) as they ride round. A first version pushed the dots out to a rim; the director found the hollow middle read as a donut, so the ball stays full.
    - **Hop:** one hop per 1.8 units, 0.9 high, ±24% squash and stretch, sitting down a touch on landing.
    - **Eel:** 2.1× long and 0.4× thin, with a wave that grows towards the tail.
    - **Inchworm:** ±35% stretch with the front leading, and a 0.45 hump when bunched.
    While a habit or a touch holds Mote, the companion turns swimming off: the controller only follows the body then, and that had made it swim on the spot. The styles apply after the sway, so it doesn't tip their shapes. Limbs only grow while crawling. G in the companion holds the next style each press, taking effect at once even mid-stroll, then returns to varied after the last (`?gait=hop` too); the stats show "varied, now X" or "X (held)".
  - **Brightness:** leaders shine, and the school a little less towards the base. The tail is shortened a little while swimming.
- **The cursor on Mote's own panel doesn't count** (the director saw it wander right and stay there): a cursor resting on the dock is the owner using the companion, so it is no longer something to investigate. Before, a mouse parked on the Wander or G buttons kept Mote peeking at it every few seconds in quick mode. Quick mode's cursor cooldown is now 20 s, up from 5.
- **Saying why it stays home:** reduced motion keeps Mote home with no travel styles (by design). The director's Firefox asked for reduced motion while Chrome didn't, so Mote looked broken there. Each browser has its own reduced-motion signal and its own saved settings. Now, when wandering is on but reduced motion keeps Mote home, the panel says so (the browser's setting, or M), and so does the stats line. M lets it wander anyway, and confirms when it does.
- **Staying awake for review:** Mote naps after 3 minutes without the owner's interaction, and a sleeping Mote doesn't wander (the director saw strolls stop during testing). `?awake`, and `?wander=quick` too, turn on a testing aid (`World.setStayAwake`, `CharacterRuntime.setStayAwake`): no dozing off from inactivity. Sleep commands and hiding still put it to sleep. The nap itself is unchanged; whether strolling should keep it awake in everyday companion use is an open question for the director.
- **Controls:** R or the Wander/Stay button (saved); `?wander=0` keeps it home; `?wander=quick` strolls within seconds and drops the cursor cooldown, for trying it out. Walking always draws at full frame rate.

**Verified**
- `tests/roam.test.ts` (13 tests): starts home; never leaves when not allowed; in a simulated hour it strolls 5–25 times, stays within the margins and always comes home; waits before the first stroll; replays exactly per seed; hurries home when called; holds while handled and adopts the drop spot.
- The cursor story: noticed once, stops short, looks, goes back; ignores a moving cursor and one far below the top; follows, gives up, goes back; cooldown; called mid-story it goes home. The body walks to a resting spot and back.
- `tests/gait.test.ts` (13 tests): only crawl grows limbs; roll turns the dots more than a full turn over a stroll; hop rises and falls more than half a unit and its height-to-width changes by more than 1.4×; eel is more than twice as long as it is tall; inchworm's length changes by more than 1.4×; styles vary between strolls on their own (at least 3 of 5 in 10 strolls); the body churns at least 1.5× as much while swimming, and dots hang well back, then all catch up after a stop; leaders reach well clear of the ball with their tentacles following, limbs high and low; groups at random, more than two and never more than four at once, in at least five directions; it reaches the way it is going (both directions); settles back into a ball after it stops; no strokes when hurrying, when not asked, or with reduced motion; the same swim for the same seed.
- `pnpm measure`: all 8 checks pass.
- Screenshots at real size: several tentacles out at once, including one reaching down and back; a stroll with a visible trail, and the cursor story stopping about 80 px short.
- Full suite: 607 pass. Two heavy simulation tests (brain, retrieval) time out under the machine's current load (load average 80–130); they pass when run alone, with and without this change.

**Not verified / limitations**
- The curious tilt shows when the cursor is noticed, then Mote settles to idle while it walks over and looks. Staying curious through the approach, or a small "huh" when it gives up, would need a new expression: a proposal for later.
- Top lane only. Screen edges and windows wait for the desktop spike.
- Frequency and speeds are first guesses: stroll speed 70 px/s, approach 55 px/s, home for 2 minutes then about a 1-in-90-per-second chance. They should become Laboratory sliders with M9.3.
- In a browser tab the "top of the screen" is the top of the page.

## The menu bar app (2026-12-17, branch `desktop-app`, M9.1 first build)

The first desktop wrapper. M9.1 calls for it, and the director chose Tauri from the spike (`docs/spikes/DESKTOP.md`, PR #14). How to use and run it: `docs/DESKTOP.md`.

**Built**
- **`desktop/src-tauri/`** (Rust, Tauri 2): a menu bar app (Mote's mark in the menu bar, no Dock icon) in summoned mode.
  - **Overlay:** the companion view in a transparent, always-on-top window over the primary display's work area, on every Space. It is hidden until summoned and hidden again when dismissed or stopped.
  - **Menu:** summon/dismiss (⌘⇧M), privacy stop (⌥⌘⇧M), wander, voice, ears (disabled until native ears), open the Habitat (its own window), quit.
- **`src/hosts/desktop/bridge.ts`:** the page side, active only when Tauri's IPC is present.
  - **Shell → page:** cursor positions and commands from a fixed list.
  - **Page → shell:** "over Mote" and the menu status, through the only two commands the page is granted.
  - **Click-through:** the cursor workaround from the spike (about 30 reports a second, only while Mote is out).
- **Companion page:**
  - `?desktop` hides the summon pill (the menu bar icon stands in for it).
  - It exposes `status()` and connects the bridge.
  - Its CSP allows Tauri's `ipc:` address (no effect in a browser; without it, Tauri falls back to a slower route).
- **Release builds** load the bundled pages (`tauri://localhost/companion.html`); development loads the dev server. `pnpm desktop` and `pnpm desktop:build` (adds `@tauri-apps/cli` as a dev dependency).
- **`MOTE_SELFTEST=1`** runs summon → dismiss → summon → privacy stop → summon by itself, printing the page's status and whether the overlay shows. It also checks whether sound can start without a click.
- **Director's first-look changes (same day):**
  - **Arrival:** a summoned Mote comes in from just past the top-right corner, by the menu bar icon (`MoteBody.placeAt`, then it travels home).
  - **Placement:** the companion forms words and symbols right-aligned under Mote's home instead of the middle of the screen (`MoteBody.setSignPlacement('rest-right')`, kept on screen). The Habitat is unchanged.
  - **Voice:** on by default in the app and remembered. The setting changes at once; a browser that holds audio until the first click starts it on that click. In the app sound starts without a click (self-test: `running`).
  - **Captions:** the running narration of what Mote shows is off by default in the app, with a Captions switch in the menu, and on in a browser tab. Off, the narration still goes to screen readers (a visually hidden live region), and answers to questions you Ask always show. This keeps AGENTS.md's readable text alternative.
  - **Buttons:** Ask, Hide, Wander and Stop sit above Mote's home at the top right; the panel (indicators, replies, Ask) stays below it.
  - **Icons:** the app icon and the menu bar icon are Mote's mark (`public/favicon.svg`), rendered by `desktop/render-icons.mjs`. The menu bar icon is a template image: just the ring and dot, which macOS tints for the menu bar.

**Verified**
- `tests/desktop-bridge.test.ts` (4 tests):
  - clicks are taken only over Mote, and the shell is told only on changes;
  - everything passes through once dismissed or stopped, even with the pointer on Mote;
  - commands from the fixed list run, and anything else is ignored;
  - the menu status is sent only when it changes;
  - Tauri is detected only when present.
- `tests/companion-placement.test.ts` (4 tests):
  - signs form in the middle by default, and right-aligned under Mote (on screen) in the companion;
  - a sign stays on screen with Mote at the very edge;
  - a placed body travels in from the top-right corner and settles home;
  - a non-number placement is ignored.
- Chrome look (headless, the companion page with `?desktop`): the arrival from the corner, the buttons above Mote, a question mark under Mote's home, no caption box, narration in the hidden live region.
- The self-test (debug build): hidden at start, shown when summoned, hidden when dismissed, shown again, hidden at once by privacy stop, shown when summoned after the stop. The page's status matches every step.

**Not verified / limitations**
- The director's hands-on checks: click-through feel, transparency, shortcuts with other apps focused, permission prompts.
- 8-hour stability.
- One display, sized at launch.
- No native ears or notes folder yet.
- Unsigned.
- CPU is about half a core while summoned (Mote's page, not the shell).

## Desktop CPU: Mote draws with WebGL (2026-12-17, branch `calm-cpu`)

The director asked for lower CPU when Mote is calm.

**Finding:** the cost was drawing, not Mote's simulation. In the desktop app's WebKit, every Canvas 2D call is recorded in the page and replayed in WebKit's GPU process. Mote's thousands of calls per frame made that about half the app's CPU. Inside the page, the simulation takes about 4% of a core, and planning plus drawing another 2–3%.

**Built**
- **WebGL in the companion:** it draws with the existing `MoteGlRenderer`, the Stage's WebGL2 renderer, which was already checked for parity with Canvas 2D. It uses the same plan, so it looks the same.
- **`GlCanvasSurface`** (`src/hosts/browser/canvas.ts`) keeps the canvas sized.
- **Canvas 2D stays as the fallback:**
  - when there's no WebGL2;
  - when the GPU context is lost: the page switches to a fresh 2D canvas at once and rebinds the pointer;
  - when forced with `?renderer=canvas`.
  The stats line shows which renderer is drawing.
- **`pnpm measure`:**
  - counts WebGL frames too; without that, "dismissed: nothing is drawn" would pass vacuously under WebGL;
  - two new checks: the companion draws with WebGL, and after a forced context loss it keeps drawing with Canvas 2D and still takes clicks.
- **`desktop/measure.mjs`** measures the app summoned, idle and wandering, WebGL against Canvas 2D, alternating runs and printing medians.
- **App measuring switches:**
  - `MOTE_SUMMON` and `MOTE_QUERY` work in any build;
  - `MOTE_EVAL` and `MOTE_REPORT` run a page snippet and print a page expression, in development builds only.
  None changes the app unless set.

**Verified**
- **Release app, median of 3:** idle 46.5% → 30.4% CPU, wandering 45.4% → 30.6%. Memory is about 35 MB higher (≈165 MB) for the GPU context.
- **`pnpm measure`:** 10/10 checks pass, including the new renderer checks.
- **`pnpm check`:** 631 tests pass.
- **Chrome screenshots:** the WebGL companion looks the same.
- **Self-test:** passes on the release app.

**Tried and dropped (measured, see `docs/DESKTOP.md`):**
- a canvas only as big as Mote;
- sleeping on a timer between slow frames (about 13 points worse in WebKit);
- fewer cursor reports while the pointer is still.

**Not verified / limitations**
- **How the lower load affects battery and heat** over hours of real use.
- **Behaviour after a GPU reset:** the fallback is tested by forcing a context loss, not by a real GPU reset.
- **The rest of the ~30%:** about 15 points are WebKit's per-frame work plus the app process, which code changes here barely touch. Lowering the calm frame rate further (idle is 30 fps, asleep 15) would cut more but changes how Mote looks, so that's for the director to decide.

## L0: host-neutral desktop contracts (2026-12-17, branch `l0-host-neutral`)

The first step of the approved Linux plan (`docs/spikes/LINUX.md`). The contracts between Mote and a desktop no longer assume macOS, before any Linux code exists. There's no behaviour change on macOS.

**Built**
- **The normalised environment** (`src/spatial/environment.ts`, shared, no platform code):
  - plain rectangles in the overlay's coordinates: surface, monitors with work areas, *occluders* (visible windows), workspace, and context flags (fullscreen, locked, away, opt-in app category);
  - each adapter's declared capabilities;
  - `diffEnvironment`: snapshots → events (`occluder.added`, `removed`, `moved`, `focused`; `workspace.changed`; `context.changed`; `surface.changed`). A polled adapter and a pushed one produce the same events;
  - `perches`: top-edge stretches nothing in front covers (anchors for M9.2).
  
  Mote never knows an occluder is a window (COMPANIONSHIP item 35). The shared layer's boundary test caught a first draft that called them windows.
- **Adapters** (`src/hosts/desktop/environment/`, pure, so recorded fixtures can test them):
  - `macos.ts`: the window helper's rectangles and layers. Focus and workspaces are unknown; fullscreen is guessed.
  - `hyprland.ts`:
    - `hyprctl -j` monitors, clients and active window → a snapshot. It keeps only the workspace each monitor shows, stacks floating windows above tiled ones and orders by focus recency, and converts physical sizes to logical by scale;
    - `parseHyprEvent` and `refreshFor`: which queries a burst of `EVENT>>DATA` events makes stale. Title events are ignored;
    - assumptions marked "L1: check" (the order of `reserved`, the `fullscreen` field's type, the stacking guess).
  - `category.ts`: the opt-in app category, from a list the owner edits (exact class or `prefix*`, anything else is `other`).
  - `ids.ts`: opaque session IDs (`w1`, `w2`…), so platform handles never leave the adapter.
- **Bridge:**
  - a click-through method declared by the shell (`?clicks=cursor|region`);
  - in region mode, the page sends `set_input_region` with Mote's padded bounds and visible controls, snapped outward to 8 px, only on change, at most every 50 ms with a trailing send, and an empty region while dismissed or stopped. It answers no cursor reports.
  
  macOS stays in cursor mode.

**Verified**
- `tests/desktop-environment.test.ts` (9 tests, on recorded fixtures in `tests/fixtures/desktop/`):
  - the same layout gives the same environment from Hyprland and from macOS;
  - capabilities differ as they should;
  - no title, class or platform handle gets through (the fixtures contain recognisable ones);
  - categories appear only when turned on;
  - only the workspace each monitor shows is visible;
  - perches, including an edge split by a window in front;
  - move, fullscreen, close and focus events from either platform;
  - the macOS fullscreen guess;
  - Hyprland event bursts re-read only what they touched.
- `tests/desktop-bridge.test.ts`, 5 new tests: grid snapping, sending only on change, rate limit with a trailing send, empty when dismissed or stopped, nothing in cursor mode.
- **The real page in Chrome, with a stand-in for Tauri's IPC and `?clicks=region`:**
  - an empty region while dismissed;
  - Mote plus the toolbar once summoned;
  - empty again after dismiss;
  - no cursor answers;
  - about 3.6 region updates a second while Mote idles.
  
  It also caught a bug: fixed-position controls have no `offsetParent`, so the visibility check now measures them instead.
- **The macOS app self-test** still passes in cursor mode.

**Not verified / limitations**
- Nothing runs on Linux yet. The Hyprland fixtures are hand-written from the documentation, and the assumptions marked "L1: check" need the real machine.
- The macOS helper doesn't send window numbers yet, so IDs fall back to list position.
- Nothing consumes the environment yet. Behaviours start with M9.2 (L3 on Linux first).

## Soak test and native ears on macOS (2026-12-17, branch `soak-and-ears`)

**Soak test (M9.1's 8-hour stability check)**
- `desktop/soak.mjs` plus the app's `MOTE_SOAK=<minutes>` mode:
  - the release app summoned and wandering, with a dismiss → summon → privacy stop → summon cycle every 20 minutes, each checked against the page's status;
  - CPU, footprint and processes sampled every minute;
  - a CSV and pass/fail summary in `desktop/soak-results/` (git-ignored).
- `?wander=quick` now wanders for that session even if the saved setting is off, without changing it. The first trial found the release app's saved setting was off, so the soak wasn't wandering.
- **Verified:** two 6-minute trials (`SOAK_HOURS=0.1`). The second, after both fixes: 5/5 cycles, still wandering every time, CPU 22.8% → 22.8%, memory 160 → 160 MB, no web-process restarts.
- **Not verified:** the 8-hour run itself, which is for tonight.

**Native ears (macOS)**
- **`desktop/src-tauri/ears/main.swift` → `mote-ears`:**
  - `SFSpeechRecognizer` with `requiresOnDeviceRecognition`; it refuses if on-device recognition isn't supported, never using the server.
  - One `AVAudioEngine` tap. A phrase ends at a 0.9 s pause; the next recognition starts before the last one's audio ends.
  - JSON lines on stdout. It exits when stdin closes. `--check` reports availability and permissions without prompting.
  - `build.rs` compiles it with `xcrun swiftc`, embedding an Info.plist that carries the usage strings. `tauri.macos.conf.json` bundles it as a sidecar.
- **`src/ears.rs`:**
  - `ears_start(session, interim)` and `ears_stop`; one helper at a time.
  - Each line is rebuilt from known kinds and fields (text cut to 300 characters) and passed to `window.__swarmEars` as JSON data. A Rust test covers it.
  - Privacy stop and quit kill it natively.
  - `MOTE_EARS_HELPER` (development builds only) swaps in a stand-in.
- **Page:** `src/hosts/desktop/ears.ts` (`desktopListener`) is an `OpenListener` over the shell, with sessions so stale events are ignored. The bridge adds `ears-on`/`ears-off` and status `ears`/`listening`. The menu item is now a real switch, whose text shows when it is listening. `World` is unchanged: opt-in, the name filter, stop phrases, and only while awake.
- The app's Info.plist carries the microphone and speech usage strings.
- **Verified:**
  - Tests: the page adapter (4), the bridge, and the Rust sanitizer. `pnpm check` 649 passed; `pnpm measure` 10/10; the release self-test unchanged.
  - `mote-ears --check` on this Mac: en-US on-device available.
  - End to end in the app with a stand-in helper:
    - ears on → listening;
    - "what time is it" ignored (no name);
    - an unknown event kind dropped;
    - "Mote stop listening" turned ears off and the helper exited.
  - Dismiss and the page's privacy stop each ended the helper within seconds.
- **Not verified:** a real microphone. That needs the director: the permission prompts (shown for Mote.app, from an unsigned helper), recognition quality, the orange dot, and how quickly Mote turns on hearing its name.

## L1: the Linux overlay spike (2026-12-17, branch `l1-hyprland-overlay`)

The first Linux run of the menu bar app, on the target machine (Arch, Hyprland). Results table: `docs/spikes/LINUX.md`, "L1 results". Setup: `docs/DESKTOP.md`, "On Arch Linux (Hyprland)".

**Built**
- `desktop/src-tauri/src/wayland.rs`: on Linux with layer shell, the overlay becomes a layer surface (`overlay` layer, namespace `mote`, anchored to every edge, inside Waybar's exclusive zone, keyboard on demand).
- The new shell command `set_input_region` sets the surface's input region from the rectangles the page sends in region mode. It is granted to the companion page only, and ignored while hidden. Hiding clears the region.
- `main.rs`:
  - chooses region mode when layer shell is there (`?clicks=region`), and doesn't poll the cursor then;
  - falls back to any monitor when there is no primary one;
  - treats failed global shortcut registration as non-fatal on Wayland;
  - draws the tray icon light on Linux (the template image is black, and Linux trays don't tint it);
  - the self-test also prints whether the page loaded (its URL, ready state, bridge and IPC).
- `desktop/measure.mjs` also runs on Linux: the app and its descendants from `/proc` (CPU time, PSS), plus a "dismissed" scenario.
  
  The macOS path is meant to be unchanged.

**Verified:** the build, the self-test cycle, the surface geometry and layer, transparency (a screenshot), click-through by hand, the tray menu, and the tray icon showing in Waybar (a screenshot). By hand it behaves close to how it does on macOS, and typing into Ask works. WebGL2 runs on the GPU. CPU and memory were measured (`docs/DESKTOP.md`): about 54% of a core summoned with WebGL, 0.3% dismissed.

**Not verified:**
- Fullscreen and Hyprlock, sound, battery, and Hyprland's own compositing cost.
- The macOS build after this change (no Mac here).

**Where the CPU goes:** about 68% of a core summoned, counting Hyprland, and most of it scales with the overlay's area. A 640×400 surface measured ≈38% (an experiment, not kept). Details: `docs/spikes/LINUX.md`, "Where the CPU goes".

**The top strip** (director-approved, 2026-12-17):
- The layer surface is a 420 px strip anchored to the top and both sides (`STRIP_HEIGHT` in `wayland.rs`), no longer the whole screen. The page is unchanged.
- Its tallest panel (every chip, a full reply and Ask, forced on screen in the debug build) ends at 358 px, and a screenshot shows nothing clipped.
- CPU summoned with WebGL went from 54% to 45% idle, and from 57% to 39–45% wandering (`measure.mjs`). Counting Hyprland, the total went from ≈68% to ≈54%.
- Known: `MOTE_SUMMON` can be lost if the page hasn't loaded 5 s after launch (seen once in 9 runs). This affects measuring only.

**Fullscreen:** checked with a fullscreen test window. Mote stays above it, and the strip keeps Waybar's 16 px offset even while Waybar is covered.

**Hyprlock:** checked with a minimal Hyprlock config. The lock screen covers Mote, and Mote is back after unlocking. A probe of the page's frame rate showed it kept drawing at 60 fps behind the lock.

**Pausing while locked** (director's request, 2026-12-17):
- **`desktop/src-tauri/src/lock.rs`** listens for Hyprland's `hyprland_lock_notify_v1` protocol on its own Wayland connection, in a thread.
  - The protocol's XML is in the repo (`desktop/src-tauri/protocols/`, from hyprwm/hyprland-protocols, BSD-3-Clause, with its notice).
  - Hyprland's IPC events and logind's `LockedHint` don't report Hyprlock's locks.
- **Locked:** the overlay hides, so WebKit marks the page hidden and its loop stops. Mote stays summoned, and nothing re-shows the overlay until unlock.
- **Unlocked:** it shows again if Mote is out and not stopped, and the last input region is put back. The page only sends a region when it changes.
- **Fixed on the way:** the input region could be set from a background thread (the delayed hide after a dismiss). GTK is now touched on the main thread only.
- **Verified:**
  - the self-test, with a simulated lock: page `hidden` and the frame count frozen, then `visible` at about 60 fps after unlock;
  - a real Hyprlock lock, release build: app CPU 51% → 0% while locked, the layer unmapped (`closelayer>>mote`), and back after unlock, with the toolbar visible.
- **Not verified:** other compositors. Without the protocol, Mote keeps drawing while locked.

**Sound:** works with `gst-plugins-good` installed.
- The self-test's audio context is `running` without a click. Before the package it was `suspended`, with `autoaudiosink not found`.
- Summoned, a `mote-desktop` stream plays through PipeWire. Recording the output monitor caught the summon sound, at second 5–6 of the run, and silence while it wandered.

**Battery:** measured on battery with the top strip. Two alternating rounds agreed within 0.2 W.
- 12.7 W without Mote, 14.0 W dismissed, 21.2 W summoned idle, 28.8 W wandering.
- On the 59 Wh battery, that's 4.7 h without Mote, 2.8 h idle and 2.1 h wandering.
- Wandering costs far more power than idle at about the same CPU share.
- Dismissed costs 1.3 W at 0.3% CPU.

**The 1.3 W while dismissed** (fixed):
- Per-thread wakeups showed three WebKit audio threads (`webaudioSrc`, `webaudioSrcTask`, `queue0:src`) waking about 350 times a second each. The companion's audio context ran from startup and streamed silence nonstop.
- It started costing power only once `gst-plugins-good` gave WebKit an audio sink.
- **The fix:**
  - `SoundPlayer.rest()` suspends the context once the current sound has finished (at once with `{ now: true }`) and plays nothing meanwhile. `enable()` wakes it.
  - The companion rests it on dismiss (after the going-to-sleep sound), on privacy stop (at once) and while the page is hidden (the screen locked). It wakes it on summon, and doesn't start it at all while Mote is away.
- **Verified:**
  - `tests/sound-player-rest.test.ts` (5 tests); `pnpm check` (55 files, 654 tests);
  - a trace through the self-test cycle: the stream closes on dismiss after its sound, at once on privacy stop and on lock, and reopens on summon and unlock, with sounds reaching the speakers;
  - wakeups while dismissed fell from 1,118 a second to 28;
  - on battery, dismissed is now 12.79 W against 12.74 W without Mote (it was +1.3 W).
- **Not built:** resting the audio between sounds while Mote is out (about 800 wakeups a second there). A browser tab may not resume audio without a click, so it's a separate decision.

**Why wandering costs 7.6 W more than idle:**
- **Frame rate:** moving draws at the full 60 fps, and a still, awake Mote at 30 (`src/app/frame-rate.ts`). The page's `?stats` readout confirms 30 and 60.
- **Per thread** (release, summoned): page JavaScript 18% → 38%, WebKit's compositor 6% → 12%, the app's main thread 17% → 40%, Hyprland 8.5% → 12%; in all, about 62% → 106% of a core.
- **The hardware:** CPU clock 2.6 → 2.95 GHz, GPU clock about 500 → 670 MHz, GPU asleep (RC6) 36% → 19%.
- **A correction:** the earlier `measure.mjs` "wandering" CPU figures were probably of Mote standing still. They were taken before #21, when `?wander=quick` was ignored if wandering was saved as off.
- **Also found:** while Mote is out, Web Audio's threads take about 11% of a core streaming silence between sounds.

**Options:**
- wander at a lower frame rate (COMPANIONSHIP item 53 says full rate whenever something is happening): not taken;
- rest the audio between sounds while Mote is out: approved and built, below;
- a surface that follows Mote, to make every frame cheaper: approved, built, then reverted (below).

**The overlay as a resizing box: tried and reverted** (2026-12-17):
- **What was tried:** a layer surface anchored top right, which the page widened ahead of Mote as it wandered, in 64 px steps, and shrank after it came home. The canvas kept the strip's width, anchored right, so nothing should move.
- **What it saved** (release, summoned, counting Hyprland): idle ≈50% → 43%, wandering ≈108% → 83%.
- **Why it was reverted:** it was visibly jumpy while Mote moved (the director saw it). Each resize has two problems:
  - Hyprland's `layers` animation slides and crossfades the old and new geometry for about 400 ms. A layer rule (`no_anim` for namespace `mote`) removes this, but that is the user's compositor config.
  - Even without the animation, WebKitGTK presents one blank frame after each resize, before it redraws at the new size. So Mote and its toolbar flash on every step.
- **How it was measured:** `grim` frames of the toolbar while the width toggled every 700 ms. With the animation, 33 of 77 frames were wrong; without it, one blank frame per resize remained.
- **Lesson:** don't resize the overlay while Mote is visible. A cheaper overlay would need a surface that never resizes while shown, for example a separate small surface for the toolbar and panel.

**Audio dozes between sounds (desktop app only)** (director-approved, 2026-12-17):
- `SoundPlayer.setDoze(ms)` suspends the context that long after each sound has finished, and the next sound wakes it. Time stands still while suspended, so nothing scheduled is lost.
- The companion turns it on with `?desktop` (1.5 s). It stays off in a browser tab, which may refuse to resume audio without a click.
- **Verified:**
  - 4 new tests (9 in `tests/sound-player-rest.test.ts`); `pnpm check` (55 files, 658 tests);
  - an audio trace through the self-test cycle: while Mote is out, the stream closes about 1.5–2 s after each sound, and sounds reach the speakers as before;
  - CPU while out (app and web process): idle ≈60% → 43%, wandering ≈116% → 98%. 

**L1 decision (director, 2026-12-17): Tauri plus layer shell.** Reasons and costs: `docs/spikes/LINUX.md`, "L1 decision". Suspend and resume carry into L2. Before merging: the macOS check in `docs/DESKTOP.md`.


## M9.3 artificial life, slice 1: drives and scored habits (2026-12-21, branch `m9.3-artificial-life`)

`COMPANIONSHIP.md` §B, items 5–11 and 14 (director-approved 2026-12-16). The Laboratory display (item 13) is slice 2.

- **`src/core/autonomy.ts`** (shared core, pure, no character code): three drives, novelty memory, scoring, and the plain "why this habit" line.
  - **Energy:** by daypart (morning 0.6, day 0.55, evening 0.45, night 0.3, none 0.5), minus fatigue from habits in the last hour (0.004 per second performed, halving every 10 minutes). Scales the habit rate from 0.6× (energy 0) to 1.4× (energy 1), so 0.5 keeps the old rate.
  - **Boredom:** half time with nothing happening (full at 5 minutes), half repetition among the last 6 habits. Raises the weight of novelty.
  - **Social:** time since the owner's last interaction (full at 10 minutes). A habit's social weight is clamped to attention-seeking / 100 (Mote: ±0.2), the bible's cap.
  - **Score** = context fit (0.5 if the habit has a `when` that matches) + drive influence (weight × drive; energy is centred on 0.5 so sleepy and lively both pull, boredom and social pull only when present) + novelty (1 − e^(−time since played / 10 min), × (1 + boredom)) − interruption cost (only habits marked `interruptible: false`, none yet).
  - **Selection:** one roll decides *whether* (as before, the eligible habits' chances, scaled by energy). A second roll on its own seeded stream decides *which*, by chance × e^(1.5 × score). No back-to-back repeats, and at most 12 plays of a habit in any hour (rare habits: 2).
- **Habit fields added** (item 11, only these): `drives`, `noveltyDecayMs`, `interruptible`.
- **Mote's drive weights** (first guesses, `definition.ts`): zoomies energy +0.8 and boredom +0.4; stray particle boredom +0.3; escape boredom +0.5 and energy +0.3; juggle boredom +0.6 and social +0.2; doze energy −0.8; constellation energy −0.3; sunbathe energy −0.4.
- **Runtime:** `snapshot().autonomy` gives the drives and the last choice (every habit's score parts, any block, and the why line), for the Laboratory. Requested habits (`habit.trigger`) count toward novelty and caps too. Arbitration is unchanged: habits still play only while idle, which is the "autonomous play" layer below music in `BEHAVIORS.md`.

**What changes on screen** (8 awake hours in winter, seeds 7 and 8, `setStayAwake`):

| | Before | After |
|---|---|---|
| Habits per awake hour | 83 | about 50 |
| Back-to-back repeats | about 230 | 0 |
| Stray particle + zoomies | about 80% | about 45% |
| Snowman + snowflake | about 11% | about 38% |

Calmer and more varied. Most of the drop comes from the hourly cap: stray particle and zoomies used to win the roll most of the time. With them capped, the roll lands more often on habits with smaller chances. In a browser tab Mote still dozes after 3 minutes without you, so there you'll notice the variety more than the rate. If it now feels too quiet, raise `maxPerHour` or the energy range.

**Verified:** `tests/autonomy.test.ts` (9 tests): energy, boredom and novelty behave as described; the social cap; the same seed gives an identical 8-hour sequence and another seed doesn't; no back-to-back repeats, the hourly caps hold, and at least 3 different habits in any run of 8; every eligible habit plays during the day; focus, sleep and privacy stop allow no habits for an hour; a poke interrupts a habit at once. `pnpm check`: 56 files, 667 tests.

**Not done / limits:**
- **Quiet mode doesn't exist yet** in the runtime or the companion, though the gate names it. When it's built it has to block autonomous habits like focus does.
- Social has no habit that uses it much yet. Its real job, drifting nearer or keeping away, belongs to wandering (`src/spatial/roam.ts`), which doesn't read drives yet.
- The weights, rates and caps are guesses until the Laboratory sliders (slice 2) and the 7-day log tune them.
- The four proposed gags (item 17) aren't built.

## M9.3 artificial life, slice 2: the Laboratory (2026-12-21, branch `m9.3-lab`)

`COMPANIONSHIP.md` §B item 13.

- **Laboratory → "Artificial life (M9.3)"**, below Tuning:
  - drive meters (energy, boredom, social) with a plain word for each, and the habit rate energy gives;
  - the last autonomous choice and the "why" line;
  - a table of the habits in context now: ready, waiting out the cooldown, blocked as a repeat, or capped. Each row shows its share of the next pick and its score parts (fit, mood, novelty, cost) and plays this hour against the cap. Habits for another season or weather are counted, not listed;
  - **Fast-forward 1 h / 8 h:** a headless copy of the runtime (`simulateAutonomy`, `src/core/simulate.ts`), awake and alone with the current seed, tuning and context. It reports habits per hour, back-to-back repeats, plays per habit and the drives at each hour. The live world isn't touched. That's why this is a simulation rather than speeding up the live clock: an hour of performances would flood the body.
- **Sliders** (Tuning, "Life ·", saved in presets like the rest of Mote's tuning): energy, boredom and social pull (gain 0–2 on each drive's influence; social stays capped at attention-seeking 20 whatever the gain), novelty (0–2) and the hourly cap for everyday habits (2–40). Energy's gain also widens or narrows how far energy moves the habit rate around 1×. They reach the runtime through `autonomyFromTuning` and `CharacterRuntime.setAutonomy`. Older presets load with the defaults.
- **Runtime:** `autonomyReport()` (read-only, uses no rolls), `setAutonomy()` and `getAutonomy()`.
- **Changed from slice 1:** boredom and social no longer count against a habit when they're low. Only energy is centred, because sleepy and lively both mean something. The Laboratory showed the problem: with variety working, boredom stays near 0, and centring gave juggle a mood score of −0.68 (a 0% share) almost all the time. Now it's +0.02.
- **Seen in the browser** (headless Chrome, dev build): the section renders, refreshes and fast-forwards with no console errors; `pnpm smoke` passes.
- **Verified:** `tests/autonomy.test.ts` now has 14 tests. New: the simulation is seeded and adds up; a lower cap gives fewer habits; the social cap holds at gain 2; the report's statuses and shares; slider sanitizing and mapping. `pnpm check` passes twice in a row: 56 files, 672 tests.
- **Test timing:** the inner-universe test "Mote's total light stays steady…" got its own 15 s timeout. On `main` it already took 3.4–4.3 s of its 5 s in a full parallel run (1.4 s alone), and timed out now and then on this branch.

**Not done:** the stroll and approach numbers (`IMPLEMENTATION.md`, Wandering) aren't sliders yet; wandering doesn't read drives; quiet mode; the four proposed gags.

## Quiet mode (2026-12-21, branch `quiet-mode`, proposed behaviour)

The M9.3 gate needs "quiet, focus and privacy always win", and the menu bar app's menu lists Quiet (`COMPANIONSHIP.md` item 36). Behaviour in `BEHAVIORS.md`, Quiet mode, for the director to review.

- **Runtime:** a `settings.quiet` event (validated) and `snapshot().quiet`. While on: no autonomous habits, gags dropped ("quiet mode"), no curiosity from pointer movement. Turning it on settles a running habit, gag or curiosity. It survives sleep and privacy stop. Requested habits (Laboratory buttons) and all owner interactions still work.
- **World:** `setQuiet()`. Quiet is a voice-quiet reason, so every sound is held, and turning it on cuts a sound in progress.
- **Companion:** a Quiet button and the Q key, saved between visits (`swarm.companion.quiet`). Wandering stays home while quiet. The `?stats` line says so.
- **Desktop:** `quiet` in the status the page sends, the `quiet-on` and `quiet-off` commands, and a Quiet check item in the menu bar menu (after Wander).
- **Laboratory:** a Quiet mode checkbox under Triggers.

**Verified:**
- 6 new tests in `tests/autonomy.test.ts`: no habits for an hour while quiet and back afterwards; going quiet ends a habit; the cursor doesn't stir curiosity; gags dropped; pokes, attention and focus still work; it survives privacy stop and sleep; event validation. The bridge test covers the new command and status field.
- `pnpm check`: 56 files, 677 tests.
- `pnpm desktop:build`: no Rust warnings. The self-test: all 8 `CHECK` lines, and the status line carries `quiet`.
- In the browser (headless Chrome, `companion.html?wander=quick&awake`): Q turns it on, the button shows pressed, wandering goes home, the explanation shows, no console errors.

**Not tested by hand:** the menu bar's Quiet item in the running app.

**Not done:** holding context events while quiet (M10.1 doesn't exist yet); the nest (M9.4).

## Proposed gags (2026-12-21, branch `proposed-gags`)

`COMPANIONSHIP.md` item 17, the last part of M9.3's build list. What each does, and its drive weights: `BEHAVIORS.md`, Proposed gags.

- **Performances** (`performances.ts`, `rarePose`): `failed-jump`, `hide-peek`, `daydream` and `shadow-box`. They're pure and keyframed, built from existing pose fields (squash, stretch, offsets, faces, signs) and following the gag structure rule (item 19).
- **One new body capability, `split`** (with `jab`) in `Pose`. The body moves odd dots to a right half and even dots to a left half, each a 0.55× copy of the shape, with their centres 2.1 body units apart. The half `jab` names lunges at the other, which rocks back. Lunges are 0.4× with reduced motion. Particles are conserved; nothing is added.
- **Habits:** four rare habits in `definition.ts`, with descriptions for the text alternative and first-guess drive weights.
- **Verified:**
  - `tests/gags.test.ts` (7 tests): each is a rare, described habit that starts and settles at rest; failed jump goes crouch → peak → splat → embarrassed face; hide and peek is nearly invisible when hidden and grins at the end; daydream forms a shape chosen per request (deterministic, and varied across requests); shadow boxing splits, jabs both ways and rejoins; in the body, two clusters with an empty middle, back together afterwards.
  - `pnpm check`: 57 files, 683 tests.
  - In the browser (headless Chrome, Laboratory buttons): frames of each read as intended, with no console errors.
- **Tuned on the way:** the first split (0.62× halves, 0.85 apart) overlapped in the middle. Widened to 0.55× and 1.05.
- **Not done:** a real ledge for the failed jump (needs M9.2 window edges); no new sounds (they use the voice's existing habit sounds).

## Wandering reads the social drive (2026-12-21, branch `wander-social`)

`COMPANIONSHIP.md` items 7 and 9: social "pushes toward drifting nearer", and is capped so it may drift nearer or keep to itself, never call for you.

- **`socialNearness(drives, traits, gain)`** (`autonomy.ts`): social × gain × 2.5 × attention-seeking / 100, clamped to 0..1. For Mote that's 0.5 after 10 minutes alone, and 0 right after an interaction. The gain is the Laboratory's "Life · social pull".
- **`Roam`** (`src/spatial/roam.ts`): a new `nearness` input, clamped to `maxNearness` (0.5). When a stroll leg is picked, its end leans that far toward the cursor's x, aiming for a spot `socialGapPx` (160) short on the side Mote comes from. If the lean would land inside the gap, it stops at the gap instead. It uses no random numbers, and the stroll chance, speeds and the cursor story are unchanged. A cursor anywhere on screen counts (you're usually working lower down, where it doesn't start the cursor story). A cursor over the controls counts as no cursor.
- **Companion:** passes `world.wanderNearness()` to the roam each frame. `?stats` shows nearness and social.

**Verified:**
- `tests/roam.test.ts` (3 new): no nearness walks exactly as before; with nearness, stroll ends are on average more than 20% closer to the cursor and the number of strolls stays within 5%; a fixed random source shows it stopping at the gap, on its own side.
- `tests/autonomy.test.ts` (1 new): nearness grows with social, is capped by attention-seeking (0 at attention-seeking 0), and follows the Laboratory gain.
- `pnpm check`: 57 files, 690 tests.
- In the browser (`companion.html?wander=quick&awake&stats`): strolls run, the readout shows nearness, no console errors.

**Limits:** the stroll count drifts slightly with nearness, because walking times change when the random draws happen. The Laboratory's social pull above 1 can't push nearness past 0.5 (the roam's cap). Nearness only applies along the top lane; window edges come with M9.2.

## M9.2 window perching (2026-12-21, branch `m9.2-perching`, proposed behaviour)

`COMPANIONSHIP.md` items 34, 35, 38, 39 and the M9.2 row. The docs had perching wait for the 7-day test; the director chose to go ahead first. It is **off by default** and is listed in `BEHAVIORS.md` as proposed.

- **`PerchControl`** (`src/spatial/perch.ts`): a small state machine on the normalised `DesktopEnvironment`: lane → hop → perched → fall → return. Hops are a Bézier arc whose peak is a lift (90 px) above the higher end, never above the screen; the target tracks a moving support. Perched, Mote rides its edge at the same relative x. If the support goes, or its spot is covered (`perches(env, 1)`), it falls (gravity, capped speed), lands on the first free edge it crosses, or reaches the bottom of the work area ("fell home") and floats back up. Recall gives a hurried return. No perching when the environment is null, fullscreen or locked. Spots are picked with the controller's own seeded random source.
- **Companion** (`src/companion/main.ts`): the Perch setting (key E, `swarm.companion.perch`, status `perch`). While perching is on **and** there is an environment, the canvas covers the whole overlay (`.tall #mote`), and Mote keeps its strip size (`MoteBody.setViewport(w, h, fixedUnit)` with `unitPx(w, 260)`; the render plan and hit pad use the same unit). The lane is a fixed 130 px. The perch runs after the roam each frame; while Mote is away the roam holds still under it. No walking gait in the air. `?stats` shows the perch goal. API: `setPerch`, `setEnvironment`, `perch()`, `environment()`.
- **`?perch=quick`**: perching on with fast timings (a hop chance of 0.4 a second, a 6 s cooldown, 6–14 s sits), for trying it out. In the app: `open --env "MOTE_QUERY=&perch=quick" Mote.app`.
- **`?env=demo`**: two labelled stand-in windows in a browser tab (drag, close with ×, they come back after 6 s), giving the same normalised environment a desktop adapter gives. Faster timings with `?env=demo` or `?wander=quick`.
- **Bridge** (`src/hosts/desktop/bridge.ts`): `perch-on`/`perch-off` commands. While perching is on, Mote is out and there is no privacy stop, it asks the shell to watch (`environment_watch {on}`); otherwise it stops the watch and clears the environment. `parseMacEnvironment` rebuilds the shell's message from numeric fields only (at most 16 displays and 300 windows; layers and ids are safe integers), and `fromMacWindowList` (L0) turns it into opaque-id occluders in page coordinates.
- **macOS shell** (`desktop/src-tauri`):
  - `windows/main.swift` is built by `build.rs` into the `mote-windows` sidecar (bundled like the ears). It is the spike's helper made into a stream: one JSON line per poll at 4 Hz, with rectangles, layers and window numbers. It never reads titles or owner names, so there is no Screen Recording prompt. It leaves out Mote's own windows (`--exclude-pid`) and quits when its stdin closes.
  - `src/environment.rs` runs the helper only while the page asks. It rebuilds each line from numbers and passes it, with the overlay's origin, size and work area in points, to `window.__swarmDesktop.environment(...)` as JSON data. It stops on dismiss, privacy stop and quit.
  - There is a new "Perch on windows" menu item, plus the `environment_watch` command and permission. On Linux the item is disabled ("needs macOS for now"): the strip overlay stays until L3.

**Verified:**
- `tests/perch.test.ts` (12): hop and land, ride a moving window, fall when it closes, land on a lower edge, fall home and return, a covered spot, recall, fullscreen, locked, no environment, cooldown, and hop arcs (the peak is a lift above the higher end and the return stays on screen).
- `tests/desktop-bridge.test.ts` (3 new): the watch runs only while perching is on and Mote is out, and stops on dismiss and privacy stop; a well-formed message becomes page-coordinate rectangles with opaque ids (the window number doesn't reach the page); malformed messages are dropped.
- Rust: `cargo test environment` (numbers only; a stray `name` field is dropped). `pnpm desktop:build`: no warnings, and `mote-windows` is bundled.
- `pnpm check`: 58 files, 703 tests passing (2 skipped).
- In headless Chrome (`companion.html?env=demo&awake&stats`):
  - Mote hopped onto demo window B.
  - When I dragged B 200 px left and 80 px down, it rode along, staying on the same spot of the edge.
  - When I closed B, it fell to the bottom and floated back to the top lane.
  - No console errors. Screenshots looked right: its size didn't change on the tall canvas.
- The same check with a real macOS window list (captured from the helper and fed in): the canvas goes tall, and the 4 normal windows become occluders.
- Self-test (`MOTE_SELFTEST=1`): every earlier CHECK passed, plus:
  - `perch on [tall canvas, windows seen]: [true,4]`
  - `perch off helper running=false`
  - `perch off [tall canvas, environment]: [false,null]`
  - No helper process was left afterwards.

- **The director tried it in the app (2026-12-21, with `perch=quick`): it perches on real windows.**

**Not verified:**
- (During the self-test the webview reported `hidden`, because the display was asleep, so the self-test checks the plumbing only.)
- How it feels.
- **CPU of the tall canvas:** `node desktop/measure.mjs` now has a "summoned, perching" scenario on macOS, but I didn't run it with the display asleep (WebKit throttles drawing). The tall canvas draws only Mote's bounds, but the compositor still has a full-screen transparent layer; measure before judging cost.

**Limits:**
- Only the primary display (the overlay covers its work area).
- Windows are polled at 4 Hz, so riding a fast-dragged window lags by up to a quarter second.
- Edges are top edges only (no sides or title-bar inset).
- Linux has no perching yet.

## U1: the owner's notes on the desktop (2026-12-21, branch `u1-notes`)

`ASSISTANT.md`, U1, on macOS. The desktop app used the sample notes and browser storage until now.

- **`desktop/src-tauri/src/vault.rs`** holds the folder's real path (saved in the app's config folder). The page sees relative paths only and has five commands: read, write, remove, open, watch.
  - Reads `.md` files; skips hidden folders, `Private` at any depth and every symlink. Caps: 3,000 files, 100 KB each, 20 MB in all.
  - Writes only new `Inbox/<name>.md` files (`create_new`, so it can't overwrite or follow a link). Undo removes a file only if its text is still what Mote wrote.
  - Refuses the home folder, anything above it, and the whole disk.
  - Watching (`notify` crate) runs only while Mote is out. Privacy stop ends it natively. A burst of changes is reported once, after 0.4 s.
- **`src/hosts/desktop/notes.ts`** is the page side, and the `InboxStore` for the folder. It watches before it reads, so an edit in between isn't missed.
- **`src/capabilities/`**: the registry and the action log. First entries (`src/app/note-capabilities.ts`): save a note, undo, open a note, show and clear the log. Timers weren't moved into it; they work as they are.
- **`World`**: a reply to a capability waits for its real outcome. New contents of the same folder wait for a running search to finish.
- **New dependencies:** `tauri-plugin-dialog` (the folder picker and the access window) and `notify` (file watching).
- `MOTE_VAULT_CONFIG` points the app at a stand-in setting, for tests. The self-test's notes steps run only with it.

**Verified:**
- Rust tests: reading, symlinks, `Private`, path escapes, a linked `Inbox`, no overwriting, undo.
- `tests/notes.test.ts`: phrases, note format, the registry and log, and ask → cite → open → save → undo through `World`.
- The debug app's self-test on a throwaway folder: read, an outside edit noticed, capture written, undo, watching stopped by privacy stop.
- Rebuilding the index: 29 ms for 100 notes of 300 words, 184 ms for 1,000, 494 ms for 3,000.

**Not verified (needs a person):** the folder picker, the access window, ⌃⌘M with another app in front, a note opening in Obsidian, and the choice surviving a restart of the release app.

**Limits:**
- The whole index is rebuilt on each change, on the page's main thread: a visible hitch is likely above about 1,000 notes.
- After asking with ⌃⌘M, the keyboard stays with Mote until you click elsewhere.
- Undo covers only the last saved note since the app started.
- Search thresholds are still tuned on the sample notes.
- Linux builds the same code but hasn't been tried.

## U2: everyday actions, on macOS (2026-12-21, branch `u2-everyday`)

`ASSISTANT.md`, U2. Linux (the control socket and `mote` command, L2) is a separate piece and isn't in this branch.

- **`launch.rs`**: the owner's list (`can-open.txt` in the app's config folder). The page sees names and kinds, and opens by exact name. No shell is involved. Files, scripts and `.app` paths are refused.
- **`reminders.rs`**: scheduled and saved natively, since a hidden page's timers slow down. It waits on the next one due, looking again at least every 30 s because the clock can jump; with none set it doesn't wake at all. One is dropped only once the page says it showed it.
- **`clipboard.rs`**: one read per request; refuses text marked with the nspasteboard.org secret types.
- **Page:** `src/cognition/when.ts` (times in plain words), `desk-talk.ts` (phrases), `src/app/desk-capabilities.ts` (the registry entries), `src/hosts/desktop/desk.ts` (the shell adapter).
- Saved notes are now named from their own words; U1 used search stems ("copi" for "copied").
- **New dependencies:** `tauri-plugin-notification`; `objc2-app-kit` directly (it was already there through Tauri).

**Verified:** Rust tests for the list, folder checks, waiting and damaged files; `tests/desk.test.ts` (times, phrases, each action through `World`); the app self-test with throwaway settings: the list read, an unlisted app refused, the clipboard readable, and a reminder set while Mote was away brought it out and was then cleared.

**Not verified (needs a person):** the system notification actually appearing, really opening an app, site or project, a password manager's copy being refused, and a reminder after sleep or a restart.

**Limits:** no repeating reminders; times and phrases are English only; "open" needs the name close to how it's written in the list; opening a folder in a certain app is macOS only (Linux too since L2, below).

## L2: Hyprland controls, and U2 on Linux (2026-12-21, branch `l2-hyprland-controls`)

`docs/spikes/LINUX.md`, L2, and the Linux half of U2 (`ASSISTANT.md`). Built on `u2-everyday`. How to set it up: `DESKTOP.md`, "Key bindings and Waybar (L2)".

- **`control.rs`** (Linux only): the control socket at `$XDG_RUNTIME_DIR/swarm/mote.sock` (first with `MOTE_CONTROL_SOCKET` to override it; see "One channel" below).
  - The folder is created 0700 and must stay so: one that is a link, someone else's, or open to others is refused. The socket is 0600.
  - A socket that still answers means another Mote is running, and it isn't taken over. One left by a crash is cleared.
  - One request line of at most 64 bytes, with a 2 s read timeout. `parse` knows a fixed list only. Commands run on the main thread, as the tray menu's do.
  - `status --follow` connections (8 at most) get a line at each change, from one writer thread with a 1 s timeout, so a stuck reader can't hold up the app. `companion_status` and the lock watcher report changes; a line is sent only when it differs.
  - The socket goes away on quit (`RunEvent::Exit`).
- **`src/bin/mote.rs`**: the client, the standard library only (480 KB, starts at once). `default-run = "mote-desktop"` keeps `cargo run` and `tauri dev` on the app. `--follow` reconnects every 2 s and prints an "off" line while the app isn't running, so Waybar never shows a stale state.
- **U2 on Linux (`launch.rs`):** `gtk-launch` wants a desktop file id, not an app's name, so the starter list's `Obsidian = Obsidian` failed. Names now resolve through the XDG data folders, by file name and then by `Name=`, ignoring case and hidden entries. "A folder with an app" works on Linux too (`gtk-launch <id> <folder>`).
- **The access report** names the control socket on Linux.

**Verified (2015 MacBook Pro, Arch, Hyprland 0.56.2):**
- U1 (`main`) and U2 (`u2-everyday`) built with `pnpm desktop:build --no-bundle`, with no warnings. `pnpm check` passed (714 and 742 tests), and so did the Rust tests (8 and 13). Both self-tests passed every `CHECK` with throwaway settings:
  - notes: `Private/` skipped, an outside edit seen, capture and undo, watching ends with privacy stop;
  - U2: the list read, an unlisted app refused, the clipboard readable (`wl-paste`), a reminder set while away brought Mote out and was cleared;
  - the lock pausing drawing.
- This branch: 17 Rust tests, including the command list, the Waybar line, the folder checks, a stale and a live socket, and finding apps by file and shown name. The self-test drives the socket: `status`, an unknown command refused, `dismiss`, `toggle`, `privacy-stop` and `summon` each change what's shown, and a `--follow` connection gets a line for each. Its socket was gone after it quit.
- By hand with the real `mote`: exit statuses, `quiet on` showing in the classes, and `--follow` going "off" when the app was killed and back to a state when it started again.
- The director's `hyprland.lua` and Waybar config, set up as in `DESKTOP.md`: Hyprland loaded the three bindings with no config errors, and the director reports they work.

**Checked by hand since (director, 2026-12-22):** the Waybar module in the bar; opening Obsidian from the list; the reminder's notification through mako; Claude Code's "done" and "needs you" signs; suspend and resume (carried from L1). Details are in `LINUX.md`, "L2 results".

**Not verified:** a password manager's copy being refused (the check looks for KDE's `x-kde-passwordManagerHint`, which KeePassXC sets).

**Limits:** a socket left by `kill` stays until the next start, which clears it. No peer-credential check: the folder's and socket's modes are the guard.

## U4, first part: Claude Code tells Mote (2026-12-21, branch `u4-claude-code-hook`)

M10.1's first integration (`COMPANIONSHIP.md` items 41–44).

- **`channel.rs`**: the local socket and token (`CHANNEL.md`), without Tauri, shared by the app and the new **`mote` command** (`src/bin/mote.rs`). L2's commands are meant to use the same channel; the `command` message is reserved, not built.
- **`events.rs`**: off until turned on from the menu; rebuilds each event from known fields.
- **`src/perception/context-events.ts`**: checks again, merges, holds and expires. `World.flushNews` shows it when Mote is free.
- **Hooks used:** `UserPromptSubmit` (only to time the turn), `Stop`, `StopFailure`, and `Notification` for permission and input requests. `Stop` fires after every reply, hence the one-minute rule. A `Stop` with background tasks still running, and anything from a subagent, is ignored.

**Verified:** Rust tests (token, permissions of the files, junk, a stale socket, a second Mote refused; what the hook passes on); `tests/context-events.test.ts` (merging, expiry, quiet, focus, privacy stop); the app self-test runs the real `mote hook` with a hook's input, with listening off and on.

**The director tried it in the release app with the hooks installed (2026-12-21): it works.**

**Limits:** this computer only. Answering a permission request doesn't clear a waiting YOUR TURN; it expires, or goes when you send the next prompt.

## U4, second part: the nest (2026-12-21, branch `u4-nest-build`)

Design in `NEST.md`; behaviour in `BEHAVIORS.md`.

- **`embodiment/nest.ts`**: the bowl's shape and the going-to-bed timing, pure. **`MoteBody.setNest`** says when a nest is wanted; the body lays it only after 0.4 s at rest, and gets up when it has something to perform or somewhere to go.
- **`World`** wants one while asleep, or quiet with nothing to do. The runtime is unchanged, so sleep still stops the microphone and the rest at once. The Stage turns it off (`nest: false`).
- **Companion:** sleep no longer holds Mote where it is. `Roam` and `PerchControl` take it home as they do whenever wandering isn't allowed.

**Verified:**
- `tests/nest.test.ts` and a new case in `tests/perch.test.ts`: laying, waking, waiting until home, petting, privacy stop, reduced motion, the Stage, quiet mode, focus, going home from a stroll and from an edge.
- 759 tests and the browser smoke test pass.
- The companion page in a headless browser, with the nap and stroll timings shortened: it dozed off mid-stroll, drifted home and slept in the nest, with no errors.
- Cost asleep: 1.38 ms a frame against 1.25 ms without the nest, about 0.2% of a core at 15 frames a second (simulation and draw plan only).

**The director tried it and reports it works (2026-12-21).** Detailed feedback on the feel is still welcome.

**Limits:** always at home; the owner can't move it until M9.5. From the far side of a wide screen the drift home takes about 15 seconds.

## One channel for the hook and the Linux controls (2026-12-21, in L2's PR)

The Claude Code hook and L2 were built at the same time, each with a socket and a `mote` command. On Linux both used `$XDG_RUNTIME_DIR/swarm/mote.sock`. They are now one (`CHANNEL.md`); the L2 section above describes `control.rs` as it was first built.

- **`channel.rs`** owns the socket for both, with L2's stricter rules: a folder that isn't the owner's alone is refused on Linux, a live socket isn't taken over, and a file that isn't a socket is left alone.
- **`control.rs`** keeps the command list, Waybar's line and the followers.
- **`events.rs`** opens the channel. On Linux it is open while the app runs, and events are refused while "Tell me when Claude Code is done" is off. On macOS it is open only while that is on, and commands are refused.
- **`MOTE_CHANNEL_DIR`** (a folder) replaces `MOTE_CONTROL_SOCKET`. With `MOTE_VAULT_CONFIG` set, the app's channel is in `channel/` beside it.

## L3, slice 1: Hyprland IPC adapter (2026-12-21, branch `l3-hyprland-observation`)

`docs/spikes/LINUX.md`, L3. Built on L2. The page's adapter (`fromHyprland`, L0) finally gets real data.

- **`hyprland.rs`** (Linux): reads `.socket.sock` (`j/monitors`, `j/clients`, `j/activewindow`, `j/layers`) and `.socket2.sock`.
  - It refreshes on events that can move things (open, close, move, floating, fullscreen, focus, workspace, monitor). It waits 40 ms for the rest of a burst, then takes one snapshot.
  - Hyprland sends nothing while a window is dragged or resized, so it also looks every 250 ms. It sends only when the snapshot differs.
  - What it sends is rebuilt from numbers, flags, window addresses (checked as hex) and connector names. Titles, classes, pids and workspace names are never copied, and event data isn't read, only event names.
  - The overlay's own place comes from `j/layers` (namespace `mote`).
- **`environment.rs`**: `AVAILABLE` became `available()`, true on macOS and under Hyprland. On Linux `environment_watch` starts and stops the Hyprland watch instead of the helper, so the menu item "Perch on window edges" is enabled under Hyprland.
- **Page:**
  - `parseHyprEnvironment` (bridge) checks the message field by field. A bad monitor drops the message; a bad window drops just that window.
  - `fromHyprland` takes the overlay's `place`, so rectangles are in the strip's coordinates (it starts 16 px down, below Waybar) and the surface is the strip's size.
- **L0's "L1: check" assumptions, checked on 0.56.2:** `reserved` is [left, top, right, bottom]; `fullscreen` is a number. Stacking (floating above tiled, then focus order) is still a guess, though harmless with tiles, which don't overlap.

**Verified (2015 MacBook Pro, Hyprland 0.56.2):**
- 2 Rust tests: nothing leaks (title, class, pid, monitor description, workspace name, a bad address); event filtering.
- 3 bridge tests on a message shaped like this machine's: strip coordinates, focus, the work area, a workspace switch, fullscreen, and malformed input.
- The self-test's perching block, which now runs on Linux too: with perching on, Hyprland's 4 windows reached the page and the canvas went tall; with it off, the watch stopped and the environment cleared.

**Not verified:** following a window while it's dragged, or one opening or closing, on screen; a second monitor; Mote actually hopping onto an edge.

**Decided (director, 2026-12-21):** the overlay stays the 420 px strip while perching, so Mote perches only on edges in the top 420 px. The director tried it and found it fine enough; perching isn't expected to do much on a tiled desktop.

**Open:** fullscreen awareness outside perching (going quiet over a video) would need the watch running with perching off. That is a new kind of observation and needs its own opt-in.

## M9.4: the ball lying out, and the object list (2026-12-22, branch `m9.4-ball`)

`COMPANIONSHIP.md` items 21, 23 and 24; behaviour in `BEHAVIORS.md`. Catch itself was built earlier; this is the ball between games.

- **`src/play/toy.ts`**: where the ball lies and the solo play, pure functions of time.
- **`src/app/play.ts`**: puts the ball out or away (`swarm.ball`, on by default), runs the solo play, and starts catch when the ball is pressed. `setHome` tells it where Mote lives on the surface.
- **`MoteBody.setToy`**: the catch ball's dot, blended out and in, giving way to anything the body forms. `MotePlan.ball` names it for hosts.
- **`src/app/objects.ts`**: ball → catch, hourglass → focus, nest → sleep, each with its words and places. The Stage reads its nest and ball settings from it.
- **Catch is played at home.** On the desktop it used to run to the middle of the screen. Tosses go toward the side with room. If the system takes a press away, the ball is let go.
- **Desktop:** C starts and stops catch while Mote's window has the keyboard. The ball takes clicks within about half a body radius. Under Wayland it has its own click rectangle, so what lies between it and Mote still takes clicks.

**Limits:** the ball always lies in the same spot; it doesn't stay where a game ended. A favourite spot or toy needs M9.5. The Wayland click rectangle hasn't been tried on the laptop.

## Travel T1: one Mote between pretend devices (2026-12-22, branch `t1-travel`)

`TRAVEL.md`, step T1. No real network, and nothing in the companion or desktop app changes yet.

- **`src/travel/`** (knows no character, host or clock):
  - `traveler.ts`: one device's half of the handover: offer → yes → leaves → depart → arrived. The sender keeps answering for Mote until it hears "arrived"; otherwise Mote reappears there. If two devices show it, the one used last keeps it.
  - `messages.ts`: every received message is checked field by field and rebuilt. Notes are plain text, 500 characters at most.
  - `phrases.ts`: "go to the laptop", "tell the laptop: …". Only named devices count, so "go to sleep" is untouched.
  - `sim-network.ts`: delay, lost messages, devices cut off.
- **`transit.ts` and `MoteBody.leaveBy` / `arriveFrom`**: the ribbon off and onto the screen (hosts use the top edge), and the folded note that opens on arrival. The same dots throughout. Reduced motion fades in place.
- **`World.decline`**: the hummed "no" and the reason, when it can't go.
- **`travel.html`** (Laboratory → Open Travel): three pretend devices with switches for locked, quiet, focus and cut off.

**Try it:** `pnpm dev`, then http://127.0.0.1:5173/travel.html

**Verified:**
- `tests/travel.test.ts`: moving, refusals, both summoned at once, losing touch and reconnecting, a failed arrival, a wrong clock, malformed messages, and eight random runs with lost messages and cut-off devices that must each settle to exactly one Mote and never show a message twice.
- `tests/transit.test.ts`: the ribbon, nothing drawn once gone, the note, reduced motion.
- `node scripts/travel-smoke.mjs` (with the dev server running): the page in headless Chrome.

**Limits:**
- Deciding who used Mote last compares the devices' clocks. A summons works even if one is wrong, but after losing touch the device with the fast clock can win.
- When two devices that both show Mote reconnect, both are briefly visible while one leaves.

## Travel T2, part 1: pairing, signing and surviving a restart (2026-12-22, branch `t2-pairing`)

The parts of T2 that need no network. The app doesn't use them yet.

- **`desktop/src-tauri/src/devices.rs`**: this device's identity, its paired devices, and signed messages. It makes and checks text; the connection will carry it.
  - Pairing: a 20-letter code (100 random bits) shown on one device and typed on the other. Both sides prove they know it, and derive a fresh key tied to both devices. A code works once, for 10 minutes. It never crosses the network.
  - Messages: HMAC-SHA256 over sender, receiver, a number and the text. Each number is taken once, in any order within 64. No clocks are involved. Numbers are claimed on disk 1,000 at a time, so a crash can't reuse one.
  - `devices.json` (mode 0600) is replaced in one step. A damaged file is an error, never overwritten.
  - New dependency: `hmac` (`sha2` was already in the lock file).
- **`Traveler`** saves waiting messages, messages brought here that the owner hasn't acknowledged, and which ones it has already shown. A receiver saves before it confirms, so neither side can lose a message to a restart.
- **`travel.html`** has a Restart button per device.

**Verified:** 9 Rust tests (wrong, late and reused codes; changed, forged, misdirected and repeated messages; restart and crash), 4 new travel tests, restarts added to the random runs, and the browser check.

**Limits:**
- Signing doesn't hide anything: privacy on the way is Tailscale's job.
- Regular hellos aren't written down, so one recorded just before a restart could be replayed. It would only repeat old news about where Mote was.
- Waiting messages are kept as plain text on this computer.

**Next:** the connection itself (needs Tailscale on both machines), the pairing windows and menu, "What Mote can access…", and the companion using all this.

## Travel T2, part 2: the connection (2026-12-22, branch `t2-connection`)

Two desktop apps can now share one Mote over Tailscale. Off by default.

- **`link.rs`**: listens on the Tailscale address only, one line per connection: at most 32 KB, 3 seconds and 8 at once. Callers from other addresses are dropped unread. It also sends, ticks the page's clock once a second while on (a hidden page's own timers stall), and tells it when the screen is locked (macOS: the session's own flag; Linux: `lock.rs`).
- **`devices.rs`**: the pairing code now starts with the device's address. Devices can be renamed.
- **`src/companion/travel.ts`** (`TravelHost`): one `Traveler` while the connection is open. Without a paired device, the companion behaves as before.
- **Saved by the app, not the page** (`travel.json`, mode 0600). The page's own storage reaches the disk late: a delivery followed by a quit lost the message. A delivery is now confirmed only once it is on disk.
- **`devices.html`**: the Devices window. It never sees a key.
- New dependency (macOS): `core-foundation`, already in the lock file.

**Verified on the Mac:**
- `desktop/travel-check.mjs`: two real copies of the app, over the Mac's Tailscale address. A wrong code refused, pairing, summoning across (about 1.6 s), a message to a dismissed Mote, restarts, a quit in the middle of a delivery, privacy stop.
- Rust tests for the line reader, slow senders and callers from outside Tailscale; `tests/travel-host.test.ts`.

**Director's check (2026-12-22):** the Mac and the Arch laptop, each built from this branch, are paired and it works.

**Not individually confirmed:** a message waiting for a locked screen (macOS and Linux); waking from sleep; the automated tests on Linux.

**Not built yet:** T3 (Android).

**Limits:**
- A reminder still belongs to the computer it was set on, and calls Mote back there when it's due.
- A message is shown at the next summon if Mote was put away before you read it.

## Travel T2, part 3: on its own; starting with only Mote (2026-12-22, branch `travel-on-its-own`)

- **On its own** (`Traveler.maybeWander`; rules in `TRAVEL.md`): off by default, set per device in the Devices window. Hellos gained one yes-or-no field, `welcome`. An older version doesn't send it, so it is never visited this way.
- **`idle.rs`**: how long since this computer was used, only looked at while the setting is on. macOS: one system call, no permission needed. Linux: Wayland's idle notification (`ext-idle-notify-v1`); a playing video counts as use. Without that protocol, Mote never travels on its own from or to there. On Linux the listener, once started, runs until Mote quits, but nothing reads it with the setting off.
- **Only Mote at the start:** captions and buttons start hidden at every start, and aren't remembered. Open them from the menu, with K and T, with `mote captions on` / `mote buttons on` on Linux, or (buttons) by right-clicking Mote. The reduced-motion explanation no longer pops up at the start; screen readers still get it. Still shown when they apply: microphone and listening indicators, answers, reminders, messages.
- `?travel=quick` makes it travel within seconds, for trying it out.

**Verified on the Mac:** `tests/travel-own.test.ts`; `desktop/travel-check.mjs`, now with a start that shows only Mote, the buttons, and trips there and back on its own.

**Not verified:** the real timings, over real days; a trip on its own, without news, between the two computers. `idle.rs` on Hyprland was part of the "needs you" check in part 4, but wasn't measured by itself.

## Travel T2, part 4: Claude Code updates across devices (2026-12-22, branch `claude-news-across`)

Rules in `TRAVEL.md`, "Claude Code updates".

- **`src/travel/news.ts`** (`NewsRelay`): holds a device's news until Mote is somewhere it can be told, sends it there, and lets go only once it's confirmed. Pure logic, like `Traveler`. Short turns are still not announced; the device they ran on decides that.
- **A second sign:** `RequestResult.detail` and `ExpressionIntent.detail`, any character may use it. Mote shows the caption, then the detail, about 2 seconds each. Device names are shortened to fit 12 characters ("Nick's old MacBook Pro" → `MACBOOK PRO`).
- News Mote was holding (quiet mode, or put away) goes with it when it leaves.
- `?ears=0`: test copies never open the microphone. "Answer to its name" may be on in the development profile, and `travel-check.mjs` was starting it.

**Verified on the Mac:** `tests/news.test.ts` (lost and repeated messages, Mote moving meanwhile, newer news replacing older); `desktop/travel-check.mjs`: an update from one real copy told on the other, naming the machine.

**Director's check (2026-12-22), Mac and Arch laptop, with real Claude Code sessions:** "done" told on the other computer, in both directions, with both signs seen; the "needs you" check, with Mote on the laptop and the owner at the Mac, reported good.

**Limits:** if the confirmation is lost and Mote moves within seconds, the same news may be told twice. Waiting news is not kept when the app quits, or after a privacy stop.

## Travel T2, part 5: reminders across devices (2026-12-22, branch `reminders-across`)

Rules in `TRAVEL.md`, "Reminders".

- **`src/travel/reminders.ts`** (`ReminderRelay`): for each reminder that's due, show it here, send it to where Mote is, or go to the owner. Separate from `NewsRelay`, because the promise differs: news may expire, a reminder may not be lost.
- **The shell** (`show_reminders`) used to call Mote back before the page knew. With sharing on and a paired device connected, it hands the reminder to the page and lets it decide. It repeats every 5 seconds until the reminder is off the list, so a page that misses one gets it again.
- Hellos gained `reminders`. An older version doesn't send it, and isn't sent any.
- Mote going to the owner with news now picks only a device that takes news. Before, it could go to one that doesn't, and the news stayed behind.

**Verified on the Mac:** `tests/reminders-across.test.ts` and `tests/travel-host.test.ts` (lost messages and answers, giving up, locked screens, going to the owner, cancelling); all page and Rust tests; `desktop/travel-check.mjs` with two real copies: a reminder set on one, shown on the other, gone from the first one's list.

**Not verified:** the Mac and the Arch laptop; Mote going to the owner with a reminder in the real app, and from behind a really locked screen (covered in tests only); the Devices window with its fourth setting, by eye.

**Limits:** if the other computer's Mote restarts just after showing a reminder and before confirming it, it may be shown twice.

## The Settings window (2026-12-22, branch `settings-window`)

Asked for by the director: the menu had grown to ten check marks and settings. The Devices window became **Settings** (`settings.html`, `src/settings-page/`), and the menu keeps Summon, Ask, Privacy stop, Quiet, Settings…, What Mote can access…, the Habitat and Quit.

- **`settings.rs`**: three commands, for the Settings window only: how things are, change a setting, press a button. Each takes a fixed list of names. Mote's page still owns its own settings; the window passes the wish on, as the menu did, and shows what the page reports back.
- Saved settings and pairings carry over: nothing moved on disk.
- **Reminders across devices:** a screen that's dark but not locked no longer takes one. Found when this Mac's display slept during a check: Mote was "here", standing still, and would have confirmed a reminder nobody saw.

**Verified on the Mac:** all page and Rust tests; `desktop/travel-check.mjs`: a click in Settings reaches Mote, a change made elsewhere shows there, a name that isn't a setting is refused. The page looked at in Chrome, with made-up values.

**Not verified:** the window on Linux; choosing a notes folder and editing the list from it, by hand.

**Seen once, not explained:** in one run of `travel-check.mjs` a Claude Code update wasn't shown within 12 seconds, with the display on. It hasn't happened again; the check now prints what both sides saw.

## Familiarity, first part (M9.5, 2026-12-22, branch `familiarity`)

- **`src/familiarity/`**: what's kept, and the rules. Pure. Read back field by field: a damaged field starts over on its own, an unknown version starts afresh.
- **`src/app/familiar.ts`**: turns what happens in the World into those counts. Only when the host asks for it (`remember`): the companion does; the Habitat, the Stage and tests don't.
- **Habits:** `AmbientHabit.pastime` and `favouriteWeight` (0.3: about one and a half times as likely), shown in "why this habit".
- **Kept** in `familiarity.json` (mode 0600) by the shell, at most a minute late and whenever Mote is put away.
- **Settings → What Mote remembers** says all of it in words, with **Forget all of this**.

**Verified on the Mac:** `tests/familiarity.test.ts`; all page and Rust tests; `desktop/travel-check.mjs`: what was remembered survives a restart, Settings shows it, and forgetting empties it.

**Not verified:** a favourite forming over real days, how the greeting feels, and any of this on Linux.

**Limits:**
- Each computer remembers its own time with you. Put away on one and called on the other hours later, it may greet you although you've just been together.
- The nest can't be moved yet, so its place isn't kept (item 26).
- With only one kind of toy, a favourite is a pastime rather than a toy.

**Next:** share it between paired devices. Days are kept as dates, so two lists can be merged without counting a day twice.

## Familiarity, second part: shared between devices (2026-12-22, branch `familiarity-across`)

Rules in `TRAVEL.md`, "What it remembers".

- **`src/travel/memory.ts`** (`MemoryRelay`): sends a text when it changed, until confirmed, and merges what arrives. It doesn't know what the text says.
- **`merge`** in `src/familiarity/`: the same result in either order and however often. For that, days are now kept as dates (the latest 60, and a count of earlier ones), and interactions per device, under a random name.
- **Forgetting** is a time, not an absence: whatever is older loses, so another device can't bring it back.
- **Stored as version 2.** Version 1 is read and carried over.
- Another device's text is rebuilt field by field, and nothing in it may be later than now: a wrong clock there can't put off a greeting here.

**Verified on the Mac:** `tests/familiarity.test.ts`, with 150 random histories on two devices; `tests/travel-host.test.ts` (both must share; no chatter once they agree; catching up after time apart); `desktop/travel-check.mjs`: forgotten on one real copy and gone from the other, time on one counted on the other.

**Not verified:** the Mac and the Arch laptop.

**Limits:** if two devices were each used for more than 60 days before being joined, the days before those are not added up: the larger count is kept.

## Petting ends by itself (2026-12-22, branch `petting-ends`)

Petting and tickling ended only on a later pointer movement near Mote. Leaving quickly, or resting the pointer, could mean none came: Mote stayed in its petted pose, and the petting wasn't remembered. Both now end about 0.6 s after the last movement. Found while the director tried familiarity; the bug is older. Tested in `tests/familiarity.test.ts`.

## Natural voices for Iris and Void (2026-12-23, branch `guest-voices`)

Asked for by the director, who picked the voices by ear from samples: George for Iris, Bella for Void. How to use it: `DESKTOP.md`, "Natural voices".

- **`desktop/voice/speak.py`**, run by **`voice.rs`**: one sentence in, samples out, over the helper's own pipes. `pnpm voice:setup` prepares its environment, everything pinned by hash.
- **`src/hosts/desktop/natural-voice.ts`** fills the existing `SpeechOutput`, so the characters only gained a voice name. It plays one sentence while the next is made, and hands over to the system's voice if one fails.
- **`SpeechOutput`** gained three optional parts: `prepare` (the words are coming), `level` (how loud it is now) and a hook for waiting. Iris's eye and Void's ring now follow the measured loudness of a natural voice, and hold still until it starts.
- **Python, not Rust, for now:** the quickest way to hear it in the app. Replacing the helper changes only `voice.rs` and the setup, and is the moment to replace the GPL phoneme step.

**Verified on the 2020 Intel MacBook:** `tests/natural-voice.test.ts`; Rust tests for what is accepted from the page and the helper; `desktop/voice-check.mjs` in the real app, silently. The voice starts 1.5 s after the dots begin to gather when Ask was open for 5 s first, 6.8 s from cold (measured before two sentences were made ahead). The helper held about 465 MB.

**Not verified:** how it sounds and feels in the app (the check is silent); the release build; Linux, where the smaller model may be needed; that the native privacy stop ends the helper in the middle of a sentence (the page going silent is checked).

**Limits:** a pause of about a second can follow a very short first sentence ("Hello."). Asked by voice, without opening Ask, the first answer starts from cold.

## Landing on your palm (2026-12-24, branch `palm-landing`)

B1 and A3 of `PRESENCE.md`. What it does and its numbers: `SPATIAL.md`, "Landing on your palm".

- **`src/spatial/palm.ts`:** `palmFacing` (which way a palm faces, from the hand model's 3D points) and `PalmPerch` (notice, hop, sit, slide or hop off). Seeded, with no camera or DOM, and nothing about Mote.
- **Core:** a new touch, `perch`, and `slip` on its end. Mote's performances are `perch` and `slipped`; each has a text version and a small sound.
- **Contact shadow** in both renderers.
- **Poke, pet and grasp:** their rules are unchanged, with two exceptions. The hand Mote sits on doesn't pet or poke it, and a palm-up hand, seen edge-on, isn't taken for a fist.

**Verified on the Mac:** `tests/palm.test.ts` (made-up hands); `scripts/palm-demo.mjs` (the real Stage page with a made-up hand, in Canvas 2D; the shadow matches in WebGL); `scripts/stage-smoke.mjs`. The left/right convention was checked with the real hand model on MediaPipe's sample photos.

**Not verified:** a real palm held up to a camera. On the sample photos (each also turned 90°) the 3D direction was right for the four hands showing a right hand's back or a palm, but unsteady and sometimes wrong for the two showing a left hand's back. None showed a palm facing up. The thresholds are guesses until then.

**Limits:**
- The shadow is a fixed ellipse at the palm's centre. It isn't cut to the hand's outline, and Mote is never hidden behind your fingers.
- The hand model now also runs, about 4 times a second, when a hand is up to 6 radii away and Mote is resting. The cost on camera hasn't been measured.
- Dents where you touch (B3) aren't built.
