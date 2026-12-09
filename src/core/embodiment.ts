import type { ExpressionIntent, FocusPoint } from './intents';

/**
 * Minimal contract every embodiment (and the text test double) implements.
 * The runtime owns timing and arbitration; an embodiment only decides how an
 * intent looks or reads. Physical stepping/rendering is embodiment-specific
 * and is driven by the host, not by this contract.
 */
export interface IntentSink {
  perform(intent: ExpressionIntent): void;
  cancel(requestId: string): void;
  /** Continuous attention target updates while an intent is active (null = none). */
  setFocus(focus: FocusPoint | null): void;
}

export interface Embodiment extends IntentSink {
  dispose(): void;
}
