# Implementation status — M0–M2

**Date:** 2026-12-08 · **Scope:** M0 (foundation), M1 (physical entity), M2 (character laboratory). Nothing beyond M2 is built.

## Run it

```sh
pnpm install
pnpm dev          # http://127.0.0.1:5173
pnpm check        # typecheck + tests
pnpm build        # production bundle in dist/
pnpm smoke        # with pnpm dev running: drives the app in headless Chrome (30 checks)
```

URL parameters:

| Param | Effect |
|---|---|
| `?seed=42` | Seed for the live world (default 1) |
| `?scenario=first-contact` | Autoplay a fixture scenario (`personality-reel`, `humor-suppression`, `privacy-stop`, `idle-no-spam`) |
| `?scenario=first-contact&at=15400` | Fast-forward to 15.4 s and pause: a reproducible reference frame |
| `?lab` | Force the Laboratory open |

Keyboard: click the stage to poke · `W` wake · `S` sleep · `D` delight · hold `Space` for attention · `G` REALLY? gag · `X` dismiss gag · `Esc` privacy stop (works even while typing) · `P` resume · `M` reduced motion · `.` pause · `L` Laboratory.

## Reproducible demo (Demo 1 — First contact)

1. `pnpm dev`, open `http://127.0.0.1:5173/?scenario=first-contact`.
2. Watch: wake-up stretch (0–2.6 s) → curious tilt toward the scripted cursor (3.5–9 s) → idle → delight bounce with a brief smile (10.5 s) → **mock** REALLY? sign (14 s) → sleep (19.5 s).
3. The Laboratory's "Text test double" log shows the same intents as readable text, with no particles.
4. Reference frames: append `&at=1200` (stretch), `&at=5500` (curious), `&at=11300` (delight), `&at=15400` (sign).

## Personality pass (director feedback, 2026-12-08)

Feedback: "more idle movement, smaller dots, more active even when idle… some bounce and silliness."

- **Idle is alive:** Mote bobs on its toes with a squash at contact, shifts its weight side to side, churns internally and fidgets every ~3 s at the default activity. The eight original fidgets are hop, double-hop, look-around, shimmy, jelly wobble, spin, yawn-stretch and melt-and-pop. The schedule is deterministic per seed.
- **New director control:** *Idle activity* (0–1, default 0.7). At 0 Mote is calm. Reduced motion scales it down to 40%.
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

## What is mocked

Everything is local and scripted. The gags (`REALLY?`, `OOPS`) come from fixture events marked `mock: true`, and the intent carries that flag through to the UI ("[mock fixture]"). The warning button sends a mock message. There is no AI, retrieval, research, media, network, microphone or storage beyond localStorage.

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

## Not verified / known limitations

- **Charm and timing need human review.** Tests prove transitions, not appeal. Particle feel was checked only in still frames.
- Interaction has been exercised by automation (`pnpm smoke`), not yet by a person. Preset *import from file* is unit-tested but not driven in the browser.
- Frame cost was measured headless, not profiled on the target laptop with GPU compositing. It's well under budget, so batching is not needed yet.
- Replay is deterministic for the runtime trace. Particle positions are deterministic for the same frame sequence, but live replays at different frame rates differ slightly in physics.
- Signs shrink to fit 90% of the stage width. Captions beyond ~20 characters become hard to read, which is a reason to keep signs to the short vocabulary.
- The `oops` gag is a scripted fixture, not the real error ritual (that needs a real task/error source, M4+).
- Listening, music, discovery and the other later rituals aren't implemented. Unsupported intent kinds fall back to an idle pose plus readable text.
- The names (Swarm, Mote, Habitat, Laboratory) remain provisional.

## Next smallest step

A director review session: run Demo 1, tune cohesion, elasticity and energy, and save an approved "Mote v1" preset. Then capture reference frames with `?scenario=…&at=…`.

### Proposed bounded audio experiment (before M3; needs approval)

- **Scope:** opt-in microphone or line input via `getUserMedia`, analyzed locally with an `AnalyserNode`.
- **Signal:** a smoothed RMS, three bands (bass/mid/high) and a simple onset flag, published as a normalized `AudioFeatures` stream. This is a separate perception channel, not InputEvents and not per-frame AI.
- **Mode:** manual only ("music" toggle). No classifier, no speech, no recording or storage of raw audio.
- **Controls:** a visible mic indicator, and the privacy stop immediately stops the tracks.
- **Mote's response:** bass → expansion, mids → deformation, highs → shimmer, onsets → impulses.
- **Exit test:** play guitar and Mote moves with it. Privacy stop ends capture within one frame, and no AI request or network call happens.
