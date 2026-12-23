# Behavior and expression specification

## Behavioral model

Use a deterministic state machine or equivalent explicit controller, with a separate expression/motion layer. These physical mappings describe Mote, not all Swarm characters. The shared runtime emits semantic intents; the active embodiment chooses an appropriate performance. Keep persistent identity, transient mood, task state and environmental inputs distinct. Mood can modulate energy or elasticity without replacing the underlying task state.

| State | Visual intent | Trigger / exit |
|---|---|---|
| Dormant / sleep | Compact, almost motionless | Inactivity or explicit sleep; wake on intentional interaction |
| Idle | Quiet breathing, cohesive body | No active task or sustained sound |
| Curious | Tilt, cautious outward particles | Pointer interaction or permitted novelty; cooldown to idle |
| Attentive | Quickly gathers toward focus | Explicit activation; then listening or processing |
| Listening | Responsive cadence, open posture | Authorized speech session; stop or end-of-utterance |
| Thinking | Controlled internal circulation | Request pending; exit on result/error |
| Searching | Distributed exploration | Actual retrieval operation begins |
| Retrieving | Highlight relevant document particles | Actual results received; then present |
| Researching | Outward exploratory movement, distinct sign | Knowledge gap and permitted external lookup |
| Presenting | Short sign/formation plus readable result | Result available; dismiss/timeout as appropriate |
| Uncertain | Hesitation, question mark | Low confidence, incomplete or conflicting evidence |
| Warning | Clear sign, restrained emphasis | Authorized important event; acknowledge/dismiss |
| Celebrating | Short bounce/flourish | Successful task or user approval; then settle |
| Music | Organic audio-driven motion. The mood changes the body, not just the motion: heavy goes ragged (spikes that re-form on each hit), chill lets its outer dots drift into a slow tilted ring, upbeat grins | Sustained music or explicit selection; fade on silence |

## Arbitration

Priority: privacy stop/sleep > intentional interaction (and approved critical alerts) > active task > proactive relevant suggestion (including topical discoveries) > music > autonomous play (drive-scored habits and objects, `COMPANIONSHIP.md`, approved 2026-12-16) > ambient activity. Do not allow ordinary sounds to trigger AI requests. Use hysteresis, minimum state durations and cooldowns; avoid flickering between music and speech. Restore music after a conversation if it is still active. Stop microphone capture immediately when disabled; no hidden capture on sleep.

## Expression vocabulary

Signs: `WAIT`, `FOUND IT`, `NOT YET`, `NEED MORE`, `CHECKING`, `TRY THIS`, `AGAIN?`, `OOPS`, `SAVED`, `OFFLINE`.

Faces (proposed 2026-12-10, `DISPLAYS.md`): smile, sad, angry (a comic huff), embarrassed, goofy, cringe (a wince). Features form on the body; the other dots clear to a round rim and dim a little so the face reads; each face has its own body language (slump, puff up with steam, shrink and turn away, wobble, recoil). A typed emoji is mirrored. Faces are expressions, not claims of feeling, and someone saying they feel sad still gets the caring reply, not a mirrored face.

Shapes: question mark, exclamation mark, check, cross, warning triangle, stop sign, arrow, ellipsis, light bulb, temporary smile, hourglass, simple ASCII-like art. Render via target point sampling from text/vector masks, or another tested technique; particles move into positions with physically consistent easing. Preserve a normal readable text equivalent. Longer answers appear in a quiet secondary panel rather than forcing paragraphs into dot formations.

Voice (opt-in, 2026-12-09): original synthesized chirps, whistles and blips, sung by particle grains; the body moves with each sound. Occasional single-word vocables (wow, ooh, ahh, yum, huh?, uh-oh, hmm) replace a sound here and there, at most one every 25 s. Affectionate sounds (a purr, a little "mrrp" trill) come now and then when Mote is booped, greeted, called over or drifting off to sleep, at most one every 40 s; they are warmth, not comedy, so not humor-gated. Gross-out sounds follow the humor setting (none when off; rare by default). Restraint: most moments stay silent (idle, music, listening, privacy never sound), per-sound cooldowns, a minimum gap and a per-minute budget; warnings always sound. Default silent until the owner turns the voice on; silent while the microphone is open so Mote never hears itself; privacy stop cuts sound instantly. Every sound has a readable caption. Avoid constant UI confirmation sounds.

## Audio awareness

