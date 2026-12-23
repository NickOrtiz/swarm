import type { HabitWhen } from './context';
import type { SymbolId } from './requests';
import type { HumorFrequency } from './events';
import type { DriveId } from './autonomy';

/**
 * Data a character supplies to the shared runtime. It is versioned,
 * director-owned configuration — not model-writable memory. The runtime treats
 * habit and gag ids as opaque strings and never imports character code.
 */
export interface CharacterDefinition {
  id: string;
  /** Provisional names are fine; renames require owner approval. */
  displayName: string;
  /**
   * Spellings a speech recognizer may hear for the name ("Mote" → "moat"), for answering to it.
   * The display name always counts. Lowercase.
   */
  heardAs?: readonly string[];
  version: string;
  /** Director-tunable creative controls, 0..100. Informational in M0–M2. */
  traits: Record<string, number>;
  timing: BehaviorTiming;
  /** Rare self-entertaining habits performed only while idle. */
  ambientHabits: AmbientHabit[];
  /** Scripted gag catalog. Only ids listed here can be performed. */
  gags: GagDefinition[];
  defaultHumor: HumorFrequency;
}

/**
 * A character that can briefly take the front of another character's body
 * (a guest), e.g. a verbal status reporter. Director-owned configuration.
 */
export interface GuestDefinition {
  id: string;
  /** Provisional names are fine; renames require owner approval. */
  displayName: string;
  version: string;
  /** How it communicates: guests may speak, unlike a nonverbal host character. */
  communication: 'nonverbal' | 'verbal';
}

export interface BehaviorTiming {
  wakeDurationMs: number;
  celebrateDurationMs: number;
  /** How long curiosity lingers after the last novel pointer movement. */
  curiosityLingerMs: number;
  /** Quiet period after curiosity ends before it can start again (hysteresis). */
  curiosityRefractoryMs: number;
  /** Accumulated normalized pointer travel needed to count as novelty. */
  curiosityNoveltyThreshold: number;
  attentionTimeoutMs: number;
  /** Give up on a pending request after this long (honest NOT YET). */
  thinkingTimeoutMs: number;
  /** Presentation time: base + per character of message, capped. */
  presentBaseMs: number;
  presentPerCharMs: number;
  presentMaxMs: number;
  /** Inactivity before the character falls asleep on its own. */
  sleepAfterMs: number;
  /** Minimum gap between any two jokes, per humor frequency. */
  humorCooldownMs: Record<Exclude<HumorFrequency, 'off'>, number>;
  /** A dismissed gag's own cooldown is multiplied by this. */
  dismissedGagCooldownMultiplier: number;
}

export interface AmbientHabit {
  id: string;
  /** Becomes intent.variant. */
  variant: string;
  durationMs: number;
  /** Minimum time since the last ambient habit or user input before it may occur. */
  minIntervalMs: number;
  /** Chance per second once eligible. */
  chancePerSecond: number;
  /** Readable description for the text alternative ("Mote sneezes and scatters"). */
  description?: string;
  /** Optional short sign or symbol the habit forms (validated vocabulary). */
  caption?: string;
  symbol?: SymbolId;
  /** Rare habits are listed separately in the Laboratory. */
  rare?: boolean;
  /** Only eligible in matching ambient context (season, holiday, weather, time of day). */
  when?: HabitWhen;
  /**
   * How each drive sways this habit (-1..1, M9.3). Positive: more likely when the drive is high.
   * Social is capped by the attention-seeking trait.
   */
  drives?: Partial<Record<DriveId, number>>;
  /** How long until it feels fresh again after playing (default in `DEFAULT_AUTONOMY`). */
  noveltyDecayMs?: number;
  /** What it goes with (the character's own word): a little likelier once that's a favourite (M9.5). */
  pastime?: string;
  /** False: costs more to start right after the owner interacted. Interaction still interrupts it. */
  interruptible?: boolean;
}

export interface GagDefinition {
  id: string;
  caption: string;
  variant: string;
  durationMs: number;
  /** Per-gag cooldown. */
  cooldownMs: number;
  /** Readable description for text alternatives. */
  description: string;
}
