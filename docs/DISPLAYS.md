# Display library — what Mote's dots can become (proposed 2026-12-10)

**Status: proposed, pending director review.** It comes from the owner's ideas (2026-12-10): more faces, 3D objects, meme and GIF-style reactions done in dots, pop-culture bits like "6-7", the occasional cringe moment, and weather or richer information shown with the dots. The first slice (faces) is built; the rest is a plan.

## The idea

Mote picks from a **library of displays**, the way a person picks a facial expression or a gesture. Each display is authored, reviewed and versioned, like a preset. The library grows when an opportunity comes up: a new meme, a new kind of answer, a new season.

- **Mote picks; it doesn't invent at runtime.** A responder (scripted now, a model later) may only name a display that exists in the library. The character and policy layer decide whether it fits and when. No model writes geometry or animation (`AGENTS.md`: no unvalidated animation instructions).
- **New displays are added as data, during development.** They are strokes, points or 3D shapes in code, written with Claude or by hand. Each one is previewed in the Laboratory, approved by the director, and covered by a test.
- **Everything has a text alternative** and a reduced-motion version. Meaning never depends on colour alone.

## What exists today

| Kind | Examples | Where |
|---|---|---|
| Faces (on the body) | smile, **sad, angry, embarrassed, goofy, cringe** (new) | `characters/mote/embodiment/faces.ts` |
| Symbols (2D figures) | question, check, cross, arrow, light bulb, heart, star, warning, stop, sun, cloud, raindrop, snowflake, note, hourglass | `embodiment/symbols.ts` |
| Mote-only shapes | snowman, tree, pumpkin (seasonal habits) | `embodiment/symbols.ts` |
| Signs | short text in an original 5×7 dot font: REALLY?, OOPS, HI!, NEW! | `embodiment/font.ts` |
| Live displays | hourglass that drains with a focus timer; tuner needle | `embodiment/hourglass.ts`, body |
| Whole-body figures | Iris's eye, Void's black hole (guests) | `characters/iris`, `characters/void` |
| Choreography | backflip, bounces, juggle, sneeze, zoomies, headbang, snowman… | `expressions/performances.ts` |

## Display kinds (the library's shelves)

1. **Faces:** features form on the body. The other dots clear to a round rim and dim a little, so the face reads. Each face comes with its own body language.
2. **Figures (2D):** symbols and small drawings sampled from strokes.
3. **Signs:** short words in the dot font. They need digits and a few more characters (see slice 3).
4. **3D objects:** dots on the surface or edges of a 3D shape, slowly turning. The body already tracks depth for its own "turn", so dots can be sized and brightened by depth.
5. **Bits:** short choreographed sequences with timing (a setup, a beat, a punchline), built from faces, figures, signs and movement. Meme-style reactions live here.
6. **Data displays:** real information drawn with dots (a forecast strip, a progress bar, a tiny chart). The full text is always shown alongside.

## What a library entry records

| Field | Why |
|---|---|
| `id`, `kind` | What it is, and the shelf it sits on |
| `tags` / moods | So a responder can pick by meaning ("celebrate", "skeptical", "weather:rain") |
| `text` | The readable alternative ("Mote shrugs.") |
| `humor` | Off, or which humor setting allows it. Jokes and cringe are humor-gated |
| `cooldown`, `rarity` | So a bit doesn't get stale or spammy |
| `never during` | Warnings, errors, distress, focus, privacy stop (the defaults for anything comic) |
| `provenance` | `original`, or "original dots inspired by the format X", with a date |
| `freshness` | For meme bits: when it was current, and when to retire or review it |
| `status` | Proposed or approved (director) |
| `reducedMotion` | What it does with reduced motion |

## Memes, GIFs and pop culture, done in dots

Comment-section reactions are a natural fit for Mote: short, wordless and well-timed. The rules come from `CULTURE.md`:

