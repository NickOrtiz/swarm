import type { ExpressionIntent, FocusPoint, HumorFrequency, IntentSink } from '../../../core';
import { answerShape, chainVoices, composeVoice, INTENT_MOODS, type VoiceKind, type VoiceMood, type VoiceSignature, type SpokenConsonantWord, type VoiceUtterance, type WordKind } from './voice';

/**
 * Mote's voice as a communication channel: it receives the same intents as the
 * body and the text double, and decides which ones deserve a sound.
 *
 * Restraint is the point. Most moments stay silent: idle, music, listening and
 * privacy never sound; ambient habits rarely do; everything has a cooldown and
 * there is a per-minute budget. Warnings always sound (unless quiet is forced).
 */

export interface VoiceChoice {
  kind: VoiceKind;
  mood: VoiceMood;
  /** Cooldown bucket and length. */
  key: string;
  cooldownMs: number;
  /** Important: bypasses the gap and budget (never the quiet rules). */
  important?: boolean;
  /**
   * An assistant sound: the outcome of something you asked (heard you, thinking, found it,
   * nothing found, here it is, yes, no, oops, filed). Always the same sound, so it's learned like a
   * phone's sounds and understood without looking. A word may follow it, never replace it. It
   * answers you, so it isn't held back by the gap or the minute's budget (still by quiet rules).
   */
  earcon?: boolean;
}

/** The assistant sounds, for the Lab and docs: what each outcome sounds like. */
export const EARCONS = [
  { outcome: 'Heard you', kind: 'attend' },
  { outcome: 'Thinking', kind: 'think' },
  { outcome: 'Found it', kind: 'discover' },
  { outcome: 'Nothing found', kind: 'uncertain' },
  { outcome: 'Here it is', kind: 'idle' },
  { outcome: 'Yes', kind: 'mm-hm' },
  { outcome: 'No', kind: 'uh-uh' },
  { outcome: 'Not sure', kind: 'uncertain' },
  { outcome: 'Saved to your notes', kind: 'filed' },
] as const;

export type VoiceDecision =
  | { voiced: true; intent: ExpressionIntent; utterance: VoiceUtterance }
  | { voiced: false; intent: ExpressionIntent; reason: string };

const tweak = (kind: VoiceKind, m: Partial<VoiceMood> = {}): VoiceMood => ({ ...INTENT_MOODS[kind], ...m });

