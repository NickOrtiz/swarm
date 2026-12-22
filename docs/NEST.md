# The nest (approved 2026-12-21)

**Status: the director approved this design and its three recommendations (2026-12-21).** Built the same day on `u4-nest-build`; how it feels still needs review. It covers `COMPANIONSHIP.md` item 22 ("a resting spot Mote goes back to for sleep and quiet mode") and the second half of U4 in `ASSISTANT.md`.

> Before it sleeps, Mote goes home and makes a nest out of itself.

![Sketch: laying the rim, asleep, and quiet mode](assets/nest-sketch.svg)

*A sketch for shape and idea, not a capture of the app.*

## Why

Today Mote falls asleep wherever it happens to be: halfway along a stroll, or on a window edge. Quiet mode looks the same as ordinary idling. The nest gives both a place and a look you can read at a glance: **in the nest means leave it be; it won't start anything.**

## How it looks

- **A shallow woven bowl**, a little wider than Mote, drawn with about 55 of its 300 dots. They're mostly Halo Blue, and quieter than its body when it's awake.
- **Made of its own dots,** like the hourglass and the catch ball. Nothing is left behind on your screen when it gets up.
- **Always in the same place:** home, at the top right under the menu bar. In the Habitat, the centre, where it already rests.

## How it behaves

| Moment | What Mote does |
|---|---|
| **Going to bed** (3 minutes with nothing happening, as now, or "go to sleep") | Drifts home if it's away, already dim. Circles once, lays the rim, sinks in, one slow breath out. About 3 seconds once home |
| **Asleep** | Today's sleeping pose, low in the bowl. Petting still earns a sigh without waking it |
| **Waking** | Today's stretch, rising out of the bowl. The rim's dots are swept back up in the shake |
| **Quiet mode on** | Goes home and sits up in the nest, awake and bright enough to read as awake. After 3 minutes it sleeps there |
| **You ask or poke it while quiet** | Rises out, does what you asked, then settles back |
| **Quiet mode off** | Gets up; ordinary life resumes |

**Unchanged:**
- Sleep starts at once inside. The microphone and camera stop at that moment, not when Mote reaches the nest.
- Privacy stop never makes a nest. It stays an immediate stop.
- Focus keeps its hourglass, even in quiet mode.
- No sound, sign or new way to get your attention.
- Reminders and Claude Code news follow their own rules (`BEHAVIORS.md`).

**Reduced motion:** the nest and Mote's place in it fade in, with no circling or drifting.

**In words:** the text description says "Mote settles into its nest and sleeps" or "Mote is resting quietly in its nest".

## Decisions (director, 2026-12-21: all as recommended)

1. **Its own dots, or a separate object?** *Recommended: its own dots.* Items 21–22 imagined an object that stays in the world. On the desktop, that would leave an empty bowl floating over your windows whenever Mote strolls. The cost is that there's no empty nest to see or click.
2. **Should quiet mode use the nest while awake?** *Recommended: yes.* It's the only visible sign that quiet is on without opening the menu.
3. **Should Mote go home to sleep every time?** *Recommended: yes.* The alternative is napping wherever it is, window edges included, which is charming but makes the nest rare.

## Left for later

- **Choosing the spot:** dragging the nest somewhere else needs the familiarity store (M9.5), which will hold its location (item 26).
- **The object registry (item 23):** its point is objects you can click, and this nest isn't one. It came with the ball lying out (`src/app/objects.ts`, 2026-12-22).
- **The Stage:** no nest on camera.

## Building it

- **Body:** a nest layout beside `hourglass.ts`, with part of the swarm assigned to it. The runtime's states don't change.
- **Companion:** sleep currently holds Mote where it is, in both `Roam` and `PerchControl`. It would head home instead, at a drift.
- **Laboratory:** the existing Sleep and Wake buttons and the Quiet mode box show all of it.

**Done when:**
- Dozing off on a stroll or a window edge always ends in the nest at home.
- Microphone and camera stop as soon as sleep starts, checked while Mote is away from home.
- Privacy stop, focus and reduced motion behave as above.
- Sleeping still draws at 15 frames a second once settled, with no noticeable rise in CPU (measured: `IMPLEMENTATION.md`).
- The director approves the feel. Until then it's listed as proposed in `BEHAVIORS.md`.
