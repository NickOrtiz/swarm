import { describe, expect, it } from 'vitest';
import { World } from '../src/app/world';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { BED_S, laid, LAY_S, nestLayout } from '../src/characters/mote/embodiment/nest';
import { createRng } from '../src/core';
import { DEFAULT_ROAM, Roam } from '../src/spatial/roam';

const setup = (over: { reducedMotion?: boolean; nest?: boolean } = {}) => {
  const m = new Map<string, string>();
  const { nest, ...t } = over;
  const world = new World({ seed: 1, tuning: { ...DEFAULT_TUNING, ...t }, ...(nest === undefined ? {} : { nest }), storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) } });
  const run = (ms: number, each?: () => void) => {
    for (let i = 0; i < ms; i += 16) {
      each?.();
      world.tick(16);
    }
  };
  world.dispatch({ type: 'command.wake' });
  run(5000);
  return { world, run, body: world.body };
};
/** The nest's dots, relative to the resting spot (the view's centre here). */
const nestAt = (b: MoteBody) => [...b.nestDots].map((id) => b.particles[id]!);

describe('the nest layout', () => {
  it('uses a small share of any swarm, laid once from first dot to last', () => {
    for (const n of [60, 300, 400]) {
      const slots = nestLayout(n);
      expect(slots.length).toBeGreaterThanOrEqual(16);
      expect(slots.length).toBeLessThan(n * 0.3);
      for (const s of slots) {
        expect(laid(s, 0)).toBe(0);
        expect(laid(s, LAY_S)).toBe(1);
        expect(Math.abs(s.x)).toBeLessThan(1.2);
      }
    }
  });
});

describe('sleeping in the nest', () => {
  it('lays it from its own dots, sinks in and lies still; waking sweeps it back up', () => {
    const { world, run, body } = setup();
    const dots = body.particles.length;
    expect(body.nestAmount).toBe(0);
    world.dispatch({ type: 'command.sleep' });
    run(300);
    expect(body.nestAmount).toBe(0); // it may be about to head home
    run(BED_S * 1000 + 1500);
    expect(body.nestAmount).toBe(1);
    expect(body.nestMoving).toBe(false); // so the companion can slow its drawing
    expect(body.particles).toHaveLength(dots);
    const nest = nestAt(body);
    expect(nest).toHaveLength(nestLayout(dots).length);
    const inside = body.particles.filter((p) => !body.nestDots.has(p.id) && p.y < 1 && p.y > 0);
    expect(Math.max(...nest.map((p) => p.x)) - Math.min(...nest.map((p) => p.x))).toBeGreaterThan(2);
    expect(Math.max(...nest.map((p) => p.y))).toBeGreaterThan(Math.max(...inside.map((p) => p.y)) - 0.1);
    world.dispatch({ type: 'command.wake' });
    run(300);
    expect(body.nestAmount).toBeGreaterThan(0.9); // stretching out of it first
    run(3000);
    expect(body.nestAmount).toBe(0);
  });

  it('waits until it has come to rest, and never starts on the way home', () => {
    const { world, run, body } = setup();
    let x = 0.2;
    world.dispatch({ type: 'command.sleep' });
    run(3000, () => {
      x = Math.min(0.8, x + 0.0035);
      body.setRest({ x, y: 0.5 });
      if (x < 0.79) expect(body.nestAmount).toBe(0);
    });
    run(6000);
    expect(body.nestAmount).toBe(1);
  });

  it('petting keeps it asleep in the nest; privacy stop leaves no nest', () => {
    const { world, run, body } = setup();
    world.dispatch({ type: 'command.sleep' });
    run(6000);
    world.dispatch({ type: 'touch.start', touch: 'pet' });
    run(1000);
    expect(world.snapshot().state).toBe('dormant');
    expect(body.nestAmount).toBe(1);
    world.dispatch({ type: 'privacy.stop' });
    run(1000);
    expect(body.nestAmount).toBe(0);
    run(5000);
    expect(body.nestAmount).toBe(0);
  });

  it('reduced motion: no circling, and dots move only while faded out', () => {
    const { world, run, body } = setup({ reducedMotion: true });
    world.dispatch({ type: 'command.sleep' });
    run(6000 * 0.1);
    let widest = 0;
    let seenMoving = 0;
    const was = new Map(body.particles.map((p) => [p.id, { x: p.x, y: p.y }]));
    run(6000, () => {
      widest = Math.max(widest, Math.abs(body.center.x));
      for (const id of body.nestDots) {
        const p = body.particles[id]!;
        const w = was.get(id)!;
        if (p.vis > 0.35) seenMoving = Math.max(seenMoving, Math.hypot(p.x - w.x, p.y - w.y));
        was.set(id, { x: p.x, y: p.y });
      }
    });
    expect(body.nestAmount).toBe(1);
    expect(widest).toBeLessThan(0.05);
    expect(seenMoving).toBeLessThan(0.03); // per frame
    expect(nestAt(body).every((p) => p.vis > 0.95)).toBe(true);
  });

  it('the Stage has none, and says nothing about one', () => {
    const { world, run, body } = setup({ nest: false });
    world.dispatch({ type: 'command.sleep' });
    run(6000);
    expect(body.nestAmount).toBe(0);
    expect(world.text.lines.at(-1)!.text).toBe('Mote curls up and sleeps.');
  });
});

describe('quiet mode in the nest', () => {
  it('sits up in it, gets up for you, settles back, and leaves when quiet ends', async () => {
    const { world, run, body } = setup();
    world.setQuiet(true);
    expect(world.text.lines.at(-1)!.text).toBe('Mote is resting quietly in its nest.');
    run(4000);
    expect(body.nestAmount).toBe(1);
    expect(body.brightness).toBeGreaterThan(0.6); // awake
    world.dispatch({ type: 'interaction.poke' });
    run(600);
    expect(body.nestAmount).toBe(0);
    run(12_000);
    expect(world.snapshot().state).toBe('idle');
    expect(body.nestAmount).toBe(1);
    world.dispatch({ type: 'command.sleep' }); // already in it: no second circling
    let gone = false;
    run(4000, () => (gone ||= body.nestAmount < 1));
    expect(gone).toBe(false);
    world.dispatch({ type: 'command.wake' });
    run(5000);
    world.setQuiet(false);
    run(1500);
    expect(body.nestAmount).toBe(0);
    expect(world.text.lines.at(-1)!.text).toBe('Mote is resting quietly, breathing.');
  });

  it('a focus session is an hourglass, not a nest', () => {
    const { world, run, body } = setup();
    world.setQuiet(true);
    run(4000);
    world.play.startTimer('focus', 60_000);
    run(3000);
    expect(body.nestAmount).toBe(0);
  });
});

describe('going home to sleep', () => {
  const W = 1500;
  it('from a stroll', () => {
    const roam = new Roam(createRng(3), DEFAULT_ROAM);
    const base = { dtMs: 16, widthPx: W, recall: false, cursor: null };
    let out = roam.update({ ...base, allowed: true, hold: false });
    const home = out.x;
    roam.update({ ...base, allowed: true, hold: true, bodyX: 300 });
    for (let t = 0; t < 20_000; t += 16) out = roam.update({ ...base, allowed: false, hold: false });
    expect(out.x).toBeCloseTo(home, 0);
    expect(out.heading).toBe(0);
  });
});
