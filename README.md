<p align="center">
  <img src="docs/assets/readme-banner.jpg" alt="mote — Swarm / Character 001. A small form of intelligence. Beside the wordmark, Mote: an open sphere of glowing dots joined by faint lines, mostly blue-white with a few mint and orchid." width="100%">
</p>

**Swarm** is a platform for embodied intelligence: characters that live on your screen, react to you and the world around them, and help you think, learn and make things.

**Mote** is its first character: a small, curious, nonverbal creature made of particles. It doesn't talk. It breathes, fidgets and wanders. It perks up when you come near, purrs when you pet it, dances to your guitar, and answers questions with signs, symbols and a glowing dot that points at the right note. Its central question is *"What's that?"*

Mote runs entirely in the browser and works offline, with no AI model. Intelligence is an add-on, not a requirement: the character should feel alive even when nothing is connected.

<p align="center">
  <img src="docs/assets/readme-expressions.jpg" alt="Three stills of Mote: idle, a loose glowing cluster; a happy face formed from its dots; and an hourglass shape it takes during a focus session." width="100%">
</p>

## What Mote can do

- **Be a creature.** It has idle habits: hops, peeks, yawns and stretches, zoomies, a stray particle that wanders off. It reacts physically: squash, stretch, inertia and settling. Faces and emotions come from the density and shape of the swarm, and its particles never pop in or out.
- **Be touched.** Click to poke, stroke slowly to pet, wiggle to tickle, drag to pick it up and flick to throw. On the Stage you can do the same with your hands, including closing your fist around it and letting it escape.
- **Listen to music.** In music mode (microphone, opt-in) it moves to bands and beats. A guitar tuner mode shows the note you play.
- **Answer from your notes.** It searches a Markdown vault first (a fixture vault, or your own, read-only), cites what it found and says when the evidence is missing or stale. If you allow it, it does bounded research and drafts a sourced note for your Inbox.
- **Help you make things.** It suggests cross-domain ideas and turns one into a brief, an outline or a shot list.
- **Notice the world.** Opt-in weather and "what's new" from the GitHub releases your notes watch, with dates, so fresh is never confused with true.
- **Keep you company.** A focus timer (it becomes a quiet hourglass) and a game of catch.
- **Make little sounds.** A nonverbal voice: small synthesized sounds, a purr and the occasional "mrrp", with cooldowns so it never nags.
- **Bring guests.** When words are the right tool, the swarm hands its dots to another character (below).

## The ensemble

Mote isn't alone. Swarm is one shared intelligence with several bodies: the same dots circle up and settle into another character, which takes the front for a moment and then hands the swarm back. Each has its own personality, voice and way of moving.

<p align="center">
  <img src="docs/assets/readme-ensemble.jpg" alt="Three characters side by side. Mote: an open sphere of blue-white dots joined by faint lines. Iris: a red eye of dots inside a ring of white dots. Void: a black disc with a bright rim, warm streams of light curving off each side." width="100%">
</p>

- **Mote discovers.** Nonverbal and physical, curious about everything. Its question is *"What's that?"*
- **Iris examines.** A single red eye: precise, sceptical, deadpan. It speaks, giving status checks and reporting what a search found or didn't find. Its question is *"Is that true?"*
- **Void interprets.** A black hole with light bending around it: reflective, warm, fond of connecting unrelated ideas. Its question is *"What does it mean?"* Without an AI model, all it can honestly do is introduce itself.

Iris and Void speak with an on-device voice when you turn voice on, and in text otherwise. Both are proposals still under the director's review; their bibles are in [docs/characters/](docs/characters/).

## The Stage: Mote in your room

`stage.html` puts Mote into your live camera picture. It hovers by your shoulder, passes behind you (a person cut-out keeps it occluded), follows you, and responds to your hands. The composited window is meant for OBS, so Mote can join a stream or a video call.

Camera use is opt-in and stays on your machine. An on-screen indicator shows while it's on; Esc stops it instantly. Pose, segmentation and hand models (MediaPipe Tasks Vision) are bundled locally, with no CDN. Frames, masks and depth are never stored or sent anywhere. There is no face recognition and no emotion inference.

## Quick start