/** Which sound (if any) an intent gets. Pure. */
export function voiceFor(intent: ExpressionIntent): VoiceChoice | null {
  const v = intent.variant;
  switch (intent.kind) {
    case 'wake':
      return { kind: 'wake', mood: tweak('wake'), key: 'wake', cooldownMs: 30_000 };
    case 'notice':
      return { kind: 'notice', mood: tweak('notice'), key: 'notice', cooldownMs: 10_000 };
    case 'attend':
      return { kind: 'attend', mood: tweak('attend'), key: 'attend', cooldownMs: 3_000, ...(intent.reason === 'attention requested' ? { earcon: true } : {}) };
    case 'think':
      return { kind: 'think', mood: tweak('think'), key: 'think', cooldownMs: 6_000, earcon: true };
    case 'search':
      return { kind: 'think', mood: tweak('think', v === 'external' ? { arousal: 0.55 } : {}), key: 'think', cooldownMs: 6_000, earcon: true };
    case 'discover':
      return v === 'none'
        ? { kind: 'uncertain', mood: tweak('uncertain', { valence: -0.4, arousal: 0.3 }), key: 'discover', cooldownMs: 2_000, earcon: true }
        : { kind: 'discover', mood: tweak('discover'), key: 'discover', cooldownMs: 2_000, earcon: true };
    case 'present':
      // A yes or a no, hummed: understood without words (the body nods or shakes with it).
      if (intent.verdict === 'yes') return { kind: 'mm-hm', mood: tweak('mm-hm'), key: 'present', cooldownMs: 0, earcon: true };
      if (intent.verdict === 'no') return { kind: 'uh-uh', mood: tweak('uh-uh'), key: 'present', cooldownMs: 0, earcon: true };
      if (intent.verdict === 'unsure') return { kind: 'uncertain', mood: tweak('uncertain'), key: 'present', cooldownMs: 0, earcon: true };
      if (v === 'joke') return { kind: 'play', mood: tweak('play'), key: 'present', cooldownMs: 2_000 };
      if (v === 'drumroll') return { kind: 'think', mood: tweak('think', { arousal: 0.7, intensity: 0.6 }), key: 'present', cooldownMs: 2_000 };
      if (v === 'oracle') return { kind: 'discover', mood: tweak('discover', { arousal: 0.5 }), key: 'present', cooldownMs: 2_000 };
      if (v === 'greeting') return { kind: 'attend', mood: tweak('attend', { valence: 0.8, arousal: 0.75 }), key: 'present', cooldownMs: 2_000 };
      if (v === 'acknowledge' || v === 'action') return { kind: 'attend', mood: tweak('attend', { valence: 0.5, arousal: 0.4, intensity: 0.45 }), key: 'present', cooldownMs: 2_000 };
      // An answer usually follows a voiced discovery: a soft "here".
      return { kind: 'idle', mood: tweak('idle', { valence: 0.4, arousal: 0.45, intensity: 0.45 }), key: 'present', cooldownMs: 2_000, ...(v === 'answer' ? { earcon: true } : {}) };
    case 'uncertain':
      return v === 'error'
        ? { kind: 'uncertain', mood: tweak('uncertain', { valence: -0.6 }), key: 'uncertain', cooldownMs: 2_000, earcon: true }
        : { kind: 'uncertain', mood: tweak('uncertain'), key: 'uncertain', cooldownMs: 2_000, earcon: true };
    case 'celebrate':
      return { kind: 'celebrate', mood: tweak('celebrate', { intensity: Math.min(1, 0.5 + intent.intensity * 0.4) }), key: 'celebrate', cooldownMs: 2_500 };
    case 'warn':
      return { kind: 'warn', mood: tweak('warn'), key: 'warn', cooldownMs: 0, important: true };
    case 'play':
      // Owner-triggered gags get a sound; spontaneous habits only occasionally and softly.
      return intent.referenceId
        ? { kind: 'play', mood: tweak('play'), key: 'gag', cooldownMs: 4_000 }
        : { kind: 'play', mood: tweak('play', { intensity: 0.35, arousal: 0.6 }), key: 'habit', cooldownMs: 45_000 };
    case 'rest':
      return v === 'sleep' ? { kind: 'rest', mood: tweak('rest'), key: 'rest', cooldownMs: 30_000 } : null;
    case 'touch':
      // Stroking earns a purr (warmth, its own cooldown); a tickle giggles; a throw whoops.
      if (v === 'pet') return { kind: 'purr', mood: tweak('purr'), key: 'pet', cooldownMs: 40_000 };
      if (v === 'tickle') return { kind: 'celebrate', mood: tweak('celebrate', { arousal: 0.95, intensity: 0.55 }), key: 'tickle', cooldownMs: 3_000 };
      if (v === 'hold') return { kind: 'notice', mood: tweak('notice', { arousal: 0.7 }), key: 'hold', cooldownMs: 5_000 };
      // Caught in a hand: a small surprised sound; bursting free: a happy one.
      if (v === 'grasp') return { kind: 'notice', mood: tweak('notice', { arousal: 0.8, intensity: 0.45 }), key: 'hold', cooldownMs: 5_000 };
      if (v === 'escaped') return { kind: 'celebrate', mood: tweak('celebrate', { arousal: 0.85, intensity: 0.55 }), key: 'escaped', cooldownMs: 4_000 };
      // Landing on a palm: a small pleased sound; sliding off: a wobbly one.
      if (v === 'perch') return { kind: 'notice', mood: tweak('notice', { arousal: 0.45, intensity: 0.4 }), key: 'perch', cooldownMs: 8_000 };
      if (v === 'slipped') return { kind: 'play', mood: tweak('play', { intensity: 0.4 }), key: 'slipped', cooldownMs: 4_000 };
      if (v === 'flung') return { kind: 'celebrate', mood: tweak('celebrate', { arousal: 1, intensity: 0.7 }), key: 'flung', cooldownMs: 2_000 };
      if (v === 'unsquish') return { kind: 'play', mood: tweak('play', { intensity: 0.4 }), key: 'squish', cooldownMs: 3_000 };
      return null;
    case 'game':
      if (v === 'caught') return { kind: 'celebrate', mood: tweak('celebrate', { intensity: 0.5 }), key: 'game', cooldownMs: 1_000 };
      if (v === 'missed') return { kind: 'uncertain', mood: tweak('uncertain', { intensity: 0.4 }), key: 'game', cooldownMs: 1_000 };
      if (v === 'toss') return { kind: 'play', mood: tweak('play', { intensity: 0.35 }), key: 'game', cooldownMs: 1_000 };
      if (v === 'ready') return { kind: 'attend', mood: tweak('attend', { valence: 0.8 }), key: 'game', cooldownMs: 1_000 };
      return null;
    case 'idle':
    case 'music':
    case 'listen':
    case 'focus': // focus sessions stay silent
    case 'tune': // the microphone is open: never make a sound
    case 'guest': // the guest speaks for itself
      return null;
  }
}

