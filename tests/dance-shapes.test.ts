import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, needlePoint, planMote, tunerColor, TUNER_TICKS, type MoteTuning } from '../src/characters/mote';
import { NEUTRAL, performPose, type PerformanceContext } from '../src/characters/mote/expressions/performances';
import type { AudioFeatures } from '../src/perception/audio';
import type { ExpressionIntent } from '../src/core';

const loud: AudioFeatures = { level: 0.7, bass: 0.6, mid: 0.5, high: 0.4, onset: 0, beat: false, active: true };

/** A body dancing to a steady, deterministic beat (a hit every 0.5 s). */
function dancing(variant: string, frames = 400, tuning: Partial<MoteTuning> = {}) {
  const b = new MoteBody(5, { ...DEFAULT_TUNING, ...tuning });
  b.setViewport(800, 800);
  b.perform({ requestId: `m-${variant}`, kind: 'music', intensity: 0.6, variant, reason: 'test' } as ExpressionIntent);
  for (let i = 0; i < frames; i++) {
    const beat = i % 31 === 0;
    const onset = Math.max(0, 1 - (i % 31) / 8);
    b.setAudioFeatures({ ...loud, beat, onset });
    b.step(16);
  }
  return b;
}

/** How uneven the outline is: the furthest dot in each of 16 directions, as a coefficient of variation. */
function raggedness(b: MoteBody) {
  const c = b.center;
  const bins = new Array<number>(16).fill(0);
  for (const p of b.particles) {
    const k = Math.floor(((Math.atan2(p.y - c.y, p.x - c.x) + Math.PI) / (2 * Math.PI)) * 16) % 16;
    bins[k] = Math.max(bins[k]!, Math.hypot(p.x - c.x, p.y - c.y));
  }
  const m = bins.reduce((s, v) => s + v, 0) / 16;
  return Math.sqrt(bins.reduce((s, v) => s + (v - m) ** 2, 0) / 16) / m;
}

const ctx = (variant: string, t: number): PerformanceContext => ({
  intent: { requestId: 'p', kind: 'music', intensity: 0.6, variant, reason: 't' } as ExpressionIntent,
  elapsed: t,
  progress: null,
  focus: null,
  strayDir: { x: 1, y: 0 },
  variation: 0.5,
  seed: 1,
  activity: 0.5,
  audio: { ...loud, onset: 1 },
  beats: 3,
});

