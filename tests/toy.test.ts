import { describe, expect, it } from 'vitest';
import { World } from '../src/app/world';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { respondTo } from '../src/cognition/scripted-responder';
import { isAllowedAction } from '../src/cognition/responder';
import { OBJECTS, objectIn } from '../src/app/objects';
import { planBounds, planMote } from '../src/characters/mote';
import { CatchGame } from '../src/play/catch';
import { chase, keepUp, TOY } from '../src/play/toy';

const setup = (over: { reducedMotion?: boolean; toys?: boolean; wide?: boolean } = {}) => {
  const m = new Map<string, string>();
  const { toys, wide, ...t } = over;
  const make = () => new World({ seed: 1, tuning: { ...DEFAULT_TUNING, ...t }, ...(toys === undefined ? {} : { toys }), storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) } });
  const world = make();
  const home = wide ? { x: 1410 / 1500, y: 0.5 } : { x: 0.5, y: 0.5 };
  if (wide) world.setViewport(1500, 260);
  const run = (ms: number, each?: () => void) => {
    for (let i = 0; i < ms; i += 16) {
      world.body.setRest(home);
      world.play.setHome(home);
      world.tick(16);
      each?.();
    }
  };
  world.dispatch({ type: 'command.wake' });
  run(5000);
  const u = world.body.viewUnits;
  const at = (dx: number, dy: number) => ({ x: home.x + dx / u.w, y: home.y + dy / u.h });
  const ball = () => {
    const p = world.body.particles[world.body.ballParticle];
    return p ? { x: p.x - (home.x - 0.5) * u.w, y: p.y - (home.y - 0.5) * u.h } : null;
  };
  let clock = 0;
  const pointer = (kind: 'down' | 'move' | 'up', p: { x: number; y: number }) => world.pointer({ kind, t: (clock += 20), ...p });
  return { world, run, ball, at, pointer, make };
};

describe('the ball lying out', () => {
  it('is one of its own dots, beside it, and gives way to rest, quiet, focus and signs', () => {
    const { world, run, ball } = setup();
    const n = world.body.particles.length;
    run(1000);
    expect(ball()!.x).toBeCloseTo(TOY.x, 1);
    expect(ball()!.y).toBeCloseTo(TOY.y, 1);
    expect(world.body.particles).toHaveLength(n);
    const tucked = (label: string) => expect(world.body.ballParticle, label).toBe(-1);
    world.setQuiet(true);
    run(1500);
    tucked('quiet');
    world.setQuiet(false);
    run(1500);
    expect(ball()).not.toBeNull();
    world.play.startTimer('focus', 60_000);
    run(1500);
    tucked('focus');
    world.play.stopTimer();
    world.dispatch({ type: 'command.sleep' });
    run(1500);
    tucked('asleep');
    world.dispatch({ type: 'command.wake' });
    run(5000);
    world.dispatch({ type: 'privacy.stop' });
    run(1500);
    tucked('privacy stop');
  });

  it('stays in while it is away from home, and on the Stage', () => {
    const { world, run } = setup();
    for (let i = 0; i < 120; i++) {
      world.body.setRest({ x: 0.2, y: 0.5 });
      world.tick(16);
    }
    expect(world.body.ballParticle).toBe(-1);
    run(3000);
    expect(world.body.ballParticle).toBeGreaterThanOrEqual(0);
    const stage = setup({ toys: false });
    stage.run(1000);
    expect(stage.world.body.ballParticle).toBe(-1);
  });

  it('can be put away and got out by asking, and that is remembered', () => {
    const at = { now: new Date(2026, 11, 22, 12), occasions: [], weather: null, daypart: 'day' } as never;
    for (const [say, out] of [['put the ball away', false], ['get your ball out', true]] as const) {
      const r = respondTo(say, at);
      expect(r.action).toEqual({ type: 'play.ball', out });
      expect(isAllowedAction(r.action)).toBe(true);
    }
    expect(respondTo('play with your ball', at).action).toEqual({ type: 'habit.trigger', habitId: 'ball' });
    const busy = { ...(at as object), playing: true } as never;
    expect(respondTo('play with your ball', busy).action).toBeUndefined();
    expect(respondTo('play with your ball', busy).result.message).toMatch(/already playing/);
    expect(respondTo('play catch', at).action).toEqual({ type: 'play.catch' });
    const { world, run, make } = setup();
    world.play.setBallOut(false);
    run(1000);
    expect(world.body.ballParticle).toBe(-1);
    expect(make().play.ballIsOut).toBe(false);
  });
});

