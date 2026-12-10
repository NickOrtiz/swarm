import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, type MoteTuning } from '../src/characters/mote';

const zoomies = { requestId: 'z', kind: 'play', intensity: 0.8, durationMs: 2600, variant: 'zoomies' } as const;

function bodyWith(t: Partial<MoteTuning>) {
  const body = new MoteBody(4, { ...DEFAULT_TUNING, activity: 0, ...t });
  body.setViewport(1200, 800);
  body.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
  for (let i = 0; i < 150; i++) body.step(16);
  return body;
}

/** Spread of the dots along the direction of travel vs across it. */
function stretch(body: MoteBody) {
  const c = body.center;
  const s = Math.hypot(c.vx, c.vy) || 1;
  const d = { x: c.vx / s, y: c.vy / s };
  let along = 0;
  let across = 0;
  for (const p of body.particles) {
    const rx = p.x - c.x;
    const ry = p.y - c.y;
    along += (rx * d.x + ry * d.y) ** 2;
    across += (rx * -d.y + ry * d.x) ** 2;
  }
  return Math.sqrt(along / across);
}

describe('chase / tail motion', () => {
  it('during zoomies one or two leaders run ahead and the rest stream behind', () => {
    const chase = bodyWith({ trail: 0.8 });
    const flat = bodyWith({ trail: 0 });
    let maxStretchChase = 0;
    let maxStretchFlat = 0;
    let sawLeaders = 0;
    let ahead = 0;
    chase.perform(zoomies);
    flat.perform(zoomies);
    for (let t = 0; t < 2600; t += 16) {
      chase.step(16);
      flat.step(16);
      if (Math.hypot(chase.center.vx, chase.center.vy) > 1) {
        maxStretchChase = Math.max(maxStretchChase, stretch(chase));
        maxStretchFlat = Math.max(maxStretchFlat, stretch(flat));
        if (chase.leaders.length) {
          sawLeaders++;
          expect(chase.leaders.length).toBeLessThanOrEqual(2);
          // Leaders are ahead of the centre in the direction of travel (allowing for skids/turns).
          const c = chase.center;
          const lead = chase.particles[chase.leaders[0]!]!;
          if ((lead.x - c.x) * c.vx + (lead.y - c.y) * c.vy > 0) ahead++;
        }
      }
    }
    expect(sawLeaders).toBeGreaterThan(10);
    expect(ahead / sawLeaders).toBeGreaterThan(0.75);
    expect(maxStretchChase).toBeGreaterThan(maxStretchFlat * 1.25);
  });

  it('settles back into one body; leaders released at rest', () => {
    const b = bodyWith({ trail: 1 });
    b.perform(zoomies);
    for (let t = 0; t < 2600; t += 16) b.step(16);
    b.perform({ requestId: 'i2', kind: 'idle', intensity: 0.3 });
    for (let t = 0; t < 4000; t += 16) b.step(16);
    expect(b.leaders).toEqual([]);
    expect(b.particles.every((p) => Math.abs(p.lag) < 0.02)).toBe(true);
  });
});

describe('sphere spin', () => {
  it('the body turns: depth changes, the outline stays a ball', () => {
    const b = bodyWith({ spin: 1 });
    const before = b.particles.map((p) => p.depth);
    for (let t = 0; t < 1500; t += 16) b.step(16);
    const moved = b.particles.filter((p, i) => Math.abs(p.depth - before[i]!) > 0.1).length;
    expect(moved).toBeGreaterThan(b.particles.length * 0.4);
    const c = b.center;
    expect(Math.max(...b.particles.map((p) => Math.abs(p.x - c.x)))).toBeLessThan(1.6);
  });

  it('spin 0 keeps depth fixed; reduced motion turns much slower', () => {
    const still = bodyWith({ spin: 0 });
    const d0 = still.particles.map((p) => p.depth);
    for (let t = 0; t < 1000; t += 16) still.step(16);
    expect(still.particles.map((p) => p.depth)).toEqual(d0);

    const change = (reducedMotion: boolean) => {
      const b = bodyWith({ spin: 1, reducedMotion });
      const s = b.particles.map((p) => p.depth);
      for (let t = 0; t < 500; t += 16) b.step(16);
      return b.particles.reduce((a, p, i) => a + Math.abs(p.depth - s[i]!), 0);
    };
    expect(change(true)).toBeLessThan(change(false) * 0.5);
  });
});

