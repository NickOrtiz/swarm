import { describe, expect, it } from 'vitest';
import {
  computeDrives,
  DEFAULT_AUTONOMY,
  driveWeightLimit,
  EMPTY_CONTEXT,
  HabitMemory,
  scoreHabits,
  type AmbientHabit,
  type TraceEntry,
} from '../src/core';
import { MOTE } from '../src/characters/mote';
import { makeRuntime, run } from './helpers';

const HOUR = 60 * 60_000;

/** Autonomous habit plays (id, time) from a trace; requested habits excluded. */
function plays(trace: TraceEntry[]): { id: string; t: number }[] {
  return trace.flatMap((e) => {
    if (e.type !== 'transition' || e.to !== 'playing') return [];
    const m = /^habit (\S+)$/.exec(e.reason);
    return m ? [{ id: m[1]!, t: e.t }] : [];
  });
}

/** An awake 8-hour day, in winter so the seasonal habits are in the mix. */
function day(seed: number, hours = 8) {
  const made = makeRuntime(seed);
  made.runtime.setStayAwake(true);
  made.runtime.dispatch({ type: 'context.update', occasions: ['winter'], daypart: 'day' });
  run(made.runtime, hours * HOUR, 1000); // habit checks run once a second
  return made;
}

describe('drives (M9.3)', () => {
  const ctx = { ...EMPTY_CONTEXT, daypart: 'day' as const };

  it('energy follows the time of day and falls with recent activity, then recovers', () => {
    const memory = new HabitMemory();
    const at = (now: number, daypart: 'morning' | 'night' = 'morning') =>
      computeDrives({ now, context: { ...ctx, daypart }, lastActivityAt: 0, lastEventAt: 0 }, memory).energy;
    expect(at(0)).toBeGreaterThan(at(0, 'night'));
    const rested = at(0);
    for (let i = 0; i < 6; i++) memory.record({ id: `h${i}`, at: i * 30_000, durationMs: 5000 });
    const tired = at(3 * 60_000);
    expect(tired).toBeLessThan(rested);
    expect(at(40 * 60_000)).toBeGreaterThan(tired);
  });

  it('boredom rises with time doing nothing and with repetition', () => {
    const quiet = new HabitMemory();
    const idle = (now: number, memory: HabitMemory) =>
      computeDrives({ now, context: ctx, lastActivityAt: 0, lastEventAt: 0 }, memory).boredom;
    expect(idle(6 * 60_000, quiet)).toBeGreaterThan(idle(60_000, quiet));

    const varied = new HabitMemory();
    const same = new HabitMemory();
    for (let i = 0; i < 6; i++) {
      varied.record({ id: `h${i}`, at: i * 1000, durationMs: 1000 });
      same.record({ id: i % 2 ? 'a' : 'b', at: i * 1000, durationMs: 1000 });
    }
    expect(idle(6000, same)).toBeGreaterThan(idle(6000, varied));
  });

  it('social is capped by the attention-seeking trait', () => {
    expect(driveWeightLimit('social', MOTE.traits)).toBeCloseTo(0.2);
    const habit: AmbientHabit = { id: 'needy', variant: 'x', durationMs: 1000, minIntervalMs: 0, chancePerSecond: 1, drives: { social: 1 } };
    const lonely = { energy: 0.5, boredom: 0, social: 1 };
    const [s] = scoreHabits([habit], lonely, 0, new HabitMemory(), MOTE.traits);
    expect(s!.drive).toBeCloseTo(0.2);
  });

  it('novelty: a habit just played scores lower than one not seen in a while', () => {
    const memory = new HabitMemory();
    const a: AmbientHabit = { id: 'a', variant: 'a', durationMs: 1000, minIntervalMs: 0, chancePerSecond: 1 };
    const b = { ...a, id: 'b' };
    memory.record({ id: 'a', at: 0, durationMs: 1000 });
    memory.record({ id: 'b', at: 60_000, durationMs: 1000 });
    const [sa, sb] = scoreHabits([a, b], { energy: 0.5, boredom: 0, social: 0 }, 70_000, memory, MOTE.traits);
    expect(sa!.novelty).toBeGreaterThan(sb!.novelty);
    expect(sb!.blocked).toBe('repeat');
  });
});