Requires Node.js and pnpm. The desktop app also needs Rust and system libraries; for Arch Linux (Hyprland) see [docs/DESKTOP.md](docs/DESKTOP.md#on-arch-linux-hyprland).

```sh
pnpm install
pnpm dev            # http://127.0.0.1:5173: Mote wakes after a moment
pnpm check          # typecheck + tests
```

- **L** opens the Laboratory: live tuning, triggers, faces, scenarios and replay.
- Type into the prompt: *"Why is my canvas blurry on retina screens?"*, *"Give me an experiment involving guitar, AI and video"*, or *"what's new?"*.
- A reproducible demo: `http://127.0.0.1:5173/?scenario=first-contact`.

For the camera Stage, fetch the local vision models once (SHA-256 pinned), then open the Stage:

```sh
pnpm vision:setup
open http://127.0.0.1:5173/stage.html
```

Every network feature (weather, research, release checks) is off until you turn it on.

## How it's built

TypeScript, Vite and Canvas 2D (with an experimental WebGL2 renderer), tested with Vitest using seeded randomness and recorded numbers, never video.

The core is split into clear layers so that more characters can share it:

| Layer | What it does |
|---|---|
| `core` | Events, runtime state machine, validation. Knows nothing about particles or Mote |
| `characters/` | Each character's identity, performances, body and voice (`mote/` is the reference) |
| `communication` | Signs, symbols, text alternatives, sound |
| `perception`, `spatial` | Audio features; camera pose, hands, touch and the companion controller |
| `knowledge`, `cognition`, `creative`, `culture` | Retrieval, research, ideas and freshness |
| `hosts/browser`, `habitat`, `laboratory`, `stage` | The browser host and its three views |

Expressions are semantic intents ("delight", "touch: pet"); each character translates them into its own performance. No model ever drives animation directly.

## Principles

- **Character first.** Consistent, endearing behaviour matters more than feature count. Mote's personality and rituals live in a character bible, and the owner directs changes to them.
- **Local and private by default.** Microphone, camera and filesystem access are opt-in with visible indicators and an immediate privacy stop (Esc). No ambient audio or video is kept or streamed.
- **Knowledge first.** Search what you already know, judge whether it's enough and still fresh, research gaps only when permitted, and never invent a citation.
- **Accessible.** Reduced motion, keyboard control throughout, and a readable text alternative for everything Mote does.

## Documentation

| Document | Purpose |
|---|---|
| [docs/VISION.md](docs/VISION.md) | Platform and product scope, representative experiences |
| [docs/characters/](docs/characters/) | Character bibles: [Mote](docs/characters/MOTE.md), [Iris](docs/characters/IRIS.md), [Void](docs/characters/VOID.md), and the [ensemble](docs/characters/ENSEMBLE.md) |
| [docs/BEHAVIORS.md](docs/BEHAVIORS.md) | Behavioural grammar, state arbitration, audio and the Laboratory |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Shared core, character and embodiment boundaries, capability contracts |
| [docs/SPATIAL.md](docs/SPATIAL.md) | The camera Stage: pose, occlusion, touch and hands |
| [docs/PRESENCE.md](docs/PRESENCE.md) | Proposals for making Mote feel like it's really in the room |
| [docs/KNOWLEDGE.md](docs/KNOWLEDGE.md) | Second-brain retrieval, research, retention and curation |
| [docs/CULTURE.md](docs/CULTURE.md) | News, humour, media provenance and freshness |
| [docs/DISPLAYS.md](docs/DISPLAYS.md) | Faces and other displays |
| [docs/BRAND.md](docs/BRAND.md) | Visual identity: palette, type, marks |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Milestones, demos and acceptance gates |
| [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md) | What's built, decisions, measurements, known limitations and next steps |
| [AGENTS.md](AGENTS.md) | Rules for coding agents working in this repository |

## Status

A personal, experimental project. Milestones M0–M8 are implemented, all local and without an AI model: the creature, the Laboratory, music, communication, knowledge-first answers, the learning loop, creative help and cultural awareness. The camera Stage (spatial embodiment) is in progress. Next up: landing on an open palm, contact shadows, and voice activity, so Mote notices when you talk.

**Still open:** Mote's final name and silhouette, a wake phrase, model and research providers, and a desktop shell. Names are working names, not trademark-cleared.
