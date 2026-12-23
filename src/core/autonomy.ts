import type { AmbientHabit } from './character';
import type { AmbientContext, Daypart } from './context';

/**
 * Artificial life (M9.3, `COMPANIONSHIP.md` §B, director-approved 2026-12-16).
 *
 * Drives are short-lived moods that nudge which habit a character picks. They never change its
 * traits, and they are simulated behaviour variables, not claims of feeling (bible). Everything
 * here is pure and seeded by the caller: no clock, no DOM, no network, so a seed replays exactly.
 *
 * - **Energy:** time of day, minus fatigue from recent habits. Sets how often habits happen.
 * - **Boredom:** time with nothing happening, plus repetition. Pushes toward variety.
 * - **Social:** time since the owner last interacted. Its influence is capped by the character's
 *   attention-seeking trait (item 9): it may nudge, never call for you.
 *
 * Each eligible habit gets a score: context fit + drive influence + novelty − interruption cost.
 * The habit is drawn by its chance weighted by exp(score), so a strong score is favoured
 * without being certain.
 */
export const DRIVES = ['energy', 'boredom', 'social'] as const;
export type DriveId = (typeof DRIVES)[number];
export type Drives = Record<DriveId, number>;

export interface AutonomyConfig {
  /** Energy before fatigue, by daypart (0..1). `unknown` when the host sends no daypart. */
  energyByDaypart: Record<Daypart | 'unknown', number>;
  /** Fatigue per second of habit performed; it halves every `fatigueHalfLifeMs`. */
  fatiguePerSecond: number;
  fatigueHalfLifeMs: number;
  /** Habit rate multiplier at energy 0 and 1 (1 at energy 0.5 keeps today's rate). */
  energyRate: [number, number];
  /** Time with nothing happening for boredom's idle half to reach 1. */
  boredomRiseMs: number;
  /** How many recent habits count for repetition. */
  repeatWindow: number;
  /** Time since the owner's last interaction for social to reach 1. */
  socialRiseMs: number;
  /** Default time for a habit to feel fresh again (habits may set their own). */
  noveltyDecayMs: number;
  fitWeight: number;
  noveltyWeight: number;
  /** Added for a habit that goes with the character's favourite pastime. */
  favouriteWeight: number;
  /** Cost of starting an uninterruptible habit right after the owner interacted. */
  interruptCost: number;
  /** Laboratory gain on each drive's influence (1 = as the habits define it). Social stays capped. */
  driveGain: Record<DriveId, number>;
  /** How strongly the score sways the draw. */
  sharpness: number;
  /** No habit plays more often than this in any hour. */
  maxPerHour: number;
  rareMaxPerHour: number;
}

export const DEFAULT_AUTONOMY: AutonomyConfig = {
  energyByDaypart: { morning: 0.6, day: 0.55, evening: 0.45, night: 0.3, unknown: 0.5 },
  fatiguePerSecond: 0.004,
  fatigueHalfLifeMs: 10 * 60_000,
  energyRate: [0.6, 1.4],
  boredomRiseMs: 5 * 60_000,
  repeatWindow: 6,
  socialRiseMs: 10 * 60_000,
  noveltyDecayMs: 10 * 60_000,
  fitWeight: 0.5,
  noveltyWeight: 1,
  favouriteWeight: 0.3,
  interruptCost: 1,
  driveGain: { energy: 1, boredom: 1, social: 1 },
  sharpness: 1.5,
  maxPerHour: 12,
  rareMaxPerHour: 2,
};

export interface HabitPlay {
  id: string;
  at: number;
  durationMs: number;
}

/** What the scorer saw for one habit, for the Laboratory's "why this habit" line. */
export interface HabitScore {
  id: string;
  fit: number;
  drive: number;
  novelty: number;
  cost: number;
  /** Its favourite, if this is that. */
  favourite?: number;
  score: number;
  /** Selection weight: chance × exp(sharpness × score). 0 when blocked. */
  weight: number;
  /** Why it can't be picked right now, if it can't. */
  blocked?: 'repeat' | 'hourly cap';
}

export interface AutonomyChoice {
  at: number;
  habitId: string;
  drives: Drives;
  scores: HabitScore[];
  why: string;
}

