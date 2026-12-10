import { describe, expect, it } from 'vitest';
import { parseInputEvent } from '../src/core';
import { DEFAULT_TUNING, MoteBody, MOTE } from '../src/characters/mote';
import { voiceFor } from '../src/characters/mote/voice/channel';
import { describeIntent } from '../src/communication/text-embodiment';
import { respondTo } from '../src/cognition/scripted-responder';
import { isAllowedAction, type ResponderContext } from '../src/cognition/responder';
import { GestureRecognizer, type Gesture, type PointerSample } from '../src/play/gestures';
import { CatchGame, CATCH, type CatchInput } from '../src/play/catch';
import { formatClock, formatSpan, Timer } from '../src/play/timer';
import { World } from '../src/app/world';
import { drops, makeRuntime, performs, run, transitions } from './helpers';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

// ── runtime ─────────────────────────────────────────────────────────────────

describe('focus sessions in the runtime', () => {
  it('focus: hourglass, no habits or gags, no dozing off; requests return to focus', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'focus.start', durationMs: 25 * 60_000 });
    expect(runtime.snapshot().state).toBe('focus');
    expect(runtime.snapshot().current).toMatchObject({ kind: 'focus', variant: 'hourglass', timerMs: 25 * 60_000 });
    run(runtime, MOTE.timing.sleepAfterMs + 60_000, 100);
    expect(runtime.snapshot().state).toBe('focus'); // no sleep, no habits
    expect(performs(trace).filter((i) => i.kind === 'play')).toEqual([]);
    runtime.dispatch({ type: 'habit.trigger', habitId: 'zoomies' });
    runtime.dispatch({ type: 'reference.recognized', referenceId: MOTE.gags[0]!.id, mock: true });
    expect(drops(trace).map((d) => d.reason)).toEqual(expect.arrayContaining(['suppressed while focus']));
    runtime.dispatch({ type: 'request.start', requestId: 'r1', via: 'typed' });
    runtime.dispatch({ type: 'request.result', requestId: 'r1', result: { tone: 'answer', message: 'ok', source: 'scripted' } });
    run(runtime, 10_000);
    expect(runtime.snapshot().state).toBe('focus');
    runtime.dispatch({ type: 'focus.end', completed: true });
    expect(runtime.snapshot().state).toBe('idle');
  });

  it('privacy stop and sleep end a focus session; a game cannot start during one', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'focus.start', durationMs: 60_000 });
    runtime.dispatch({ type: 'game.start', game: 'catch' });
    expect(runtime.snapshot().game).toBeNull();
    runtime.dispatch({ type: 'privacy.stop' });
    expect(runtime.snapshot().focusMs).toBeNull();
    runtime.dispatch({ type: 'privacy.resume' });
    run(runtime, 5000);
    expect(runtime.snapshot().state).toBe('idle');
  });
});