Start with user-selected microphone/audio input and explicit modes: ambient, music, speech/push-to-talk. Use Web Audio analysis for amplitude, frequency bands and transients. Approximate tempo only when enough evidence exists. Map bass to expansion, mids to deformation, highs to fine shimmer, onsets to impulses and sustained tones to flow. Smooth inputs to avoid jitter.

Add automatic music/speech discrimination after manual modes work; amplitude alone is not a classifier. Evaluate voice activity detection and a local music classifier, confidence thresholds and mixed-audio cases. A person singing, playing guitar, or speaking nearby must not automatically become a command. Speech capture requires intentional activation: push-to-talk, or addressing the character by name. No continuous cloud transcription. Default to no raw audio storage.

**Answering to its name (director decision, 2026-12-11):** with "ears" on, Mote listens continuously while awake and answers when a phrase *starts* with its name ("Mote, let's tune my guitar", "Mote, look up …"). The name alone makes it perk up and wait ~8 s for the rest. Recognition is on-device only (never a cloud fallback). Phrases without the name are dropped unread: not logged, not kept, never sent anywhere. Only the request after the name enters the conversation, marked as spoken. Ears are off until the owner turns them on, show a visible indicator whenever listening (click it to stop), and stop at once on privacy stop and sleep ("Mote, stop listening" works too). Spoken by name, "tune my guitar" may open the tuner's microphone; typed, it still only points to the Tuner button.

### Signature audio scenario

Idle → guitar starts → sustained music detected/selected → organic music response → intentional activation → attentive/listening → short response or scripted acknowledgment → resume music if still present → fade to idle after silence.

Browser capture only works for available, permissioned sources. Direct guitar/audio-interface input is an option. System-wide audio, tab sharing and background capture vary by host; do not promise access to arbitrary laptop audio.

## Behavior laboratory

Developer-facing controls: state, expression, intensity, density, cohesion, inertia, elasticity, energy, timing, seeded randomness, synthetic audio bands/onsets, simulated events and a timeline/replay. Save named presets and scenario fixtures. Show real/mock mode clearly. Include reduced-motion and pause controls.

Initial regression scenarios: topical fixture never overrides listening, stale item not presented as fresh, rejected gag observes cooldown, serious warning has no comic overlay; boot/stretch; cursor curiosity; repeated idle without attention spam; music to intentional speech and back; missing knowledge to honest uncertainty; retrieval success; research failure; privacy stop; offline operation; reduced motion. Tests should assert transitions, cooldowns, cancellation and determinism; human review evaluates charm and timing.

## Topical references as behavior

Every gag and habit follows **setup → anticipation → action → reaction → settle**; timing and restraint matter more than the number of gags (director approval, 2026-12-16).

Treat humor and media as optional short performances layered on the current task, not as a replacement for the state machine. Examples: `reference.recognized`, `discovery.available`, `gag.eligible`, `media.present.requested`. Actual source and media availability come from the relevant adapters; mock events are explicitly labeled. A short gag can play then resume the previous expression. Suppress during listening, important results, urgent alerts, focus/sleep and privacy stop. The user can dismiss, mute topical suggestions, disable external media and opt out of proactive discoveries independently. See CULTURE.md.

## Proposed (2026-12-10, pending director review)

New states and expressions built for the owner's play and utility requests. Behaviour is tested; feel and naming need review before they're treated as approved.

| State | Visual intent | Trigger / exit |
|---|---|---|
| Touched | Pet: melts and purrs. Tickle: squirms and giggles. Held: dangles. In your fist (Stage): hides inside with a few strays wriggling out, then bursts out and shakes itself off when you open your hand (director request, 2026-12-11). Squish: flattens, then boings. Thrown: tumbles, splats, grins | Intentional pointer gestures on the body, or typed equivalents; on the Stage, also your hands (pet, and a poke as a tap; see `SPATIAL.md`, Touch); ends with the gesture (60 s safety timeout) |
| Focus | An hourglass of its own dots; the sand drains with the session; silent and still | The owner starts a session; ends when time is up (DONE!) or the owner stops it. Sleep and privacy stop end it |
| Tuning | The note in big dots with a needle dot leaning flat (left) or sharp (right) along a tick scale (0, ±10, ±25, ±50 cents; the centre tick is taller and frames the needle); the needle is green in tune, fading through yellow to red as it drifts off; straightens and brightens when in tune; silent | The owner presses Tuner (microphone opt-in); ends on Stop tuner, Esc, sleep |
| Game (catch) | On its toes, leaning toward the ball; runs and jumps to catch; droops on a miss; bounces on a catch | The owner starts catch; ends on request, after 45 s idle, or on sleep/privacy stop |
| Guest | Another character fronts the swarm: Iris (a red eye) or Void (a black hole). Mote is silent; the guest speaks (text always, voice opt-in) | A status report or search report (Iris), or the owner asking for a guest by name; ends when it finishes speaking, on a new request, sleep or privacy stop (90 s safety timeout). Never during warnings, focus, games, listening or privacy stop |

