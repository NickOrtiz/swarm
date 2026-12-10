import type { ExpressionIntent, FocusPoint, IntentSink } from '../../../core';
import { composeVoice, INTENT_MOODS, type VoiceKind, type VoiceMood, type VoiceSignature, type VoiceUtterance } from './voice';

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
}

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
      return { kind: 'attend', mood: tweak('attend'), key: 'attend', cooldownMs: 3_000 };
    case 'think':
      return { kind: 'think', mood: tweak('think'), key: 'think', cooldownMs: 6_000 };
    case 'search':
      return { kind: 'think', mood: tweak('think', v === 'external' ? { arousal: 0.55 } : {}), key: 'think', cooldownMs: 6_000 };
    case 'discover':
      return v === 'none'
        ? { kind: 'uncertain', mood: tweak('uncertain', { valence: -0.4, arousal: 0.3 }), key: 'discover', cooldownMs: 2_000 }
        : { kind: 'discover', mood: tweak('discover'), key: 'discover', cooldownMs: 2_000 };
    case 'present':
      if (v === 'joke') return { kind: 'play', mood: tweak('play'), key: 'present', cooldownMs: 2_000 };
      if (v === 'drumroll') return { kind: 'think', mood: tweak('think', { arousal: 0.7, intensity: 0.6 }), key: 'present', cooldownMs: 2_000 };
      if (v === 'oracle') return { kind: 'discover', mood: tweak('discover', { arousal: 0.5 }), key: 'present', cooldownMs: 2_000 };
      if (v === 'greeting') return { kind: 'attend', mood: tweak('attend', { valence: 0.8, arousal: 0.75 }), key: 'present', cooldownMs: 2_000 };
      if (v === 'acknowledge' || v === 'action') return { kind: 'attend', mood: tweak('attend', { valence: 0.5, arousal: 0.4, intensity: 0.45 }), key: 'present', cooldownMs: 2_000 };
      // An answer usually follows a voiced discovery: a soft "here".
      return { kind: 'idle', mood: tweak('idle', { valence: 0.4, arousal: 0.45, intensity: 0.45 }), key: 'present', cooldownMs: 2_000 };
    case 'uncertain':
      return v === 'error'
        ? { kind: 'uncertain', mood: tweak('uncertain', { valence: -0.6 }), key: 'uncertain', cooldownMs: 2_000 }
        : { kind: 'uncertain', mood: tweak('uncertain'), key: 'uncertain', cooldownMs: 2_000 };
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
    case 'idle':
    case 'music':
    case 'listen':
      return null;
  }
}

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
}

export class MoteVoiceChannel implements IntentSink {
  private readonly last = new Map<string, number>();
  private recent: number[] = [];
  private lastAny = -Infinity;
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
    if (!choice.important) {
      if (now - this.lastAny < (this.o.minGapMs ?? 900)) return this.decide({ voiced: false, intent, reason: 'too soon after the last sound' });
      if (this.recent.length >= (this.o.perMinute ?? 10)) return this.decide({ voiced: false, intent, reason: 'sound budget for this minute used' });
    }
    const mood = { ...choice.mood, intensity: Math.min(1, choice.mood.intensity) };
    const utterance = composeVoice(choice.kind, mood, this.o.signature(), hash(intent.requestId) ^ this.o.seed, this.o.name);
    this.last.set(choice.key, now);
    this.lastAny = now;
    this.recent.push(now);
    this.o.emit(utterance, intent);
    this.decide({ voiced: true, intent, utterance });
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

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
