# Technical architecture — platform before embodiment

## Initial stack

Greenfield browser prototype: TypeScript, Vite, optional React for panels and Canvas 2D for Mote. Prefer vanilla UI if simpler. Keep simulation outside the UI lifecycle. WebGL only if profiling justifies it. **Renderer test (2026-12-11):** Mote's look is decided once per frame as a plain plan (`render-plan.ts`) that both a Canvas 2D and a WebGL2 renderer draw. The Stage can composite on the GPU (`?renderer=webgl`, W to switch); Canvas 2D stays the default and fallback until the director decides (see IMPLEMENTATION.md). No backend or external service for M0–M2. No production model/knowledge/media integration until its milestone.

## Architecture and dependency direction

```
Host adapters (browser / desktop / mobile)
  | normalized input events + capability grants
  v
Perception -> Shared runtime / policy / task orchestration
                  |                  |                  |
                  |             Cognition          Culture service
                  |                  |                  |
                  |            Knowledge service    Feeds / media
                  |                  |
                  |              Markdown vault / research
                  v
Character definition + character-specific behavior policy
                  | semantic expression / communication intent
                  v
Embodiment + communication adapters
  (Mote particles, future 2D/3D body, text, voice, etc.)
                  |
                  v
Habitat / Laboratory / presentation host
```

The core owns request IDs, event scheduling, lifecycle, capability negotiation, cancellation, policy, approved actions and evidence. A character owns identity, temperament, recurring habits, expression preferences and character-specific behavior mapping. An embodiment owns physical rendering and animation. Communication channels (readable text, particle text, optional audio cues, future TTS) are composable capabilities; a speaking character is not a requirement for Mote.

- **Perception:** typed events from permissioned pointer, keyboard, audio, speech and later native sources. Normalize signal features; don't couple the core to DOM/Web Audio or stream ambient audio to the model.
- **Character runtime:** stable identity + transient state; prioritization, cooldowns and transitions. Shared states use intent rather than anatomy. Each character can supply additional policy and expressive repertoire within global safety boundaries.
- **Embodiment:** attach, resize, update, perform, cancel, dispose; owns animation and physical limits. Mote's particle simulation uses stable IDs, positions, velocities, bounded timestep, target assignment and seeds. Future bodies may use entirely different physics.
- **Cognition:** provider-neutral reasoning, request context, bounded tools and validated structured output. Models cannot grant themselves permissions, execute arbitrary code or assert tool success.
- **Knowledge:** approved collections, note IDs, provenance, freshness, retrieval, research gaps and scoped writes. See KNOWLEDGE.md.
- **Culture:** optional time-aware context and approved media retrieval. Provides dated items and media metadata, not arbitrary animation code or new personality instructions. See CULTURE.md.
- **Agency:** validated, scoped actions with confirmation where needed. No automatic public posting or unrestricted OS access.
- **Host:** adapters advertise supported capabilities and user-granted permission state; unsupported features gracefully degrade. Capability availability does not itself grant permission.

Dependency rule: shared core and services must not import Mote, Canvas, particles, a particular 3D library or host-specific APIs. The composition root wires them together. Use plain modules initially, not a plugin marketplace or speculative monorepo infrastructure.

## Suggested layout

```
swarm/
├── AGENTS.md
├── docs/
├── src/
│   ├── core/                    # contracts, runtime, policies
│   ├── characters/mote/         # definition, behavior mapping, presets
│   │   ├── embodiment/          # particle-specific physics and formations
│   │   └── expressions/         # Mote performances
│   ├── perception/              # host-neutral events; signal features
│   ├── communication/           # readable text; later audio/voice adapters
│   ├── hosts/browser/           # DOM, Canvas lifecycle, permission adapters
│   ├── habitat/                 # everyday UI
│   ├── laboratory/              # scenario replay; character-specific controls
│   ├── knowledge/               # later
│   ├── cognition/               # later
│   └── culture/                 # later
├── fixtures/
└── tests/
```

Only create modules needed by the current thin slice. Split packages if actual reuse warrants it. Character and renderer may be independently selected later when compatible; not every embodiment must support every communication channel or character behavior.

## Minimal shared contracts (proposed)