describe('dancing changes the body, not only the motion', () => {
  it('each mood asks for its own shape: heavy spikes, chill orbit, upbeat grin', () => {
    const heavy = performPose(ctx('heavy', 6));
    const chill = performPose(ctx('chill', 6));
    const upbeat = performPose(ctx('upbeat', 6));
    expect(heavy.spikes).toBeGreaterThan(0.5);
    expect(heavy.orbit + heavy.smile).toBe(0);
    expect(chill.orbit).toBeGreaterThan(0.8);
    expect(chill.spikes + chill.smile).toBe(0);
    expect(upbeat.smile).toBeGreaterThan(0.7);
    expect(upbeat.face).toBe('smile');
    expect(upbeat.spikes + upbeat.orbit).toBe(0);
    // Untagged music and bright keep their old shapes.
    for (const v of ['bright', undefined]) {
      const p = performPose(ctx(v as string, 6));
      expect(p.spikes + p.orbit).toBe(0);
    }
    expect(NEUTRAL.spikes + NEUTRAL.orbit).toBe(0);
  });

  it('shapes arrive gradually (musical awakening), not on the first frame', () => {
    expect(performPose(ctx('heavy', 0.2)).spikes).toBeLessThan(0.05);
    expect(performPose(ctx('chill', 0.5)).orbit).toBeLessThan(0.05);
    expect(performPose(ctx('upbeat', 0.3)).smile).toBeLessThan(0.05);
  });

  it('heavy goes ragged, and the spikes move between beats', () => {
    // Measured at several moments; plain dancing ('groove', no mood) stays round.
    const at = (v: string) => [300, 331, 362, 400].map((f) => raggedness(dancing(v, f))).reduce((s, x) => s + x, 0) / 4;
    expect(at('heavy')).toBeGreaterThan(at('groove') * 1.5);
    const heavy = dancing('heavy');
    // The outline at one beat differs from the next.
    const a = heavy.particles.map((p) => [p.x, p.y]);
    for (let i = 0; i < 31; i++) {
      heavy.setAudioFeatures({ ...loud, beat: i === 0, onset: Math.max(0, 1 - i / 8) });
      heavy.step(16);
    }
    const moved = heavy.particles.reduce((s, p, i) => s + Math.hypot(p.x - a[i]![0]!, p.y - a[i]![1]!), 0) / heavy.particles.length;
    expect(moved).toBeGreaterThan(0.05);
  });

  it('chill: the outer dots orbit in a flat ring around the body, near half brighter than far', () => {
    const b = dancing('chill', 500);
    const c = b.center;
    // The ring reaches well past the body on both sides, but not far above or below it.
    const xs = b.particles.map((p) => p.x - c.x);
    const ys = b.particles.map((p) => p.y - c.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    expect(w).toBeGreaterThan(3.2);
    expect(w).toBeGreaterThan(h * 1.35);
    const wide = b.particles.filter((p) => Math.abs(p.x - c.x) > 1.2);
    expect(wide.length).toBeGreaterThan(b.particles.length * 0.05);
    // Depth: the near half of the ring is brighter than the far half.
    const far = b.particles;
    const front = far.filter((p) => p.depth > 0.6 && Math.abs(p.x - c.x) > 0.4);
    const back = far.filter((p) => p.depth < -0.6 && Math.abs(p.x - c.x) > 0.4);
    expect(front.length && back.length).toBeTruthy();
    const avg = (xs: typeof far) => xs.reduce((s, p) => s + p.lum, 0) / xs.length;
    expect(avg(front)).toBeGreaterThan(avg(back));
  });

  it('is deterministic, and much gentler with reduced motion', () => {
    expect(dancing('heavy', 200).particles.map((p) => p.x)).toEqual(dancing('heavy', 200).particles.map((p) => p.x));
    expect(raggedness(dancing('heavy', 400, { reducedMotion: true }))).toBeLessThan(raggedness(dancing('heavy')));
  });
});

describe('tuner: colour and tick scale', () => {
  it('green in tune, yellow a little off, red far off, symmetric for flat and sharp', () => {
    const [g, y, r] = [tunerColor(0), tunerColor(20), tunerColor(48)];
    expect(g[1]).toBeGreaterThan(g[0] + 80); // green
    expect(y[0]).toBeGreaterThan(200);
    expect(y[1]).toBeGreaterThan(180); // yellow
    expect(r[0]).toBeGreaterThan(r[1] + 120); // red
    expect(tunerColor(-12)).toEqual(tunerColor(12));
    expect(tunerColor(4)).toEqual(g);
    // Redness grows steadily with distance from the note.
    let last = -Infinity;
    for (let c = 5; c <= 50; c += 5) {
      const [rr, gg] = tunerColor(c);
      expect(rr - gg).toBeGreaterThanOrEqual(last);
      last = rr - gg;
    }
  });

  function tuning(cents: number, label = 'A') {
    const b = new MoteBody(3, DEFAULT_TUNING);
    b.setViewport(800, 800);
    b.perform({ requestId: 't', kind: 'tune', intensity: 0.5, reason: 'tuner on' });
    b.setTuner({ label, cents, inTune: Math.abs(cents) <= 5 });
    for (let i = 0; i < 120; i++) b.step(16);
    return b;
  }

  it('the needle is drawn in its tuner colour', () => {
    for (const cents of [0, -18, 40]) {
      const b = tuning(cents);
      const n = b.particles[b.needleParticle]!;
      const plan = planMote(b, 800, 800);
      // The needle is the largest dot (drawn as a ball); its colour follows the reading.
      const dot = plan.dots.reduce((a, d) => (d.r > a.r ? d : a));
      expect(dot.rgb).toEqual(tunerColor(cents));
      expect(n.vis).toBeGreaterThan(0.9);
    }
  });

  it('ticks sit along the needle path, from spare dots, with a taller centre tick', () => {
    const b = tuning(-30, 'A#');
    const ids = b.tickParticles;
    expect(ids.length).toBe(TUNER_TICKS.length);
    expect(ids).not.toContain(b.needleParticle);
    for (const id of ids) {
      const p = b.particles[id]!;
      expect(p.vis).toBeGreaterThan(0.9);
    }
    // Each tick dot is where its tick belongs.
    const expected = TUNER_TICKS.map((t) => ({ x: needlePoint(t.cents).x, y: needlePoint(t.cents).y + t.dy }));
    for (const e of expected) {
      const d = Math.min(...ids.map((id) => Math.hypot(b.particles[id]!.x - e.x, b.particles[id]!.y - e.y)));
      expect(d).toBeLessThan(0.08);
    }
    // Three dots mark dead centre, on both sides of the needle's path.
    const centre = ids.filter((id) => Math.abs(b.particles[id]!.x) < 0.05);
    expect(centre.length).toBe(3);
    const ny = needlePoint(0).y;
    expect(centre.some((id) => b.particles[id]!.y > ny) && centre.some((id) => b.particles[id]!.y < ny)).toBe(true);
  });

  it('a centred needle sits between the centre tick dots; ticks leave with the tuner', () => {
    const b = tuning(0);
    const n = b.particles[b.needleParticle]!;
    expect(Math.abs(n.x)).toBeLessThan(0.05);
    b.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
    b.step(16);
    expect(b.tickParticles).toEqual([]);
  });
});
