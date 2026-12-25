# Presence — Mote in your space (proposed 2026-12-11)

**Status: director-approved direction (2026-12-11); see Director decisions at the end.** Nothing here is built yet; each slice still gets a before/after review. It comes from the owner's direction (2026-12-11): Mote should *inhabit* the space more seamlessly, and look like it's really there, or at least closer to real. It should sit on a hand and have flourishes when touched. It builds on `SPATIAL.md` (the room, the Stage, touch) and `DISPLAYS.md` (what the dots can become). The guiding principle stays the one from `SPATIAL.md`: *the character should not appear to be displayed on the screen; it should appear to exist in the room.*

## What makes something look "really here"

Something looks real in a video when it obeys the same rules as everything else in the picture. A composited character gives itself away in a few ways, roughly in this order:

1. **It's too clean.** Crisp, noise-free dots over a soft, grainy webcam picture look pasted on. The camera's blur, grain, exposure and motion blur have to apply to Mote too.
2. **It doesn't touch anything.** No shadow, no contact, no effect on what's around it. Real things cast shadows, land on things, and light up what's near them.
3. **The light is wrong.** A glowing thing should light your hand and face, and its colour should match the room's light.
4. **It ignores the world.** Real creatures notice movement, look where you point, wait when you leave, and react to the room.
5. **It passes through things.** Real things go around a hand, get pushed, and get dented by a finger.

The proposals below are grouped the same way. Groups A and B change how Mote **looks** and **touches**. Groups C and D change what it **notices** and **does**, so they need more director review.

## Guardrails for every proposal

These come from the character bible (`characters/MOTE.md`) and `AGENTS.md`, and every proposal is held to them.

- **Presence, not neediness.** Attention-seeking stays at 20 and independence at 65. Being "here" means quietly sharing the space, not performing for you. Flourishes are short, rare enough to stay special (cooldowns), and silent by default.
- **Character invariants hold.** Nonverbal. Startles are brief (nervousness 15) and never alarming (aggression 5). Dots persist; nothing pops in or out.
- **Respect focus and serious moments.** No flourishes during warnings, errors, focus, listening or privacy stop, matching the existing arbitration in `BEHAVIORS.md`.
- **Privacy (camera rule, 2026-12-10).** All vision stays local. Nothing is stored, nothing is sent to a model. No face recognition or identity, no reading emotions as fact. Proposals that need new perception say so, and use the least that works: pose and hand points, the person mask, audio levels. Not face landmarks.
- **Accessibility.** Every effect has a reduced-motion version and a text alternative where it carries meaning. Meaning never depends on colour alone.
- **This laptop first.** Everything is budgeted for the 2020 Intel MacBook (`SPATIAL.md`). The WebGL renderer (2026-12-11) makes group A affordable.

## A. Look like part of the picture (rendering; no behaviour change)

These change Mote's look on the Stage only, not its behaviour. They need the director's eye, but not changes to the bible. All of them become cheap now that the Stage composites on the GPU.

| # | Proposal | What you'd see | How | Cost on this laptop |
|---|---|---|---|---|
| A1 | **Camera matching** | Mote picks up the webcam's softness and grain. When it moves fast, it smears slightly the way the camera smears your hand | In the compositor shader: blur the dots slightly to match how sharp the camera is (measured once from the video), add the camera's noise level, and add motion blur from Mote's velocity | Low (one shader pass) |
| A2 | **Light spill** | Mote's glow lights up your hand, shoulder and cheek when it's close, and colours them a little. Void's warm disk warms your face | In the compositor: where the person mask is near Mote, add Mote's light with distance falloff. Brighter on the side facing Mote, using the mask's edge direction as a rough surface | Low |
| A3 | **Contact shadow** (built for the palm only) | A soft, dark patch under Mote on whatever it sits on or hovers just above: your palm, your shoulder, the desk | When Mote perches on you, darken a soft ellipse on the person mask just below it. On room surfaces, the same patch, placed using the room depth from S3 | Low |
| A4 | **Room-light matching** | In warm lamplight, Mote's white goes a touch warm. In a dim room, it glows relatively brighter, and the dark backing adapts | Sample the video's average colour and brightness around Mote a few times a second; shift the white point and glow gently (bounded, so Mote stays Mote) | Very low |
| A5 | **Softer, steadier cut-out** | Mote passing behind you no longer shows a hard or jittery edge at your hair and shoulders | Smooth the person mask over time, and feather its edge in the shader | Low |
| A6 | **Depth of field and haze** (with S3) | When Mote explores the background, it softens and dims with distance like the room behind you | Blur and dim by Mote's depth relative to yours | Low |
| A7 | **Sound in space** | Mote's chirps come from where it is: left or right, muffled when it's behind you, quieter when it's far | Stereo pan by x position; low-pass filter by depth and when behind you; volume by distance. Web Audio only | Very low |

