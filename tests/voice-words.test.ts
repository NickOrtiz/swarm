import { describe, expect, it } from 'vitest';
import type { ExpressionIntent, HumorFrequency } from '../src/core';
import type { Utterance } from '../src/communication/sound';
import { boundUtterance } from '../src/communication/sound';
import { MoteVoiceChannel, WORD_COOLDOWN_MS } from '../src/characters/mote/voice/channel';
import { voiceTrack } from '../src/characters/mote/voice/motion';
import { composeSyllables, composeVoice, DEFAULT_SIGNATURE, INTENT_MOODS, SILLY_SOUNDS, WORD_SOUNDS, type VoiceUtterance } from '../src/characters/mote/voice/voice';

const sig = DEFAULT_SIGNATURE;
const meanHz = (u: Utterance) => {
  const t = u.grains.filter((g) => g.wave !== 'noise');
  return t.reduce((s, g) => s + g.hz * g.gain, 0) / t.reduce((s, g) => s + g.gain, 0);
};

describe('little words (WALL-E style)', () => {
  it('every word is a formant-shaped vowel with a "says" caption', () => {
    for (const w of WORD_SOUNDS) {
      const u = composeVoice(w, INTENT_MOODS[w], sig, 1);
      expect(u.syllables.every((s) => s.type === 'vowel' && s.formants), w).toBe(true);
      expect(u.grains.some((g) => g.formants?.length === 3), w).toBe(true);
      expect(u.caption, w).toMatch(/^Mote (says|goes) “/);
    }
  });

  it('words sit lower than the chirps, like a small speaking voice', () => {
    expect(meanHz(composeVoice('wow', INTENT_MOODS.wow, sig, 1))).toBeLessThan(meanHz(composeVoice('celebrate', INTENT_MOODS.celebrate, sig, 1)) / 2);
  });

  it('intonation: “huh?” rises, “uh-oh” falls, “wow” opens from w to a', () => {
    const huh = composeSyllables('huh', INTENT_MOODS.huh, sig, 1)[0]!.pitch;
    expect(huh.at(-1)![1]).toBeGreaterThan(huh[0]![1] + 4);
    const uhoh = composeSyllables('uh-oh', INTENT_MOODS['uh-oh'], sig, 1);
    expect(uhoh[1]!.pitch.at(-1)![1]).toBeLessThan(uhoh[0]!.pitch[0]![1]);
    const wow = composeSyllables('wow', INTENT_MOODS.wow, sig, 1)[0]!.formants!;
    expect(wow[1]![1]).toBeGreaterThan(wow[0]![1]); // F1 opens
  });
});

describe('silly sounds', () => {
  it('farts and burps are low buzzing pulse trains with plain captions', () => {
    for (const k of SILLY_SOUNDS) {
      for (let seed = 1; seed <= 8; seed++) {
        const u = composeVoice(k, INTENT_MOODS[k], sig, seed);
        expect(u.syllables.some((s) => s.type === 'flap'), k).toBe(true);
        expect(meanHz(u), `${k} ${seed}`).toBeLessThan(400);
        expect(u.caption, k).toMatch(/^Mote (farts|burps|lets out|does)[^()]*\.$/);
      }
    }
    const captions = new Set(Array.from({ length: 30 }, (_, i) => composeVoice('fart', INTENT_MOODS.fart, sig, i).caption));
    expect(captions.size).toBe(4); // toot, brrrt, squeaker, flutter
  });

  it('mood does not bend a fart (it is what it is)', () => {
    const a = composeSyllables('fart', { ...INTENT_MOODS.fart, valence: -1, arousal: 0 }, sig, 2);
    const b = composeSyllables('fart', { ...INTENT_MOODS.fart, valence: 1, arousal: 1 }, sig, 2);
    expect(a.map((s) => s.pitch)).toEqual(b.map((s) => s.pitch));
  });

  it('the body shakes with the pulses, but not on every one', () => {
    const t = voiceTrack(composeVoice('fart', INTENT_MOODS.fart, sig, 2));
    expect(t.onsets.length).toBeGreaterThan(1);
    for (let i = 1; i < t.onsets.length; i++) expect(t.onsets[i]! - t.onsets[i - 1]!).toBeGreaterThanOrEqual(90);
  });

  it('formants are bounded like everything else', () => {
    const b = boundUtterance({
      kind: 'x',
      caption: '',
      durationMs: 100,
      grains: [{ atMs: 0, durMs: 10, hz: 100, gain: 0.5, pan: 0, wave: 'sawtooth', formants: [1, 2, 3, 4].map(() => ({ hz: 1e6, q: -1, gain: 9 })) }],
    });
    expect(b.grains[0]!.formants).toEqual([1, 2, 3].map(() => ({ hz: 12000, q: 0.1, gain: 2 })));
  });
});