describe('touch in the runtime', () => {
  it('pet, tickle and squish start and end; their after-effects settle back', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'touch.start', touch: 'pet' });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'touch', variant: 'pet' });
    runtime.dispatch({ type: 'touch.end', touch: 'pet' });
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'touch.start', touch: 'tickle' });
    runtime.dispatch({ type: 'touch.end', touch: 'tickle' });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'touch', variant: 'tickled' });
    run(runtime, 1100);
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'touch.start', touch: 'squish' });
    runtime.dispatch({ type: 'touch.end', touch: 'squish' });
    expect(runtime.snapshot().current?.variant).toBe('unsquish');
    // A mismatched end is ignored.
    runtime.dispatch({ type: 'touch.end', touch: 'hold' });
    expect(drops(trace).at(-1)?.reason).toBe('no matching touch');
  });

  it('hold + fling → flung; held without a throw → settles', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'touch.start', touch: 'hold' });
    runtime.dispatch({ type: 'touch.end', touch: 'hold', fling: { vx: 2, vy: -3 } });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'touch', variant: 'flung' });
    run(runtime, 2500);
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'touch.start', touch: 'hold' });
    runtime.dispatch({ type: 'touch.end', touch: 'hold' });
    expect(runtime.snapshot().state).toBe('idle');
  });

  it('touch respects tasks, sleep and privacy', () => {
    const { runtime, trace } = makeRuntime(1, 'dormant');
    runtime.dispatch({ type: 'touch.start', touch: 'pet' });
    expect(runtime.snapshot().state).toBe('dormant'); // stroking a sleeper doesn't wake it
    runtime.dispatch({ type: 'touch.start', touch: 'hold' });
    expect(runtime.snapshot().state).toBe('waking');
    run(runtime, 3000);
    runtime.dispatch({ type: 'request.start', requestId: 'r1', via: 'typed' });
    runtime.dispatch({ type: 'touch.start', touch: 'tickle' });
    expect(runtime.snapshot().state).toBe('thinking');
    expect(drops(trace).at(-1)?.reason).toBe('busy: thinking');
    runtime.dispatch({ type: 'request.cancel', requestId: 'r1' });
    runtime.dispatch({ type: 'privacy.stop' });
    runtime.dispatch({ type: 'touch.start', touch: 'pet' });
    expect(runtime.snapshot().state).toBe('stopped');
  });

  it('a touch the host never ends times out', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'touch.start', touch: 'hold' });
    run(runtime, 61_000, 100);
    expect(runtime.snapshot().state).toBe('idle');
  });
});

describe('games in the runtime', () => {
  it('catch: ready → moments react briefly → back to play; streak and best tracked; ends cleanly', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'game.start', game: 'catch' });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'game', variant: 'ready' });
    runtime.dispatch({ type: 'game.moment', moment: 'caught', streak: 3 });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'game', variant: 'caught', streak: 3 });
    run(runtime, 1200);
    expect(runtime.snapshot().current?.variant).toBe('play');
    run(runtime, MOTE.timing.sleepAfterMs + 1000, 100);
    expect(runtime.snapshot().state).toBe('game'); // no dozing mid-game
    runtime.dispatch({ type: 'game.moment', moment: 'missed', streak: 0 });
    expect(runtime.snapshot().game).toEqual({ game: 'catch', streak: 0, best: 3 });
    runtime.dispatch({ type: 'game.end', best: 3 });
    expect(runtime.snapshot().state).toBe('idle');
    expect(transitions(trace)).toContain('game');
  });

  it('sleep ends the game', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'game.start', game: 'catch' });
    runtime.dispatch({ type: 'command.sleep' });
    expect(runtime.snapshot().game).toBeNull();
  });
});

describe('validation of the new events', () => {
  it('accepts well-formed and rejects the rest', () => {
    expect(parseInputEvent({ type: 'touch.end', touch: 'hold', fling: { vx: 1, vy: -2 } })).toEqual({ type: 'touch.end', touch: 'hold', fling: { vx: 1, vy: -2 } });
    expect(parseInputEvent({ type: 'focus.start', durationMs: 1500_000 })).toEqual({ type: 'focus.start', durationMs: 1500_000 });
    expect(parseInputEvent({ type: 'game.moment', moment: 'caught', streak: 2 })).toMatchObject({ streak: 2 });
    for (const bad of [
      { type: 'touch.start', touch: 'punch' },
      { type: 'touch.end', touch: 'pet', fling: { vx: 1, vy: 1 } },
      { type: 'touch.end', touch: 'hold', fling: { vx: 99, vy: 1 } },
      { type: 'focus.start', durationMs: 1000 },
      { type: 'focus.start', durationMs: 4 * 3600_000 },
      { type: 'game.start', game: 'chess' },
      { type: 'game.moment', moment: 'teleport', streak: 1 },
      { type: 'game.moment', moment: 'caught', streak: -1 },
    ]) {
      expect(() => parseInputEvent(bad), JSON.stringify(bad)).toThrow();
    }
  });
});

// ── shared play logic ───────────────────────────────────────────────────────