**Suggested first slice:** A1, A2 and A7. These three tells (too clean, doesn't light anything, sound from nowhere) give the biggest jump towards "real" for the least work.

## B. Touch and contact (the director's "sits on my hand" and flourishes)

These change how Mote responds physically. They are new performances, so each needs director approval, as `BEHAVIORS.md` asks. They build on the approved touch baseline (2026-12-11) without replacing it.

**Before B:** the pet readout and recorder (proposed 2026-12-11). Tuning contact by feel needs your real hand movements as recorded numbers, not invented ones.

| # | Proposal | What you'd see | Character fit | Needs |
|---|---|---|---|---|
| B1 | **Perch on an open palm** (built 2026-12-24, needs a real hand: `SPATIAL.md`) | Hold out a flat, still palm facing up. Mote notices, does a little curious tilt, hops over and **lands**: a squash on contact, a settle, and its bob now rides your hand. A contact shadow and a little light spill on your palm. Lower your hand slowly and it rides along. Tilt your hand and it **slides off** with a wobble, catches itself in the air, and hovers back to its spot | Curious tilt (a signature ritual), inertia and settling (physical identity), understated affection (warmth 70) | Hand model palm direction (facing up), a "landing" performance, A3. Mote should sometimes choose not to land (independence 65) |
| B2 | **Ride your shoulder** | Already listed as a spatial habit ("hops onto a shoulder"). It sits on your shoulder, sways when you turn, holds on (squashes) when you move suddenly, and hops off when you stand up | Exploratory, springy profile | Shoulder anchor exists; needs a sit pose and a contact shadow (A3) |
| B3 | **Dents and splashes where you touch** | A poke dents Mote right where your finger goes in, and a few dots splash out and get pulled back. Today the whole body gets bumped | "Physical comedy, momentum" (BB-8) and elasticity (Flubber) | Local deformation at the contact point in the particle body (a new body force, no core change) |
| B4 | **Flow around your hand** | When your hand passes through Mote, the dots part and stream around your fingers instead of the hand passing through. While you pet, they ripple along with the strokes | The most "made of matter" effect available; makes the swarm feel physical | Hand points (or the mask near Mote) as a repelling field in the particle body |
| B5 | **High-five** | A fast flat palm towards Mote → it meets your hand, a burst of dots and a bright "tap" (with a sound, if sound is on), then a proud little bounce | Celebration ritual; resourcefulness with attitude (R2-D2) | Hand model: palm facing the camera, moving fast; cooldown so it stays special |
| B6 | **Climb your arm** (rare) | From your hand, Mote trickles up your forearm as a thin stream of dots, regathers on your shoulder, and shakes itself off | Organic play, elasticity; rare surprise (mischief 55) | Arm points from pose; a "stream" formation along a path; rare and humor-gated? (director) |
| B7 | **Wrist bracelet** (rarest) | For a moment Mote wraps around your wrist as a ring of dots, then lets go | Understated affection | Hand model wrist; a ring formation that follows the wrist. Very rare, director's call |
| B8 | **Push, not just poke** | A slow, steady hand pushes Mote along (it resists a little, squashes against your palm). Let go and it springs back | Inertia; makes contact continuous rather than a single event | Hand contact as a continuous force in the companion controller |

**Suggested first slice:** B1 (the director's request), with B3 and A3. Landing, denting and a shadow together make contact feel real.

## C. Notice you and the room (awareness)

These change what Mote pays attention to. They're the core of "it lives here", and the most character-sensitive, so they're proposals for discussion.

| # | Proposal | What you'd see | Perception needed | Privacy / character notes |
|---|---|---|---|---|
| C1 | **Look where you point: "What's that?"** | Point at something; Mote follows the line of your finger, flies over, investigates with its curious tilt, a few dots reaching out, then comes back. Its central question, acted out | Hand model index finger direction (or pose elbow → wrist as a fallback). S3 depth gives the target distance | Fits Mote's identity ("Mote discovers") exactly. It only looks; it doesn't identify what's there unless C6 is approved |
| C2 | **You leave, you come back** | You step out of frame: Mote waits, drifts towards where you left, peeks at the edge, then settles to wait (or dozes after a while). You come back: a small greeting (a stretch, a bounce, a soft "mrrp" if sound is on), then it returns to your shoulder | Pose: person lost / found (already tracked) | Greeting stays small (attention-seeking 20). Never follows you out of the picture |
| C3 | **Brief startle** | A sudden big movement right next to Mote (you swat, jump or clap close by) → a quick recoil and regroup, then it's fine | Pose and hand speed near Mote; optionally a loud sudden sound (local audio level, no recording) | Nervousness 15: tiny, quick, never fleeing or alarmed. Never during touch |
| C4 | **Turns towards you when you speak** | When you talk, Mote leans and drifts a little towards you, as if listening, and stops fidgeting | Local voice activity detection from the microphone (opt-in), level only, nothing stored or sent. No mouth or face tracking | Fits "attentive" state. Separate from the speech command path; talking isn't a command |
| C5 | **Room events** | Lights go off → Mote glows relatively brighter and gets sleepy. Morning light → wake-up stretch. You start playing guitar → musical awakening (already exists, now placed in the room) | Video brightness (A4); existing music detection | Uses existing rituals; nothing new to store |
| C6 | **Notices objects you hold up** | Hold up a mug; Mote does its curious tilt, inspects it, and may show a small sign or figure (a cup figure). With knowledge enabled, "what's this?" could lead to a real lookup | A local object detector (for example MediaPipe's object detector, Apache-2.0, bundled locally) | **Director decision needed:** labels are guesses, never facts; no people or faces as categories; nothing stored. Needs a model evaluation for speed on this laptop |

**Suggested first slice:** C1 and C2. They're most clearly Mote, and need no new perception beyond what the Stage already has, plus the hand model.

## D. Live in the room (with S3, room depth)

These depend on the room depth slice (S3 in `SPATIAL.md`) and extend it.

| # | Proposal | What you'd see |
|---|---|---|
| D1 | **Land on surfaces** | Mote settles on your desk, a shelf or the back of a chair, with a contact shadow (A3), and rests there |
| D2 | **Its own spot** | When you're busy and it's idle, Mote has a favourite resting place in the room (derived from depth, or pinned by you as a manual anchor). It goes back there between interactions, the way a pet has a bed |
| D3 | **Peek around you** | Half-hidden behind your shoulder, it peeks out, ducks back, then peeks from the other side. Uses the existing occlusion; best as a rare idle habit |
| D4 | **Explore and hide** | Already planned in S3: trips to the background, drifting behind a monitor, coming back when called |

## Smooth entrances and exits (applies to everything)

Mote should never pop onto the Stage. When the camera starts, it **assembles** from dust-like motes drifting in from the edge of the frame, or flies in from off-screen. When the camera stops, it scatters or drifts out. This follows the bible's rule that dots persist, and it hides the moment tracking starts.

## Suggested order

1. **Before anything:** the pet readout and recorder (already proposed). They also give the touch work in B real data.
2. **A1, A2, A7:** camera matching, light spill, sound in space. Look only; the biggest realism jump.
3. **B1 + B3 + A3:** land on your palm, dents where you touch, contact shadows. The director's request.
4. **C1, C2:** look where you point, and leave and come back. Mote's identity, acted out.
5. **Smooth entrances and exits.**
6. **S3**, then D1–D4 and A6.
7. Later, each a separate director decision: B4 (flow around the hand), B5–B8, C3–C6.

## How we'd judge "real"

Charm and realism are the director's call (`BEHAVIORS.md`), so each slice ends with an **OBS recording review**: the same short scene recorded before and after, judged by eye. A few checks help:

- **The squint test:** at a glance, does Mote look like it's in the room or on the screen?
- **The contact test:** when it sits on your palm or shoulder, does it look like it's touching, or floating in front?
- **The camera test:** switch A1 off and on; does Mote stop looking "stuck on"?
- **The restraint test:** over ten minutes of ordinary work, does presence ever become distracting? If it does, that's a regression, not a feature.

Automated tests cover what they can: deterministic behaviour on recorded hand and landmark tracks, cooldowns, arbitration, reduced-motion versions, and frame time.

## Director decisions (2026-12-11)

The owner approved all of the questions this proposal flagged:

1. **Look:** yes. The Stage look may change with the setting and the lighting (group A). The Habitat look stays as approved.
2. **Palm landing:** Mote may decline sometimes. "Declining is fun and acceptable behavior."
3. **Flourishes and movement (B5–B8 included):** all in. **New rule, variety:** presence must not repeat itself. Flourishes and habits use cooldowns, novelty and some randomness (seeded, so tests stay deterministic), so the same thing doesn't happen over and over. "As long as it's not doing the same things over and over again it will feel more alive."
4. **Microphone voice activity (C4):** yes, wanted. Same rules as the microphone today: opt-in, clear indicator, immediate stop, local, level only, nothing stored or sent. The owner also wants to **talk and get responses**. Note (character invariant, unchanged): **Mote replies nonverbally**, with sounds, signs, faces and single vocables. Spoken replies come from guests (Iris, Void) per `ENSEMBLE.md`. Changing that would be an explicit bible change, not part of this.
5. **Object noticing (C6):** yes, evaluate a local object detector ("would be really fun"). Labels are guesses, not facts; no people or faces as categories; nothing stored; bundled locally; measured on this laptop first.
6. **Its own spot (D2):** both, derived from the room by default, with a pin as an override (as `SPATIAL.md` already resolves anchors). (Recorded as the default reading of "all of the questions".)
7. **Order:** as suggested, starting with the pet readout and recorder.