describe('artificial life over a day (M9.3 gate)', () => {
  const dayA = day(7);
  const seq = plays(dayA.trace);

  it('the same seed replays the same choices; another seed does not', () => {
    const short = plays(day(7, 2).trace);
    expect(short).toEqual(seq.filter((p) => p.t <= 2 * HOUR));
    expect(plays(day(8, 2).trace)).not.toEqual(short);
  });

  it('stays alive without repeat loops: no back-to-back repeats, an hourly cap per habit, variety in any run of eight', () => {
    expect(seq.length).toBeGreaterThan(8 * 20); // alive, not inert
    for (let i = 1; i < seq.length; i++) expect(seq[i]!.id, `repeat at ${seq[i]!.t}`).not.toBe(seq[i - 1]!.id);
    const cap = (id: string) => (MOTE.ambientHabits.find((h) => h.id === id)!.rare ? DEFAULT_AUTONOMY.rareMaxPerHour : DEFAULT_AUTONOMY.maxPerHour);
    for (const p of seq) {
      const inHour = seq.filter((q) => q.id === p.id && q.t <= p.t && q.t > p.t - HOUR).length;
      expect(inHour, `${p.id} at ${p.t}`).toBeLessThanOrEqual(cap(p.id));
    }
    for (let i = 0; i + 8 <= seq.length; i++) {
      expect(new Set(seq.slice(i, i + 8).map((p) => p.id)).size).toBeGreaterThanOrEqual(3);
    }
    // Every eligible habit gets a turn over a day.
    const eligible = MOTE.ambientHabits.filter((h) => !h.when || h.when.occasions?.includes('winter') && !h.when.weather);
    for (const h of eligible) expect(seq.some((p) => p.id === h.id), h.id).toBe(true);
  });

  it('explains its last choice in plain words, with its drives', () => {
    const { lastChoice, drives } = dayA.runtime.snapshot().autonomy;
    expect(lastChoice?.habitId).toBe(seq.at(-1)!.id);
    expect(lastChoice!.why.length).toBeGreaterThan(0);
    for (const v of Object.values(drives)) expect(v).toBeGreaterThanOrEqual(0);
  });

  it('focus, sleep and privacy stop always win: no autonomous habits while they last', () => {
    for (const event of [{ type: 'focus.start', durationMs: 2 * HOUR }, { type: 'command.sleep' }, { type: 'privacy.stop' }] as const) {
      const { runtime, trace } = makeRuntime(3);
      runtime.setStayAwake(true);
      run(runtime, 10 * 60_000, 250);
      runtime.dispatch(event);
      const from = trace.length;
      run(runtime, HOUR, 250);
      expect(plays(trace.slice(from)), event.type).toEqual([]);
    }
  });

  it('explicit interaction interrupts a habit at once', () => {
    const { runtime, trace } = makeRuntime(5);
    runtime.setStayAwake(true);
    for (let t = 0; t < HOUR && runtime.snapshot().state !== 'playing'; t += 250) run(runtime, 250, 250);
    expect(runtime.snapshot().state).toBe('playing');
    runtime.dispatch({ type: 'interaction.poke' });
    expect(runtime.snapshot().state).toBe('celebrating');
    expect(trace.at(-1)?.type === 'perform' && trace.some((e) => e.type === 'cancel' && /interrupted by celebrating/.test(e.reason))).toBe(true);
  });
});

describe('Laboratory support (M9.3 slice 2)', () => {
  it('the fast-forward simulation is seeded, leaves no trace in a live runtime, and reports what it chose', async () => {
    const { simulateAutonomy } = await import('../src/core');
    const a = simulateAutonomy(MOTE, { seed: 4, hours: 2, context: { occasions: ['winter'], daypart: 'day' } });
    const b = simulateAutonomy(MOTE, { seed: 4, hours: 2, context: { occasions: ['winter'], daypart: 'day' } });
    expect(a).toEqual(b);
    expect(a.hourly).toHaveLength(2);
    expect(a.backToBack).toBe(0);
    expect(a.counts.reduce((s, c) => s + c.plays, 0)).toBe(a.total);
    expect(a.counts.some((c) => c.id === 'snowman')).toBe(true);
  });

  it('a lower hourly cap and less energy pull mean fewer habits', async () => {
    const { simulateAutonomy } = await import('../src/core');
    const base = simulateAutonomy(MOTE, { seed: 4, hours: 2 });
    const capped = simulateAutonomy(MOTE, { seed: 4, hours: 2, autonomy: { maxPerHour: 4 } });
    expect(capped.total).toBeLessThan(base.total);
    for (const c of capped.counts) expect(c.plays).toBeLessThanOrEqual(2 * (MOTE.ambientHabits.find((h) => h.id === c.id)!.rare ? 2 : 4));
  });

  it('the social cap holds whatever the Laboratory gain', () => {
    const habit: AmbientHabit = { id: 'needy', variant: 'x', durationMs: 1000, minIntervalMs: 0, chancePerSecond: 1, drives: { social: 1 } };
    const [s] = scoreHabits([habit], { energy: 0.5, boredom: 0, social: 1 }, 0, new HabitMemory(), MOTE.traits, {
      ...DEFAULT_AUTONOMY,
      driveGain: { energy: 1, boredom: 1, social: 2 },
    });
    expect(s!.drive).toBeCloseTo(0.2);
  });

  it('reports every habit: out of context, cooling down, then ready with shares that add up', () => {
    const { runtime } = makeRuntime(2);
    runtime.setStayAwake(true);
    const early = runtime.autonomyReport();
    expect(early.habits.find((h) => h.id === 'snowman')!.status).toBe('context');
    expect(early.habits.find((h) => h.id === 'zoomies')!.status).toBe('cooldown');
    run(runtime, 26_000, 1000); // past the 25 s cooldown (a habit may already have started)
    runtime.dispatch({ type: 'interaction.poke' });
    run(runtime, 30_000, 1000);
    const rep = runtime.autonomyReport();
    const ready = rep.habits.filter((h) => h.status === 'ready');
    if (ready.length) expect(ready.reduce((s, h) => s + h.share!, 0)).toBeCloseTo(1);
    for (const h of rep.habits) expect(h.cap).toBe(h.rare ? DEFAULT_AUTONOMY.rareMaxPerHour : DEFAULT_AUTONOMY.maxPerHour);
  });

  it('Mote’s life sliders sanitize and map onto the runtime’s config', async () => {
    const { sanitizeTuning, autonomyFromTuning } = await import('../src/characters/mote');
    const t = sanitizeTuning({ lifeSocial: 9, lifeCap: 7.6, lifeEnergy: 0 });
    expect(t.lifeSocial).toBe(2);
    expect(t.lifeCap).toBe(8);
    const a = autonomyFromTuning(t);
    expect(a.maxPerHour).toBe(8);
    expect(a.energyRate).toEqual([1, 1]);
    expect(a.driveGain).toEqual({ energy: 0, boredom: 1, social: 2 });
  });
});

