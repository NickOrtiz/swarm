import type { Daypart, MusicMood, WeatherCondition } from './context';

/** How a request began: typed, spoken (push-to-talk), or a character ritual (e.g. the daily word). */
export type RequestVia = 'typed' | 'speech' | 'ritual' | 'suggestion';
/**
 * Normalized, host-neutral input events. Hosts (browser, later desktop/mobile)
 * translate their native input into these; the core never sees DOM events.
 *
 * Coordinates are normalized to the presentation surface: x, y in [0, 1],
 * origin top-left.
 */
import type { RequestResult, Freshness, Sufficiency } from './requests';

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
  /**
   * Quiet mode (the owner's toggle): company without initiative. No habits, gags or cursor curiosity,
   * no wandering and no sounds; anything the owner does still gets a response.
   */
  | { type: 'settings.quiet'; on: boolean }
  /** The owner switched an audio input on for music or for the tuner, or off. */
  | { type: 'audio.mode'; mode: 'off' | 'music' | 'tuner' }
  /**
   * Perception's coarse, hysteresis-filtered "sustained sound" signal. Continuous
   * features (bands, onsets) go straight to the embodiment, never through here.
   */
  | { type: 'audio.presence'; active: boolean }
  /** Coarse mood of the music being heard (local heuristic), or null when unknown. */
  | { type: 'audio.mood'; mood: MusicMood | null }
  /** Ambient context from the host: local occasions, time of day, optional weather. */
  | {
      type: 'context.update';
      occasions?: string[];
      daypart?: Daypart | null;
      weather?: { condition: WeatherCondition; mock: boolean } | null;
    }
  /** Push-to-talk capture began / ended (only while attentive; intentional by construction). */
  | { type: 'speech.start' }
  | { type: 'speech.end' }
  /** An owner request (typed or spoken) is being handled by the orchestrator. */
  | { type: 'request.start'; requestId: string; via: RequestVia }
  /** A validated result for a pending request. Stale ids are ignored. */
  | { type: 'request.result'; requestId: string; result: RequestResult }
  | { type: 'request.cancel'; requestId: string }
  /** A real local knowledge search began for the pending request (M5). */
  | { type: 'knowledge.search.started'; requestId: string }
  /** The search finished: actual matched document ids (best first) and the orchestrator's assessment. */
  | { type: 'knowledge.search.completed'; requestId: string; documentIds: string[]; sufficiency: Sufficiency; freshness: Freshness }
  /** Show another already-retrieved document ("next result"); no new search is implied. */
  | { type: 'knowledge.focus'; requestId: string; documentId: string; alternates: number }
  /** External research began (only when the owner permits it), and why. */
  | { type: 'research.started'; requestId: string; reason: ResearchReason }
  /** A real external source was fetched; its id becomes citable. */
  | { type: 'research.source.found'; requestId: string; sourceId: string }
  | { type: 'research.completed'; requestId: string; status: ResearchStatus }
  /** A provisional note was drafted for the Inbox (not yet written). */
  | { type: 'knowledge.write.proposed'; noteId: string }
  /** Outcome of a write, reported only after the store confirmed it (or failed). */
  | { type: 'knowledge.write.completed'; noteId: string; status: WriteStatus }
  /**
   * The owner physically handles the character (recognized by the host from
   * intentional pointer gestures on its body): stroking, tickling, holding, squeezing.
   */
  | { type: 'touch.start'; touch: TouchKind }
  /** The touch ended. A held character may be thrown: velocity in surface widths/heights per second. `slip`: it slid off a hand it was sitting on. */
  | { type: 'touch.end'; touch: TouchKind; fling?: { vx: number; vy: number }; slip?: true }
  /** The owner started a focus session; the character keeps quiet company until it ends. */
  | { type: 'focus.start'; durationMs: number }
  /** The session ended: its time ran out (completed) or the owner stopped it. */
  | { type: 'focus.end'; completed: boolean }
  /** The owner started a game with the character. */
  | { type: 'game.start'; game: GameId }
  /** Something happened in the game (the host runs the game's rules and physics). */
  | { type: 'game.moment'; moment: GameMoment; streak: number }
  | { type: 'game.end'; best: number }
  /**
   * Another character takes the front of the swarm for a moment (e.g. a verbal
   * status reporter). Only guests registered with the runtime are accepted.
   */
  | { type: 'guest.front'; guest: string }
  | { type: 'guest.release' };

/**
 * hold: picked up and dangling (a pointer drag). grasp: held inside a hand (a closed fist on the
 * Stage); letting go is an escape. perch: it sits on an open palm, by its own choice. Characters perform each their own way.
 */
export const TOUCH_KINDS = ['pet', 'tickle', 'hold', 'squish', 'grasp', 'perch'] as const;
export type TouchKind = (typeof TOUCH_KINDS)[number];
export const GAMES = ['catch'] as const;
export type GameId = (typeof GAMES)[number];
/** Semantic game beats a character can react to. */
export const GAME_MOMENTS = ['toss', 'owner-caught', 'owner-missed', 'owner-threw', 'caught', 'missed', 'fetch'] as const;
export type GameMoment = (typeof GAME_MOMENTS)[number];
/** Focus sessions: 1 minute to 3 hours. */
export const FOCUS_MIN_MS = 60_000;
export const FOCUS_MAX_MS = 3 * 3600_000;

export const RESEARCH_REASONS = ['missing', 'insufficient', 'stale', 'topical'] as const;
export type ResearchReason = (typeof RESEARCH_REASONS)[number];
export const RESEARCH_STATUSES = ['found', 'nothing', 'failed'] as const;
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];
export const WRITE_STATUSES = ['saved', 'duplicate', 'rejected', 'failed', 'removed'] as const;
export type WriteStatus = (typeof WRITE_STATUSES)[number];

export type InputEventType = InputEvent['type'];
export type HumorFrequency = 'off' | 'low' | 'normal';

/** A timestamped event, used by scenarios and recordings. */
export interface TimedEvent {
  /** Milliseconds of runtime (virtual) time from scenario start. */
  at: number;
  event: InputEvent;
}

/** A guest character id: lowercase, short (validated, never free text). */
export const GUEST_ID = /^[a-z][a-z0-9-]{0,23}$/;