export interface DriveInputs {
  now: number;
  context: AmbientContext;
  /** Owner's last intentional interaction. */
  lastActivityAt: number;
  /** Last habit or interaction, whichever is later. */
  lastEventAt: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Remembers recent habits: the last hour for caps, repetition and fatigue, and when each habit
 * last played for novelty. Counts and times only.
 */
export class HabitMemory {
  private plays: HabitPlay[] = [];
  private readonly lastPlayed = new Map<string, number>();

  record(play: HabitPlay): void {
    this.plays.push(play);
    this.lastPlayed.set(play.id, play.at);
    const cutoff = play.at - 60 * 60_000;
    while (this.plays.length && this.plays[0]!.at < cutoff) this.plays.shift();
  }

  /** Plays within the last hour, oldest first. */
  recent(now: number): readonly HabitPlay[] {
    const cutoff = now - 60 * 60_000;
    return this.plays.filter((p) => p.at >= cutoff);
  }

  /** It ran before this session: `at` may be negative. Counts only toward how fresh it feels. */
  recall(id: string, at: number): void {
    if (at > (this.lastPlayed.get(id) ?? -Infinity)) this.lastPlayed.set(id, at);
  }

  all(): ReadonlyMap<string, number> {
    return this.lastPlayed;
  }

  lastPlayedAt(id: string): number | undefined {
    return this.lastPlayed.get(id);
  }