describe('here and there, not all the time', () => {
  let rid = 0;
  const intent = (kind: ExpressionIntent['kind'], extra: Partial<ExpressionIntent> = {}): ExpressionIntent => ({ requestId: `w-${++rid}`, kind, intensity: 0.7, ...extra });
  function channel(humor: HumorFrequency = 'low') {
    let now = 0;
    const out: Array<{ u: Utterance; at: number }> = [];
    const ch = new MoteVoiceChannel({
      seed: 7,
      name: 'Mote',
      now: () => now,
      signature: () => sig,
      quiet: () => null,
      enabled: () => true,
      emit: (u) => out.push({ u, at: now }),
      silence: () => undefined,
      humor: () => humor,
      perMinute: 1000,
    });
    return { ch, out, advance: (ms: number) => (now += ms) };
  }
  const isWord = (u: Utterance) => (WORD_SOUNDS as readonly string[]).includes(u.kind);

  it('words only occasionally, never twice within the cooldown; after an assistant sound, never instead of it', () => {
    const c = channel();
    for (let i = 0; i < 300; i++) {
      c.ch.perform(intent('discover', { referenceId: 'n' }));
      c.advance(5_000);
    }
    // "Found it" is an assistant sound: it always plays, and a word may follow it.
    expect(c.out.every((x) => x.u.kind === 'discover')).toBe(true);
    const words = c.out.filter((x) => /, then says/.test(x.u.caption));
    expect(words.length / c.out.length).toBeGreaterThan(0.08);
    expect(words.length / c.out.length).toBeLessThan(0.35);
    for (let i = 1; i < words.length; i++) expect(words[i]!.at - words[i - 1]!.at).toBeGreaterThanOrEqual(WORD_COOLDOWN_MS);
    expect(new Set(words.map((x) => /then says “(\w+)/.exec(x.u.caption)![1]))).toEqual(new Set(['ooh', 'wow', 'yum']));
    // Elsewhere a word still stands in for the usual sound now and then (a noticed thing: "ooh").
    const n = channel();
    for (let i = 0; i < 300; i++) {
      n.ch.perform(intent('notice'));
      n.advance(30_000);
    }
    expect(n.out.some((x) => isWord(x.u))).toBe(true);
  });

  it('warnings and greetings never become words or jokes (a greeting may get a friendly mrrp)', () => {
    const c = channel('normal');
    for (let i = 0; i < 100; i++) {
      c.ch.perform(intent('warn'));
      c.advance(5_000);
      c.ch.perform(intent('present', { variant: 'greeting' }));
      c.advance(30_000);
    }
    expect(c.out.filter((x) => x.u.kind !== 'warn').length).toBe(100);
    expect(c.out.every((x) => ['warn', 'attend', 'mrrp'].includes(x.u.kind))).toBe(true);
  });

  const farts = (humor: HumorFrequency) => {
    const c = channel(humor);
    for (let i = 0; i < 200; i++) {
      c.ch.perform(intent('play', { variant: 'zoomies', intensity: 0.3 }));
      c.advance(60_000);
    }
    return c.out.filter((x) => x.u.kind === 'fart');
  };

  it('humor off: no farts, ever; low: rare and spaced; normal: more', () => {
    expect(farts('off')).toEqual([]);
    const low = farts('low');
    expect(low.length).toBeGreaterThan(5);
    for (let i = 1; i < low.length; i++) expect(low[i]!.at - low[i - 1]!.at).toBeGreaterThanOrEqual(180_000);
    expect(farts('normal').length).toBeGreaterThan(low.length);
  });

  it('owner gags and ordinary habits keep their own sound', () => {
    const c = channel('normal');
    for (let i = 0; i < 50; i++) {
      c.ch.perform(intent('play', { referenceId: 'really', variant: 'sign' }));
      c.ch.perform(intent('play', { variant: 'juggle' }));
      c.advance(120_000);
    }
    expect(c.out.some((x) => x.u.kind === 'fart')).toBe(false);
  });

  it('sometimes a “yum” is followed by a burp (humor permitting)', () => {
    const c = channel('normal');
    for (let i = 0; i < 400; i++) {
      c.ch.perform(intent('discover', { referenceId: 'n' }));
      c.advance(30_000);
    }
    const chained = c.out.filter((x) => /“yum”, then/.test(x.u.caption));
    expect(chained.length).toBeGreaterThan(0);
    expect((chained[0]!.u as VoiceUtterance).syllables.some((s) => s.type === "flap")).toBe(true);
    const off = channel('off');
    for (let i = 0; i < 400; i++) {
      off.ch.perform(intent('discover', { referenceId: 'n' }));
      off.advance(30_000);
    }
    expect(off.out.some((x) => /burp/.test(x.u.caption))).toBe(false);
  });
});

