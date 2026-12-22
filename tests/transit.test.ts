import { describe, expect, it } from 'vitest';
import { ARRIVE_S, LEAVE_S, MoteBody, planMote } from '../src/characters/mote';
import { DEFAULT_TUNING } from '../src/characters/mote/tuning';

const W = 700;
const H = 260;
const RIGHT = { x: 1.05, y: 0.5 };

function body(reducedMotion = false): MoteBody {
  const b = new MoteBody(1, { ...DEFAULT_TUNING, reducedMotion });
  b.setViewport(W, H);
  b.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
  run(b, 2);
  return b;
}
const run = (b: MoteBody, s: number, each?: () => void) => {
  for (let t = 0; t < s; t += 1 / 60) {
    b.step(1000 / 60);
    each?.();
  }
};
const lit = (b: MoteBody) => b.particles.filter((p) => p.fade > 0.05).length;
const meanX = (b: MoteBody) => b.particles.reduce((a, p) => a + p.x, 0) / b.particles.length;

describe('leaving and arriving', () => {
  it('streams off past the edge in a ribbon, and then nothing is drawn', () => {
    const b = body();
    const ids = b.particles.map((p) => p.id);
    b.leaveBy(RIGHT);
    run(b, LEAVE_S * 0.62);
    // Strung out: some dots well on their way, others still home.
    const xs = b.particles.map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(b.viewUnits.w * 0.25);
    run(b, LEAVE_S);
    expect(b.transitMode).toBe('gone');
    expect(lit(b)).toBe(0);
    expect(planMote(b, W, H).dots).toHaveLength(0);
    expect(planMote(b, W, H).aura?.alpha ?? 0).toBe(0);
    expect(b.particles.map((p) => p.id)).toEqual(ids); // the same dots, all of them
  });

  it('goes straight up and off the top, and comes down again', () => {
    const b = body();
    const top = { x: 0.5, y: -0.02 };
    const meanY = () => b.particles.reduce((a, p) => a + p.y, 0) / b.particles.length;
    b.leaveBy(top, { note: true });
    run(b, LEAVE_S, () => expect(Math.abs(meanX(b))).toBeLessThan(0.6));
    run(b, 0.3);
    expect(meanY()).toBeLessThan(-b.viewUnits.h / 2);
    expect(lit(b)).toBe(0);
    b.arriveFrom(top);
    run(b, ARRIVE_S + 1.5);
    expect(Math.abs(meanY())).toBeLessThan(0.4);
  });

  it('streams in from the edge and is itself again', () => {
    const b = body();
    b.leaveBy(RIGHT);
    run(b, LEAVE_S + 0.2);
    b.arriveFrom({ x: -0.05, y: 0.5 });
    expect(meanX(b)).toBeLessThan(-b.viewUnits.w / 2);
    run(b, ARRIVE_S + 1.5);
    expect(b.transitMode).toBeNull();
    expect(lit(b)).toBe(b.particles.length);
    expect(Math.abs(meanX(b))).toBeLessThan(0.3);
  });

  it('carries a note: held together on the way, opened on arrival, then let go', () => {
    const b = body();
    const size = () => {
      const held = b.particles.filter((p) => b.noteDots.includes(p.id));
      const ys = held.map((p) => p.y);
      return Math.max(...ys) - Math.min(...ys);
    };
    b.arriveFrom({ x: -0.05, y: 0.5 }, { note: true });
    expect(b.noteDots.length).toBeGreaterThan(20);
    run(b, ARRIVE_S);
    const shut = size();
    run(b, 1.2);
    expect(size()).toBeGreaterThan(shut * 1.6);
    run(b, 4);
    expect(b.transitMode).toBeNull();
    expect(b.noteDots).toHaveLength(0);
  });

  it('with reduced motion it fades where it is', () => {
    const b = body(true);
    const x0 = meanX(b);
    b.leaveBy(RIGHT);
    run(b, LEAVE_S + 0.1, () => expect(Math.abs(meanX(b) - x0)).toBeLessThan(0.2));
    expect(lit(b)).toBe(0);
    b.arriveFrom(RIGHT);
    run(b, ARRIVE_S + 1, () => expect(Math.abs(meanX(b) - x0)).toBeLessThan(0.2));
    expect(lit(b)).toBe(b.particles.length);
  });

  it('never lies down in its nest while arriving or holding up a note', () => {
    const b = body();
    b.setNest(true);
    b.perform({ requestId: 's', kind: 'rest', variant: 'sleep', intensity: 0.2 });
    b.arriveFrom(RIGHT, { note: true });
    run(b, ARRIVE_S + 2, () => expect(b.nestAmount).toBe(0));
  });

  it('being summoned the usual way ends it', () => {
    const b = body();
    b.leaveBy(RIGHT);
    run(b, LEAVE_S + 0.2);
    b.placeAt({ x: 1.04, y: -0.3 });
    run(b, 2);
    expect(b.transitMode).toBeNull();
    expect(lit(b)).toBeGreaterThan(b.particles.length * 0.9);
  });
});