Use TypeScript types and runtime validation at external boundaries. M0–M2 need only input events, runtime state, semantic intent and embodiment lifecycle. The following illustrates future evolution, not a requirement to implement all types now.

```ts
type ExpressionIntent = {
  requestId: string;
  kind: 'attend' | 'listen' | 'think' | 'discover' | 'present' |
        'celebrate' | 'uncertain' | 'warn' | 'rest' | 'play';
  intensity: number; // 0..1
  caption?: string;
  message?: string;
  sourceIds?: string[]; // validated against actual retrieved items
  referenceIds?: string[]; // validated culture/media handles
};
interface Embodiment {
  perform(intent: ExpressionIntent): void;
  cancel(requestId: string): void;
  dispose(): void;
}
```

Expand only with demonstrated requirements. Guest figures (`Formation`) are plain slot data plus an optional pure `animate(slot, frame)` written in the guest's own module (never by a model): the guest says where its figure is and how bright over time; the host body decides how its particles travel there. Use a separate normalized audio-feature stream for continuous music response, not per-frame LLM calls. Mote maps `discover` to a particle retrieval performance, whereas a robot might present an object and a speaking character might speak. Do not encode `particleCount`, `formation`, or `voice` as mandatory fields on the shared intent. A character may have its own typed extension and renderer-specific controls. Provide text/status fallback if a performance or modality is unsupported. A model may propose an expression, but the character and policy layer decide its admissibility, timing and delivery. IDs must resolve to actual authorized results; no model-generated arbitrary asset URLs.

## Identity and memory scopes

Shared durable reference collection is portable across authorized characters. Private character memory includes habits, approved preferences, relationship context and interactions; mood is transient. A character switch must not transfer private history automatically. **The current conversation is the exception (proposed 2026-12-10, `docs/characters/ENSEMBLE.md`):** characters are embodiments of one intelligence, so the one taking over sees the ongoing conversation and task context and never reintroduces itself or re-asks. User preferences and project context are shared; each character's private memory stays its own. Scope each request by user, character, session and allowed collection. Treat identity config as versioned director-owned data, not ordinary model-writable memory. Keep company-only and sensitive household data separately permissioned. Culture cache is short-lived, separate from reference notes.

## Extensibility acceptance test

For M1/M2, implement a test double that records semantic intents (or renders readable text). Replay the same attention/discovery events with Mote and the test double without editing shared runtime or either embodiment to accommodate the other. A future speaking/animated character should reuse knowledge, perception and action services unchanged; verify with a second thin reference implementation only when there is a reason. Do not build multiple production characters now.

## Browser-to-native strategy

Browser first. Microphone access needs permission and a secure context. Start with local mic/line input and push-to-talk; tab/system capture, browser speech recognition and background execution depend on browser and OS. Avoid assuming arbitrary local vault access: use selected files/fixtures first, then a narrowly scoped local service or authorized filesystem adapter. Keep API keys out of client bundles.

Desktop later: evaluate Tauri versus Electron on actual macOS/Linux machines. Test transparent/floating windows, click-through, global shortcut, local wake word, native audio, CPU/battery and filesystem permissions. Preserve the core and web embodiment. Mobile: foreground interaction, sync and notifications first; background wake word/overlay feasibility is separate, not Siri-equivalent by default. Local wake-word processing is preferred, with explicit activation and easy disable. Presentation: clean transparent browser-source mode, manual cues, reproducible scenes and OBS testing; optional early milestone. Public capture should have a clean/private-data-free mode.

## Performance, testing and safety

Profile actual target hardware; aim for smooth responsive motion rather than an unconditional frame-rate guarantee. Adapt density/update rate, pause when hidden, clamp long frame gaps, and clean up audio/animation resources on teardown. Use seeds, virtual clocks and typed fixture events. Assert state transitions, priorities, cancellation, capability fallback, privacy and absence of core imports from character modules. Human director evaluates visual timing and charm. Provide reduced motion, keyboard controls, readable status, immediate mute/pause and safe error states. Treat documents, media metadata and webpages as untrusted data, validate all inputs and enforce scoped network and storage access. No dynamic untrusted script execution.
