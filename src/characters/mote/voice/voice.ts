import { createRng, type Rng } from '../../../core/rng';
import { boundUtterance, SOUND_LIMITS, type GrainWave, type SoundGrain, type Utterance } from '../../../communication/sound';

/**
 * Mote's proposed nonverbal voice (Voice Lab draft, not yet in the runtime).
 *
 * An utterance is a short phrase of syllables (chirp, whistle, blip, warble,
 * click, buzz, coo). Each syllable has a pitch contour, rhythm and envelope;
 * emotion shapes them the way intonation shapes speech. Mote then voices the
 * phrase as a swarm: every syllable is sung by many tiny overlapping grains.
 * A cohesive body gives a clean tone; a scattered one gets fizzy and
 * percussive. Deterministic for a given seed.
 */

export const VOICE_KINDS = [
  'wake',
  'notice',
  'attend',
  'think',
  'discover',
  'celebrate',
  'uncertain',
  'play',
  'warn',
  'rest',
  'idle',
] as const;
export type VoiceKind = (typeof VOICE_KINDS)[number];

/** What stays the same so Mote always sounds like Mote. Director-tunable. */
export interface VoiceSignature {
  /** Home pitch, Hz. */
  homeHz: number;
  /** 0 pure whistles … 1 buzzy and bright. */
  brightness: number;
  /** Size of each particle grain, ms. */
  grainMs: number;
  /** Overlapping grains per grain length (1 sparse … 6 dense). */
  density: number;
  /** Signature interval in semitones (Mote's two-note "motif"). */
  motif: number;
}

/** Transient emotional shaping of one utterance. */
export interface VoiceMood {
  /** -1 unhappy … 1 happy */
  valence: number;
  /** 0 calm/sleepy … 1 excited */
  arousal: number;
  /** 0 soft … 1 emphatic */
  intensity: number;
  /** 0 scattered swarm (fizzy) … 1 cohesive body (clean tone) */
  cohesion: number;
}

export type SyllableType = 'chirp' | 'whistle' | 'blip' | 'warble' | 'click' | 'buzz' | 'coo';

export interface Syllable {
  type: SyllableType;
  startMs: number;
  durMs: number;
  /** Contour: [position 0..1, semitones from home]. */
  pitch: Array<[number, number]>;
  gain: number;
  vibrato?: { depth: number; rate: number };
}

export interface VoiceUtterance extends Utterance {
  kind: VoiceKind;
  syllables: Syllable[];
}

export const DEFAULT_SIGNATURE: VoiceSignature = { homeHz: 760, brightness: 0.35, grainMs: 28, density: 3, motif: 5 };

export const SIGNATURE_RANGES: Record<keyof VoiceSignature, { min: number; max: number; step: number; label: string; hint: string }> = {
  homeHz: { min: 300, max: 1600, step: 10, label: 'Home pitch', hint: 'Hz. Where Mote’s voice sits.' },
  brightness: { min: 0, max: 1, step: 0.05, label: 'Brightness', hint: 'Pure whistles ↔ buzzy, robotic' },
  grainMs: { min: 10, max: 80, step: 1, label: 'Grain size', hint: 'ms per particle grain' },
  density: { min: 1, max: 6, step: 0.5, label: 'Density', hint: 'Overlapping grains: sparse ↔ smooth' },
  motif: { min: 2, max: 12, step: 1, label: 'Motif', hint: 'Signature interval, semitones' },
};

/** Default feeling of each intent; the Lab loads these when you pick one. */
export const INTENT_MOODS: Record<VoiceKind, VoiceMood> = {
  wake: { valence: 0.4, arousal: 0.35, intensity: 0.6, cohesion: 0.7 },
  notice: { valence: 0.3, arousal: 0.6, intensity: 0.55, cohesion: 0.75 },
  attend: { valence: 0.4, arousal: 0.6, intensity: 0.6, cohesion: 0.9 },
  think: { valence: 0, arousal: 0.35, intensity: 0.4, cohesion: 0.5 },
  discover: { valence: 0.7, arousal: 0.75, intensity: 0.7, cohesion: 0.8 },
  celebrate: { valence: 0.9, arousal: 0.95, intensity: 0.85, cohesion: 0.6 },
  uncertain: { valence: -0.2, arousal: 0.4, intensity: 0.5, cohesion: 0.55 },
  play: { valence: 0.6, arousal: 0.8, intensity: 0.7, cohesion: 0.45 },
  warn: { valence: -0.1, arousal: 0.6, intensity: 0.8, cohesion: 1 },
  rest: { valence: 0.1, arousal: 0.05, intensity: 0.4, cohesion: 0.85 },
  idle: { valence: 0.2, arousal: 0.2, intensity: 0.3, cohesion: 0.9 },
};

