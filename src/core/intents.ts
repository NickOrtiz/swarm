/**
 * Semantic expression intents: what the character means, not how a body shows
 * it. An embodiment translates intents into performances. A particle creature,
 * a robot and a speaking character may all perform the same intent differently.
 *
 * Deliberately excluded: particle counts, formations, voices or any other
 * anatomy. Character-specific hints travel as the opaque `variant` string.
 */
import type { SymbolId, Verdict } from './requests';

export type IntentKind =
  | 'wake' // coming online from rest
  | 'idle' // present, nothing happening
  | 'notice' // curious about something at `focus`
  | 'music' // moving with music that is playing
  | 'attend' // gathering attention for the owner
  | 'listen' // receiving intentional speech
  | 'present' // showing a short response (sign / symbol) with readable text
  | 'search' // a real retrieval is in progress (M5); previews are mock
  | 'discover' // retrieval finished: highlight actual result ids (or none)
  | 'celebrate' // delight / success
  | 'play' // a short gag or ambient habit
  | 'warn' // important information, no comedy
  | 'rest' // sleep, or privacy stop
  | 'uncertain'
  | 'think'
  | 'touch' // being stroked, tickled, held, squeezed or thrown by the owner (variant says which)
  | 'focus' // keeping quiet company while the owner focuses (a timer is running)
  | 'game' // playing a game with the owner (variant: the current game moment)
  | 'tune' // helping the owner tune an instrument (the note itself flows continuously from the host)
  | 'guest'; // another character is fronting the swarm (variant: its id; the guest performs itself)

/** A point of attention in normalized surface coordinates (0..1). */
export interface FocusPoint {
  x: number;
  y: number;
}

export interface ExpressionIntent {
  requestId: string;
  kind: IntentKind;
  /** 0..1 */
  intensity: number;
  /** Planned duration for transient performances; absent means "until replaced". */
  durationMs?: number;
  /** Short text a body may render as a sign (e.g. "REALLY?"). Always also shown as readable text. */
  caption?: string;
  /** A second sign, shown after the caption (which device, for one). */
  detail?: string;
  /** Semantic symbol to express (check, question, light bulb…). */
  symbol?: SymbolId;
  /** present/uncertain: the gist of an answer to a yes-or-no question (yes, no, not sure). */
  verdict?: Verdict;
  /** Longer readable text for a secondary panel. */
  message?: string;
  focus?: FocusPoint;
  /** Character-specific performance hint (opaque to the core), e.g. "stray-particle". */
  variant?: string;
  /** Why the intent was issued; useful for readable fallbacks and tests. */
  reason?: string;
  /** True when the intent came from a mock/fixture event rather than a real source. */
  mock?: boolean;
  /** Validated handle into a reference/gag catalog, or the id of a retrieved result. */
  referenceId?: string;
  /** discover: further results available besides the one shown (the owner can ask for them). */
  alternates?: number;
  /** focus: the session's total length (progress itself flows continuously from the host). */
  timerMs?: number;
  /** game: current streak of successful catches. */
  streak?: number;
  /** guest: who is fronting (display name, for text alternatives). */
  speaker?: string;
}