describe('timer (wall clock)', () => {
  it('counts down, reports progress, fires once, and survives a reload', () => {
    let now = 1_000_000;
    const store = mem();
    const t = new Timer(store, () => now);
    t.start('focus', 25 * 60_000);
    now += 5 * 60_000;
    expect(t.progress()).toBeCloseTo(0.2);
    expect(t.remainingMs()).toBe(20 * 60_000);
    const again = new Timer(store, () => now);
    expect(again.current?.kind).toBe('focus');
    expect(again.poll()).toBeNull();
    now += 20 * 60_000;
    expect(again.poll()?.totalMs).toBe(25 * 60_000);
    expect(again.poll()).toBeNull();
    expect(new Timer(store, () => now).current).toBeNull();
  });

  it('clamps durations and ignores corrupt storage', () => {
    const store = mem();
    const t = new Timer(store, () => 0);
    expect(t.start('timer', 5).totalMs).toBe(60_000);
    expect(t.start('timer', 1e12).totalMs).toBe(3 * 3600_000);
    store.setItem('swarm.timer.v1', '{"kind":"focus","startedAt":0,"endsAt":5,"totalMs":99}');
    expect(new Timer(store, () => 0).current).toBeNull();
    store.setItem('swarm.timer.v1', 'not json');
    expect(new Timer(store, () => 0).current).toBeNull();
    expect(formatClock(65_000)).toBe('1:05');
    expect(formatClock(3_725_000)).toBe('1:02:05');
    expect(formatSpan(90 * 60_000)).toBe('1 hour 30 minutes');
  });
});

describe('gesture recognizer', () => {
  const feed = (r: GestureRecognizer, samples: PointerSample[]) => samples.flatMap((s) => r.push(s));
  const at = (t: number, x: number, y: number, down = false, onBody = true): PointerSample => ({ t, x, y, down, onBody });

  it('a quick click is a tap (poke), on or off the body', () => {
    const r = new GestureRecognizer();
    expect(feed(r, [at(0, 0, 0, true), at(120, 0.02, 0, false)])).toEqual([{ type: 'tap', onBody: true }]);
    expect(feed(r, [at(500, 4, 0, true, false), at(600, 4, 0, false, false)])).toEqual([{ type: 'tap', onBody: false }]);
  });

  it('press and drag picks up; a fast release throws, a slow one just drops', () => {
    const r = new GestureRecognizer();
    const g = feed(r, [at(0, 0, 0, true), at(30, 0.3, 0, true), at(60, 0.8, -0.2, true), at(90, 1.4, -0.5, true), at(100, 1.5, -0.55, false)]);
    expect(g[0]).toEqual({ type: 'start', touch: 'hold' });
    const end = g[1] as Extract<Gesture, { type: 'end' }>;
    expect(end.touch).toBe('hold');
    expect(end.velocity!.x).toBeGreaterThan(4);
    const r2 = new GestureRecognizer();
    const slow = feed(r2, [at(0, 0, 0, true), at(200, 0.3, 0, true), at(800, 0.5, 0, true), at(1600, 0.52, 0, false)]);
    expect(slow.at(-1)).toEqual({ type: 'end', touch: 'hold' });
  });

  it('press and hold still squishes until release', () => {
    const r = new GestureRecognizer();
    expect(feed(r, [at(0, 0, 0, true), at(200, 0, 0, true), at(400, 0.01, 0, true), at(900, 0.01, 0, false)])).toEqual([
      { type: 'start', touch: 'squish' },
      { type: 'end', touch: 'squish' },
    ]);
  });

  it('slow sustained strokes on the body pet; a quick pass across does not', () => {
    const r = new GestureRecognizer();
    const strokes: PointerSample[] = [];
    for (let t = 0; t <= 1200; t += 33) strokes.push(at(t, -0.5 + 0.0015 * t, 0.1 * Math.sin(t / 300)));
    expect(feed(r, strokes)).toEqual([{ type: 'start', touch: 'pet' }]);
    expect(feed(r, [at(1300, 0, 0, false, false), at(2000, 0, 0, false, false)])).toEqual([{ type: 'end', touch: 'pet' }]);
    const pass = new GestureRecognizer();
    const fast: PointerSample[] = [];
    for (let t = 0; t <= 300; t += 16) fast.push(at(t, -1 + t / 100, 0, false, Math.abs(-1 + t / 100) < 1));
    expect(feed(pass, fast)).toEqual([]);
  });

  it('quick wiggles tickle, and it stops when the wiggling does', () => {
    const r = new GestureRecognizer();
    const wiggle: PointerSample[] = [];
    for (let t = 0; t <= 600; t += 20) wiggle.push(at(t, 0.3 * Math.sign(Math.sin(t / 40)) + 0.001 * t, 0));
    const g = feed(r, wiggle);
    expect(g).toContainEqual({ type: 'start', touch: 'tickle' });
    expect(r.touching).toBe('tickle');
    expect(feed(r, [at(1500, 0.2, 0), at(1550, 0.21, 0)])).toEqual([{ type: 'end', touch: 'tickle' }]);
  });

  it('leaving the surface ends any touch', () => {
    const r = new GestureRecognizer();
    feed(r, [at(0, 0, 0, true), at(50, 0.5, 0, true)]);
    expect(r.leave(60)).toEqual([{ type: 'end', touch: 'hold' }]);
  });
});

