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
  run(made.runtime, hours * HOUR, 250);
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
    const again = plays(day(7).trace);
    expect(again).toEqual(seq);
    expect(plays(day(8).trace)).not.toEqual(seq);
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
