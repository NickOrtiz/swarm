import { describe, expect, it } from 'vitest';
import { CharacterRuntime, createRng, runHeadless } from '../src/core';
import { MOTE } from '../src/characters/mote';
import { SCENARIOS } from '../fixtures/scenarios';
import { drops, makeRuntime, performs, run, transitions } from './helpers';

const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;

describe('seeded randomness', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const a = createRng(42);
    const b = createRng(42);
    const c = createRng(43);
    const seqA = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(seqA);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(seqA);
  });
});

describe('boot and wake-up stretch', () => {
  it('starts dormant, wakes with a stretch, then settles to idle', () => {
    const { runtime, trace } = makeRuntime(1, 'dormant');
    expect(runtime.snapshot().state).toBe('dormant');
    runtime.dispatch({ type: 'command.wake' });
    expect(runtime.snapshot().state).toBe('waking');
    const wake = performs(trace).at(-1)!;
    expect(wake.kind).toBe('wake');
    expect(wake.durationMs).toBe(MOTE.timing.wakeDurationMs);
    run(runtime, MOTE.timing.wakeDurationMs + 50);
    expect(runtime.snapshot().state).toBe('idle');
  });

  it('ambient pointer movement does not wake a sleeping character', () => {
    const { runtime } = makeRuntime(1, 'dormant');
    for (let i = 0; i < 20; i++) runtime.dispatch({ type: 'pointer.move', x: 0.1 + i * 0.03, y: 0.5 });
    expect(runtime.snapshot().state).toBe('dormant');
  });

  it('timing scale stretches performance durations', () => {
    const { runtime, trace } = makeRuntime(1, 'dormant');
    runtime.setTimeScale(2);
    runtime.dispatch({ type: 'command.wake' });
    expect(performs(trace).at(-1)!.durationMs).toBe(MOTE.timing.wakeDurationMs * 2);
  });
});

describe('cursor curiosity', () => {
  it('needs real novelty (hysteresis) before becoming curious', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'pointer.move', x: 0.5, y: 0.5 });
    runtime.dispatch({ type: 'pointer.move', x: 0.51, y: 0.5 });
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'pointer.move', x: 0.56, y: 0.5 });
    expect(runtime.snapshot().state).toBe('curious');
    expect(runtime.snapshot().current?.kind).toBe('notice');
    expect(runtime.snapshot().current?.focus).toEqual({ x: 0.56, y: 0.5 });
  });

  it('fades back to idle after the pointer stops, then observes a refractory period', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'pointer.move', x: 0.2, y: 0.5 });
    runtime.dispatch({ type: 'pointer.move', x: 0.3, y: 0.5 });
    run(runtime, MOTE.timing.curiosityLingerMs + 20);
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'pointer.move', x: 0.5, y: 0.5 });
    expect(runtime.snapshot().state).toBe('idle'); // refractory
    run(runtime, MOTE.timing.curiosityRefractoryMs + 20);
    runtime.dispatch({ type: 'pointer.move', x: 0.6, y: 0.5 });
    expect(runtime.snapshot().state).toBe('curious');
  });
});

describe('delight, attention and cancellation', () => {
  it('delight is transient and returns to idle', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'command.delight' });
    expect(runtime.snapshot().state).toBe('celebrating');
    run(runtime, MOTE.timing.celebrateDurationMs + 20);
    expect(runtime.snapshot().state).toBe('idle');
    expect(trace.some((e) => e.type === 'cancel')).toBe(false);
  });

  it('an interrupted transient performance is explicitly cancelled', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'command.delight' });
    const id = runtime.snapshot().current!.requestId;
    run(runtime, 200);
    runtime.dispatch({ type: 'attention.request' });
    expect(trace).toContainEqual(expect.objectContaining({ type: 'cancel', requestId: id }));
    expect(runtime.snapshot().state).toBe('attentive');
  });

  it('attention releases or times out back to idle', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'attention.request' });
    runtime.dispatch({ type: 'attention.release' });
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'attention.request' });
    run(runtime, MOTE.timing.attentionTimeoutMs + 20);
    expect(runtime.snapshot().state).toBe('idle');
  });
});