describe('catch (pure simulation)', () => {
  const view = { w: 16, h: 10 };
  const idle: CatchInput = { pointer: null, pressed: false, released: false, pointerVelocity: { x: 0, y: 0 } };
  const stepUntil = (g: CatchGame, pred: (m: string[]) => boolean, input: (g: CatchGame) => CatchInput = () => idle, maxS = 10) => {
    const all: string[] = [];
    for (let t = 0; t < maxS; t += 1 / 60) {
      const m = g.step(1 / 60, input(g)) as string[];
      all.push(...m);
      if (pred(m)) return all;
    }
    return all;
  };

  it('a full rally: toss → the owner grabs it → lobs it back → the character catches it', () => {
    const g = new CatchGame(view, 3);
    expect(stepUntil(g, (m) => m.includes('toss'))).toContain('toss');
    // Grab it mid-flight.
    for (let i = 0; i < 20; i++) g.step(1 / 60, idle);
    const b = g.state.ball;
    expect(g.step(1 / 60, { ...idle, pointer: { x: b.x, y: b.y }, pressed: true })).toContain('owner-caught');
    expect(g.state).toMatchObject({ phase: 'owner', streak: 1 });
    // Release without a flick: a gentle lob to the character, who catches it.
    expect(g.step(1 / 60, { ...idle, pointer: { x: g.state.ball.x, y: g.state.ball.y }, released: true })).toContain('owner-threw');
    const m = stepUntil(g, (x) => x.includes('caught') || x.includes('missed'));
    expect(m).toContain('caught');
    expect(g.state).toMatchObject({ phase: 'carried', streak: 2, best: 2, catches: 2 });
  });

  it('a flick throws with the pointer velocity; the character runs and jumps for it', () => {
    const g = new CatchGame(view, 5);
    stepUntil(g, (m) => m.includes('toss'));
    const b = g.state.ball;
    g.step(1 / 60, { ...idle, pointer: { x: b.x, y: b.y }, pressed: true });
    g.step(1 / 60, { ...idle, pointer: { x: 3, y: 0 }, released: true, pointerVelocity: { x: -6, y: -7 } });
    let maxLeap = 0;
    stepUntil(g, (x) => {
      maxLeap = Math.max(maxLeap, -g.state.character.y);
      return x.includes('caught') || x.includes('missed');
    });
    expect(maxLeap).toBeGreaterThan(0);
    expect(Math.abs(g.state.character.x)).toBeLessThan(view.w / 2);
  });

  it('missing it resets the streak; the character fetches the loose ball and plays on', () => {
    const g = new CatchGame(view, 7);
    const m = stepUntil(g, (x) => x.includes('toss'), () => idle);
    expect(m).toContain('toss');
    const after = stepUntil(g, (x) => x.includes('fetch'));
    expect(after).toEqual(expect.arrayContaining(['owner-missed', 'fetch']));
    expect(g.state.streak).toBe(0);
    expect(stepUntil(g, () => g.state.phase === 'carried')).toBeDefined();
    expect(g.state.phase).toBe('carried');
  });

  it('ends itself when nobody plays for a while; deterministic per seed', () => {
    const g = new CatchGame(view, 1);
    expect(stepUntil(g, (x) => x.includes('end'), () => idle, CATCH.idleEnd + 5)).toContain('end');
    const a = new CatchGame(view, 9);
    const b = new CatchGame(view, 9);
    for (let i = 0; i < 300; i++) {
      a.step(1 / 60, idle);
      b.step(1 / 60, idle);
    }
    expect(a.state).toEqual(b.state);
  });
});

