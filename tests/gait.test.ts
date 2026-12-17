import { describe, expect, it } from 'vitest';
import { GAIT_STYLES, MoteBody, type GaitStyle } from '../src/characters/mote/embodiment/body';
import { DEFAULT_TUNING } from '../src/characters/mote/tuning';

const W = 1440;
const H = 260;

/** A body strolling at `pxPerS` (negative: leftward) for `ms`, its rest point walked along like the companion does. */
function stroll(b: MoteBody, fromPx: number, pxPerS: number, ms: number, onFrame?: () => void): void {
  let x = fromPx;
  for (let t = 0; t < ms; t += 16) {
    x += (pxPerS * 16) / 1000;
    b.setRest({ x: x / W, y: 0.5 });
    b.step(16);
    onFrame?.();
  }
}

function body(swimming: boolean, at = 0.3, reducedMotion = false, style: GaitStyle | null = 'crawl'): MoteBody {
  const b = new MoteBody(1, { ...DEFAULT_TUNING, reducedMotion });
  b.setViewport(W, H);
  b.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
  b.setRest({ x: at, y: 0.5 });
  for (let i = 0; i < 240; i++) b.step(16);
  b.setWalking(swimming);
  b.setGaitStyle(style);
  return b;
}

/** The farthest each leader got ahead (px, along the way it goes), and the farthest a follower got. */
function watch(b: MoteBody, from: number, pxPerS: number, ms: number) {
  const dir = Math.sign(pxPerS);
  let ahead = 0;
  let schoolOut = 0;
  const aboveAndBelow = [false, false];
  stroll(b, from, pxPerS, ms, () => {
    const c = b.surfaceCenter;
    b.gait.limbs.forEach((l) => {
      const out = (l.leader.x - c.x) * W * dir;
      ahead = Math.max(ahead, out);
      if (l.reach > 0.9 && out > 50) {
        schoolOut = Math.max(schoolOut, ...l.followers.map((f) => (f.x - c.x) * W * dir));
        if (l.leader.y < c.y) aboveAndBelow[0] = true;
        else aboveAndBelow[1] = true;
      }
    });
  });
  return { ahead, schoolOut, aboveAndBelow };
}

describe('swimming along the top', () => {
  it('reaches ahead with a leader per limb, its school streaming after it, limbs high and low', () => {
    const b = body(true);
    expect(b.gait.amount).toBe(0);
    const w = watch(b, 0.3 * W, 70, 5000);
    expect(b.gait.amount).toBeGreaterThan(0.95);
    // A leader gets well clear of the ball (~30 px radius), and its school follows it out.
    expect(w.ahead).toBeGreaterThan(55);
    expect(w.schoolOut).toBeGreaterThan(40);
    expect(w.aboveAndBelow).toEqual([true, true]);
  });

  it('sends out groups at random: up to four at once, in many directions', () => {
    const b = body(true);
    let most = 0;
    const directions = new Set<number>();
    stroll(b, 0.3 * W, 70, 8000, () => {
      const c = b.surfaceCenter;
      most = Math.max(most, b.gait.limbs.length);
      for (const l of b.gait.limbs) {
        const dx = (l.leader.x - c.x) * W;
        const dy = (l.leader.y - c.y) * H;
        if (l.reach > 0.9 && Math.hypot(dx, dy) > 45) directions.add(Math.round(Math.atan2(dy, dx) / (Math.PI / 8)));
      }
    });
    expect(most).toBeGreaterThan(2);
    expect(most).toBeLessThanOrEqual(4);
    expect(directions.size).toBeGreaterThanOrEqual(5);
  });

  it('churns while it swims, and leaves a few dots behind that catch up', () => {
    /** How much the dots move around inside the body (relative to its centre) over a stroll, and the farthest straggler behind. */
    const measure = (swimming: boolean) => {
      const b = body(swimming);
      let churn = 0;
      let behind = 0;
      let prev: Array<{ x: number; y: number }> | null = null;
      stroll(b, 0.3 * W, 70, 4000, () => {
        const cx = b.particles.reduce((a, p) => a + p.x, 0) / b.particles.length;
        const cy = b.particles.reduce((a, p) => a + p.y, 0) / b.particles.length;
        const now = b.particles.map((p) => ({ x: p.x - cx, y: p.y - cy }));
        if (prev) churn += now.reduce((a, q, i) => a + Math.hypot(q.x - prev![i]!.x, q.y - prev![i]!.y), 0) / now.length;
        prev = now;
        behind = Math.max(behind, ...now.map((q) => -q.x));
      });
      return { churn, behind, b };
    };
    const still = measure(false);
    const swim = measure(true);
    expect(swim.churn).toBeGreaterThan(still.churn * 1.5);
    // Someone hangs well back (the ball is ~1 unit), farther than the plain trail leaves anyone.
    expect(swim.behind).toBeGreaterThan(1.8);
    expect(swim.behind).toBeGreaterThan(still.behind + 0.4);
    // Stopped, everyone catches up.
    for (let i = 0; i < 400; i++) swim.b.step(16);
    const cx = swim.b.particles.reduce((a, p) => a + p.x, 0) / swim.b.particles.length;
    expect(Math.max(...swim.b.particles.map((p) => Math.abs(p.x - cx)))).toBeLessThan(1.5);
  });

  it('reaches the way it is going', () => {
    const b = body(true, 0.7);
    const w = watch(b, 0.7 * W, -70, 4000);
    expect(w.ahead).toBeGreaterThan(55);
  });

  it('settles back into a ball after it stops', () => {
    const b = body(true);
    stroll(b, 0.3 * W, 70, 3000);
    expect(b.gait.amount).toBeGreaterThan(0.9);
    for (let i = 0; i < 400; i++) b.step(16);
    expect(b.gait.amount).toBe(0);
    expect(b.gait.limbs).toEqual([]);
  });

  it('zips instead of swimming when it hurries home, and never swims unless asked', () => {
    const fast = body(true);
    stroll(fast, 0.3 * W, 520, 1200);
    expect(fast.gait.amount).toBeLessThan(0.05);
    const off = body(false);
    stroll(off, 0.3 * W, 70, 3000);
    expect(off.gait.amount).toBe(0);
    const reduced = body(true, 0.3, true);
    stroll(reduced, 0.3 * W, 70, 3000);
    expect(reduced.gait.amount).toBe(0);
  });

  it('is the same swim every time for the same seed', () => {
    const trace = () => {
      const b = body(true);
      const out: number[] = [];
      stroll(b, 0.3 * W, 70, 2500, () => b.gait.limbs.forEach((l) => out.push(l.leader.x, l.leader.y)));
      return out;
    };
    expect(trace()).toEqual(trace());
  });
});

