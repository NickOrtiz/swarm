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

/** Intent sounds (chirps, whistles, blips). */
export const INTENT_SOUNDS = [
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
/** Little robot words, WALL-E style: used here and there, never sentences. */
export const WORD_SOUNDS = ['wow', 'ooh', 'ahh', 'yum', 'huh', 'uh-oh', 'hmm'] as const;
/** Gross-out comedy. Gated by the humor setting; never in serious moments. */
export const SILLY_SOUNDS = ['fart', 'burp'] as const;
/** Affection: a purr and a little greeting trill. Warmth, not comedy (not humor-gated). */
export const AFFECTION_SOUNDS = ['purr', 'mrrp'] as const;
export const VOICE_KINDS = [...INTENT_SOUNDS, ...WORD_SOUNDS, ...AFFECTION_SOUNDS, ...SILLY_SOUNDS] as const;
export type VoiceKind = (typeof VOICE_KINDS)[number];
export type WordKind = (typeof WORD_SOUNDS)[number];
export const VOICE_GROUPS: ReadonlyArray<{ label: string; kinds: readonly VoiceKind[] }> = [
  { label: 'Intents', kinds: INTENT_SOUNDS },
  { label: 'Words (here and there)', kinds: WORD_SOUNDS },
  { label: 'Affection', kinds: AFFECTION_SOUNDS },
  { label: 'Silly (humor setting)', kinds: SILLY_SOUNDS },
];
const isSilly = (k: VoiceKind) => (SILLY_SOUNDS as readonly string[]).includes(k);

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

export type SyllableType = 'chirp' | 'whistle' | 'blip' | 'warble' | 'click' | 'buzz' | 'coo' | 'vowel' | 'flap';

/** First two formants, Hz (adult reference values; Mote scales them for a small body). */
type Vowel = readonly [number, number];
const V = {
  a: [800, 1200],
  o: [500, 850],
  u: [330, 800],
  uh: [650, 1250],
  i: [300, 2300],
  w: [300, 650],
  m: [250, 1100],
} as const satisfies Record<string, Vowel>;
/** Small creature, small vocal tract: formants a little higher than an adult's. */
const SMALL = 1.12;

export interface Syllable {
  type: SyllableType;
  startMs: number;
  durMs: number;
  /** Contour: [position 0..1, semitones from home]. */
  pitch: Array<[number, number]>;
  gain: number;
  vibrato?: { depth: number; rate: number };
  /** vowel/flap: vowel over time, [position, F1, F2]. */
  formants?: Array<[number, number, number]>;
  /** Formant scale (SMALL by default; a burp uses a bigger "throat"). */
  tract?: number;
  /** Loudness contour, [position, 0..1] (consonants are quieter). */
  amp?: Array<[number, number]>;
  /** Breath (h) share of the sound, [position, 0..1]. */
  breath?: Array<[number, number]>;
  /** flap: pulse rate over time, [position, pulses/s], timing irregularity 0..1, loudness roughness 0..1 (default 0.45) and pulse width as a share of the gap (default 0.8: separate flaps; >1 overlaps into a continuous flutter). */
  pulse?: { hz: Array<[number, number]>; jitter: number; roughness?: number; width?: number };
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

/** Default feeling of each sound; the Lab loads these when you pick one. */
export const INTENT_MOODS: Record<VoiceKind, VoiceMood> = {
  wow: { valence: 0.7, arousal: 0.7, intensity: 0.7, cohesion: 0.85 },
  ooh: { valence: 0.5, arousal: 0.45, intensity: 0.6, cohesion: 0.85 },
  ahh: { valence: 0.5, arousal: 0.3, intensity: 0.55, cohesion: 0.85 },
  yum: { valence: 0.8, arousal: 0.55, intensity: 0.6, cohesion: 0.85 },
  huh: { valence: -0.1, arousal: 0.5, intensity: 0.55, cohesion: 0.8 },
  'uh-oh': { valence: -0.5, arousal: 0.45, intensity: 0.6, cohesion: 0.8 },
  hmm: { valence: 0, arousal: 0.25, intensity: 0.45, cohesion: 0.85 },
  purr: { valence: 0.7, arousal: 0.1, intensity: 0.5, cohesion: 0.9 },
  mrrp: { valence: 0.7, arousal: 0.5, intensity: 0.55, cohesion: 0.85 },
  fart: { valence: 0.3, arousal: 0.6, intensity: 0.7, cohesion: 0.6 },
  burp: { valence: 0.3, arousal: 0.4, intensity: 0.7, cohesion: 0.6 },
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

/** What the sound is, as a verb phrase (the caption is "Mote <phrase> (<feeling>)."). */
const DESCRIPTIONS: Record<VoiceKind, string> = {
  wake: 'makes a yawning rise into two bright blips',
  notice: 'makes a rising, questioning chirp',
  attend: 'makes a quick two-note “yes?”',
  think: 'makes soft ticking and burbling',
  discover: 'makes a climbing run ending in a ringing whistle',
  celebrate: 'makes a bouncing arpeggio with pops and a trill',
  uncertain: 'makes a wandering warble that ends on a question',
  play: 'makes a slide-whistle drop, a raspberry and a boing',
  warn: 'makes three firm, level beeps',
  rest: 'makes a long falling sigh',
  idle: 'makes a tiny hum',
  wow: 'says “wow”',
  ooh: 'says “ooh”',
  ahh: 'says “ahh”',
  yum: 'says “yum”',
  huh: 'says “huh?”',
  'uh-oh': 'says “uh-oh”',
  hmm: 'goes “hmm”',
  purr: 'purrs',
  mrrp: 'gives a little “mrrp”',
  fart: 'farts',
  burp: 'burps',
};

// ── composition ────────────────────────────────────────────────────────────

interface AddOpts {
  gain?: number;
  vibrato?: { depth: number; rate: number };
  /** Pitch contour is relative to this many semitones from home (words sit lower). */
  center?: number;
  /** Fixed pitch: not shaped by mood (gross sounds are what they are). */
  fixed?: boolean;
  formants?: Array<[number, number, number]>;
  tract?: number;
  amp?: Array<[number, number]>;
  breath?: Array<[number, number]>;
  pulse?: { hz: Array<[number, number]>; jitter: number; roughness?: number; width?: number };
}
type Add = (type: SyllableType, durMs: number, pitch: Array<[number, number]>, opts?: AddOpts) => void;
/** A template may return a more specific description (e.g. which kind of fart). */
type Template = (add: Add, gap: (ms: number) => void, r: Rng, m: number, st: (hz: number) => number) => string | void;

/** Words sit about an octave and a half below the chirps: a small robot's speaking voice. */
const WORD_CENTER = -19;
const f = (u: number, v: Vowel): [number, number, number] => [u, v[0], v[1]];

const TEMPLATES: Record<VoiceKind, Template> = {
  wow: (add) =>
    add('vowel', 650, [[0, -1], [0.35, 4], [1, -3]], {
      center: WORD_CENTER,
      formants: [f(0, V.w), f(0.25, V.a), f(0.7, V.a), f(1, V.u)],
      amp: [[0, 0.35], [0.2, 1], [0.8, 1], [1, 0.6]],
    }),
  ooh: (add) =>
    add('vowel', 750, [[0, 0], [0.45, 5], [1, 1]], {
      center: WORD_CENTER,
      formants: [f(0, V.o), f(0.3, V.u), f(1, V.u)],
      amp: [[0, 0.3], [0.2, 1], [0.85, 0.9], [1, 0.4]],
    }),
  ahh: (add) =>
    add('vowel', 650, [[0, 4], [1, -4]], {
      center: WORD_CENTER,
      formants: [f(0, V.a), f(1, V.a)],
      breath: [[0, 0.5], [0.12, 0], [1, 0]],
      amp: [[0, 0.5], [0.15, 1], [1, 0.5]],
    }),
  yum: (add, gap, r) => {
    const yum = (dur: number, lift: number) =>
      add('vowel', dur, [[0, 2 + lift], [0.5, 3 + lift], [1, -1 + lift]], {
        center: WORD_CENTER,
        formants: [f(0, V.i), f(0.18, V.i), f(0.3, V.uh), f(0.65, V.uh), f(0.78, V.m), f(1, V.m)],
        amp: [[0, 0.5], [0.15, 1], [0.65, 1], [0.78, 0.45], [1, 0.35]],
      });
    yum(520, 0);
    if (r.next() < 0.4) {
      gap(60);
      yum(380, -2);
      return 'says “yum yum”';
    }
  },
  huh: (add) =>
    add('vowel', 380, [[0, -2], [0.4, -1], [1, 7]], {
      center: WORD_CENTER,
      formants: [f(0, V.uh), f(1, V.uh)],
      breath: [[0, 1], [0.2, 1], [0.3, 0], [1, 0]],
      amp: [[0, 0.6], [0.25, 1], [1, 0.9]],
    }),
  'uh-oh': (add, gap) => {
    add('vowel', 220, [[0, 2], [1, 2.5]], {
      center: WORD_CENTER,
      formants: [f(0, V.uh), f(1, V.uh)],
      amp: [[0, 0.5], [0.15, 1], [0.85, 1], [1, 0.2]],
    });
    gap(50);
    add('vowel', 380, [[0, 0], [1, -3]], {
      center: WORD_CENTER,
      formants: [f(0, V.o), f(1, [400, 800])],
      amp: [[0, 0.6], [0.1, 1], [1, 0.5]],
    });
  },
  hmm: (add) =>
    add('vowel', 600, [[0, 0], [0.5, 1.5], [1, -0.5]], {
      center: WORD_CENTER,
      formants: [f(0, V.m), f(1, V.m)],
      amp: [[0, 0.4], [0.15, 0.75], [0.85, 0.75], [1, 0.3]],
    }),
  purr: (add, _gap, r, _m, st) => {
    // A soft closed-mouth rumble pulsing ~26 times a second: louder on the
    // "exhale", a touch quicker and higher on the "inhale".
    const v = r.int(3);
    const breaths = v === 0 ? 1 : 2;
    const dur = v === 0 ? 1100 : v === 1 ? 1800 : 2400;
    const half = 1 / breaths;
    const amp: Array<[number, number]> = [[0, 0.15]];
    const pitch: Array<[number, number]> = [];
    const rate: Array<[number, number]> = [];
    for (let b = 0; b < breaths; b++) {
      const o = b * half;
      amp.push([o + half * 0.15, 0.9], [o + half * 0.55, 0.8], [o + half * 0.62, 0.3], [o + half * 0.72, 0.6], [o + half * 0.95, 0.5]);
      pitch.push([o, st(110)], [o + half * 0.6, st(100)], [o + half * 0.65, st(118)], [o + half, st(112)]);
      rate.push([o, 26], [o + half * 0.6, 25], [o + half * 0.65, 30], [o + half, 29]);
    }
    amp.push([1, 0.05]);
    add('flap', dur, pitch, { fixed: true, gain: 0.55, pulse: { hz: rate, jitter: 0.12, roughness: 0.08, width: 1.3 }, formants: [f(0, V.m), f(1, V.m)], amp });
    return v === 0 ? 'purrs softly' : v === 1 ? 'purrs' : 'purrs contentedly';
  },
  mrrp: (add, gap, r, _m, st) => {
    // A rolled, rising little trill: the cat's "hello".
    add('flap', 260, [[0, st(220)], [0.6, st(300)], [1, st(340)]], {
      fixed: true,
      gain: 0.7,
      pulse: { hz: [[0, 38], [1, 46]], jitter: 0.15 },
      formants: [f(0, V.m), f(0.35, V.uh), f(1, V.o)],
      amp: [[0, 0.3], [0.2, 1], [0.85, 0.9], [1, 0.2]],
    });
    if (r.next() < 0.35) {
      gap(70);
      add('flap', 170, [[0, st(280)], [1, st(360)]], {
        fixed: true,
        gain: 0.55,
        pulse: { hz: [[0, 44], [1, 48]], jitter: 0.15 },
        formants: [f(0, V.m), f(1, V.uh)],
        amp: [[0, 0.3], [0.25, 1], [1, 0.3]],
      });
      return 'gives a little “mrrp-mrrp”';
    }
  },
  fart: (add, gap, r, _m, st) => {
    const pfft = () => add('click', 40, [[0, st(1400)], [1, st(1400)]], { gain: 0.35, fixed: true });
    const v = r.int(4);
    if (v === 0) {
      add('flap', 260, [[0, st(150)], [1, st(135)]], { fixed: true, pulse: { hz: [[0, 38], [1, 32]], jitter: 0.2 }, amp: [[0, 0.6], [0.1, 1], [1, 0.3]] });
      return 'lets out a tiny toot';
    }
    if (v === 1) {
      add('flap', 700, [[0, st(95)], [1, st(75)]], { fixed: true, pulse: { hz: [[0, 22], [1, 34]], jitter: 0.35 }, amp: [[0, 0.7], [0.1, 1], [0.8, 0.8], [1, 0.2]] });
      pfft();
      return 'lets out a long brrrt';
    }
    if (v === 2) {
      add('flap', 650, [[0, st(260)], [0.5, st(360)], [1, st(240)]], { fixed: true, pulse: { hz: [[0, 55], [1, 70]], jitter: 0.25 }, amp: [[0, 0.5], [0.15, 1], [1, 0.4]] });
      return 'lets out a squeaky one';
    }
    for (const hz of [120, 105, 90]) {
      add('flap', 120, [[0, st(hz)], [1, st(hz * 0.9)]], { fixed: true, pulse: { hz: [[0, 30], [1, 26]], jitter: 0.3 }, amp: [[0, 0.7], [0.2, 1], [1, 0.4]] });
      gap(60);
    }
    pfft();
    return 'lets out a fluttery fart';
  },
  burp: (add, _gap, r, _m, st) => {
    const v = r.int(3);
    const [dur, hz, desc] = v === 0 ? [350, 130, 'lets out a little burp'] : v === 1 ? [600, 105, 'burps'] : [900, 85, 'does a big, rumbly burp'];
    add('flap', dur, [[0, st(hz)], [0.3, st(hz * 1.05)], [1, st(hz * 0.85)]], {
      fixed: true,
      tract: 0.85,
      pulse: { hz: [[0, 48], [1, 40]], jitter: 0.5 },
      formants: [f(0, [700, 1100]), f(0.3, V.a), f(1, V.uh)],
      amp: [[0, 0.4], [0.1, 1], [0.7, 0.9], [1, 0.2]],
    });
    return desc;
  },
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
  return composePhrase(kind, moodIn, sigIn, seed).syllables;
}

function composePhrase(kind: VoiceKind, moodIn: VoiceMood, sigIn: VoiceSignature, seed: number): { syllables: Syllable[]; description?: string } {
  const mood = sanitizeMood(moodIn);
  const sig = sanitizeSignature(sigIn);
  const r = createRng(seed).fork(VOICE_KINDS.indexOf(kind) + 1);
  const tempo = 1.25 - 0.5 * mood.arousal; // excited = faster
  const range = 0.7 + 0.7 * mood.arousal + 0.2 * mood.valence; // excited/happy = wider
  const lift = 2 * mood.valence + 3 * (mood.arousal - 0.5); // happy/excited = higher
  const out: Syllable[] = [];
  let at = 0;
  const add: Add = (type, durMs, pitch, opts = {}) => {
    const fixed = opts.fixed ?? false;
    const d = Math.max(8, durMs * (fixed ? 1 : tempo) * r.range(0.88, 1.12));
    const nudge = type === 'click' || fixed ? 0 : r.range(-0.7, 0.7);
    const c = opts.center ?? 0;
    out.push({
      type,
      startMs: at,
      durMs: d,
      pitch: pitch.map(([u, s]) => [u, fixed ? s : c + s * range + lift + nudge]),
      gain: (opts.gain ?? 0.8) * (0.5 + 0.5 * mood.intensity),
      vibrato: opts.vibrato,
      ...(opts.formants ? { formants: opts.formants } : {}),
      ...(opts.tract ? { tract: opts.tract } : {}),
      ...(opts.amp ? { amp: opts.amp } : {}),
      ...(opts.breath ? { breath: opts.breath } : {}),
      ...(opts.pulse ? { pulse: opts.pulse } : {}),
    });
    at += d;
  };
  const gap = (ms: number) => (at += ms * tempo * r.range(0.85, 1.15));
  const st = (hz: number) => 12 * Math.log2(hz / sig.homeHz);
  const description = TEMPLATES[kind](add, gap, r, sig.motif, st) ?? undefined;
  // Endings carry the feeling: unhappy phrases sag, happy ones lift. Warnings stay level.
  const last = out.at(-1);
  if (last && last.type !== 'click' && last.type !== 'flap' && kind !== 'warn' && !isSilly(kind)) {
    const end = last.pitch.at(-1)!;
    end[1] += mood.valence < 0 ? 3 * mood.valence : 1.5 * mood.valence;
  }
  return { syllables: out, description };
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
    if (s.type === 'flap') {
      grains.push(...flapGrains(s, sig, r, scatter));
      continue;
    }
    if (s.type === 'vowel') {
      grains.push(...vowelGrains(s, sig, r, scatter, minStep));
      continue;
    }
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

/** A word or gross sound: a buzz shaped into vowels, grain by grain. */
function vowelGrains(s: Syllable, sig: VoiceSignature, r: Rng, scatter: number, minStep: number): SoundGrain[] {
  const out: SoundGrain[] = [];
  const gMs = sig.grainMs;
  const step = Math.max(gMs / sig.density, minStep);
  const atk = Math.min(20, s.durMs * 0.15);
  const rel = Math.min(60, s.durMs * 0.25);
  const level = (s.gain * 0.6) / Math.sqrt(Math.max(1, gMs / step));
  const tract = s.tract ?? SMALL;
  for (let t = 0; t < s.durMs; t += step) {
    const tj = Math.max(0, Math.min(s.durMs - 1, t + (r.next() - 0.5) * step * 2 * scatter));
    const u = tj / s.durMs;
    const env = Math.max(0, Math.min(1, (tj + 1) / atk) * Math.min(1, (s.durMs - tj) / rel)) * contour(s.amp ?? [[0, 1]], u);
    const semis = contour(s.pitch, u) + (0.05 + 1.2 * scatter) * gauss(r);
    const hz = sig.homeHz * 2 ** (semis / 12);
    const fm = formantsAt(s, u, tract);
    const br = s.breath ? contour(s.breath, u) : 0;
    const pan = (r.next() - 0.5) * 2 * (0.06 + 0.6 * scatter);
    if (br < 0.95) out.push({ atMs: s.startMs + tj, durMs: gMs, hz, toHz: hz * 2 ** (((contour(s.pitch, Math.min(1, u + gMs / s.durMs)) - contour(s.pitch, u)) / 12)), gain: env * level * (1 - br), pan, wave: 'sawtooth', formants: fm });
    if (br > 0.05) out.push({ atMs: s.startMs + tj, durMs: gMs, hz: fm[1]!.hz, gain: env * level * br * 1.4, pan, wave: 'noise', formants: fm.map((x) => ({ ...x, q: x.q * 0.6 })) });
    if (r.next() < 0.25 * scatter) out.push({ atMs: s.startMs + tj, durMs: gMs * 0.5, hz: hz * 4, gain: env * level * 0.5, pan, wave: 'noise', q: 8 });
  }
  return out;
}

/** A buzzing pulse train: lips (a fart) or a throat (a burp, with vowel formants). */
function flapGrains(s: Syllable, sig: VoiceSignature, r: Rng, scatter: number): SoundGrain[] {
  const out: SoundGrain[] = [];
  const pulse = s.pulse ?? { hz: [[0, 30]], jitter: 0.3 };
  let t = 0;
  while (t < s.durMs) {
    const u = t / s.durMs;
    const rate = Math.max(8, contour(pulse.hz, u) * (1 + (r.next() - 0.5) * pulse.jitter * (1 + scatter)));
    const interval = 1000 / rate;
    const hz = sig.homeHz * 2 ** (contour(s.pitch, u) / 12);
    const rough = pulse.roughness ?? 0.45;
    const a = contour(s.amp ?? [[0, 1]], u) * r.range(1 - rough, 1) * s.gain;
    const fm = s.formants
      ? formantsAt(s, u, s.tract ?? SMALL)
      : [
          { hz: 160, q: 0.8, gain: 1 },
          { hz: 420, q: 2, gain: 0.5 },
        ];
    const pan = (r.next() - 0.5) * (0.1 + 0.6 * scatter);
    const width = pulse.width ?? 0.8;
    out.push({ atMs: s.startMs + t, durMs: width > 1 ? interval * width : Math.min(interval * width, 30), hz, toHz: hz * 0.92, gain: a * 0.9, pan, wave: 'sawtooth', formants: fm });
    if (r.next() < 0.5) out.push({ atMs: s.startMs + t, durMs: Math.min(interval, 30), hz: s.formants ? fm[0]!.hz : 300, gain: a * 0.35, pan, wave: 'noise', q: 1 });
    t += interval;
  }
  return out;
}

function formantsAt(s: Syllable, u: number, tract: number) {
  const fs = s.formants ?? [[0, ...V.uh]];
  const f1 = contour(fs.map(([p, a]) => [p, a] as [number, number]), u) * tract;
  const f2 = contour(fs.map(([p, , b]) => [p, b] as [number, number]), u) * tract;
  return [
    { hz: f1, q: 5, gain: 1 },
    { hz: f2, q: 7, gain: 0.6 },
    { hz: 2900 * tract, q: 8, gain: 0.25 },
  ];
}

/** The whole utterance, bounded, with its readable caption. */
export function composeVoice(kind: VoiceKind, mood: VoiceMood, sig: VoiceSignature, seed: number, name = 'Mote'): VoiceUtterance {
  const { syllables, description } = composePhrase(kind, mood, sig, seed);
  const grains = voiceGrains(syllables, mood, sig, seed);
  const end = Math.max(0, ...grains.map((g) => g.atMs + g.durMs), ...syllables.map((s) => s.startMs + s.durMs));
  const u = boundUtterance({ kind, grains, durationMs: end, caption: captionFor(kind, mood, name, description) });
  return { ...u, kind, syllables };
}

/** One utterance after another (e.g. "yum" … then a burp), as a single sound. */
export function chainVoices(a: VoiceUtterance, b: VoiceUtterance, gapMs: number, caption: string): VoiceUtterance {
  const off = a.durationMs + gapMs;
  return {
    ...boundUtterance({
      kind: a.kind,
      caption,
      durationMs: off + b.durationMs,
      grains: [...a.grains, ...b.grains.map((g) => ({ ...g, atMs: g.atMs + off }))],
    }),
    kind: a.kind,
    syllables: [...a.syllables, ...b.syllables.map((x) => ({ ...x, startMs: x.startMs + off }))],
  };
}

export function captionFor(kind: VoiceKind, moodIn: VoiceMood, name = 'Mote', description?: string): string {
  const phrase = description ?? DESCRIPTIONS[kind];
  if (isSilly(kind)) return `${name} ${phrase}.`;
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
  return `${name} ${phrase} (${feel}${texture}).`;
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
