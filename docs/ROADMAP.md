# Roadmap and acceptance gates

Build for one character, design for more. This is greenfield. Milestones are ordered by risk and user value, not calendar promises. First session stops at M2 unless a small audio spike is explicitly approved.

| Milestone | Deliverable | Acceptance gate |
|---|---|---|
| M0 — Platform and character foundation | Identity bible, typed input/intent contract, lightweight core boundaries, scaffold | Mote-specific rules separate from shared core; owner approves character direction |
| M1 — Physical entity | Organic resting silhouette, conserved particles, motion/formation engine, curiosity, stretch and delight | Mote runs offline; distinct reactions feel coherent; test-double embodiment receives same intents |
| M2 — Character laboratory | Live tuning, seeded scenarios, replay, named presets, behavior tests, scripted cultural gags | Director can preserve presets; test replay and cancellation; no core imports from particle modules |
| M3 — Musical companion | Opt-in input, manual modes, bands/onsets, silence, music/attention transitions; then classifier spike | Guitar/music drives movement; intentional activation interrupts and returns; no accidental AI request |
| M4 — Communication | Signs, text, symbols, typed prompts, push-to-talk experiment, accessible surface | Short visual responses work; longer content readable; speech input intentional |
| M5 — Knowledge-first intelligence | Markdown fixture search, provider adapter, real retrieval events, source-grounded answers | Existing question retrieves and cites note; missing/stale evidence identified |
| M6 — Learning loop | Bounded research, provenance, draft/validate/dedupe/write, Obsidian read-only then scoped Inbox writes | Unknown question becomes sourced provisional note; new session retrieves it; failures/corrections handled |
| M7 — Creative partner | Project context, idea generation, accept/dismiss/defer, briefs, outlines, shot lists | One cross-domain idea becomes an actionable artifact and leads to real creative work |
| M8 — Cultural awareness | On-demand relevant discoveries, optional curated feeds, original gags, optional media adapter | Fresh dated sources, restrained initiative, media rights/fallback and character consistency |
| M9 — Desktop presence | Shell feasibility, floating view, global shortcut, local wake-word experiment, native permissions. Sub-milestones M9.1–M9.5 (desktop, environment, artificial life, objects, familiarity) in `COMPANIONSHIP.md` (approved 2026-12-16); M9.3 comes first, in the browser | Character available across apps; intentional activation/pause; no hidden capture |
| M10 — Expanded presence | OBS refinement, mobile foreground access, optional further embodiments/delegation. M10.1 context events, M10.2 several places at once (`COMPANIONSHIP.md`); a dedicated device is later, via the static browser build in kiosk mode | Each solves demonstrated need; second real character can reuse core without modifying Mote |
| Spatial embodiment (proposed 2026-12-10, `SPATIAL.md`) | Mote, Iris and Void in a live camera feed: pose, person mask, room depth, spatial intents, occlusion, in-place transformations, Stage output to OBS, Zoom and Meet | Owner's POC sequence works in two rooms without manual anchors; composited output usable for streaming and calls; camera stays local |
| Daily assistant (approved 2026-12-21, `ASSISTANT.md`) | U0–U5: stabilise, real notes on the desktop, everyday actions, a week of real use, events, caretaker | The owner uses Mote through an ordinary day, without a language model, because it helps |
| Mote across devices (approved 2026-12-22, `TRAVEL.md`) | T1–T3: travel simulated, Mac ↔ Linux over Tailscale, Android page. Sound deferred | One Mote between connected devices; each device works alone; messages can only be shown |

A basic transparent presentation mode can move earlier. Automatic audio classification, wake-word detection and system-audio capture are separate feasibility spikes. M5/M6 are adjacent to prevent a generic chatbot becoming the permanent intelligence layer. An on-demand topical research adapter may reuse M6 research before M8; do not build another research system. Mote-specific gags can be scripted fixtures at M2, without real news or media claims.

## First implementation session

1. Initialize the personal repository and copy this starter pack to its root. Review M0 docs; names provisional.
2. Scaffold a minimal Vite/TypeScript browser app; add React only as needed.
3. Establish small typed semantic intent/event contracts. Build a core runtime plus Mote's separate particle embodiment and a trivial test-double embodiment.
4. Build cohesive resting silhouette, inertia and stable particle IDs. Add wake-up stretch, curious tilt and delight; manual triggers and deterministic seed.
5. Build a minimal character-independent Laboratory with Mote controls, scenario replay, energy/cohesion/density/elasticity controls and saved presets. Include reduced motion and a scripted gag example. Keep mock events labeled.
6. Run typecheck/tests, record a short demo, document limitations. If time remains propose a permissioned audio visualization spike. Do not connect a model yet.

## Demo 1 — First contact

Mote wakes, stretches and investigates the cursor, performs delight and a small original visual joke, then returns to rest. Replay the same semantic events with a non-particle test double. If M3 is ready, play guitar; Mote dances, acknowledges intentional activation and returns to music. Show real behavior, not an idealized mockup.

## Demo 2 — It remembers and learns

Ask a known question, see actual document ID highlighted and read the answer/source. Ask an unknown question, see external research behavior, sourced answer and confirmed provisional note. Restart; ask again and retrieve without unnecessary research if still fresh. Include one failure/correction.

## Demo 3 — It helps me create

Ask for an experiment involving guitar, AI and video. Use project notes, choose one proposal, export brief/shot list and actually make something.

## Demo 4 — It notices the world

Use a real permitted current release source or clearly labeled fixture. Mote connects a relevant item to an existing project, offers a concrete experiment and expresses an original short gag when appropriate. Show provenance, freshness, quiet-mode behavior and public-recording fallback for unlicensed media. No background polling unless enabled.

## Deferred infrastructure

Hermes, Gas City, n8n, embeddings, vector stores, persistent agents, real-time sync, Casa integrations, character marketplace, generic editor, multi-agent orchestration and extra renderers remain optional. Evaluate only against observed need. Personal Claude/Codex/Antigravity access does not establish production API entitlements. Research and media provider selection requires verification of availability, cost, terms and privacy.