/**
 * A little word that may stand in for the usual sound, here and there.
 * `roll` (0..1, deterministic per request) picks among options.
 */
export function wordFor(intent: ExpressionIntent, roll: number): { word: WordKind | SpokenConsonantWord; chance: number } | null {
  const v = intent.variant;
  switch (intent.kind) {
    case 'discover':
      if (v === 'none') return { word: 'hmm', chance: 0.3 };
      return { word: roll < 0.4 ? 'ooh' : roll < 0.75 ? 'wow' : 'yum', chance: 0.3 };
    case 'celebrate':
      return { word: 'wow', chance: 0.25 };
    case 'touch':
      return v === 'flung' ? { word: 'wow', chance: 0.35 } : null;
    case 'uncertain':
      // Something went wrong: usually "oops", sometimes "uh-oh".
      if (v === 'error') return { word: roll < 0.65 ? 'oops' : 'uh-oh', chance: 0.5 };
      return { word: 'huh', chance: 0.3 };
    case 'present':
      if (v === 'answer') return { word: 'ahh', chance: 0.25 };
      // Got it, doing that.
      if (v === 'acknowledge' || v === 'action') return { word: 'okay', chance: 0.35 };
      return null;
    case 'notice':
      return { word: 'ooh', chance: 0.15 };
    case 'think':
    case 'search':
      return { word: 'hmm', chance: 0.15 };
    default:
      return null;
  }
}

/**
 * Affection, here and there: a purr when booped or drifting off to sleep, a
 * little "mrrp" when greeted or called over. Warmth, so not humor-gated.
 */
export function affectionFor(intent: ExpressionIntent, roll: number): { kind: 'purr' | 'mrrp'; chance: number } | null {
  if (intent.kind === 'celebrate' && intent.reason === 'poked') return { kind: roll < 0.6 ? 'purr' : 'mrrp', chance: 0.4 };
  if (intent.kind === 'present' && intent.variant === 'greeting') return { kind: 'mrrp', chance: 0.3 };
  if (intent.kind === 'attend' && intent.reason === 'attention requested') return { kind: 'mrrp', chance: 0.2 };
  if (intent.kind === 'rest' && intent.variant === 'sleep') return { kind: 'purr', chance: 0.35 };
  return null;
}
/** Affection stays special: at most one every 40 s. */
export const AFFECTION_COOLDOWN_MS = 40_000;

/** Habits where a fart is the punchline (jet-propelled zoomies, a sleepy toot, the escape). */
const FART_HABITS = new Set(['zoomies', 'doze', 'escape']);
/** How likely a gross sound is at an eligible moment, and how rarely overall. */
const GROSS: Record<HumorFrequency, { chance: number; cooldownMs: number }> = {
  off: { chance: 0, cooldownMs: Infinity },
  low: { chance: 0.25, cooldownMs: 180_000 },
  normal: { chance: 0.5, cooldownMs: 60_000 },
};
/** Words stay occasional: at most one every 25 s. */
export const WORD_COOLDOWN_MS = 25_000;