const DESCRIPTIONS: Record<VoiceKind, string> = {
  wake: 'a yawning rise into two bright blips',
  notice: 'a rising, questioning chirp',
  attend: 'a quick two-note “yes?”',
  think: 'soft ticking and burbling',
  discover: 'a climbing run ending in a ringing whistle',
  celebrate: 'a bouncing arpeggio with pops and a trill',
  uncertain: 'a wandering warble that ends on a question',
  play: 'a slide-whistle drop, a raspberry and a boing',
  warn: 'three firm, level beeps',
  rest: 'a long falling sigh',
  idle: 'a tiny hum',
};

// ── composition ────────────────────────────────────────────────────────────

type Add = (type: SyllableType, durMs: number, pitch: Array<[number, number]>, opts?: { gain?: number; vibrato?: { depth: number; rate: number } }) => void;

const TEMPLATES: Record<VoiceKind, (add: Add, gap: (ms: number) => void, r: Rng, m: number) => void> = {
  wake: (add, gap, _r, m) => {
    add('coo', 420, [[0, -5], [0.6, 2], [1, 4]], { gain: 0.7 });
    gap(90);
    add('blip', 70, [[0, 0], [1, 0]]);
    gap(50);
    add('blip', 100, [[0, m], [0.7, m], [1, m + 1]]);
  },
  notice: (add, gap, r) => {
    add('chirp', 120, [[0, -2], [1, 4]]);
    if (r.next() < 0.6) {
      gap(110);
      add('chirp', 95, [[0, 2], [1, 8]]);
    }
  },
  attend: (add, gap, _r, m) => {
    add('blip', 70, [[0, 0], [1, 0]]);
    gap(40);
    add('blip', 110, [[0, m], [0.7, m], [1, m + 1]]);
  },
  think: (add, gap, r) => {
    const n = 3 + r.int(3);
    for (let i = 0; i < n; i++) {
      add('click', 18, [[0, 10], [1, 10]], { gain: 0.5 });
      gap(r.range(60, 140));
      if (i === 1) {
        add('warble', 260, [[0, -6], [0.5, -4], [1, -6]], { gain: 0.45, vibrato: { depth: 0.6, rate: 9 } });
        gap(70);
      }
    }
  },
  discover: (add, gap, r) => {
    let p = -2;
    const steps = 3 + r.int(2);
    for (let i = 0; i < steps; i++) {
      add('blip', 65, [[0, p], [1, p]]);
      gap(30);
      p += 2 + r.int(2);
    }
    add('whistle', 300, [[0, p + 2], [0.8, p + 2], [1, p + 4]], { vibrato: { depth: 0.5, rate: 6 } });
  },
  celebrate: (add, gap, r) => {
    // Kept within about an octave: the director found a wider climb too shrill (2026-12-09).
    const arp = [0, 2, 4, 5, 7].slice(0, 4 + r.int(2));
    for (const [i, p] of arp.entries()) {
      add('chirp', 70, [[0, p - 1], [1, p + 1]]);
      gap(20);
      if (i % 2 === 1) {
        add('click', 14, [[0, 14], [1, 14]], { gain: 0.6 });
        gap(20);
      }
    }
    add('warble', 280, [[0, arp.at(-1)!], [1, arp.at(-1)! + 1]], { vibrato: { depth: 1, rate: 14 } });
  },
  uncertain: (add, gap) => {
    add('warble', 300, [[0, 2], [0.5, -2], [1, -1]], { vibrato: { depth: 0.4, rate: 7 } });
    gap(80);
    add('chirp', 160, [[0, -1], [1, 6]]);
  },
  play: (add, gap) => {
    add('whistle', 320, [[0, 12], [1, -5]]);
    gap(60);
    add('buzz', 140, [[0, -12], [1, -13]], { gain: 0.7 });
    gap(80);
    add('chirp', 180, [[0, -3], [0.3, 9], [1, 5]]);
  },
  warn: (add, gap) => {
    add('blip', 160, [[0, 0], [1, 0]]);
    gap(110);
    add('blip', 160, [[0, 0], [1, 0]]);
    gap(110);
    add('blip', 220, [[0, -3], [1, -3]]);
  },
  rest: (add, gap) => {
    add('coo', 700, [[0, 3], [0.4, 0], [1, -9]], { gain: 0.7 });
    gap(120);
    add('coo', 400, [[0, -8], [1, -12]], { gain: 0.35 });
  },
  idle: (add) => {
    add('coo', 260, [[0, 0], [0.5, 1.5], [1, 0]], { gain: 0.4 });
  },
};

