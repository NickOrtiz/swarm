# Swarm — embodied intelligence platform

**Revision:** 2.0 — consolidated product and implementation handoff, December 8, 2026. This supersedes the original starter pack and the separate platform addendum.
**Status:** Greenfield personal project; experimental samples only. No established repository or implemented integrations assumed.
**Working names:** Swarm (platform), Mote (first character; provisional), Habitat (everyday experience), Laboratory (character development environment).
**Initial target:** Browser on a personal laptop. Future desktop, mobile and presentation hosts are capability-dependent.

## North star

Build a reusable system for expressive, embodied intelligence. Mote is its first reference character: a slightly adorable, nonverbal particle creature that reacts to music, communicates through signs and motion, learns from a second brain, and helps its owner create. Future characters may speak or inhabit animated 2D/3D bodies. The shared platform must not assume particles, silence or any one embodiment.

Build for one character; design explicit boundaries for multiple characters. The character should feel alive even when AI is unavailable. When intelligence is connected, search existing knowledge first, acquire missing or stale information when permitted, and retain reusable findings with evidence. Cultural awareness adds freshness, not personality drift: timely news, memes and visual references should serve the character's purpose and be used selectively.

## Quick start

```sh
pnpm install
pnpm dev     # http://127.0.0.1:5173 — Mote wakes after a moment; L toggles the Laboratory
pnpm check   # typecheck + tests
```

Implemented so far: M0–M8, all local and with no AI model:
- **M5:** knowledge-first answers over a labelled fixture vault, or your own vault, read-only.
- **M6:** opt-in Wikipedia research with provisional Inbox notes.
- **M7:** template-based creative ideas, with briefs and shot lists.
- **M8:** opt-in "what's new" from GitHub releases your notes watch.

Live weather is opt-in. Try "Why is my canvas blurry on retina screens?", "Give me an experiment involving guitar, AI and video" or "what's new?". Every network feature is off until you turn it on in the Habitat.

Demo: `http://127.0.0.1:5173/?scenario=first-contact`. Current status, decisions, limitations and next step: [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md).

## Start here

Read AGENTS.md, this README and all docs before scaffolding. Use KICKOFF.md as the initial coding-agent prompt. Start M0–M2 only; no model, research or media API is needed to prove the character. Preserve the scope and avoid speculative infrastructure.

| Document | Purpose |
|---|---|
| AGENTS.md | Development constraints and definition of done |
| KICKOFF.md | Initial coding-agent instructions |
| docs/VISION.md | Platform/product scope and representative experiences |
| docs/characters/ | Character bibles, one per character: MOTE.md (Mote), IRIS.md (Iris, proposed) |
| docs/BEHAVIORS.md | Behavioral grammar, state arbitration, audio and laboratory |
| docs/ARCHITECTURE.md | Shared core, character/embodiment boundaries, capability contracts |
| docs/KNOWLEDGE.md | Second-brain retrieval, research, retention and curation |
| docs/CULTURE.md | News, topical context, humor, GIFs, media provenance and freshness |
| docs/ROADMAP.md | Milestones, demos and acceptance gates |

## Decisions still open

Mote's name and final silhouette, exact stack, physics tuning, wake phrase, model/research/media providers, vault path, audio classifier and native shell. No subscriptions, provider access, trademarks or integrations are verified by this brief. All defaults are proposals. This is personal work; company data stays in approved company environments. Only explicitly permitted, human-reviewed generalized technical knowledge may cross that boundary.
