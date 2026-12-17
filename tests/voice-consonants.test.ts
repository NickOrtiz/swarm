import { describe, expect, it } from 'vitest';
import type { ExpressionIntent } from '../src/core';
import { MoteVoiceChannel } from '../src/characters/mote/voice/channel';
import { ASSISTANT_SOUNDS, AUDITION_WORDS, GIST_SOUNDS, SPOKEN_CONSONANT_WORDS, composeVoice, CONSONANTS, DEFAULT_SIGNATURE, INTENT_MOODS, VOICE_KINDS, type Syllable, type VoiceUtterance } from '../src/characters/mote/voice/voice';

const sig = DEFAULT_SIGNATURE;
const voice = (k: (typeof AUDITION_WORDS)[number], seed = 1) => composeVoice(k, INTENT_MOODS[k], sig, seed);
const cons = (u: VoiceUtterance) => u.syllables.filter((s) => s.type === 'consonant');
/** Grains inside a syllable's time span (the release; a voice bar may sit just before it). */
const within = (u: VoiceUtterance, s: Syllable) => u.grains.filter((g) => g.atMs >= s.startMs && g.atMs < s.startMs + s.durMs);
/** The burst: the shortest, loudest noise grain at the very start of the consonant. */
const burst = (u: VoiceUtterance, s: Syllable) => within(u, s).find((g) => g.wave === 'noise' && g.durMs <= 6 && Math.abs(g.atMs - s.startMs) < 0.01);

describe('consonants (Voice part 5)', () => {
  it('each audition word has the consonants it is spelled with, in order', () => {
    const want: Record<string, string[]> = { boop: ['b', 'p'], oops: ['p', 's'], okay: ['k'], 'ta-da': ['t', 'd'] };
    for (const w of AUDITION_WORDS) expect(cons(voice(w)).map((s) => s.consonant), w).toEqual(want[w]);
  });

  it('stops release with a short burst placed where the mouth closed: lips low, tongue tip high, tongue back between', () => {
    const at = (w: (typeof AUDITION_WORDS)[number], c: string) => {
      const u = voice(w);
      return burst(u, cons(u).find((s) => s.consonant === c)!)!.hz;
    };
    const p = at('oops', 'p');
    const k = at('okay', 'k');
    const t = at('ta-da', 't');
    expect(p).toBeLessThan(k);
    expect(k).toBeLessThan(t);
    expect(t).toBeGreaterThan(3500);
  });

  it('a stop is preceded by a closure: silence (or only a voice bar) before the burst', () => {
    const u = voice('boop');
    const p = cons(u).find((s) => s.consonant === 'p')!;
    const before = u.grains.filter((g) => g.atMs + g.durMs > p.startMs - 45 && g.atMs < p.startMs);
    expect(before.every((g) => g.gain < 0.2)).toBe(true);
  });

  it('voiceless stops breathe (aspiration); voiced ones buzz in the closure instead', () => {
    const tada = voice('ta-da');
    const [t, d] = cons(tada);
    const breath = (s: Syllable) => within(tada, s).filter((g) => g.wave === 'noise' && g.formants?.length);
    expect(breath(t!).length).toBeGreaterThan(2);
    expect(breath(d!).length).toBe(0);
    const bar = tada.grains.filter((g) => g.wave === 'sawtooth' && g.atMs < d!.startMs && g.atMs >= d!.startMs - 45);
    expect(bar.length).toBeGreaterThan(0);
    expect(Math.max(...bar.map((g) => g.formants![0]!.hz))).toBeLessThan(400); // muffled behind closed lips
  });

  it('s is a long, high hiss with no burst', () => {
    const u = voice('oops');
    const s = cons(u).find((x) => x.consonant === 's')!;
    const g = within(u, s);
    expect(s.durMs).toBeGreaterThan(90);
    expect(g.every((x) => x.wave === 'noise' && x.hz > 5000)).toBe(true);
    expect(burst(u, s)).toBeUndefined();
  });

  it('the vowel after b, d or g glides from that consonant’s locus (how ears tell them apart)', () => {
    const f2Start = (w: (typeof AUDITION_WORDS)[number], c: string) => {
      const u = voice(w);
      const i = u.syllables.findIndex((s) => s.consonant === c);
      return u.syllables[i + 1]!.formants![0]![2];
    };
    expect(f2Start('boop', 'b')).toBeLessThan(f2Start('ta-da', 'd'));
    expect(CONSONANTS.b.locus).toBeLessThan(CONSONANTS.d.locus);
    expect(CONSONANTS.d.locus).toBeLessThan(CONSONANTS.g.locus);
  });

  it('deterministic, bounded, captioned', () => {
    for (const w of AUDITION_WORDS) {
      expect(voice(w, 4)).toEqual(voice(w, 4));
      const u = voice(w);
      expect(u.durationMs).toBeLessThan(1500);
      expect(u.grains.every((g) => g.hz >= 40 && g.hz <= 12000 && g.gain >= 0 && g.gain <= 1)).toBe(true);
      expect(u.caption).toMatch(/^Mote says “/);
    }
  });

  it('existing sounds are unchanged: new kinds come last, so earlier random streams stay put', () => {
    const later = [...AUDITION_WORDS, ...ASSISTANT_SOUNDS, ...GIST_SOUNDS];
    expect(VOICE_KINDS.slice(-later.length)).toEqual(later);
  });

  it('boop stays audition only; oops, okay and ta-da come up in their moments', () => {
    let now = 0;
    const kinds = new Set<string>();
    const captions: string[] = [];
    const ch = new MoteVoiceChannel({
      seed: 11, name: 'Mote', now: () => now, signature: () => sig, quiet: () => null, enabled: () => true,
      emit: (u) => {
        kinds.add(u.kind);
        captions.push(u.caption);
      },
      silence: () => undefined, humor: () => 'normal', perMinute: 1000,
    });
    const intents: Array<Partial<ExpressionIntent>> = [
      { kind: 'discover', referenceId: 'n' }, { kind: 'celebrate', reason: 'poked' }, { kind: 'uncertain' }, { kind: 'warn' },
      { kind: 'present' }, { kind: 'uncertain', variant: 'error' }, { kind: 'present', variant: 'acknowledge' }, { kind: 'present', variant: 'answer', caption: 'DONE!', message: 'Focus session done.' }, { kind: 'touch', variant: 'stroke' }, { kind: 'wake' }, { kind: 'notice' }, { kind: 'think' }, { kind: 'play', variant: 'zoomies' }, { kind: 'rest', variant: 'sleep' },
    ];
    for (let i = 0; i < 600; i++) {
      ch.perform({ requestId: `c-${i}`, intensity: 0.7, ...intents[i % intents.length] } as ExpressionIntent);
      now += 30_000;
    }
    expect(kinds.size).toBeGreaterThan(3);
    expect(kinds.has('boop')).toBe(false);
    for (const w of SPOKEN_CONSONANT_WORDS) expect(captions.some((c) => c.includes(`“${w === 'ta-da' ? 'ta-da!' : w}”`)), w).toBe(true);
  });
});
