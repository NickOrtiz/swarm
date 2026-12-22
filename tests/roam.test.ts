import { describe, expect, it } from 'vitest';
import { createRng } from '../src/core';
import { DEFAULT_ROAM, Roam, type RoamInput, type RoamOutput } from '../src/spatial/roam';
import { MoteBody, DEFAULT_TUNING } from '../src/characters/mote';

/** Wandering along the top of the screen (COMPANIONSHIP.md, "Wandering"). Pure and seeded. */
const W = 1440;
const HOME = W - DEFAULT_ROAM.marginPx;
const DT = 50;

function run(roam: Roam, ms: number, input: Partial<RoamInput> = {}, each?: (o: RoamOutput, t: number) => void): RoamOutput {
  let out!: RoamOutput;
  for (let t = 0; t < ms; t += DT) {
    out = roam.update({ dtMs: DT, widthPx: W, allowed: true, recall: false, hold: false, cursor: null, ...input });
    each?.(out, t);
  }
  return out;
}

/** Wait (allowed, no cursor) until it is away from home on a stroll. */
function untilAway(roam: Roam, maxMs = 3_600_000): number {
  for (let t = 0; t < maxMs; t += DT) {
    if (roam.update({ dtMs: DT, widthPx: W, allowed: true, recall: false, hold: false, cursor: null }).goal === 'stroll') return t;
  }
  return -1;
}

describe('wandering along the top', () => {
  it('starts at home, top right', () => {
    const out = run(new Roam(createRng(1)), DT);
    expect(out.x).toBe(HOME);
    expect(out.goal).toBe('home');
  });

  it('never leaves home when not allowed (wandering off, reduced motion, not idle)', () => {
    const roam = new Roam(createRng(1));
    let moved = false;
    run(roam, 3_600_000, { allowed: false }, (o) => (moved ||= o.x !== HOME));
    expect(moved).toBe(false);
  });

  it('strolls now and then, stays on the screen, and always comes home', () => {
    const roam = new Roam(createRng(7));
    const goals = new Set<string>();
    let strolls = 0;
    let prev = 'home';
    let min = Infinity;
    let max = -Infinity;
    run(roam, 3_600_000, {}, (o) => {
      goals.add(o.goal);
      if (o.goal === 'stroll' && prev !== 'stroll' && prev !== 'linger') strolls++;
      prev = o.goal;
      min = Math.min(min, o.x);
      max = Math.max(max, o.x);
    });
    expect([...goals]).toEqual(expect.arrayContaining(['home', 'stroll', 'linger', 'return']));
    expect(min).toBeGreaterThanOrEqual(DEFAULT_ROAM.marginPx);
    expect(max).toBeLessThanOrEqual(HOME);
    // Calm: a stroll every few minutes, not constant pacing.
    expect(strolls).toBeGreaterThanOrEqual(5);
    expect(strolls).toBeLessThanOrEqual(25);
  });

  it('waits at home a good while before the first stroll', () => {
    expect(untilAway(new Roam(createRng(3)))).toBeGreaterThanOrEqual(DEFAULT_ROAM.minHomeMs);
  });

  it('replays exactly for the same seed', () => {
    const trace = (seed: number) => {
      const xs: number[] = [];
      run(new Roam(createRng(seed)), 900_000, {}, (o, t) => t % 5000 === 0 && xs.push(Math.round(o.x)));
      return xs;
    };
    expect(trace(11)).toEqual(trace(11));
    expect(trace(11)).not.toEqual(trace(12));
  });

  it('goes home in a hurry when called', () => {
    const roam = new Roam(createRng(5));
    untilAway(roam);
    run(roam, 6000); // well along its stroll
    const away = roam.state.x;
    expect(HOME - away).toBeGreaterThan(50);
    let t = 0;
    run(roam, 5000, { recall: true }, (o, tt) => {
      if (!t && o.x === HOME) t = tt;
    });
    expect(roam.state.x).toBe(HOME);
    expect(t).toBeLessThan(((HOME - away) / DEFAULT_ROAM.recallSpeed) * 1000 + 1500);
  });

  it('stays exactly where it is while handled, and where it was put down becomes its spot', () => {
    const roam = new Roam(createRng(5));
    run(roam, 1000);
    const held = run(roam, 2000, { hold: true, bodyX: 600 });
    expect(held.x).toBe(600);
    // Released: it lingers there first, then heads home.
    const after = run(roam, 1000);
    expect(after.goal).toBe('linger');
    expect(after.x).toBe(600);
    run(roam, 30_000);
    expect(roam.state.x).toBe(HOME);
  });
});