describe('idle strays', () => {
  it('several dots wander off while idle, fade with distance, and all come home', () => {
    const b = bodyWith({ strays: 1 });
    const seen = new Set<number>();
    let fadedFar = false;
    for (let t = 0; t < 30_000; t += 16) {
      b.step(16);
      b.wanderers.forEach((id) => seen.add(id));
      for (const id of b.wanderers) {
        const p = b.particles[id]!;
        const away = Math.hypot(p.x - b.center.x, p.y - b.center.y);
        if (away > 2) {
          expect(p.fade).toBeLessThan(0.5);
          fadedFar = true;
        }
      }
    }
    expect(seen.size).toBeGreaterThan(8);
    expect(fadedFar).toBe(true);
    // Something else happens: strays head home and are fully visible again.
    b.perform({ requestId: 'd', kind: 'celebrate', intensity: 0.8, durationMs: 1700 });
    for (let t = 0; t < 8000; t += 16) b.step(16);
    expect(b.wanderers).toEqual([]);
    expect(b.particles.every((p) => p.fade > 0.95)).toBe(true);
  });

  it('strays = 0 → none; and none while forming a figure', () => {
    const none = bodyWith({ strays: 0 });
    for (let t = 0; t < 20_000; t += 16) none.step(16);
    expect(none.wanderers).toEqual([]);
    const fig = bodyWith({ strays: 1 });
    fig.perform({ requestId: 's', kind: 'present', intensity: 1, durationMs: 20_000, symbol: 'check', message: 'x' });
    for (let t = 0; t < 1000; t += 16) fig.step(16);
    const before = fig.wanderers.length;
    for (let t = 0; t < 10_000; t += 16) fig.step(16);
    expect(fig.wanderers.length).toBeLessThanOrEqual(before);
    expect(fig.wanderers).toEqual([]);
  });
});

describe('rare behaviours and new fidgets', () => {
  const RARE = ['sneeze', 'escape', 'juggle', 'doze', 'hiccups', 'constellation'];
  it('every rare behaviour runs, stays finite, conserves dots and returns home', () => {
    for (const v of RARE) {
      const b = bodyWith({});
      const before = b.particles.length;
      b.perform({ requestId: v, kind: 'play', intensity: 0.3, durationMs: 5000, variant: v, ...(v === 'constellation' ? { symbol: 'star' as const } : {}) });
      let maxAway = 0;
      for (let t = 0; t < 5000; t += 16) {
        b.step(16);
        maxAway = Math.max(maxAway, Math.hypot(b.center.x, b.center.y));
      }
      expect(b.particles.length).toBe(before);
      expect(b.particles.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
      if (v === 'escape') expect(maxAway, 'the chase crosses the stage').toBeGreaterThan(0.9);
      b.perform({ requestId: 'back', kind: 'idle', intensity: 0.3 });
      for (let t = 0; t < 3000; t += 16) b.step(16);
      expect(Math.hypot(b.center.x, b.center.y), v).toBeLessThan(0.4);
    }
  }, 20_000); // simulates every rare behaviour in full: ~5 s on a laptop

  it('juggling sends three dots above the body', () => {
    const b = bodyWith({});
    b.perform({ requestId: 'j', kind: 'play', intensity: 0.3, durationMs: 5000, variant: 'juggle' });
    let high = 0;
    for (let t = 0; t < 2500; t += 16) {
      b.step(16);
      high = Math.max(high, b.particles.filter((p) => p.y < b.center.y - 1.4).length);
    }
    expect(high).toBeGreaterThanOrEqual(2);
    expect(high).toBeLessThanOrEqual(3);
  });
});
