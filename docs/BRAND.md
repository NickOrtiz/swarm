# Mote visual identity

Source: the director's "Mote — Visual Identity Guidelines" board (2026-12-08). This file records the board as implementation rules. The board image itself isn't in the repository.

**Essence:** a small form of intelligence. Digital naturalism, quiet futurism. Organic, curious, nonverbal.

**Palette**

| Name | Hex | Used for |
|---|---|---|
| Midnight Field | `#080D19` | page and stage background, vignette edge |
| Deep Atmosphere | `#111823` | panels, vignette centre |
| Soft Light | `#E1EEFC` | text, most dots |
| Halo Blue | `#9BC9FF` | cool dots, focus rings, symbol |
| Signal Mint | `#73EAC5` | **signal/accent**: retrieval result, prompt focus, symbol dot. A few decorative dots too, so meaning never relies on colour alone. |
| Accent Orchid | `#E9A3DD` | a few decorative dots, wordmark detail |

**Type:** Space Grotesk for the interface and headlines. IBM Plex Mono for system, technical and sign text. Both are self-hosted via `@fontsource` under the SIL Open Font License 1.1, with no font CDN.

**Marks:**
- **Wordmark:** lowercase "mote" in a rounded geometric face, with two detached particles (halo blue and orchid) above the "o". See `src/habitat/brand.ts`.
- **Symbol:** an open ring with one detached mint particle. Used for the favicon (`public/favicon.svg`) and as a micro-mark.
- **Living mark:** Mote itself.

**Motion language:** emotion is expressed through density, rhythm, drift and silhouette. This matches `BEHAVIORS.md`.

**Usage:**
- Do: use negative space, keep the UI calm and minimal, and let Mote carry the expression.
- Don't: overuse gradients, crowd the mark, or make it feel corporate.

**Not yet done:**
- App icons (dark and light) and a minimal "interface" mode, like the board's example card with a "Listening…" waveform.
- The Habitat still shows developer controls. Making it calmer by moving them into a menu is a candidate follow-up.
