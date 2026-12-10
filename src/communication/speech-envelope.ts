/**
 * A loudness curve for spoken text, so a speaking character can light up and
 * move in time with its words.
 *
 * Browsers don't expose the audio of synthesized speech, so the level can't
 * be measured. Instead it is predicted from the text: words are split into
 * syllables (vowel groups), each syllable is a quick rise and fall (stressed
 * ones louder), punctuation leaves real pauses, and each sentence trails off
 * a little. When the voice reports where it is (word boundary events), the
 * curve re-anchors to that word, so it stays in step with what you hear.
 * Pure and deterministic.
 */

export interface PlannedWord {
  /** Character offset in the text (matches speech boundary events). */
  charIndex: number;
  syllables: number;
  /** Start and length in ms on the self-timed plan. */
  startMs: number;
  durMs: number;
  /** Relative loudness of this word (content words louder, short function words softer). */
  weight: number;
  /** Sentence-final words trail off. */
  final: boolean;
}

export interface SpeechPlan {
  words: PlannedWord[];
  durationMs: number;
}

/** Typical syllable length at rate 1. */
const SYLLABLE_MS = 175;
const GAP_MS = 45;
const PAUSE_MS: Record<string, number> = { ',': 230, ';': 300, ':': 300, '.': 480, '?': 480, '!': 480, '…': 480 };
const FUNCTION_WORDS = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'it', 'i', 'as', 'at', 'by', 'so', 'be']);

export function syllablesIn(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return /\d/.test(word) ? Math.max(1, word.replace(/\D/g, '').length) : 1;
  const groups = w.replace(/e$/, '').match(/[aeiouy]+/g)?.length ?? 1;
  return Math.max(1, Math.min(6, groups));
}

export function planSpeech(text: string, rate = 1): SpeechPlan {
  const syl = SYLLABLE_MS / Math.max(0.5, rate);
  const words: PlannedWord[] = [];
  let t = 0;
  for (const m of text.matchAll(/\S+/g)) {
    const raw = m[0];
    const core = raw.replace(/[“”"'()[\]]/g, '');
    const n = syllablesIn(core);
    const durMs = n * syl;
    const bare = core.toLowerCase().replace(/[^a-z]/g, '');
    const punct = /[,.;:?!…]$/.exec(core)?.[0] ?? '';
    words.push({ charIndex: m.index!, syllables: n, startMs: t, durMs, weight: FUNCTION_WORDS.has(bare) ? 0.6 : 1, final: /[.?!…]/.test(punct) });
    t += durMs + GAP_MS + (PAUSE_MS[punct] ?? 0);
  }
  return { words, durationMs: t };
}

/** Loudness 0..1 of word `w` at `ms` into it. Each syllable rises fast and falls slower; the first is stressed. */
export function wordLevel(w: PlannedWord, ms: number): number {
  if (ms < 0 || ms >= w.durMs) return 0;
  const sylMs = w.durMs / w.syllables;
  const k = Math.floor(ms / sylMs);
  const u = (ms - k * sylMs) / sylMs;
  const shape = u < 0.25 ? u / 0.25 : Math.pow(1 - (u - 0.25) / 0.75, 1.4);
  const stress = k === 0 ? 1 : 0.72 + 0.1 * ((k * 7 + w.charIndex) % 3);
  const trail = w.final ? 1 - 0.35 * (ms / w.durMs) : 1;
  return Math.max(0, Math.min(1, shape * stress * w.weight * trail));
}

/**
 * Follows a plan in time. Without boundary events it runs on its own clock;
 * with them, each reported word restarts the curve at that word.
 */
export class SpeechFollower {
  private anchorWord = 0;
  private anchorAt: number;

  constructor(
    readonly plan: SpeechPlan,
    startAt: number,
  ) {
    this.anchorAt = startAt;
  }

  /** The voice says it has reached the word at this character offset. */
  wordAt(charIndex: number, now: number): void {
    let i = this.plan.words.findIndex((w) => w.charIndex >= charIndex);
    if (i < 0) i = this.plan.words.length - 1;
    if (i < 0) return;
    this.anchorWord = i;
    this.anchorAt = now;
  }

  /** Loudness 0..1 at `now`. */
  level(now: number): number {
    const words = this.plan.words;
    const base = words[this.anchorWord];
    if (!base) return 0;
    const t = now - this.anchorAt + base.startMs;
    // Find the word playing at plan time t (from the anchor on).
    for (let i = this.anchorWord; i < words.length; i++) {
      const w = words[i]!;
      if (t < w.startMs) return 0;
      if (t < w.startMs + w.durMs) return wordLevel(w, t - w.startMs);
    }
    return 0;
  }

  /** Plan time remaining after `now` (self-timed). */
  remainingMs(now: number): number {
    const base = this.plan.words[this.anchorWord];
    if (!base) return 0;
    return Math.max(0, this.plan.durationMs - (now - this.anchorAt + base.startMs));
  }
}