/** Compose the phrase (syllables) for an intent: pure, seeded. */
export function composeSyllables(kind: VoiceKind, moodIn: VoiceMood, sigIn: VoiceSignature, seed: number): Syllable[] {
  const mood = sanitizeMood(moodIn);
  const sig = sanitizeSignature(sigIn);
  const r = createRng(seed).fork(VOICE_KINDS.indexOf(kind) + 1);
  const tempo = 1.25 - 0.5 * mood.arousal; // excited = faster
  const range = 0.7 + 0.7 * mood.arousal + 0.2 * mood.valence; // excited/happy = wider
  const lift = 2 * mood.valence + 3 * (mood.arousal - 0.5); // happy/excited = higher
  const out: Syllable[] = [];
  let at = 0;
  const add: Add = (type, durMs, pitch, opts = {}) => {
    const d = Math.max(8, durMs * tempo * r.range(0.88, 1.12));
    const nudge = type === 'click' ? 0 : r.range(-0.7, 0.7);
    out.push({
      type,
      startMs: at,
      durMs: d,
      pitch: pitch.map(([u, s]) => [u, s * range + lift + nudge]),
      gain: (opts.gain ?? 0.8) * (0.5 + 0.5 * mood.intensity),
      vibrato: opts.vibrato,
    });
    at += d;
  };
  const gap = (ms: number) => (at += ms * tempo * r.range(0.85, 1.15));
  TEMPLATES[kind](add, gap, r, sig.motif);
  // Endings carry the feeling: unhappy phrases sag, happy ones lift. Warnings stay level.
  const last = out.at(-1);
  if (last && last.type !== 'click' && kind !== 'warn') {
    const end = last.pitch.at(-1)!;
    end[1] += mood.valence < 0 ? 3 * mood.valence : 1.5 * mood.valence;
  }
  return out;
}

/** Voice a phrase as a swarm of grains. */
export function voiceGrains(syllables: Syllable[], moodIn: VoiceMood, sigIn: VoiceSignature, seed: number): SoundGrain[] {
  const mood = sanitizeMood(moodIn);
  const sig = sanitizeSignature(sigIn);
  const r = createRng(seed).fork(97);
  const scatter = 1 - mood.cohesion;
  const total = syllables.reduce((s, x) => s + x.durMs, 0);
  const baseStep = sig.grainMs / sig.density;
  // Keep the grain count bounded however dense the director makes it.
  const minStep = total / (SOUND_LIMITS.maxGrains * 0.9);
  const grains: SoundGrain[] = [];
  const hzAt = (semis: number) => sig.homeHz * 2 ** (semis / 12);
  for (const s of syllables) {
    const wave = waveFor(s.type, sig.brightness);
    if (s.type === 'click') {
      // Percussion: a few short noise grains, tighter when cohesive.
      const n = 2 + Math.round(sig.density / 2);
      for (let k = 0; k < n; k++) {
        grains.push({
          atMs: s.startMs + r.next() * (s.durMs + 10 * scatter),
          durMs: r.range(4, 10),
          hz: hzAt(contour(s.pitch, 0)) * r.range(0.8, 1.25),
          gain: s.gain * 0.9,
          pan: (r.next() - 0.5) * (0.3 + 1.2 * scatter),
          wave: 'noise',
          q: 6,
        });
      }
      continue;
    }
    const gMs = sig.grainMs * (s.type === 'blip' ? 0.8 : s.type === 'buzz' ? 0.6 : 1);
    const step = Math.max(gMs / sig.density, minStep, baseStep * 0.25);
    const atk = Math.min(12, s.durMs * 0.2);
    const rel = s.type === 'coo' || s.type === 'whistle' ? s.durMs * 0.3 : Math.min(25, s.durMs * 0.25);
    const level = (s.gain * WAVE_GAIN[wave]) / Math.sqrt(Math.max(1, gMs / step));
    for (let t = 0; t < s.durMs; t += step) {
      const tj = Math.max(0, Math.min(s.durMs - 1, t + (r.next() - 0.5) * step * 2 * scatter));
      const u = tj / s.durMs;
      const u2 = Math.min(1, (tj + gMs) / s.durMs);
      const vib = (tt: number) => (s.vibrato ? s.vibrato.depth * Math.sin((2 * Math.PI * s.vibrato.rate * (s.startMs + tt)) / 1000) : 0);
      const spread = (0.05 + 2.5 * scatter) * gauss(r);
      const env = Math.min(1, (tj + 1) / atk) * Math.min(1, (s.durMs - tj) / rel);
      const sparkle = r.next() < 0.3 * scatter;
      const semis = contour(s.pitch, u) + vib(tj) + spread;
      grains.push({
        atMs: s.startMs + tj,
        durMs: sparkle ? gMs * 0.5 : gMs,
        hz: hzAt(semis) * (sparkle ? 2 : 1),
        toHz: sparkle ? undefined : hzAt(contour(s.pitch, u2) + vib(tj + gMs) + spread),
        gain: Math.max(0, env) * level * (sparkle ? 0.6 : 1),
        pan: (r.next() - 0.5) * 2 * (0.08 + 0.8 * scatter),
        wave: sparkle ? 'noise' : wave,
        q: sparkle ? 8 : undefined,
      });
    }
  }
  return grains.sort((a, b) => a.atMs - b.atMs);
}