Arbitration: touch is accepted from resting states only (idle, curious, celebrating, playing, music, focus). It is never accepted during tasks, listening, warnings or privacy stop. A running game or focus session is the resting state that interruptions return to. Gags and habits stay suppressed in both.

### Proposed gags (2026-12-16, `COMPANIONSHIP.md` item 17; built 2026-12-21)

Approved to build as proposed habits; feel and timing still need director review. Built as rare habits (about 1 in 1500 per idle second each, at most 2 an hour), so they come up on their own; the Laboratory's rare-behaviour buttons play them on demand. Each runs setup → anticipation → action → reaction → settle.

| Gag | Description | As built |
|---|---|---|
| Failed jump | Tries to reach a ledge, misses, regroups | Eyes something up high, crouches, leaps and hangs straining at the top, drops with a splat, regroups with a brief embarrassed face, one last look up. No real ledge yet (window edges come with M9.2). Energy +0.6 |
| Hide and peek | Slips out of view, then peeks back | Glances both ways, ducks: sinks and goes nearly dark. Peeks back up and looks left and right, ducks again, pops up with a goofy grin. Boredom +0.3, social +0.2 |
| Daydreaming | While resting, dots drift into a recognizable shape and dissolve | Slows and drifts off; a cloud, heart, star, note, sun or light bulb forms (chosen per performance), hangs, dissolves; a small jolt back. Energy −0.6, boredom +0.3 |
| Shadow boxing | Splits into two small opponents, then rejoins | Divides into two small boxers (odd and even dots) that trade six jabs, lunge at once, bonk back together, shake it off. Lunges are smaller with reduced motion. Energy +0.5, boredom +0.4 |

### Coming out for a reminder (2026-12-21, pending director review)

A dismissed Mote stays away, with one exception: a reminder the owner set. When it's due, Mote comes out, shows REMINDER with a readable line, and offers Snooze. It never comes out during privacy stop or behind the lock screen. Quiet mode keeps it silent but doesn't hold it back, since the owner asked for it.

### Familiarity (2026-12-22, pending director review)

Rules approved in `COMPANIONSHIP.md` §E. What's new here is how it shows:

- **Back after a while:** called out 8 hours or more after you were last together, Mote holds up HI! ("Good to see you!") once it has woken. It never mentions the gap. Not in quiet mode, not when it came for a reminder, and not when it comes over from your other computer. With what it remembers shared, time together on either computer counts.
- **A favourite:** playing catch; being tickled, squished and thrown; or being petted. It takes 4 different days, and 2 more than anything else. The habits that go with it come up a little more often: its ball; zoomies and shadow boxing; the daydream and the constellation. Being away never loses it.
- **After a restart** it doesn't start over with the habits it has just done.

### News from Claude Code (2026-12-21, pending director review)

DONE! (or "3 DONE") with a check, STUCK with a warning, YOUR TURN with an exclamation mark, each with a readable line. Shown only when Mote is out and free; otherwise it waits. If it has dozed off, it wakes for it.

### The nest (design approved 2026-12-21, feel pending director review)

Before it sleeps, Mote drifts home from wherever it is, circles once while laying a shallow bowl from some of its own dots, sinks in and breathes out. Waking, it stretches up and shakes the bowl back into itself. In quiet mode it sits up in the nest, awake; it gets up for you and settles back. Never for privacy stop, focus or the Stage. Reduced motion: no circling; dots fade from place to place. Design: `NEST.md`.

### The ball lying out (2026-12-22, pending director review)

A ball, one of its own dots drawn bigger, lies beside Mote at home. Take it and you're playing catch, with the ball in your hand. By itself (proposed habit `ball`), Mote now and then bats it away, runs after it, pounces so it squirts back, and trots home. Away from home, or where there's no room to run, it bounces the ball on its head instead.