describe('the cursor story', () => {
  const near = { x: HOME - 300, y: 60 };

  it('notices a resting cursor near the top, walks over cautiously, looks, and goes back', () => {
    const roam = new Roam(createRng(2));
    const moments: string[] = [];
    let closest = Infinity;
    let looked = false;
    run(roam, 20_000, { cursor: near }, (o) => {
      if (o.moment) moments.push(o.moment);
      if (o.goal === 'peek') {
        closest = Math.min(closest, Math.abs(o.x - near.x));
        looked ||= o.lookAt !== null;
      }
    });
    expect(moments[0]).toBe('noticed');
    expect(looked).toBe(true);
    // Cautious: stops short of the cursor rather than on it.
    expect(closest).toBeGreaterThan(DEFAULT_ROAM.peekGapPx * 0.8);
    expect(closest).toBeLessThan(DEFAULT_ROAM.peekGapPx * 1.3);
    expect(roam.state.x).toBe(HOME);
  });

  it("doesn't notice a moving cursor, one far below the top, or one right on top of it", () => {
    const roam = new Roam(createRng(2));
    let noticed = false;
    let x = 200;
    run(roam, 20_000, {}, () => undefined);
    for (let t = 0; t < 20_000; t += DT) {
      x = x > 1200 ? 200 : x + 15;
      noticed ||= roam.update({ dtMs: DT, widthPx: W, allowed: true, recall: false, hold: false, cursor: { x, y: 40 } }).moment === 'noticed';
    }
    run(roam, 20_000, { cursor: { x: HOME - 300, y: DEFAULT_ROAM.noticeDepthPx + 50 } }, (o) => (noticed ||= o.moment === 'noticed'));
    expect(noticed).toBe(false);
  });

  it('follows when the cursor moves away, gives up, then goes back', () => {
    const roam = new Roam(createRng(2));
    run(roam, 6000, { cursor: near }); // noticed and walking over / peeking
    const moments: string[] = [];
    const goals = new Set<string>();
    run(roam, 15_000, { cursor: { x: 300, y: 60 } }, (o) => {
      if (o.moment) moments.push(o.moment);
      goals.add(o.goal);
    });
    expect(goals.has('follow')).toBe(true);
    expect(moments).toContain('lost-interest');
    expect(goals.has('shrug')).toBe(true);
    run(roam, 30_000, { cursor: null });
    expect(roam.state.x).toBe(HOME);
  });

  it('is a moment, not a chase: a long cooldown before it notices the cursor again', () => {
    const roam = new Roam(createRng(2));
    let count = 0;
    run(roam, 60_000, { cursor: near }, (o) => o.moment === 'noticed' && count++);
    expect(count).toBe(1);
    run(roam, DEFAULT_ROAM.cursorCooldownMs, { cursor: near }, (o) => o.moment === 'noticed' && count++);
    expect(count).toBe(2);
  });

  it('called mid-story, it drops the cursor and goes home', () => {
    const roam = new Roam(createRng(2));
    run(roam, 4000, { cursor: near });
    expect(['investigate', 'peek']).toContain(roam.state.goal);
    run(roam, 3000, { cursor: near, recall: true });
    expect(roam.state.x).toBe(HOME);
    expect(roam.state.goal).toBe('home');
  });
});