// ── responder ───────────────────────────────────────────────────────────────

describe('prompts for focus, timers and catch', () => {
  const ctx = (extra: Partial<ResponderContext> = {}): ResponderContext => ({ now: new Date('2026-12-10T10:00:00'), occasions: [], daypart: 'morning', weather: null, ...extra });

  it('starts sessions, timers and breaks with parsed, bounded durations', () => {
    expect(respondTo('focus', ctx()).action).toEqual({ type: 'timer.start', kind: 'focus', ms: 25 * 60_000 });
    expect(respondTo("let's focus for 50 minutes", ctx()).action).toEqual({ type: 'timer.start', kind: 'focus', ms: 50 * 60_000 });
    expect(respondTo('pomodoro please', ctx()).action).toMatchObject({ kind: 'focus' });
    expect(respondTo('focus for an hour and a half', ctx()).action).toMatchObject({ ms: 90 * 60_000 });
    expect(respondTo('take a break', ctx()).action).toEqual({ type: 'timer.start', kind: 'timer', ms: 5 * 60_000, label: 'break' });
    expect(respondTo('set a timer for 10 minutes', ctx()).action).toEqual({ type: 'timer.start', kind: 'timer', ms: 10 * 60_000 });
    expect(respondTo('set a timer', ctx()).result.message).toMatch(/How long/);
    expect(respondTo('timer 500 hours', ctx()).action).toBeUndefined();
    for (const r of ['focus', 'take a break', 'timer 10 min'].map((q) => respondTo(q, ctx()))) expect(isAllowedAction(r.action)).toBe(true);
    expect(isAllowedAction({ type: 'timer.start', kind: 'focus', ms: 10 })).toBe(false);
  });

  it('does not hijack knowledge questions', () => {
    for (const q of ['what is focus mode in vs code?', 'how does the pomodoro technique work?']) expect(respondTo(q, ctx()).action).toBeUndefined();
  });

  it('stop and status use the actual timer', () => {
    expect(respondTo('stop focus', ctx()).action).toBeUndefined();
    const running = ctx({ timer: { kind: 'focus', label: null, remainingMs: 12 * 60_000 } });
    expect(respondTo('stop focus', running).action).toEqual({ type: 'timer.stop' });
    expect(respondTo('how much time is left?', running).result.message).toBe('12 minutes left of focus.');
  });

  it('catch starts a game, but not during a focus session', () => {
    expect(respondTo("let's play catch", ctx()).action).toEqual({ type: 'play.catch' });
    expect(respondTo('play catch', ctx({ timer: { kind: 'focus', label: null, remainingMs: 60_000 } })).action).toBeUndefined();
    expect(respondTo('stop playing', ctx({ playing: true })).action).toEqual({ type: 'play.stop' });
  });
});

// ── Mote: body, voice, text ─────────────────────────────────────────────────