- **Reinterpret the format, don't copy the media.** Mote performs the gesture or idea in its own dots (a slow clap, a mic drop, sunglasses dropping onto its face). It doesn't reproduce a copyrighted image, a character or a real person's likeness. Formats built on a specific photo of real people are skipped.
- **Freshness:** a meme bit records when it was current, and old ones retire, or stay only as rare callbacks the director approves. Topical context never changes Mote's identity.
- **Taste:** never punching down, never at someone in distress, never as a reaction to bad news. Off when humor is off, and in public mode unless approved.
- **Intake:** you bring a meme you like (or, later, an opt-in curated source suggests one). We sketch it as a dot bit, preview it, and you approve it. No scraping of comment sections or GIF sites; any later GIF provider needs its terms and costs checked first.

### Candidate bits (backlog, not built)

| Bit | In dots | Notes |
|---|---|---|
| **6-7** | The dots form a **6** and a **7**, one on each side, see-sawing up and down like hands weighing something; a little shrug at the end | 2025 slang/meme. Needs digits in the dot font. Humor-gated, rare, with a freshness date |
| Shrug | Body droops sideways, two little "arms" of dots lift, a ¯\\\_(ツ)\_/¯ sign | Good for "I don't know" moments that aren't errors |
| Slow clap | Two dot clusters meet in a slow rhythm, with a soft clap sound | Sarcastic, so rare. Never in reply to a real accomplishment |
| Mic drop | A tiny mic figure falls, a bounce, a "boom" sign | After a good answer, sparingly |
| Deal-with-it shades | Pixel sunglasses descend onto the face | Generic pixel-shades format |
| Dramatic gasp | Body inflates, an O-mouth face, a freeze, then it deflates | Pairs with a future "surprised" face |
| Sips tea | A tiny cup forms; Mote "sips" while side-eyeing | For gossip-ish or drama moments; rare |
| Loading brain | Spinner ring, then a light bulb, then a "!" | Reuses the existing ring and bulb |
| Record scratch | Everything freezes mid-motion, with a "…" sign | For "wait, what?" |

### Cringe, now and then

v0.2 lists physical comedy and mischief, and the owner asked for occasional cringe. Proposed: **Mote is cringe at itself, never at you.** Now and then (rare, humor-gated, idle only) it tries something "cool" (finger guns, a dab-like flourish, an overconfident sign like "SWAG"), notices, makes the **cringe** face, and slowly shrinks back to normal. Saying "that's so cringe" already gets a sympathetic wince.

## More faces (backlog)

surprised/shocked (O-mouth), sleepy, love-eyes (heart eyes), wink, skeptical (one raised brow), proud (chin up, eyes closed), confused (squiggle mouth, tilted), mind-blown (bursts and regroups), nervous (sweat drop), determined (Wile E. Coyote energy before a mishap).

## 3D objects (plan)

- **Start:** sphere, cube (edges), torus, pyramid, helix. Dots are sampled on the surface or along edges, then rotated and projected, with size and brightness by depth.
- **Then objects:** guitar, coffee mug, planet with a ring, rubber duck, lightning bolt, headphones. Each object is an original low-poly point set, authored as data.
- **Cost:** a 3D object is just target points per frame, the same as a sign, so the physics doesn't change. It may need a dot budget for detailed objects.

## Data displays (plan)

- **Forecast strip:** today and the next 2 to 3 days as mini icons (the existing sun, cloud and raindrop) with high and low temperatures in dot digits. Only from the live opt-in weather source; mock data stays labelled.
- **Hourly line:** temperature or rain chance over the next 12 hours as a line of dots.
- **Later:** progress bars, counters, a tiny bar chart from a knowledge result, maybe a moon phase. The full text answer always appears beside it.

## Slices (smallest first)

