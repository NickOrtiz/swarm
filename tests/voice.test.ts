import { describe, expect, it } from 'vitest';
import { boundUtterance, SOUND_LIMITS } from '../src/communication/sound';
import {
  captionFor,
  composeSyllables,
  composeVoice,
  DEFAULT_SIGNATURE,
  INTENT_MOODS,
  sanitizeSignature,
  VOICE_KINDS,
  type VoiceKind,
  type VoiceMood,
} from '../src/characters/mote/voice/voice';

const sig = DEFAULT_SIGNATURE;
const voice = (kind: VoiceKind, mood: Partial<VoiceMood> = {}, seed = 1) =>
  composeVoice(kind, { ...INTENT_MOODS[kind], ...mood }, sig, seed);
const endPitch = (kind: VoiceKind, mood: VoiceMood, seed = 1) => {
  const s = composeSyllables(kind, mood, sig, seed).filter((x) => x.type !== 'click');
  return s.at(-1)!.pitch.at(-1)![1];
};
const span = (kind: VoiceKind, mood: VoiceMood, seed = 1) => {
  const ps = composeSyllables(kind, mood, sig, seed).flatMap((s) => (s.type === 'click' ? [] : s.pitch.map((p) => p[1])));
  return Math.max(...ps) - Math.min(...ps);
};

describe('Mote voice (Voice Lab draft)', () => {
  it('is deterministic for a seed and varies across seeds', () => {
    expect(voice('celebrate', {}, 7)).toEqual(voice('celebrate', {}, 7));
    expect(voice('celebrate', {}, 7).grains).not.toEqual(voice('celebrate', {}, 8).grains);
  });

  it('voices every intent with grains, a bounded duration and a readable caption', () => {
    for (const k of VOICE_KINDS) {
      const u = voice(k);
      expect(u.grains.length, k).toBeGreaterThan(0);
      expect(u.durationMs, k).toBeGreaterThan(50);
      expect(u.durationMs, k).toBeLessThanOrEqual(SOUND_LIMITS.maxDurationMs);
      expect(u.caption, k).toMatch(/^Mote (makes|says|goes|purrs|gives|farts|burps|lets out|does|hums|babbles) .+\.$/);
    }
  });

  it('questions rise at the end; rest sighs downward', () => {
    const notice = composeSyllables('notice', INTENT_MOODS.notice, sig, 1);
    const q = notice.at(-1)!.pitch;
    expect(q.at(-1)![1]).toBeGreaterThan(q[0]![1]);
    const unc = composeSyllables('uncertain', INTENT_MOODS.uncertain, sig, 1).at(-1)!.pitch;
    expect(unc.at(-1)![1]).toBeGreaterThan(unc[0]![1]);
    const rest = composeSyllables('rest', INTENT_MOODS.rest, sig, 1);
    expect(rest.at(-1)!.pitch.at(-1)![1]).toBeLessThan(rest[0]!.pitch[0]![1]);
  });

  it('valence lifts or sags endings; arousal widens range and quickens tempo', () => {
    const base = INTENT_MOODS.discover;
    expect(endPitch('discover', { ...base, valence: 1 })).toBeGreaterThan(endPitch('discover', { ...base, valence: -1 }));
    expect(span('celebrate', { ...base, arousal: 1 })).toBeGreaterThan(span('celebrate', { ...base, arousal: 0 }));
    const dur = (a: number) => composeVoice('warn', { ...INTENT_MOODS.warn, arousal: a }, sig, 3).durationMs;
    expect(dur(1)).toBeLessThan(dur(0));
  });

  it('a scattered swarm sounds fizzier than a cohesive body', () => {
    const noise = (c: number) => voice('discover', { cohesion: c }).grains.filter((g) => g.wave === 'noise').length;
    const panSpread = (c: number) => Math.max(...voice('discover', { cohesion: c }).grains.map((g) => Math.abs(g.pan)));
    expect(noise(0)).toBeGreaterThan(noise(1));
    expect(noise(1)).toBe(0); // discover has no percussion: a cohesive body is pure tone
    expect(panSpread(0)).toBeGreaterThan(panSpread(1));
  });

  it('warnings stay serious: no raspberry buzz, no vibrato, no pitch slides', () => {
    const s = composeSyllables('warn', INTENT_MOODS.warn, sig, 1);
    expect(s.every((x) => x.type === 'blip' && !x.vibrato)).toBe(true);
    for (const x of s) expect(x.pitch[0]![1]).toBeCloseTo(x.pitch.at(-1)![1], 5);
  });

  it('celebrate stays out of the shrill range (director note, 2026-12-09)', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const tonal = voice('celebrate', {}, seed).grains.filter((g) => g.wave !== 'noise');
      expect(Math.max(...tonal.map((g) => Math.max(g.hz, g.toHz ?? 0))), `seed ${seed}`).toBeLessThan(2300);
    }
  });

  it('the signature motif shapes the two-note "yes?"', () => {
    const at = (motif: number) => composeSyllables('attend', INTENT_MOODS.attend, { ...sig, motif }, 1);
    const gap = (motif: number) => at(motif)[1]!.pitch[0]![1] - at(motif)[0]!.pitch[0]![1];
    expect(gap(12)).toBeGreaterThan(gap(3));
  });

  it('stays within grain and frequency bounds even at extreme settings', () => {
    const dense = sanitizeSignature({ homeHz: 99999, grainMs: 1, density: 99, brightness: 5, motif: -4 });
    expect(dense).toEqual({ homeHz: 1600, grainMs: 10, density: 6, brightness: 1, motif: 2 });
    for (const k of VOICE_KINDS) {
      const u = composeVoice(k, { valence: 1, arousal: 0, intensity: 1, cohesion: 0 }, dense, 5);
      expect(u.grains.length, k).toBeLessThanOrEqual(SOUND_LIMITS.maxGrains);
      for (const g of u.grains) {
        expect(g.hz).toBeGreaterThanOrEqual(SOUND_LIMITS.minHz);
        expect(g.hz).toBeLessThanOrEqual(SOUND_LIMITS.maxHz);
        expect(g.gain).toBeGreaterThanOrEqual(0);
        expect(g.gain).toBeLessThanOrEqual(1);
      }
    }
  });

  it('rejects malformed input rather than playing it', () => {
    expect(sanitizeSignature('nonsense')).toEqual(DEFAULT_SIGNATURE);
    const bad = boundUtterance({
      kind: 'x',
      caption: '',
      durationMs: Infinity,
      grains: [
        { atMs: NaN, durMs: 10, hz: 440, gain: 1, pan: 0, wave: 'sine' },
        { atMs: 10, durMs: 10, hz: 1e9, gain: 7, pan: -9, wave: 'sine' },
      ],
    });
    expect(bad.grains).toEqual([{ atMs: 10, durMs: 10, hz: SOUND_LIMITS.maxHz, gain: 1, pan: -1, wave: 'sine', toHz: undefined, q: undefined }]);
    expect(bad.durationMs).toBe(0);
  });

  it('captions name the feeling and texture', () => {
    expect(captionFor('celebrate', INTENT_MOODS.celebrate)).toContain('delighted');
    expect(captionFor('rest', INTENT_MOODS.rest)).toContain('sleepy');
    expect(captionFor('play', { ...INTENT_MOODS.play, cohesion: 0.1 })).toContain('fizzy');
    expect(captionFor('uncertain', { valence: -0.8, arousal: 0.2, intensity: 0.5, cohesion: 0.8 })).toContain('glum');
  });
});