describe('playing alone', () => {
  it('starts and ends where the ball lies, inside the room there is', () => {
    for (const room of [3, 4, 20]) {
      expect(chase(0, room).ball).toEqual({ x: TOY.x, y: TOY.y });
      const end = chase(TOY.playS, room);
      expect(end.ball.x).toBeCloseTo(TOY.x);
      expect(end.character!.x).toBeCloseTo(0);
      for (let t = 0; t < TOY.playS; t += 0.05) expect(chase(t, room).ball.x).toBeGreaterThanOrEqual(-room - 1e-9);
    }
    for (let t = 0; t < TOY.playS; t += 0.05) expect(keepUp(t).ball.y).toBeLessThanOrEqual(-1.14);
  });

  it('chases it, comes home, and lets go when interrupted', () => {
    const { world, run, ball } = setup({ wide: true });
    const homeX = world.body.restingAt.x;
    world.dispatch({ type: 'habit.trigger', habitId: 'ball' });
    let far = 0;
    let ran = 0;
    run(TOY.playS * 1000, () => {
      far = Math.min(far, ball()?.x ?? 0);
      ran = Math.min(ran, world.body.center.x - homeX);
    });
    expect(far).toBeLessThan(-4);
    expect(ran).toBeLessThan(-2.5);
    run(1500);
    expect(Math.abs(world.body.center.x - homeX)).toBeLessThan(0.3);
    expect(ball()!.x).toBeCloseTo(TOY.x, 1);
    world.dispatch({ type: 'habit.trigger', habitId: 'ball' });
    run(2000);
    world.dispatch({ type: 'attention.request' });
    run(1500);
    expect(Math.abs(world.body.center.x - homeX)).toBeLessThan(0.4);
  });

  it('reduced motion: stays put and the ball only rocks', () => {
    const { world, run, ball } = setup({ reducedMotion: true });
    world.dispatch({ type: 'habit.trigger', habitId: 'ball' });
    run(5000, () => {
      expect(Math.abs(world.body.center.x)).toBeLessThan(0.3);
      expect(Math.abs(ball()!.x - TOY.x)).toBeLessThan(0.3);
    });
  });
});

describe('taking the ball starts catch', () => {
  it('it is in your hand; letting go lobs it back, played at home, and it lies there again after', () => {
    const { world, run, ball, at, pointer } = setup({ wide: true });
    run(1000);
    const homeX = world.body.restingAt.x;
    pointer('down', at(TOY.x, TOY.y));
    expect(world.play.gameState!.phase).toBe('owner');
    pointer('move', at(-4, 0));
    run(500);
    expect(ball()!.x).toBeCloseTo(-4, 0);
    pointer('up', at(-4, 0));
    let caught = false;
    run(3000, () => {
      caught ||= world.play.gameState!.streak > 0;
      expect(Math.abs(world.body.center.x - homeX)).toBeLessThan(8); // not off to the middle of the screen
    });
    expect(caught).toBe(true);
    world.play.stopGame();
    run(2500);
    expect(ball()!.x).toBeCloseTo(TOY.x, 1);
  });

  it('a press beside the ball or on Mote is not the ball', () => {
    const { world, run, at, pointer } = setup();
    run(1000);
    pointer('down', at(TOY.x - 1, TOY.y));
    pointer('up', at(TOY.x - 1, TOY.y));
    pointer('down', at(0, 0));
    pointer('up', at(0, 0));
    expect(world.play.gameRunning).toBe(false);
  });

  it('tosses toward the side with room when home is by an edge', () => {
    for (let seed = 1; seed < 20; seed++) {
      const g = new CatchGame({ w: 39, h: 7 }, seed, { homeX: 17 });
      const start = g.state.character.x;
      for (let i = 0; i < 100 && g.state.phase !== 'flying'; i++) g.step(0.016, { pointer: null, pressed: false, released: false, pointerVelocity: { x: 0, y: 0 } });
      for (let i = 0; i < 40; i++) g.step(0.016, { pointer: null, pressed: false, released: false, pointerVelocity: { x: 0, y: 0 } });
      expect(Math.abs(g.state.ball.x - start)).toBeGreaterThan(1);
    }
  });
});

describe('the object list', () => {
  it('each object only triggers an allowed action, and saying its words does the same', () => {
    const at = { now: new Date(2026, 11, 22, 12), occasions: [], weather: null, daypart: 'day' } as never;
    expect(new Set(OBJECTS.map((o) => o.id)).size).toBe(OBJECTS.length);
    for (const o of OBJECTS) {
      expect(isAllowedAction(o.action), o.id).toBe(true);
      expect(respondTo(o.say, at).action, o.id).toEqual(o.action);
    }
    expect(objectIn('ball', 'stage')).toBe(false);
    expect(objectIn('nest', 'stage')).toBe(false);
  });
});

describe('its click area', () => {
  it('the plan names the ball, so the body can be measured without it', () => {
    const { world, run } = setup({ wide: true });
    run(1000);
    const plan = planMote(world.body, 1500, 260);
    expect(plan.dots).toContain(plan.ball);
    const body = planBounds({ ...plan, dots: plan.dots.filter((d) => d !== plan.ball) }, 0)!;
    expect(plan.ball!.x).toBeLessThan(body.x);
    world.setQuiet(true);
    run(1500);
    expect(planMote(world.body, 1500, 260).ball).toBeUndefined();
  });

  it('a press the system takes away lets go of the ball', () => {
    const { world, run, at, pointer } = setup({ wide: true });
    run(1000);
    pointer('down', at(TOY.x, TOY.y));
    run(100);
    world.pointer({ kind: 'leave', t: 9999, ...at(TOY.x, TOY.y) });
    run(100);
    expect(world.play.gameState!.phase).not.toBe('owner');
  });
});