describe('travelling styles', () => {
  /** Shape of the swarm (units, about its mean) each frame of a stroll in one style. */
  function shapes(style: GaitStyle) {
    const b = body(true, 0.3, false, style);
    const out: Array<{ w: number; h: number; top: number; mean: { x: number; y: number }; spread: number[] }> = [];
    const probe = b.particles.slice(0, 40).map((p) => p.id);
    stroll(b, 0.3 * W, 70, 5000, () => {
      if (b.gait.amount < 0.9) return;
      const ps = b.particles;
      const mx = ps.reduce((a, p) => a + p.x, 0) / ps.length;
      const my = ps.reduce((a, p) => a + p.y, 0) / ps.length;
      const xs = ps.map((p) => p.x - mx).sort((a, c) => a - c);
      const ys = ps.map((p) => p.y - my).sort((a, c) => a - c);
      const q = (v: number[], f: number) => v[Math.floor(f * (v.length - 1))]!;
      out.push({
        w: q(xs, 0.95) - q(xs, 0.05),
        h: q(ys, 0.95) - q(ys, 0.05),
        top: my,
        mean: { x: mx, y: my },
        spread: probe.map((id) => Math.atan2(ps[id]!.y - my, ps[id]!.x - mx)),
      });
    });
    return { b, out };
  }

  it('crawls with limbs; the other styles keep their dots together', () => {
    for (const style of GAIT_STYLES) {
      const { b } = shapes(style);
      let limbs = 0;
      stroll(b, b.surfaceCenter.x * W, 70, 2000, () => (limbs = Math.max(limbs, b.gait.limbs.length)));
      if (style === 'crawl') expect(limbs).toBeGreaterThan(0);
      else expect(limbs, style).toBe(0);
    }
    }, 20_000);

  it('rolls: the dots turn around the body as it goes', () => {
    const { out } = shapes('roll');
    // The same dots' angles about the middle advance by more than a full turn over the stroll.
    let turned = 0;
    for (let i = 1; i < out.length; i++) {
      const d = out[i]!.spread.map((a, j) => Math.atan2(Math.sin(a - out[i - 1]!.spread[j]!), Math.cos(a - out[i - 1]!.spread[j]!)));
      turned += d.reduce((a, v) => a + v, 0) / d.length;
    }
    expect(turned).toBeGreaterThan(2 * Math.PI);
  });

  it('hops: up and down, squashing and stretching', () => {
    const { out } = shapes('hop');
    const ys = out.map((o) => o.top);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.5);
    const ratio = out.map((o) => o.h / o.w);
    expect(Math.max(...ratio) / Math.min(...ratio)).toBeGreaterThan(1.4);
  });

  it('eel: a long, thin ribbon', () => {
    const { out } = shapes('eel');
    const ratio = out.map((o) => o.w / o.h);
    expect(ratio.reduce((a, v) => a + v, 0) / ratio.length).toBeGreaterThan(2);
  });

  it('inchworm: stretches out and bunches up', () => {
    const { out } = shapes('inchworm');
    const w = out.map((o) => o.w);
    expect(Math.max(...w) / Math.min(...w)).toBeGreaterThan(1.4);
  });

  it('varies the style from stroll to stroll on its own', () => {
    const b = body(true, 0.3, false, null);
    const seen = new Set<GaitStyle>();
    let x = 0.3 * W;
    for (let walk = 0; walk < 10; walk++) {
      const dir = walk % 2 ? -1 : 1;
      stroll(b, x, 70 * dir, 2500, () => seen.add(b.gait.style));
      x += 70 * 2.5 * dir;
      for (let i = 0; i < 300; i++) b.step(16); // stops; settles
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
  }, 20_000);
});