/** The whole utterance, bounded, with its readable caption. */
export function composeVoice(kind: VoiceKind, mood: VoiceMood, sig: VoiceSignature, seed: number, name = 'Mote'): VoiceUtterance {
  const syllables = composeSyllables(kind, mood, sig, seed);
  const grains = voiceGrains(syllables, mood, sig, seed);
  const end = Math.max(0, ...grains.map((g) => g.atMs + g.durMs), ...syllables.map((s) => s.startMs + s.durMs));
  const u = boundUtterance({ kind, grains, durationMs: end, caption: captionFor(kind, mood, name) });
  return { ...u, kind, syllables };
}

export function captionFor(kind: VoiceKind, moodIn: VoiceMood, name = 'Mote'): string {
  const m = sanitizeMood(moodIn);
  const feel =
    m.valence > 0.3 && m.arousal > 0.6
      ? 'delighted'
      : m.valence > 0.3
        ? 'content'
        : m.valence < -0.3 && m.arousal > 0.6
          ? 'alarmed'
          : m.valence < -0.3
            ? 'glum'
            : m.arousal > 0.7
              ? 'excited'
              : m.arousal < 0.25
                ? 'sleepy'
                : 'steady';
  const texture = m.cohesion < 0.4 ? ', fizzy' : '';
  return `${name} makes ${DESCRIPTIONS[kind]} (${feel}${texture}).`;
}

// ── helpers ────────────────────────────────────────────────────────────────

const WAVE_GAIN: Record<GrainWave, number> = { sine: 1, triangle: 0.8, square: 0.35, sawtooth: 0.35, noise: 1.2 };

function waveFor(type: SyllableType, brightness: number): GrainWave {
  switch (type) {
    case 'click':
      return 'noise';
    case 'buzz':
      return 'sawtooth';
    case 'blip':
      return brightness < 0.5 ? 'triangle' : 'square';
    case 'warble':
      return 'triangle';
    case 'chirp':
      return brightness < 0.3 ? 'sine' : 'triangle';
    default:
      return brightness > 0.6 ? 'triangle' : 'sine';
  }
}

function contour(points: Array<[number, number]>, u: number): number {
  if (u <= points[0]![0]) return points[0]![1];
  for (let i = 1; i < points.length; i++) {
    const [u1, s1] = points[i]!;
    const [u0, s0] = points[i - 1]!;
    if (u <= u1) return s0 + ((s1 - s0) * (u - u0)) / Math.max(1e-6, u1 - u0);
  }
  return points.at(-1)![1];
}

/** Roughly normal, bounded to ±3 (sum of uniforms). */
function gauss(r: Rng): number {
  return (r.next() + r.next() + r.next() - 1.5) * 2;
}

const clamp = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

export function sanitizeMood(m: Partial<VoiceMood> | null | undefined): VoiceMood {
  return {
    valence: clamp(m?.valence, -1, 1, 0),
    arousal: clamp(m?.arousal, 0, 1, 0.5),
    intensity: clamp(m?.intensity, 0, 1, 0.5),
    cohesion: clamp(m?.cohesion, 0, 1, 0.8),
  };
}

export function sanitizeSignature(s: unknown): VoiceSignature {
  const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SIGNATURE };
  for (const k of Object.keys(SIGNATURE_RANGES) as Array<keyof VoiceSignature>) {
    out[k] = clamp(o[k], SIGNATURE_RANGES[k].min, SIGNATURE_RANGES[k].max, DEFAULT_SIGNATURE[k]);
  }
  return out;
}
