import { describe, expect, it } from 'vitest';
import { createRng } from '../src/core';
import type { DesktopEnvironment, Occluder, Rect } from '../src/spatial/environment';
import { DEFAULT_PERCH, PerchControl, type PerchConfig, type PerchInput, type PerchOutput } from '../src/spatial/perch';

/**
 * Perching (M9.2): numeric test layouts, no real desktop. A 1440×870 overlay; the lane is the top
 * strip (y 130); Mote's radius is 32 px.
 */
const SURFACE = { w: 1440, h: 870 };
const R = 32;
const LANE_Y = 130;
const DT = 20;
/** Quick to start, for tests: hops within a second or two of being allowed. */
const QUICK: PerchConfig = { ...DEFAULT_PERCH, chancePerS: 3, cooldownMs: 3000, sitMs: [8000, 8000] };

function env(windows: Array<{ id: string; rect: Rect }>, extra: Partial<DesktopEnvironment['context']> = {}): DesktopEnvironment {
  const occluders: Occluder[] = windows.map((w, z) => ({ id: w.id, rect: w.rect, z, floating: true, fullscreen: false, focused: false }));
  return {
    surface: SURFACE,
    monitors: [{ id: 'm0', rect: { x: 0, y: 0, ...SURFACE }, workArea: { x: 0, y: 0, ...SURFACE }, focused: true }],
    occluders,
    workspace: null,
    context: { fullscreen: false, locked: false, away: false, ...extra },
    capabilities: { updates: 'polled', focus: false, fullscreen: 'guessed', workspaces: false, appCategory: false },
  };
}

function input(e: DesktopEnvironment | null, over: Partial<PerchInput> = {}): PerchInput {
  return { dtMs: DT, env: e, allowed: true, recall: false, hold: false, laneX: 1200, laneY: LANE_Y, radiusPx: R, ...over };
}

/** Run until `until` is true (or the time runs out); returns the last output and every moment seen. */
function runUntil(p: PerchControl, ms: number, inp: () => PerchInput, until: (o: PerchOutput) => boolean = () => false) {
  const moments: string[] = [];
  let out!: PerchOutput;
  for (let t = 0; t < ms; t += DT) {
    out = p.update(inp());
    if (out.moment) moments.push(out.moment);
    if (until(out)) break;
  }
  return { out, moments };
}

const editor = { id: 'w1', rect: { x: 700, y: 400, w: 600, h: 400 } };