describe('the body follows its resting spot', () => {
  it('walks its centre to a new resting spot on its own spring, and back to the middle on null', () => {
    const b = new MoteBody(1, { ...DEFAULT_TUNING });
    b.setViewport(1440, 260);
    b.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
    for (let i = 0; i < 120; i++) b.step(16);
    expect(b.surfaceCenter.x).toBeCloseTo(0.5, 1);
    b.setRest({ x: 0.9, y: 0.5 });
    for (let i = 0; i < 240; i++) b.step(16);
    expect(b.surfaceCenter.x).toBeCloseTo(0.9, 1);
    b.setRest(null);
    for (let i = 0; i < 240; i++) b.step(16);
    expect(b.surfaceCenter.x).toBeCloseTo(0.5, 1);
  });
});

describe('nearness: the social drive leans strolls toward the owner (M9.3 item 9)', () => {
  /** Stroll destinations (where each stroll leg ends) over a long run, with the cursor resting low on the left. */
  function strollEnds(seed: number, nearness: number) {
    const roam = new Roam(createRng(seed));
    const ends: number[] = [];
    let starts = 0;
    let prev = 'home';
    const owner = { x: 300, y: 600 }; // working lower down the screen: too far below to start the cursor story
    run(roam, 6 * 3_600_000, { cursor: owner, nearness }, (o) => {
      if (o.goal === 'stroll' && prev !== 'stroll') starts++;
      if (o.goal === 'linger' && prev === 'stroll') ends.push(o.x);
      prev = o.goal;
    });
    return { ends, starts, owner };
  }

  it('with no nearness, walks exactly as before', () => {
    const a = new Roam(createRng(9));
    const b = new Roam(createRng(9));
    const xa: number[] = [];
    const xb: number[] = [];
    run(a, 3_600_000, { cursor: { x: 300, y: 600 } }, (o) => xa.push(o.x));
    run(b, 3_600_000, { cursor: { x: 300, y: 600 }, nearness: 0 }, (o) => xb.push(o.x));
    expect(xb).toEqual(xa);
  });

  it('leans strolls toward the cursor without strolling more often', () => {
    const alone = strollEnds(4, 0);
    const near = strollEnds(4, 0.5);
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    expect(near.ends.length).toBeGreaterThan(3);
    expect(mean(near.ends.map((x) => Math.abs(x - near.owner.x)))).toBeLessThan(mean(alone.ends.map((x) => Math.abs(x - alone.owner.x))) * 0.8);
    // The start chance is unchanged; walking times differ, so the random draws drift a little.
    expect(Math.abs(near.starts - alone.starts) / alone.starts).toBeLessThan(0.05);
  });

  it('stops a polite gap short of the cursor, on the side it comes from', () => {
    // A fixed random source: the stroll starts as soon as it may, aiming for the far left edge.
    const fixed = { next: () => 0.0001, range: (a: number) => a, int: () => 0, fork: () => fixed };
    const roam = new Roam(fixed);
    const owner = { x: 300, y: 600 };
    let end = Number.NaN;
    let prev = 'home';
    run(roam, DEFAULT_ROAM.minHomeMs + 60_000, { cursor: owner, nearness: 0.5 }, (o) => {
      if (o.goal === 'linger' && prev === 'stroll') end = o.x;
      prev = o.goal;
    });
    // Without the lean it would go to the left margin (90). Half way to the cursor would be inside
    // the gap, so it stops at the gap on its own side (it came from the right).
    expect(end).toBeCloseTo(owner.x + DEFAULT_ROAM.socialGapPx, 0);
  });

  it('nearness is clamped to the configured maximum', () => {
    const half = strollEnds(4, 0.5);
    const all = strollEnds(4, 1);
    expect(all.ends).toEqual(half.ends);
  });
});