describe('affection: purrs and mrrps', () => {
  it('a purr is a soft, low, breathing rumble that hums the body rather than kicking it', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const u = composeVoice('purr', INTENT_MOODS.purr, sig, seed);
      expect(meanHz(u)).toBeLessThan(160);
      expect(u.durationMs).toBeGreaterThan(1000);
      expect(u.caption).toMatch(/^Mote purrs( softly| contentedly)? \(content\)\.$/);
      // The body follows its breaths (≤ 2 per breath), never its ~26 pulses a second.
      const breaths = u.durationMs > 1500 ? 2 : 1;
      expect(voiceTrack(u).onsets.length, `seed ${seed}`).toBeLessThanOrEqual(2 * breaths);
      const fart = composeVoice('fart', INTENT_MOODS.fart, sig, seed);
      expect(Math.max(...u.grains.map((g) => g.gain))).toBeLessThan(Math.max(...fart.grains.map((g) => g.gain)));
    }
  });

  it('a mrrp is a short rising trill', () => {
    const s = composeSyllables('mrrp', INTENT_MOODS.mrrp, sig, 1)[0]!;
    expect(s.type).toBe('flap');
    expect(s.pitch.at(-1)![1]).toBeGreaterThan(s.pitch[0]![1]);
    expect(composeVoice('mrrp', INTENT_MOODS.mrrp, sig, 1).durationMs).toBeLessThan(700);
  });

  let rid = 0;
  const intent = (kind: ExpressionIntent['kind'], extra: Partial<ExpressionIntent> = {}): ExpressionIntent => ({ requestId: `a-${++rid}`, kind, intensity: 0.9, ...extra });
  function run(humor: HumorFrequency, make: () => ExpressionIntent, n = 200, every = 20_000) {
    let now = 0;
    const out: Array<{ kind: string; at: number }> = [];
    const ch = new MoteVoiceChannel({
      seed: 3, name: 'Mote', now: () => now, signature: () => sig, quiet: () => null, enabled: () => true,
      emit: (u) => out.push({ kind: u.kind, at: now }), silence: () => undefined, humor: () => humor, perMinute: 1000,
    });
    for (let i = 0; i < n; i++) {
      ch.perform(make());
      now += every;
    }
    return out;
  }
  const affectionate = (o: Array<{ kind: string }>) => o.filter((x) => x.kind === 'purr' || x.kind === 'mrrp');

  it('booping Mote sometimes gets a purr or mrrp, at most one every 40 s, even with humor off', () => {
    const out = run('off', () => intent('celebrate', { reason: 'poked' }));
    const a = out.filter((x) => x.kind === 'purr' || x.kind === 'mrrp');
    expect(a.length / out.length).toBeGreaterThan(0.1);
    expect(a.length / out.length).toBeLessThan(0.4);
    for (let i = 1; i < a.length; i++) expect(a[i]!.at - a[i - 1]!.at).toBeGreaterThanOrEqual(40_000);
    expect(new Set(a.map((x) => x.kind))).toEqual(new Set(['purr', 'mrrp']));
  });

  it('only affectionate moments: ordinary celebrations and warnings never purr', () => {
    expect(affectionate(run('normal', () => intent('celebrate', { reason: 'delight command' })))).toEqual([]);
    expect(affectionate(run('normal', () => intent('warn')))).toEqual([]);
    expect(affectionate(run('normal', () => intent('rest', { variant: 'sleep' }), 100, 60_000)).every((x) => x.kind === 'purr')).toBe(true);
    expect(affectionate(run('normal', () => intent('rest', { variant: 'sleep' }), 100, 60_000)).length).toBeGreaterThan(0);
  });
});