describe('perching on edges (M9.2)', () => {
  it('stays on its lane with no desktop, when not allowed, or over a fullscreen window', () => {
    for (const inp of [input(null), input(env([editor]), { allowed: false }), input(env([editor], { fullscreen: true }))]) {
      const p = new PerchControl(createRng(1), QUICK);
      const { out } = runUntil(p, 60_000, () => inp);
      expect(out.goal).toBe('lane');
      expect(out.y).toBe(LANE_Y);
    }
  });

  it('falling asleep on an edge takes it back to its lane (then home to its nest)', () => {
    const p = new PerchControl(createRng(2), QUICK);
    const e = env([editor]);
    expect(runUntil(p, 30_000, () => input(e), (o) => o.goal === 'perched').out.goal).toBe('perched');
    // Asleep: the companion no longer allows wandering, and doesn't hold it there.
    expect(runUntil(p, 5000, () => input(e, { allowed: false })).out).toMatchObject({ goal: 'lane', x: 1200, y: LANE_Y });
  });

  it('hops onto a free top edge and sits on it, its centre one radius above the edge', () => {
    const p = new PerchControl(createRng(2), QUICK);
    const e = env([editor]);
    const { out, moments } = runUntil(p, 30_000, () => input(e), (o) => o.goal === 'perched');
    expect(moments).toEqual(['hopped', 'landed']);
    expect(out.on).toBe('w1');
    expect(out.y).toBeCloseTo(editor.rect.y - R, 5);
    expect(out.x).toBeGreaterThanOrEqual(editor.rect.x + R);
    expect(out.x).toBeLessThanOrEqual(editor.rect.x + editor.rect.w - R);
  });

  it('rides along when its support moves, keeping its spot on the edge', () => {
    const p = new PerchControl(createRng(2), QUICK);
    let rect = { ...editor.rect };
    const inp = () => input(env([{ id: 'w1', rect }]));
    const { out: sat } = runUntil(p, 30_000, inp, (o) => o.goal === 'perched');
    const offset = sat.x - rect.x;
    for (let k = 1; k <= 30; k++) {
      rect = { ...rect, x: editor.rect.x - k * 10, y: editor.rect.y + k * 5 };
      const o = p.update(inp());
      expect(o.goal).toBe('perched');
      expect(o.x).toBeCloseTo(rect.x + offset, 5);
      expect(o.y).toBeCloseTo(rect.y - R, 5);
    }
  });

  it('falls when its support closes, lands on the edge below, and sits there', () => {
    const lower = { id: 'w2', rect: { x: 500, y: 650, w: 900, h: 200 } };
    const p = new PerchControl(createRng(2), QUICK);
    let wins = [editor];
    runUntil(p, 30_000, () => input(env(wins)), (o) => o.goal === 'perched');
    wins = [editor, lower]; // the lower one is behind, but its top edge shows below the editor
    p.update(input(env(wins)));
    wins = [lower]; // the editor closes
    const { out, moments } = runUntil(p, 5000, () => input(env(wins)), (o) => o.goal === 'perched');
    expect(moments).toEqual(['lost-support', 'landed']);
    expect(out.on).toBe('w2');
    expect(out.y).toBeCloseTo(lower.rect.y - R, 5);
  });

  it('with nothing below, falls to the bottom of the work area and goes back to its lane', () => {
    const p = new PerchControl(createRng(2), QUICK);
    let wins = [editor];
    runUntil(p, 30_000, () => input(env(wins)), (o) => o.goal === 'perched');
    wins = [];
    let lowest = 0;
    const { out, moments } = runUntil(
      p,
      10_000,
      () => input(env(wins)),
      (o) => {
        lowest = Math.max(lowest, o.y);
        return o.goal === 'lane';
      },
    );
    expect(moments).toEqual(['lost-support', 'fell-home', 'back']);
    expect(lowest).toBeCloseTo(SURFACE.h - R, 0);
    expect(out.y).toBe(LANE_Y);
    expect(out.x).toBe(1200);
  });

  it('falls when something comes in front and covers its spot', () => {
    const p = new PerchControl(createRng(2), QUICK);
    let wins = [editor];
    const { out: sat } = runUntil(p, 30_000, () => input(env(wins)), (o) => o.goal === 'perched');
    const cover = { id: 'w3', rect: { x: sat.x - 150, y: editor.rect.y - 50, w: 300, h: 300 } };
    wins = [cover, editor]; // frontmost first
    const o = p.update(input(env(wins)));
    expect(o.moment).toBe('lost-support');
    expect(o.goal).toBe('fall');
  });

  it('lands where its target went if the edge moves mid-hop', () => {
    const p = new PerchControl(createRng(2), QUICK);
    let rect = { ...editor.rect };
    const inp = () => input(env([{ id: 'w1', rect }]));
    runUntil(p, 30_000, inp, (o) => o.goal === 'hop');
    rect = { ...rect, x: rect.x - 200, y: rect.y + 100 };
    const { out } = runUntil(p, 5000, inp, (o) => o.goal === 'perched');
    expect(out.y).toBeCloseTo(rect.y - R, 5);
    expect(out.x).toBeGreaterThanOrEqual(rect.x);
    expect(out.x).toBeLessThanOrEqual(rect.x + rect.w);
  });

  it('goes back to its lane in a hurry when called, and calmly when its sit is over', () => {
    const p = new PerchControl(createRng(2), QUICK);
    const e = env([editor]);
    runUntil(p, 30_000, () => input(e), (o) => o.goal === 'perched');
    const called = runUntil(p, 5000, () => input(e, { recall: true }), (o) => o.goal === 'lane');
    expect(called.out.goal).toBe('lane');
    expect(called.moments).toEqual(['back']);

    const q = new PerchControl(createRng(2), QUICK);
    runUntil(q, 30_000, () => input(e), (o) => o.goal === 'perched');
    const sat = runUntil(q, 20_000, () => input(e), (o) => o.goal === 'lane');
    expect(sat.moments).toEqual(['back']);
    // And a cooldown before the next perch.
    const next = runUntil(q, QUICK.cooldownMs - 200, () => input(e), (o) => o.goal !== 'lane');
    expect(next.out.goal).toBe('lane');
  });

  it('keeps riding while handled or performing, but starts nothing new', () => {
    const p = new PerchControl(createRng(2), QUICK);
    let rect = { ...editor.rect };
    runUntil(p, 30_000, () => input(env([{ id: 'w1', rect }])), (o) => o.goal === 'perched');
    rect = { ...rect, y: rect.y + 40 };
    const held = runUntil(p, 20_000, () => input(env([{ id: 'w1', rect }]), { hold: true, allowed: false }));
    expect(held.out.goal).toBe('perched');
    expect(held.out.y).toBeCloseTo(rect.y - R, 5);
    const idle = new PerchControl(createRng(2), QUICK);
    expect(runUntil(idle, 30_000, () => input(env([editor]), { hold: true })).out.goal).toBe('lane');
  });

  it('only perches on edges below the lane, on screen, wide enough and not covered', () => {
    const bad = [
      { id: 'high', rect: { x: 100, y: LANE_Y + 20, w: 600, h: 300 } }, // too close under the lane
      { id: 'narrow', rect: { x: 800, y: 500, w: 60, h: 200 } }, // narrower than Mote
      { id: 'low', rect: { x: 900, y: SURFACE.h - 20, w: 400, h: 100 } }, // at the very bottom
    ];
    const p = new PerchControl(createRng(4), QUICK);
    const { out } = runUntil(p, 60_000, () => input(env(bad)), (o) => o.goal !== 'lane');
    expect(out.goal).toBe('lane');
  });

  it('replays exactly for the same seed and layout', () => {
    const trace = (seed: number) => {
      const p = new PerchControl(createRng(seed), QUICK);
      let rect = { ...editor.rect };
      const out: string[] = [];
      for (let t = 0; t < 40_000; t += DT) {
        if (t === 20_000) rect = { ...rect, x: 300 };
        const o = p.update(input(env([{ id: 'w1', rect }, { id: 'w2', rect: { x: 100, y: 600, w: 500, h: 200 } }])));
        out.push(`${o.goal}:${o.x.toFixed(2)},${o.y.toFixed(2)}`);
      }
      return out;
    };
    expect(trace(5)).toEqual(trace(5));
    expect(trace(5)).not.toEqual(trace(6));
  });
});

describe('hop arcs', () => {
  it('peak a lift above the higher end and never leave the top of the screen', () => {
    const p = new PerchControl(createRng(2), QUICK);
    let wins = [editor];
    let highest = Infinity;
    runUntil(p, 30_000, () => input(env(wins)), (o) => {
      if (o.goal === 'hop') highest = Math.min(highest, o.y);
      return o.goal === 'perched';
    });
    expect(highest).toBeGreaterThanOrEqual(LANE_Y - DEFAULT_PERCH.hopLiftPx - 1);
    expect(highest).toBeLessThan(LANE_Y - DEFAULT_PERCH.hopLiftPx + 15);
    wins = [];
    let top = Infinity;
    runUntil(p, 10_000, () => input(env(wins)), (o) => {
      if (o.goal === 'return') top = Math.min(top, o.y);
      return o.goal === 'lane';
    });
    expect(top).toBeGreaterThanOrEqual(R - 0.5);
  });
});