- **Tucked away** while Mote strolls or perches, sleeps, is quiet, focuses, tunes, warns, hosts a guest, or is stopped; and whenever a sign, face or figure needs the dots. Never on the Stage.
- **Without a pointer:** C or "play catch"; "play with your ball". "Put the ball away" and "get your ball out" are remembered.
- **Reduced motion:** the ball only rocks where it lies.
- **Director, 2026-12-22:** it works; playing alone lasts a little longer than expected (5.6 s). Not a problem; maybe shorten it later.

### Wandering (approved 2026-12-17, `COMPANIONSHIP.md`)

| Behaviour | Description | Status |
|---|---|---|
| Stroll | Ambles along the top of the screen, lingers, maybe ambles on, goes home. Calm: a couple of minutes at home first, roughly one every few minutes | Approved habit; feel and frequency to review once seen |
| Swimming stroke | While it strolls, the swarm stays loose (bees), and groups of dots break off at random as limbs: up to four at once, each in its own direction. Most reach forward, high or low; now and then one reaches down and back like a leg (crablike). Each limb is a tentacle: a bright leader dot darts out with a cartoon overshoot, and a school of 12–24 dots fills a curling, rippling limb behind it, thick at the base and tapering to the tip. Then it grips, the body surges on, and the limb melts back in. Meanwhile the body itself keeps moving: the swarm sways and eddies churn through it, and now and then a dot from the back is left behind, then hurries to catch up. Settles into a ball a moment after it stops; zips without strokes when hurrying home; never with reduced motion | Director request 2026-12-17 ("natural but cartoony"). Rigid legs were tried and rejected; then curvier limbs with more girth; then random groups instead of the same two limbs; then a livelier body with stragglers (it looked stiff, "spider"-like). Feel to review |
| Travelling styles | The swarm uses its dots in different ways to get about, one style per stroll (a long stroll may switch): **crawl** (the tentacles above), **roll** (the whole ball of bees turns, full to the middle, with bright bands riding round so you can see the top go over and under), **hop** (cartoon hops, squashing on landing and stretching in the air), **eel** (a long ribbon with a wave running down it), **inchworm** (stretches forward, then bunches up with a hump). The sway, eddies and stragglers go with all of them | Director request 2026-12-17 ("more like a swarm that can use its dots in many ways"); feel and the mix to review |
| Cursor story | A cursor resting near the top: turns curious, walks over cautiously, stops short and looks; if it moves away, follows briefly, gives up, goes back. Long cooldown | Approved; feel to review |
| Nearness (social drive) | The longer you've been away, the more its strolls lean toward where your cursor is, stopping a polite gap (160 px) short on the side it comes from. Right after you interact there's no lean: it keeps to itself. Changes only where a stroll goes: never how often, how fast, or any sound or sign; it never calls for you. At most 2.5 × attention-seeking / 100 of the way (Mote: half) | Built 2026-12-21 (M9.3 item 9); feel to review |
| Perching (window edges) | Off by default (menu: Perch on window edges; key E). When on, now and then (about once every 2½ minutes while it wanders, at least 90 s apart) it hops in an arc from the top onto the top edge of a window below, sits 20–60 s, then hops back. It rides a window you drag. If the window closes, or another covers its spot, it drops: onto the next edge it falls past, or to the bottom of the screen, then it floats back up to the top. Calling it, asking it something, or a habit that needs it home brings it straight back. Never on fullscreen or a locked screen; quiet mode, reduced motion and Wander off keep it home. It never knows the edge is a window (positions only: no titles, no apps) | Built 2026-12-21 (M9.2); director chose to build it before the 7-day test; feel to review |

### Quiet mode (proposed 2026-12-21, director to review)

Company without initiative. The owner turns it on (Q, the Quiet button, the menu bar menu, or the Laboratory); it stays on until turned off, through sleep and privacy stop.

- **Held back:** autonomous habits, gags, cursor curiosity, wandering (Mote goes home), and every sound. Going quiet ends a habit, gag or curiosity already running.
- **Still works:** anything the owner does — pokes, touch, asking, answers (as text), focus, games, the tuner. Captions and the readable text are unaffected.
- **Its nest:** with nothing to do, it sits up in its nest (below). Claude Code news waits until quiet ends.

Arbitration: wandering is autonomous play (below music, above ambient). It happens only while idle or curious, and goes home at once for intentional interaction, active tasks, focus and tuning.