1. **Faces** ✅ (2026-12-10): sad, angry, embarrassed, goofy, cringe; the smile reads better; typed emoji are mirrored; Laboratory → Faces.
2. **Library registry and gallery:** one list of every display with the metadata above, and a Laboratory gallery to preview each one, which is where new entries get approved. *Built 2026-12-16: `src/characters/mote/displays.ts` and Laboratory → Display library. See below.*
3. **Digits in the dot font, plus the first bits:** 6-7, shrug, mic drop. Humor-gated, with cooldowns.
4. **3D primitives:** one turning cube or planet as a proof, then objects. *Started 2026-12-16 with a brain prototype (`objects3d.ts`, `setObject3D`); see IMPLEMENTATION.md.*
5. **Forecast strip** from the live weather source.
6. **Meme intake:** a short checklist for adding a bit (source, format, provenance, freshness, taste) and the review flow.
7. **More faces** from the backlog, and occasional self-cringe.

## Open questions for the director

1. Faces now clear the middle of the body into a round rim while showing (this applies to the smile too). Is that the look, or should the face sit in the cloud more subtly?
2. Which bits first after 6-7? Which memes do you actually use?
3. How often may cringe or meme bits happen on their own (proposed: rare, humor on, idle only), and are they allowed in public or recording mode?
4. 3D: which object first?

## The library and gallery (built 2026-12-16)

- **Registry:** `src/characters/mote/displays.ts` (`moteDisplays()`) lists every face, sign, 3D object and ritual with its label, readable text, status (proposed or approved, with the date), provenance, reduced-motion behaviour and tags. Local brand logos are added by the World with status `local` (trademarks: local files only, never committed).
- **Gallery:** Laboratory → Display library. Filter by kind, click to preview (mock: nothing is searched or saved), hover for details. Signs and faces show for 3.5 s, 3D objects for 10 s, logos for 7 s. Filing previews only when Mote is awake and idle. **■ Stop preview** ends it. Privacy stop ends any preview.
- **Approving:** the director's decision is recorded as a dated change to the entry's `status` in the registry, reviewed like any other change. There is no approve button.

## Adding a 3D object

1. Make (or get the rights to) a **low-poly** model and save it as Wavefront `.obj` under `models/`, with a comment line saying where it came from.
2. Convert: `node scripts/obj-to-points.mjs models/<name>.obj --id <name>`. Sharp edges (faces meeting at more than `--angle` degrees, default 40, and open borders) become dotted lines, drawn like the brain's folds with beads and pulses. About a fifth of the dots go on the surfaces to hold the outline. Output: `src/characters/mote/embodiment/objects/<name>.json`, centred, ±1 unit, y up.
3. Add its entry to `OBJECT_INFO` in the registry (label, text, provenance, tags), status `proposed`, then preview it in the gallery.
4. Smooth curved sides have no sharp edges, so the converter keeps them as **outline edges**: as the object turns, the ones on its silhouette are drawn as lines (a mug's walls). For a line that should always show, model a deliberate crease.

First converted object: **coffee mug** (`models/mug.obj`, original; director approved 2026-12-16).

## Props: show what the answer says (2026-12-16)

After an answer, Mote may briefly become an object that shows what it said: an umbrella when rain is coming, a mug for a coffee break. Sign first ("70%"), then the prop turns for 3.5 s (`PROP_MS`), then Mote is itself again. Rules live in `src/characters/mote/props.ts` (`PROP_RULES`):

- **Only approved objects.** A proposed one is never used, whatever the answer says. The gallery still previews it for the director.
- **Only when the answer supports it:**
  - an umbrella needs rain in the answer, and no "no", "not", "dry", "unlikely", chance under 50%, or pretend Lab weather;
  - no prop for a "no" or "not sure".
- **Put away** at once by a new question, privacy stop or sleep. It never replaces an object you asked for (the brain) or a gallery preview.

| Object | Status | Shown when |
|---|---|---|
| Mug | approved (2026-12-16) | coffee, espresso, latte, a coffee or tea break, asked about or answered |
| Umbrella | approved (2026-12-16) | rain, showers, drizzle or storms are coming |

The umbrella is an original low-poly model (`models/umbrella.obj`): an eight-panel canopy with a scalloped rim, a thin shaft and a J handle. The converter only reads surfaces, so the shaft is a thin three-sided tube and draws as a dense zigzag.