describe('quiet mode', () => {
  it('wins over autonomous play: no habits for an hour, and they come back when it ends', () => {
    const { runtime, trace } = makeRuntime(3);
    runtime.setStayAwake(true);
    runtime.dispatch({ type: 'settings.quiet', on: true });
    run(runtime, HOUR, 1000);
    expect(plays(trace)).toEqual([]);
    expect(runtime.snapshot().quiet).toBe(true);
    runtime.dispatch({ type: 'settings.quiet', on: false });
    run(runtime, 10 * 60_000, 1000);
    expect(plays(trace).length).toBeGreaterThan(0);
  });

  it('going quiet ends a habit in progress; the cursor no longer stirs curiosity; gags are held back', () => {
    const { runtime, trace } = makeRuntime(5);
    runtime.setStayAwake(true);
    for (let t = 0; t < HOUR && runtime.snapshot().state !== 'playing'; t += 1000) run(runtime, 1000, 1000);
    runtime.dispatch({ type: 'settings.quiet', on: true });
    expect(runtime.snapshot().state).toBe('idle');
    expect(trace.some((e) => e.type === 'cancel' && /quiet mode/.test(e.reason))).toBe(true);
    for (let i = 0; i < 40; i++) runtime.dispatch({ type: 'pointer.move', x: (i % 2) * 0.5, y: 0.3 });
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'settings.humor', frequency: 'normal' });
    runtime.dispatch({ type: 'reference.recognized', referenceId: MOTE.gags[0]!.id, mock: true });
    expect(trace.at(-1)).toMatchObject({ type: 'drop', reason: 'quiet mode' });
  });

  it('still answers the owner: pokes, attention and focus work while quiet', () => {
    const { runtime } = makeRuntime(5);
    runtime.dispatch({ type: 'settings.quiet', on: true });
    runtime.dispatch({ type: 'interaction.poke' });
    expect(runtime.snapshot().state).toBe('celebrating');
    runtime.dispatch({ type: 'attention.request' });
    expect(runtime.snapshot().state).toBe('attentive');
    runtime.dispatch({ type: 'attention.release' });
    runtime.dispatch({ type: 'focus.start', durationMs: 60_000 });
    expect(runtime.snapshot().state).toBe('focus');
  });

  it('privacy stop and sleep leave the quiet setting as it was', () => {
    const { runtime } = makeRuntime(5);
    runtime.dispatch({ type: 'settings.quiet', on: true });
    runtime.dispatch({ type: 'privacy.stop' });
    runtime.dispatch({ type: 'privacy.resume' });
    runtime.dispatch({ type: 'command.sleep' });
    expect(runtime.snapshot().quiet).toBe(true);
  });
});

describe('quiet mode event validation', () => {
  it('accepts on: true/false and rejects anything else', async () => {
    const { parseInputEvent } = await import('../src/core');
    expect(parseInputEvent({ type: 'settings.quiet', on: true })).toEqual({ type: 'settings.quiet', on: true });
    expect(() => parseInputEvent({ type: 'settings.quiet', on: 'yes' })).toThrow();
    expect(() => parseInputEvent({ type: 'settings.quiet' })).toThrow();
  });
});

describe('social nearness for wandering', () => {
  it('grows with time alone and is capped by attention-seeking', async () => {
    const { socialNearness } = await import('../src/core');
    const d = (social: number) => ({ energy: 0.5, boredom: 0, social });
    expect(socialNearness(d(0), MOTE.traits)).toBe(0);
    expect(socialNearness(d(1), MOTE.traits)).toBeCloseTo(0.5); // 2.5 × 20 / 100
    expect(socialNearness(d(0.5), MOTE.traits)).toBeCloseTo(0.25);
    expect(socialNearness(d(1), { ...MOTE.traits, attentionSeeking: 0 })).toBe(0);
    expect(socialNearness(d(1), MOTE.traits, 2)).toBeCloseTo(1); // the Laboratory's social pull at 2
  });
});
