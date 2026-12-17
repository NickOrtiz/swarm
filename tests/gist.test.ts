import { describe, expect, it } from 'vitest';
import type { ExpressionIntent } from '../src/core';
import type { Utterance } from '../src/communication/sound';
import { MoteVoiceChannel } from '../src/characters/mote/voice/channel';
import { answerShape, composeVoice, DEFAULT_SIGNATURE, INTENT_MOODS } from '../src/characters/mote/voice/voice';

const sig = DEFAULT_SIGNATURE;
const syllables = (text: string, seed = 1) => {
  const u = composeVoice('gist', INTENT_MOODS.gist, sig, seed, 'Mote', answerShape(text));
  return u;
};

describe('the shape of an answer', () => {
  it('a list: one beat per item (bullets, numbers or semicolons)', () => {
    expect(answerShape('- milk\n- eggs\n- bread')).toMatchObject({ beats: 3, list: true });
    expect(answerShape('1. Open it\n2. Save it\n3. Close it\n4. Done')).toMatchObject({ beats: 4, list: true });
    expect(answerShape('Bring water; a hat; sunscreen; snacks.')).toMatchObject({ beats: 4, list: true });
  });

  it('a statement: beats grow with length (1–6); a question back rises; a number is stressed', () => {
    expect(answerShape('Done.').beats).toBe(1);
    const long = answerShape('word '.repeat(80));
    expect(long).toMatchObject({ beats: 6, list: false, asks: false });
    expect(answerShape('Do you mean the canvas or the page?').asks).toBe(true);
    expect(answerShape('Your next meeting is at 3 this afternoon with the design team today.').stress).toBeDefined();
    expect(answerShape('No numbers here at all, just words.').stress).toBeUndefined();
  });
});

describe('babbling the gist (its shape, never its words)', () => {
  it('a list ticks one blip per item, stepping up; a statement coos and falls; a question rises', () => {
    const list = syllables('- a\n- b\n- c');
    expect(list.syllables.map((s) => s.type)).toEqual(['blip', 'blip', 'blip']);
    const p = list.syllables.map((s) => s.pitch[0]![1]);
    expect(p[2]!).toBeGreaterThan(p[0]!);
    expect(list.caption).toMatch(/three quick beats, like a list of three/);
    const said = syllables('The build passed on the second try after the cache was cleared.');
    expect(said.syllables.every((s) => s.type === 'coo')).toBe(true);
    const end = said.syllables.at(-1)!.pitch;
    expect(end.at(-1)![1]).toBeLessThan(end[0]![1]);
    const asked = syllables('Do you mean the canvas or the page?');
    const q = asked.syllables.at(-1)!.pitch;
    expect(q.at(-1)![1]).toBeGreaterThan(q[0]![1]);
    expect(asked.caption).toMatch(/rising like a question/);
  });

  it('short: never more than six beats, under two seconds', () => {
    const u = syllables('word '.repeat(400));
    expect(u.syllables.length).toBeLessThanOrEqual(6);
    expect(u.durationMs).toBeLessThan(2000);
  });
});

describe('in the voice channel', () => {
  const channel = () => {
    const out: Utterance[] = [];
    const ch = new MoteVoiceChannel({
      seed: 7, name: 'Mote', now: () => 0, signature: () => sig, quiet: () => null, enabled: () => true,
      emit: (u) => out.push(u), silence: () => undefined, humor: () => 'off',
    });
    return { ch, out };
  };
  const present = (message: string, extra: Partial<ExpressionIntent> = {}): ExpressionIntent => ({ requestId: 'r1', kind: 'present', intensity: 0.6, variant: 'answer', message, ...extra });

  it('an answer: "here it is", then the gist; a yes or no keeps its hum alone', () => {
    const a = channel();
    a.ch.perform(present('- milk\n- eggs\n- bread'));
    expect(a.out[0]!.caption).toMatch(/tiny hum.*then babbles three quick beats, like a list of three/);
    const y = channel();
    y.ch.perform(present('Yes, it is on.', { verdict: 'yes' }));
    expect(y.out[0]!.kind).toBe('mm-hm');
    expect(y.out[0]!.caption).not.toMatch(/babbles/);
  });
});