describe("Mote's body for play", () => {
  const settle = (b: MoteBody, ms: number) => {
    for (let t = 0; t < ms; t += 16) b.step(16);
  };

  it('hourglass: sand drains from the top bowl to the bottom as the timer runs', () => {
    const b = new MoteBody(1, DEFAULT_TUNING);
    b.setViewport(1200, 800);
    b.perform({ requestId: 'f', kind: 'focus', intensity: 0.2, variant: 'hourglass', timerMs: 60_000 });
    const sandAbove = () => b.particles.filter((p) => p.vis > 0.5 && p.y < b.center.y - 0.15 && Math.abs(p.x - b.center.x) < 0.7 && p.y > b.center.y - 1.15).length;
    b.setTimerProgress(0);
    settle(b, 2500);
    const full = sandAbove();
    b.setTimerProgress(1);
    settle(b, 2500);
    const empty = sandAbove();
    expect(full).toBeGreaterThan(40);
    expect(empty).toBeLessThan(full / 4);
    expect(b.figureAmount).toBeGreaterThan(0.9);
  });

  it('thrown: flies, stays on the surface, lands and comes home', () => {
    const b = new MoteBody(2, DEFAULT_TUNING);
    b.setViewport(1200, 800);
    settle(b, 500);
    const home = { x: b.center.x, y: b.center.y };
    b.fling({ x: 1.5, y: -1.5 });
    let maxX = 0;
    let minY = 0;
    for (let t = 0; t < 1500; t += 16) {
      b.step(16);
      maxX = Math.max(maxX, b.center.x);
      minY = Math.min(minY, b.center.y);
    }
    const u = b.viewUnits;
    expect(maxX).toBeGreaterThan(2);
    expect(maxX).toBeLessThanOrEqual(u.w / 2);
    expect(minY).toBeGreaterThanOrEqual(-u.h / 2);
    settle(b, 4000);
    expect(Math.hypot(b.center.x - home.x, b.center.y - home.y)).toBeLessThan(0.2);
  });

  it('held: follows the hand; the ball is one of its own dots', () => {
    const b = new MoteBody(3, DEFAULT_TUNING);
    b.setViewport(1200, 800);
    const n = b.particles.length;
    b.setTravel({ x: 0.75, y: 0.4, mode: 'held' });
    settle(b, 1000);
    expect(b.surfaceCenter.x).toBeCloseTo(0.75, 1);
    expect(b.hitTest({ x: 0.75, y: 0.4 })).toBe(true);
    expect(b.hitTest({ x: 0.1, y: 0.9 })).toBe(false);
    b.setBall('carried');
    settle(b, 600);
    const ball = b.particles[b.ballParticle]!;
    expect(ball.y).toBeLessThan(b.center.y - 0.9);
    b.setBall({ x: 0.2, y: 0.5 });
    settle(b, 400);
    expect((ball.x / b.viewUnits.w) + 0.5).toBeCloseTo(0.2, 1);
    expect(b.particles.length).toBe(n);
    b.setBall(null);
    expect(b.ballParticle).toBe(-1);
  });

  it('voice: purrs when stroked, stays silent while focusing; text describes every new intent', () => {
    expect(voiceFor({ requestId: 'a', kind: 'touch', intensity: 0.6, variant: 'pet' })?.kind).toBe('purr');
    expect(voiceFor({ requestId: 'b', kind: 'focus', intensity: 0.2, variant: 'hourglass' })).toBeNull();
    expect(describeIntent({ requestId: 'c', kind: 'focus', intensity: 0.2, timerMs: 25 * 60_000 }, 'Mote')).toMatch(/hourglass.*25 minutes/);
    expect(describeIntent({ requestId: 'd', kind: 'game', intensity: 0.6, variant: 'caught', streak: 4 }, 'Mote')).toBe('Mote caught it (4 in a row)!');
    expect(describeIntent({ requestId: 'e', kind: 'touch', intensity: 0.9, variant: 'flung' }, 'Mote')).toMatch(/throw Mote/);
  });
});

// ── the World: end to end without a browser ────────────────────────────────