export interface VoiceChannelOptions {
  seed: number;
  name: string;
  /** Runtime clock, ms (deterministic in tests and replays). */
  now: () => number;
  signature: () => VoiceSignature;
  /** Reason the channel must be silent right now, or null. */
  quiet: () => string | null;
  /** Voicing on/off (off by default; the owner turns it on). */
  enabled: () => boolean;
  emit: (u: VoiceUtterance, intent: ExpressionIntent) => void;
  /** Stop any sound in progress, now. */
  silence: () => void;
  /** Minimum gap between ordinary sounds, ms. */
  minGapMs?: number;
  /** Ordinary sounds allowed per rolling minute. */
  perMinute?: number;
  /** The director's humor setting; gross sounds need it on. */
  humor?: () => HumorFrequency;
}

export class MoteVoiceChannel implements IntentSink {
  private readonly last = new Map<string, number>();
  private recent: number[] = [];
  private lastAny = -Infinity;
  private lastWord = -Infinity;
  private lastGross = -Infinity;
  private lastAffection = -Infinity;
  private listeners = new Set<(d: VoiceDecision) => void>();
  lastDecision: VoiceDecision | null = null;

  constructor(private readonly o: VoiceChannelOptions) {}

  onDecision(l: (d: VoiceDecision) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  perform(intent: ExpressionIntent): void {
    // Going quiet is itself a decision: these always cut sound immediately.
    if ((intent.kind === 'rest' && intent.variant === 'privacy') || intent.kind === 'listen') this.o.silence();
    if (!this.o.enabled()) return;
    const choice = voiceFor(intent);
    if (!choice) return this.decide({ voiced: false, intent, reason: 'stays silent for this' });
    const quiet = this.o.quiet();
    if (quiet) return this.decide({ voiced: false, intent, reason: quiet });
    const now = this.o.now();
    const since = now - (this.last.get(choice.key) ?? -Infinity);
    if (since < choice.cooldownMs) return this.decide({ voiced: false, intent, reason: `cooldown (${choice.key})` });
    this.recent = this.recent.filter((t) => now - t < 60_000);
    if (!choice.important && !choice.earcon) {
      if (now - this.lastAny < (this.o.minGapMs ?? 900)) return this.decide({ voiced: false, intent, reason: 'too soon after the last sound' });
      if (this.recent.length >= (this.o.perMinute ?? 10)) return this.decide({ voiced: false, intent, reason: 'sound budget for this minute used' });
    }
    const seed = hash(intent.requestId) ^ this.o.seed;
    const utterance = this.flavor(intent, choice, seed, now);
    this.last.set(choice.key, now);
    this.lastAny = now;
    this.recent.push(now);
    this.o.emit(utterance, intent);
    this.decide({ voiced: true, intent, utterance });
  }

  /**
   * A saved note has landed in its place: the "filed" sound (an assistant sound, so always the
   * same). Same rules as any sound: off unless voicing is on, silent when quiet is required.
   */
  filed(): void {
    const intent: ExpressionIntent = { requestId: 'filed', kind: 'present', intensity: 0.5, variant: 'saved', reason: 'note filed away' };
    if (!this.o.enabled()) return;
    const quiet = this.o.quiet();
    if (quiet) return this.decide({ voiced: false, intent, reason: quiet });
    const now = this.o.now();
    if (now - (this.last.get('filed') ?? -Infinity) < 1_500) return this.decide({ voiced: false, intent, reason: 'cooldown (filed)' });
    const utterance = composeVoice('filed', INTENT_MOODS.filed, this.o.signature(), earconSeed('filed'), this.o.name);
    this.last.set('filed', now);
    this.lastAny = now;
    this.o.emit(utterance, intent);
    this.decide({ voiced: true, intent, utterance });
  }

  /** The usual sound, or now and then a word, or (humor permitting, rarely) something rude. */
  private flavor(intent: ExpressionIntent, choice: VoiceChoice, seed: number, now: number): VoiceUtterance {
    const sig = this.o.signature();
    const name = this.o.name;
    const roll = (salt: number) => ((Math.imul(seed ^ salt, 2654435761) >>> 0) % 10_000) / 10_000;
    const humor = this.o.humor?.() ?? 'low';
    const gross = GROSS[humor];
    const grossOk = (r: number) => r < gross.chance && now - this.lastGross >= gross.cooldownMs;
    if (choice.earcon) {
      // Always the same sound for the same outcome; now and then a little word after it.
      const sound = composeVoice(choice.kind, choice.mood, sig, earconSeed(`${choice.kind}:${choice.key}`), name);
      // Done: a timer or focus session finished ("DONE!", "TIME!"): "here it is", then "ta-da".
      if (intent.kind === 'present' && (intent.caption === 'DONE!' || intent.caption === 'TIME!') && now - this.lastWord >= WORD_COOLDOWN_MS) {
        this.lastWord = now;
        const tada = composeVoice('ta-da', INTENT_MOODS['ta-da'], sig, seed, name);
        return chainVoices(sound, tada, 120, `${sound.caption.replace(/\.$/, '')}, then ${tada.caption.slice(name.length + 1)}`);
      }
      // An answer: "here it is", then its gist babbled (its shape, never its words).
      if (intent.kind === 'present' && intent.variant === 'answer' && !intent.verdict && intent.message) {
        const gist = composeVoice('gist', INTENT_MOODS.gist, sig, seed, name, answerShape(intent.message));
        return chainVoices(sound, gist, 140, `${sound.caption.replace(/\.$/, '')}, then ${gist.caption.slice(name.length + 1)}`);
      }
      const w = wordFor(intent, roll(2));
      if (w && roll(3) < w.chance && now - this.lastWord >= WORD_COOLDOWN_MS) {
        this.lastWord = now;
        let word = composeVoice(w.word, { ...INTENT_MOODS[w.word], intensity: Math.min(1, choice.mood.intensity) }, sig, seed, name);
        if (w.word === 'yum' && grossOk(roll(4))) {
          this.lastGross = now;
          const burp = composeVoice('burp', INTENT_MOODS.burp, sig, seed + 1, name);
          word = chainVoices(word, burp, 350, `${name} says “yum”, then ${burp.caption.slice(name.length + 1, -1)}.`);
        }
        return chainVoices(sound, word, 180, `${sound.caption.replace(/\.$/, '')}, then ${word.caption.slice(name.length + 1)}`);
      }
      return sound;
    }

    if (intent.kind === 'play' && !intent.referenceId && FART_HABITS.has(intent.variant ?? '') && grossOk(roll(1))) {
      this.lastGross = now;
      return composeVoice('fart', INTENT_MOODS.fart, sig, seed, name);
    }
    const a = affectionFor(intent, roll(5));
    if (a && roll(6) < a.chance && now - this.lastAffection >= AFFECTION_COOLDOWN_MS) {
      this.lastAffection = now;
      return composeVoice(a.kind, INTENT_MOODS[a.kind], sig, seed, name);
    }
    const w = wordFor(intent, roll(2));
    if (w && roll(3) < w.chance && now - this.lastWord >= WORD_COOLDOWN_MS) {
      this.lastWord = now;
      const mood = { ...INTENT_MOODS[w.word], intensity: Math.min(1, choice.mood.intensity) };
      const word = composeVoice(w.word, mood, sig, seed, name);
      // Found something tasty: now and then, a satisfied burp.
      if (w.word === 'yum' && grossOk(roll(4))) {
        this.lastGross = now;
        const burp = composeVoice('burp', INTENT_MOODS.burp, sig, seed + 1, name);
        return chainVoices(word, burp, 350, `${name} says “yum”, then ${burp.caption.slice(name.length + 1, -1)}.`);
      }
      return word;
    }
    return composeVoice(choice.kind, choice.mood, sig, seed, name);
  }

  cancel(_requestId: string): void {
    // A replaced performance keeps its short sound; the next sound replaces it.
  }

  setFocus(_focus: FocusPoint | null): void {}

  private decide(d: VoiceDecision): void {
    this.lastDecision = d;
    this.listeners.forEach((l) => l(d));
  }
}

/** A fixed seed per assistant sound: the same every time, every session. */
function earconSeed(key: string): number {
  return hash(`earcon:${key}`);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
