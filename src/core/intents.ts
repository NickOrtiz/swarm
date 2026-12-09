/**
 * Semantic expression intents: what the character means, not how a body shows
 * it. An embodiment translates intents into performances. A particle creature,
 * a robot and a speaking character may all perform the same intent differently.
 *
 * Deliberately excluded: particle counts, formations, voices or any other
 * anatomy. Character-specific hints travel as the opaque `variant` string.
 */
export type IntentKind =
  | 'wake' // coming online from rest
  | 'idle' // present, nothing happening
  | 'notice' // curious about something at `focus`
  | 'music' // moving with music that is playing
  | 'attend' // gathering attention for the owner
  | 'celebrate' // delight / success
  | 'play' // a short gag or ambient habit
  | 'warn' // important information, no comedy
  | 'rest' // sleep, or privacy stop
  | 'uncertain'
  | 'think';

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
  /** Longer readable text for a secondary panel. */
  message?: string;
  focus?: FocusPoint;
  /** Character-specific performance hint (opaque to the core), e.g. "stray-particle". */
  variant?: string;
  /** Why the intent was issued; useful for readable fallbacks and tests. */
  reason?: string;
  /** True when the intent came from a mock/fixture event rather than a real source. */
  mock?: boolean;
  /** Validated handle into a reference/gag catalog. */
  referenceId?: string;
}
