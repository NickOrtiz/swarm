/**
 * Normalized, host-neutral input events. Hosts (browser, later desktop/mobile)
 * translate their native input into these; the core never sees DOM events.
 *
 * Coordinates are normalized to the presentation surface: x, y in [0, 1],
 * origin top-left.
 */
export type InputEvent =
  /** Ambient pointer movement. Never wakes a sleeping character or triggers AI. */
  | { type: 'pointer.move'; x: number; y: number }
  | { type: 'pointer.leave' }
  /** Intentional touch/click/keypress directed at the character. */
  | { type: 'interaction.poke'; x?: number; y?: number }
  | { type: 'command.wake' }
  | { type: 'command.sleep' }
  | { type: 'command.delight' }
  /** Intentional activation (push-to-talk style). No audio is captured in M0–M2. */
  | { type: 'attention.request' }
  | { type: 'attention.release' }
  /** Approved important event. Suppresses humor. */
  | { type: 'warning.raise'; message: string }
  | { type: 'warning.dismiss' }
  /**
   * A cultural reference / gag opportunity. In M0–M2 these only come from
   * scripted fixtures and must carry mock: true.
   */
  | { type: 'reference.recognized'; referenceId: string; mock: boolean }
  /** User rejected the current or most recent gag. */
  | { type: 'gag.dismiss' }
  /** Director/lab request to perform an ambient habit now (still subject to arbitration). */
  | { type: 'habit.trigger'; habitId: string }
  | { type: 'privacy.stop' }
  | { type: 'privacy.resume' }
  | { type: 'settings.humor'; frequency: HumorFrequency }
  /** The owner switched an audio input on for music, or off. */
  | { type: 'audio.mode'; mode: 'off' | 'music' }
  /**
   * Perception's coarse, hysteresis-filtered "sustained sound" signal. Continuous
   * features (bands, onsets) go straight to the embodiment, never through here.
   */
  | { type: 'audio.presence'; active: boolean };

export type InputEventType = InputEvent['type'];
export type HumorFrequency = 'off' | 'low' | 'normal';

/** A timestamped event, used by scenarios and recordings. */
export interface TimedEvent {
  /** Milliseconds of runtime (virtual) time from scenario start. */
  at: number;
  event: InputEvent;
}
