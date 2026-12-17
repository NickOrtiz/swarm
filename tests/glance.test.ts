import { describe, expect, it } from 'vitest';
import { glanceOf, SIGN_TEXT, type ExpressionIntent } from '../src/core';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { FONT_CHARS, textDots } from '../src/characters/mote/embodiment/font';
import { isGlance, performPose, type PerformanceContext } from '../src/characters/mote/expressions/performances';
import { World } from '../src/app/world';

describe('short facts at a glance, from the words of an answer', () => {
  it.each([
    ['What time is it?', "It's 3:42 PM.", undefined, '3:42'],
    ['what time is it in the morning', 'It is 09:05.', undefined, '9:05'],
    ['How hot is it outside?', 'Right now 31°C (88°F), clear.', undefined, '31°C'],
    ['what is the temperature', 'It is -4 degrees F and windy.', undefined, '-4°F'],
    ['Will it rain today?', 'There is a 40% chance of rain after 3.', undefined, '40%'],
    ['How many notes do I have on theremins?', 'You have 3 notes on that.', undefined, '3'],
    ['how many unread notes', 'None right now.', undefined, '0'],
    ['Is the build green?', 'Yes, all checks passed.', 'yes', 'YES'],
    ['Did that save?', 'No, the disk is full.', 'no', 'NO'],
    ['Is it cold outside?', 'Yes, 2°C.', 'yes', '2°C'], // the fact beats a bare YES (and it still nods)
  ] as const)('%s → %s → %s', (q, a, v, g) => {
    expect(glanceOf(q, a, v)).toBe(g);
  });

  it('only what was asked, and only what the answer states', () => {
    expect(glanceOf('How do I fix a blurry canvas?', 'Scale it by devicePixelRatio (2 on most laptops).')).toBeUndefined();
    expect(glanceOf('What time is it?', 'My clock is not set.')).toBeUndefined();
    expect(glanceOf('set a timer for 5:00', 'Timer set for 5:00.')).toBeUndefined();
    expect(glanceOf('What time is it?', 'It is 99:99.')).toBeUndefined();
    expect(glanceOf('Is it raining?', 'Not sure.', 'unsure')).toBeUndefined(); // not sure: a tilt and the warble, no sign
  });

  it('every glance is valid sign text that the dot font can draw', () => {
    for (const g of ['3:42', '12:59', '31°C', '-4°F', '100%', '0', 'YES', 'NO']) {
      expect(SIGN_TEXT.test(g), g).toBe(true);
      for (const ch of g) expect(FONT_CHARS, ch).toContain(ch);
    }
  });

  it('drawn double size, within the dots Mote has (300, at most 80% for a sign)', () => {
    for (const g of ['12:59', '-10°C', '88°F', '40%', 'YES']) expect(textDots(g).length * 4, g).toBeLessThanOrEqual(240);
    // Anything bigger (100%) is drawn at normal size rather than thinned out.
  });
});

describe('formed big, other signs keep their size', () => {
  const ctx = (intent: Partial<ExpressionIntent>): PerformanceContext => ({
    intent: { requestId: 'p', kind: 'present', intensity: 0.6, variant: 'answer', ...intent },
    elapsed: 1,
    progress: 0.3,
    focus: null,
    strayDir: { x: 1, y: 0 },
    variation: 0.5,
    seed: 1,
    activity: 0.5,
    audio: null,
    beats: 0,
  });

  it('a time is big; YES is big only as an answer to a yes-or-no question; TRY THIS is not', () => {
    expect(performPose(ctx({ caption: '3:42' })).signText).toBe('big:3:42');
    expect(performPose(ctx({ caption: 'YES', verdict: 'yes' })).signText).toBe('big:YES');
    expect(performPose(ctx({ caption: 'YES' })).signText).toBe('YES');
    expect(performPose(ctx({ caption: 'TRY THIS' })).signText).toBe('TRY THIS');
    expect(isGlance({ requestId: 'w', kind: 'warn', intensity: 1, caption: '!' })).toBe(false);
  });
});

describe('in the World', () => {
  it('“what time is it?” forms the time in big dots instead of an hourglass; the full sentence is still in the text', async () => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const w = new World({
      seed: 5,
      tuning: { ...DEFAULT_TUNING },
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
      clock: () => new Date(2026, 11, 16, 15, 42),
    });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    w.submitPrompt('what time is it?');
    await Promise.resolve();
    for (let t = 0; t < 900; t += 16) w.tick(16);
    const reply = w.conversation.at(-1)!;
    expect(reply).toMatchObject({ role: 'character', text: "It's 3:42 PM.", caption: '3:42' });
    expect(reply.symbol).toBeUndefined();
    expect(w.snapshot().current).toMatchObject({ kind: 'present', caption: '3:42' });
  });
});