describe('humor arbitration', () => {
  it('plays a known mock gag when idle and labels it mock', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'really', mock: true });
    const cur = runtime.snapshot().current!;
    expect(cur.kind).toBe('play');
    expect(cur.caption).toBe('REALLY?');
    expect(cur.mock).toBe(true);
  });

  it('never plays unknown references', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'not-in-catalog', mock: true });
    expect(runtime.snapshot().state).toBe('idle');
    expect(drops(trace).at(-1)!.reason).toMatch(/unknown reference/);
  });

  it('a topical/gag fixture never overrides intentional attention', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'attention.request' });
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'really', mock: true });
    expect(runtime.snapshot().state).toBe('attentive');
    expect(drops(trace).at(-1)!.reason).toBe('suppressed while attentive');
  });

  it('a serious warning has no comic overlay and pre-empts a running gag', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'really', mock: true });
    runtime.dispatch({ type: 'warning.raise', message: 'Disk almost full' });
    const warn = runtime.snapshot().current!;
    expect(warn.kind).toBe('warn');
    expect(warn.variant).toBeUndefined();
    expect(warn.referenceId).toBeUndefined();
    expect(trace.some((e) => e.type === 'cancel')).toBe(true);
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'oops', mock: true });
    expect(runtime.snapshot().current!.kind).toBe('warn');
  });

  it('respects the global humor cooldown and dismissal cooldown', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'settings.humor', frequency: 'normal' });
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'really', mock: true });
    runtime.dispatch({ type: 'gag.dismiss' });
    expect(runtime.snapshot().state).toBe('idle');
    run(runtime, MOTE.timing.humorCooldownMs.normal + 100);
    // Global cooldown passed, but the dismissed gag's own cooldown (×3) has not.
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'really', mock: true });
    expect(drops(trace).at(-1)!.reason).toBe('gag "really" cooldown');
    // A different gag is allowed.
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'oops', mock: true });
    expect(runtime.snapshot().current!.referenceId).toBe('oops');
  });

  it('humor off suppresses all gags', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'settings.humor', frequency: 'off' });
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'really', mock: true });
    expect(drops(trace).at(-1)!.reason).toBe('humor off');
  });
});

describe('requested habits', () => {
  it('plays a known habit on request when idle, but not while attentive', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'habit.trigger', habitId: 'zoomies' });
    expect(runtime.snapshot().current!.variant).toBe('zoomies');
    runtime.dispatch({ type: 'attention.request' });
    runtime.dispatch({ type: 'habit.trigger', habitId: 'stray-particle' });
    expect(runtime.snapshot().state).toBe('attentive');
    runtime.dispatch({ type: 'habit.trigger', habitId: 'nope' });
    expect(drops(trace).at(-1)!.reason).toMatch(/unknown habit/);
  });
});

describe('privacy stop', () => {
  it('cancels the current performance, ignores everything, and resumes on request', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'command.delight' });
    run(runtime, 100);
    runtime.dispatch({ type: 'privacy.stop' });
    expect(trace.some((e) => e.type === 'cancel')).toBe(true);
    const snap = runtime.snapshot();
    expect(snap.state).toBe('stopped');
    expect(snap.current!.kind).toBe('rest');
    expect(snap.current!.variant).toBe('privacy');

    const before = performs(trace).length;
    runtime.dispatch({ type: 'interaction.poke' });
    runtime.dispatch({ type: 'attention.request' });
    runtime.dispatch({ type: 'warning.raise', message: 'x' });
    runtime.dispatch({ type: 'reference.recognized', referenceId: 'really', mock: true });
    runtime.dispatch({ type: 'pointer.move', x: 0.1, y: 0.1 });
    runtime.dispatch({ type: 'pointer.move', x: 0.9, y: 0.9 });
    run(runtime, 10 * 60_000, 250); // ten minutes: no habits, no sleep transition
    expect(performs(trace).length).toBe(before);
    expect(runtime.snapshot().state).toBe('stopped');

    runtime.dispatch({ type: 'privacy.resume' });
    expect(runtime.snapshot().state).toBe('waking');
  });
});