describe('play in the World', () => {
  const make = () => {
    let wall = Date.parse('2026-12-10T10:00:00');
    const store = mem();
    const w = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage: store, clock: () => new Date(wall), wallClock: () => wall });
    w.setViewport(1200, 800);
    w.dispatch({ type: 'command.wake' });
    const tick = (ms: number) => {
      for (let t = 0; t < ms; t += 16) w.tick(16);
    };
    tick(3000);
    return { w, tick, advanceWall: (ms: number) => (wall += ms), store };
  };

  it('“focus 1 minute” → hourglass; time passes on the wall clock → DONE!', async () => {
    const { w, tick, advanceWall } = make();
    w.submitPrompt('focus 1 minute');
    await Promise.resolve();
    tick(1500);
    expect(w.snapshot().focusMs).toBe(60_000); // the reply is still on show; focus follows it
    tick(10_000);
    expect(w.snapshot().state).toBe('focus');
    expect(w.play.timer.current?.totalMs).toBe(60_000);
    advanceWall(61_000);
    w.play.pollTimer(); // what the host's 1 s interval does while the tab is hidden
    expect(w.snapshot().focusMs).toBeNull();
    tick(500);
    expect(w.snapshot().current?.caption).toBe('DONE!');
    expect(w.conversation.at(-1)?.text).toMatch(/Focus session done: 1 minute/);
  });

  it('privacy stop ends the focus session and says so', () => {
    const { w } = make();
    w.play.startTimer('focus', 10 * 60_000);
    w.dispatch({ type: 'privacy.stop' });
    expect(w.play.timer.current).toBeNull();
    expect(w.conversation.at(-1)?.text).toBe('Focus session stopped (privacy stop).');
  });

  it('pointer gestures on the body: drag and flick throws Mote', () => {
    const { w, tick } = make();
    const c = w.body.surfaceCenter;
    w.pointer({ kind: 'down', t: 10_000, x: c.x, y: c.y });
    w.pointer({ kind: 'move', t: 10_040, x: c.x + 0.03, y: c.y - 0.02 });
    expect(w.snapshot().current).toMatchObject({ kind: 'touch', variant: 'hold' });
    w.pointer({ kind: 'move', t: 10_080, x: c.x + 0.08, y: c.y - 0.06 });
    w.pointer({ kind: 'up', t: 10_100, x: c.x + 0.1, y: c.y - 0.08 });
    expect(w.snapshot().current).toMatchObject({ kind: 'touch', variant: 'flung' });
    tick(300);
    expect(w.body.center.x).toBeGreaterThan(0.5);
  });

  it('a click is still a poke', () => {
    const { w } = make();
    w.pointer({ kind: 'down', t: 20_000, x: 0.9, y: 0.9 });
    w.pointer({ kind: 'up', t: 20_080, x: 0.9, y: 0.9 });
    expect(w.snapshot().state).toBe('celebrating');
  });

  it('typed touches give keyboard users the same interactions', async () => {
    const { w, tick } = make();
    w.submitPrompt('pet mote');
    await Promise.resolve();
    tick(800);
    expect(w.snapshot().current).toMatchObject({ kind: 'touch', variant: 'pet' });
    tick(3200);
    expect(w.snapshot().state).toBe('idle');
    w.submitPrompt('throw yourself');
    await Promise.resolve();
    tick(800);
    expect(w.snapshot().current).toMatchObject({ kind: 'touch', variant: 'flung' });
    expect(respondTo('is it ok to pet a cat?').action).toBeUndefined();
  });

  it('catch: toss, and the ball is a dot of Mote’s', () => {
    const { w, tick } = make();
    expect(w.play.startGame()).toBeNull();
    expect(w.snapshot().state).toBe('game');
    tick(1500);
    expect(w.play.gameState?.phase).toBe('flying');
    expect(w.body.ballParticle).toBeGreaterThanOrEqual(0);
    w.play.stopGame();
    expect(w.snapshot().state).toBe('idle');
    expect(w.body.ballParticle).toBe(-1);
    expect(w.conversation.at(-1)?.text).toMatch(/Catch is over/);
  });
});