  last(): HabitPlay | undefined {
    return this.plays[this.plays.length - 1];
  }
}

export function computeDrives(input: DriveInputs, memory: HabitMemory, config: AutonomyConfig = DEFAULT_AUTONOMY): Drives {
  const { now } = input;
  const recent = memory.recent(now);

  let fatigue = 0;
  for (const p of recent) {
    const age = Math.max(0, now - p.at);
    fatigue += (p.durationMs / 1000) * config.fatiguePerSecond * 0.5 ** (age / config.fatigueHalfLifeMs);
  }
  const energy = clamp01(config.energyByDaypart[input.context.daypart ?? 'unknown'] - fatigue);

  const lately = recent.slice(-config.repeatWindow);
  const repetition = lately.length < 2 ? 0 : 1 - (new Set(lately.map((p) => p.id)).size - 1) / (lately.length - 1);
  const idle = clamp01((now - input.lastEventAt) / config.boredomRiseMs);
  const boredom = clamp01(0.5 * idle + 0.5 * repetition);

  const social = clamp01((now - input.lastActivityAt) / config.socialRiseMs);
  return { energy, boredom, social };
}

/** How much a drive's weight may move a score: social is capped by attention-seeking (0..100). */
export function driveWeightLimit(drive: DriveId, traits: Record<string, number>): number {
  if (drive !== 'social') return 1;
  return clamp01((traits.attentionSeeking ?? 0) / 100);
}

export function scoreHabits(
  habits: readonly AmbientHabit[],
  drives: Drives,
  now: number,
  memory: HabitMemory,
  traits: Record<string, number>,
  config: AutonomyConfig = DEFAULT_AUTONOMY,
  favourite: string | null = null,
): HabitScore[] {
  const recent = memory.recent(now);
  const last = memory.last();
  const others = habits.some((h) => h.id !== last?.id);
  return habits.map((h) => {
    const fit = h.when ? config.fitWeight : 0;
    let drive = 0;
    for (const d of DRIVES) {
      const w = h.drives?.[d];
      if (!w) continue;
      const limit = driveWeightLimit(d, traits);
      // Energy is centred (lively and sleepy both pull); boredom and social only pull when present.
      const level = d === 'energy' ? (drives[d] - 0.5) * 2 : drives[d];
      drive += Math.max(-limit, Math.min(limit, w * config.driveGain[d])) * level;
    }
    const lastAt = memory.lastPlayedAt(h.id);
    const decay = h.noveltyDecayMs ?? config.noveltyDecayMs;
    const freshness = lastAt === undefined ? 1 : 1 - Math.exp(-(now - lastAt) / decay);
    const novelty = config.noveltyWeight * (1 + drives.boredom) * freshness;
    const cost = h.interruptible === false ? config.interruptCost * (1 - drives.social) : 0;
    const liked = favourite !== null && h.pastime === favourite ? config.favouriteWeight : 0;
    const score = fit + drive + novelty + liked - cost;

    let blocked: HabitScore['blocked'];
    if (others && last?.id === h.id) blocked = 'repeat';
    else if (recent.filter((p) => p.id === h.id).length >= (h.rare ? config.rareMaxPerHour : config.maxPerHour)) blocked = 'hourly cap';
    const weight = blocked ? 0 : h.chancePerSecond * Math.exp(config.sharpness * score);
    return { id: h.id, fit, drive, novelty, cost, ...(liked ? { favourite: liked } : {}), score, weight, ...(blocked ? { blocked } : {}) };
  });
}

/** Habit rate multiplier for the current energy. */
export function energyRate(energy: number, config: AutonomyConfig = DEFAULT_AUTONOMY): number {
  const [lo, hi] = config.energyRate;
  return lo + (hi - lo) * clamp01(energy);
}

/** Pick by weight with a roll in [0, 1). Returns undefined when nothing can be picked. */
export function pickWeighted(scores: readonly HabitScore[], roll: number): HabitScore | undefined {
  const total = scores.reduce((s, h) => s + h.weight, 0);
  if (!(total > 0)) return undefined;
  let r = roll * total;
  for (const s of scores) {
    if (s.weight <= 0) continue;
    if ((r -= s.weight) < 0) return s;
  }
  return [...scores].reverse().find((s) => s.weight > 0);
}

/** A plain sentence for the Laboratory: why this habit won. */
export function explainChoice(choice: HabitScore, drives: Drives): string {
  const parts: string[] = [];
  if (choice.novelty >= 1) parts.push('it hasn’t done this in a while');
  else if (choice.novelty < 0.5) parts.push('done recently, so less likely');
  if (choice.fit > 0) parts.push('it suits the season or weather');
  if (choice.drive > 0.15) parts.push(`it suits its mood (${moodWords(drives)})`);
  else if (choice.drive < -0.15) parts.push(`against its mood (${moodWords(drives)}), but the dice said yes`);
  if (choice.favourite) parts.push('it goes with its favourite pastime');
  if (choice.cost > 0) parts.push('even though you were just here');
  return parts.length ? parts.join('; ') : 'nothing stood out; a gentle pick';
}

function moodWords(d: Drives): string {
  const words: string[] = [];
  words.push(d.energy >= 0.6 ? 'lively' : d.energy <= 0.35 ? 'sleepy' : 'steady');
  if (d.boredom >= 0.6) words.push('restless');
  if (d.social >= 0.8) words.push('on its own a while');
  return words.join(', ');
}

/** One habit's standing right now, for the Laboratory. */
export interface HabitStanding {
  id: string;
  rare: boolean;
  /** Why it can't happen now: wrong season/weather, still cooling down, or a score block. */
  status: 'ready' | 'context' | 'cooldown' | 'repeat' | 'hourly cap';
  /** Until the cooldown ends. */
  readyInMs?: number;
  playsThisHour: number;
  cap: number;
  /** Only for habits past their cooldown and in context. */
  score?: HabitScore;
  /** Share of the next pick among ready habits (0..1). */
  share?: number;
}

export interface AutonomyReport {
  drives: Drives;
  /** Habit-rate multiplier from energy. */
  rate: number;
  habits: HabitStanding[];
  lastChoice: AutonomyChoice | null;
}

export interface SimulationReport {
  hours: number;
  total: number;
  perHour: number;
  backToBack: number;
  /** Plays per habit, most first. */
  counts: Array<{ id: string; plays: number }>;
  /** Drives at the end of each simulated hour. */
  hourly: Drives[];
}

/**
 * How far wandering may lean toward the owner (0..1) from the social drive: up to 2.5 ×
 * attention-seeking / 100 (Mote, at 20: half the way). Nearness only moves where a stroll goes.
 */
export function socialNearness(drives: Drives, traits: Record<string, number>, gain = 1): number {
  return clamp01(drives.social * gain * 2.5 * driveWeightLimit('social', traits));
}