describe('idle presence without attention spam', () => {
  it('keeps ambient habits rare, sleeps after inactivity, and stays quiet asleep', () => {
    const { runtime, trace } = makeRuntime(11);
    run(runtime, 10 * 60_000, 50);
    const habits = trace.flatMap((e) => (e.type === 'perform' && e.intent.kind === 'play' ? [e.t] : []));
    const sleepAt = trace.find((e) => e.type === 'transition' && e.to === 'dormant')!.t;
    expect(sleepAt).toBeGreaterThanOrEqual(MOTE.timing.sleepAfterMs);
    expect(sleepAt).toBeLessThan(MOTE.timing.sleepAfterMs + 1000);
    const minGap = Math.min(...MOTE.ambientHabits.map((h) => h.minIntervalMs));
    expect(habits.length).toBeGreaterThanOrEqual(1); // alive, not inert
    expect(habits.length).toBeLessThanOrEqual(Math.floor(MOTE.timing.sleepAfterMs / minGap));
    for (let i = 1; i < habits.length; i++) {
      expect(habits[i]! - habits[i - 1]!).toBeGreaterThanOrEqual(minGap);
    }
    expect(habits.every((t) => t < sleepAt)).toBe(true);
    expect(transitions(trace).at(-1)).toBe('dormant');
  });

  it('stays awake for a review session when asked, still sleeps on command, and naps again once the aid is off', () => {
    const { runtime, trace } = makeRuntime(11);
    runtime.setStayAwake(true);
    run(runtime, 10 * 60_000, 50);
    expect(trace.some((e) => e.type === 'transition' && e.to === 'dormant')).toBe(false);
    expect(runtime.snapshot().state).not.toBe('dormant');
    runtime.dispatch({ type: 'command.sleep' });
    expect(runtime.snapshot().state).toBe('dormant');
    runtime.dispatch({ type: 'command.wake' });
    runtime.setStayAwake(false);
    run(runtime, MOTE.timing.sleepAfterMs + 30_000, 50);
    expect(runtime.snapshot().state).toBe('dormant');
  });
});

describe('determinism and scenarios', () => {
  it('the same scenario and seed produce an identical trace, regardless of frame size', () => {
    const s = scenario('idle-no-spam');
    const t1 = runHeadless(new CharacterRuntime({ character: MOTE, seed: s.seed }), s, { stepMs: 16 });
    const t2 = runHeadless(new CharacterRuntime({ character: MOTE, seed: s.seed }), s, { stepMs: 16 });
    const t3 = runHeadless(new CharacterRuntime({ character: MOTE, seed: s.seed }), s, { stepMs: 33 });
    expect(t2).toEqual(t1);
    // Event times are exact and habits roll on a 1 s grid, so frame size only shifts
    // timer-based transitions by < one frame.
    const kinds = (t: typeof t1) => performs(t).map((i) => `${i.kind}:${i.variant ?? ''}`);
    expect(kinds(t3)).toEqual(kinds(t1));
  });

  it('humor-suppression fixture: suppressed, played once, then held by cooldown', () => {
    const s = scenario('humor-suppression');
    const trace = runHeadless(new CharacterRuntime({ character: MOTE, seed: s.seed }), s);
    const gags = performs(trace).filter((i) => i.referenceId);
    expect(gags.map((g) => g.referenceId)).toEqual(['really']);
    expect(drops(trace).map((d) => d.reason)).toEqual(
      expect.arrayContaining(['suppressed while attentive', 'suppressed while warning', 'humor cooldown']),
    );
  });

  it('privacy-stop fixture ends awake after resume', () => {
    const s = scenario('privacy-stop');
    const rt = new CharacterRuntime({ character: MOTE, seed: s.seed });
    const trace = runHeadless(rt, s);
    expect(transitions(trace)).toEqual(['dormant', 'waking', 'idle', 'celebrating', 'stopped', 'waking', 'idle']);
  });
});
