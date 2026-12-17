import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { moteDisplays } from '../src/characters/mote/displays';
import { objectPoints } from '../src/characters/mote/embodiment/objects3d';
import { approvedObjects, PROP_MS, PROP_RULES, propFor } from '../src/characters/mote/props';
import type { Responder } from '../src/cognition/responder';
import { World } from '../src/app/world';

const both = new Set(['umbrella', 'mug']);

describe('props: show what the answer says', () => {
  it.each([
    ['Will it rain today?', 'Yes, showers after 3 (70% chance).', 'yes', 'umbrella'],
    ['Do I need an umbrella?', 'Probably: rain is likely this evening.', undefined, 'umbrella'],
    ['Time for a coffee break?', 'Sure, you have been at it for 90 minutes.', 'yes', 'mug'],
    ['How do I make a latte?', 'Steam the milk to 60°C, then pour it over the espresso.', undefined, 'mug'],
  ] as const)('%s → %s → %s', (q, a, v, prop) => {
    expect(propFor(q, a, v, both)).toBe(prop);
  });

  it('never against the answer: no rain, a low chance, a no, not sure, pretend weather', () => {
    expect(propFor('Will it rain today?', 'No, it will stay dry.', 'no', both)).toBeNull();
    expect(propFor('Will it rain?', 'Not today; maybe a drizzle tomorrow.', undefined, both)).toBeNull();
    expect(propFor('Will it rain?', 'There is a 20% chance of rain.', undefined, both)).toBeNull();
    expect(propFor('Will it rain?', 'Rain is unlikely.', undefined, both)).toBeNull();
    expect(propFor('Will it rain?', 'Hard to say.', 'unsure', both)).toBeNull();
    expect(propFor('weather?', "It's rain out — but that is pretend weather from the Lab, not a real report.", undefined, both)).toBeNull();
    expect(propFor('What time is it?', "It's 3:42 PM.", undefined, both)).toBeNull();
  });

  it('only approved objects: a proposed one waits for the director', () => {
    expect(approvedObjects().has('mug')).toBe(true);
    expect(approvedObjects().has('umbrella')).toBe(true); // approved 2026-12-16
    expect(propFor('Will it rain?', 'Yes, heavy rain at 5.', 'yes')).toBe('umbrella');
    expect(propFor('Will it rain?', 'Yes, heavy rain at 5.', 'yes', new Set(['mug']))).toBeNull();
    expect(propFor('Coffee?', 'Yes, coffee time.', 'yes')).toBe('mug');
  });

  it('every prop is a real object in the library, with an original model on record', () => {
    for (const r of PROP_RULES) {
      expect(objectPoints(r.object, 300), r.object).not.toBeNull();
      const d = moteDisplays().find((x) => x.id === `object-${r.object}`)!;
      expect(d.provenance, r.object).toMatch(/^original/);
    }
  });
});

describe('props in the World', () => {
  const setup = (reply: string) => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const responder: Responder = { respond: async () => ({ result: { tone: 'answer', message: reply, source: 'scripted' } }) };
    const w = new World({
      seed: 5,
      tuning: { ...DEFAULT_TUNING },
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
      responder,
    });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    const until = (pred: () => boolean, ms = 12_000) => {
      for (let t = 0; t < ms && !pred(); t += 16) w.tick(16);
      return pred();
    };
    return { w, until };
  };

  it('after the answer, Mote becomes the mug for a moment, then is itself again', async () => {
    const { w, until } = setup('Yes, a coffee break sounds right.');
    w.submitPrompt('time for a coffee break?');
    await Promise.resolve();
    expect(until(() => w.snapshot().state === 'presenting')).toBe(true);
    expect(w.objectShown).toBeNull(); // the answer first
    expect(until(() => w.objectShown === 'mug')).toBe(true);
    expect(w.snapshot().state).not.toBe('presenting');
    for (let t = 0; t < PROP_MS - 200; t += 16) w.tick(16);
    expect(w.objectShown).toBe('mug');
    expect(until(() => w.objectShown === null, 600)).toBe(true);
  });

  it('a new question or a privacy stop puts it away at once; a brain you asked for stays', async () => {
    const { w, until } = setup('Yes, coffee time.');
    w.submitPrompt('coffee?');
    await Promise.resolve();
    expect(until(() => w.objectShown === 'mug')).toBe(true);
    w.submitPrompt('coffee again?');
    await Promise.resolve();
    w.tick(16);
    expect(w.objectShown).toBeNull();
    expect(until(() => w.objectShown === 'mug')).toBe(true);
    w.dispatch({ type: 'privacy.stop' });
    expect(w.objectShown).toBeNull();
    w.dispatch({ type: 'privacy.resume' });
    for (let t = 0; t < PROP_MS + 500; t += 16) w.tick(16);
    expect(w.objectShown).toBeNull();
    // Asking for the brain while a prop is up: the prop's timer leaves the brain alone.
    w.submitPrompt('coffee?');
    await Promise.resolve();
    expect(until(() => w.objectShown === 'mug')).toBe(true);
    w.showBrain(true);
    for (let t = 0; t < PROP_MS + 500; t += 16) w.tick(16);
    expect(w.brainShown).toBe(true);
  });

  it('no prop when the answer gives none', async () => {
    const { w, until } = setup('It is a quiet afternoon.');
    w.submitPrompt('anything new?');
    await Promise.resolve();
    expect(until(() => w.snapshot().state === 'presenting')).toBe(true);
    until(() => w.snapshot().state !== 'presenting');
    for (let t = 0; t < 1000; t += 16) w.tick(16);
    expect(w.objectShown).toBeNull();
  });
});
