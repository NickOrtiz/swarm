import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bodyAnchors, CompanionController, OneEuro, type PersonPose, type SpatialPose, type VisionObservation } from '../src/spatial';
import { MOTE_SPATIAL } from '../src/characters/mote';

/** A synthetic person (numbers only; no video): shoulders centred at cx, span w, head above. */
function person(cx: number, w = 0.22, y = 0.72, confidence = 0.95, jitter = 0, seed = 0): PersonPose {
  const j = (k: number) => (jitter ? jitter * Math.sin(seed * 12.9898 + k * 78.233) : 0);
  return {
    nose: { x: cx + j(1), y: y - 0.75 * w * (16 / 9) * 0.56 + j(2) },
    shoulderL: { x: cx - w / 2 + j(3), y: y + j(4) },
    shoulderR: { x: cx + w / 2 + j(5), y: y + j(6) },
    confidence,
  };
}

/** Run the controller at 30 fps of vision and 60 fps of rendering. */
function run(c: CompanionController, ms: number, who: (t: number) => PersonPose | null, t0 = 0): SpatialPose[] {
  const out: SpatialPose[] = [];
  for (let t = t0; t < t0 + ms; t += 1000 / 60) {
    const frame = Math.round(t / (1000 / 60)) % 2 === 0;
    const obs: VisionObservation | null = frame ? { t, person: who(t) } : null;
    out.push(c.update(1000 / 60, obs));
  }
  return out;
}

describe('body anchors (derived from the pose, no hand-placed coordinates)', () => {
  it('hover points sit outside and above each shoulder, scaled by apparent size', () => {
    const near = bodyAnchors(person(0.5, 0.3), 16 / 9);
    const far = bodyAnchors(person(0.5, 0.15), 16 / 9);
    expect(near.left.x).toBeLessThan(0.5 - 0.15);
    expect(near.right.x).toBeGreaterThan(0.5 + 0.15);
    expect(near.left.y).toBeLessThan(0.72);
    expect(near.span).toBeCloseTo(0.3, 5);
    // A person further away (smaller) → anchors closer in, in proportion.
    expect(far.right.x - 0.5).toBeLessThan((near.right.x - 0.5) * 0.6);
  });

  it('the One Euro filter calms jitter but keeps up with real movement', () => {
    const f = new OneEuro();
    const still = Array.from({ length: 60 }, (_, i) => f.filter(0.5 + 0.01 * Math.sin(i * 2.1), 1 / 30));
    const spread = Math.max(...still.slice(20)) - Math.min(...still.slice(20));
    expect(spread).toBeLessThan(0.01); // raw spread is 0.02
    let v = 0;
    for (let i = 0; i < 30; i++) v = f.filter(0.8, 1 / 30);
    expect(v).toBeGreaterThan(0.78);
  });
});

describe('Mote beside the user (POC steps 2–4)', () => {
  it('settles by a shoulder, on the side with more room, without touching the body', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const poses = run(c, 3000, () => person(0.35)); // person left of centre → more room on the right
    const end = poses.at(-1)!;
    expect(end.tracking).toBe('ok');
    expect(end.side).toBe('right');
    const shoulderR = 0.35 + 0.11;
    expect(end.x - end.size * 0.5).toBeGreaterThan(shoulderR - 0.02); // clear of the body
    expect(end.y).toBeLessThan(0.72);
    expect(end.behind).toBeLessThan(0.05);
  });

  it('follows the user smoothly: no jumps, a little lag, and it catches up', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    run(c, 2000, () => person(0.3));
    const moving = run(c, 2000, (t) => person(0.3 + 0.25 * Math.min(1, (t - 2000) / 1000)), 2000);
    const steps = moving.slice(1).map((p, i) => Math.hypot(p.x - moving[i]!.x, p.y - moving[i]!.y));
    expect(Math.max(...steps)).toBeLessThan(0.02); // per 1/60 s: smooth
    const mid = moving[Math.round(moving.length * 0.25)]!;
    expect(mid.x).toBeLessThan(0.3 + 0.25 * 0.5 + 0.16 + 0.05); // lags behind the target a little
    const end = moving.at(-1)!;
    expect(Math.abs(end.x - (0.55 + 0.11 + 0.55 * 0.22))).toBeLessThan(0.03); // caught up
  });

  it('jittery tracking does not make it shake', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    run(c, 2000, () => person(0.4));
    let i = 0;
    const poses = run(c, 2000, () => person(0.4, 0.22, 0.72, 0.95, 0.01, i++), 2000);
    const xs = poses.map((p) => p.x);
    const bobFree = Math.max(...xs) - Math.min(...xs);
    expect(bobFree).toBeLessThan(0.025);
  });

  it('goes behind the user to the other side: occluded in the middle, smaller, then out on the far side', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    run(c, 2500, () => person(0.4));
    c.setIntent({ kind: 'navigate_behind_user' });
    const trip = run(c, MOTE_SPATIAL.crossMs + 1500, () => person(0.4), 2500);
    const mid = trip[Math.round((MOTE_SPATIAL.crossMs / 1000) * 60 * 0.5)]!;
    expect(mid.behind).toBeGreaterThan(0.95);
    expect(Math.abs(mid.x - 0.4)).toBeLessThan(0.08); // passing behind the head
    expect(mid.size).toBeLessThan(trip[0]!.size * 0.9);
    const end = trip.at(-1)!;
    expect(end.side).not.toBe(trip[0]!.side);
    expect(end.behind).toBeLessThan(0.05);
    const steps = trip.slice(1).map((p, i) => Math.hypot(p.x - trip[i]!.x, p.y - trip[i]!.y));
    expect(Math.max(...steps)).toBeLessThan(0.02); // continuous, no teleport
  });

  it('goes around when its side runs out of frame', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    run(c, 2500, () => person(0.5));
    const side0 = c.update(16, null).side;
    const edge = side0 === 'right' ? 0.82 : 0.18;
    const after = run(c, 6000, () => person(edge), 2500);
    expect(after.at(-1)!.side).not.toBe(side0);
  });

  it('tracking loss: holds still, then eases somewhere safe; never jumps; resumes when the person returns', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const before = run(c, 2500, () => person(0.4)).at(-1)!;
    const lost = run(c, 4000, () => null, 2500);
    expect(lost[30]!.tracking).toBe('holding');
    expect(lost.at(-1)!.tracking).toBe('lost');
    const all = [before, ...lost];
    const steps = all.slice(1).map((p, i) => Math.hypot(p.x - all[i]!.x, p.y - all[i]!.y));
    expect(Math.max(...steps)).toBeLessThan(0.01);
    expect(Math.hypot(lost.at(-1)!.x - before.x, lost.at(-1)!.y - before.y)).toBeLessThan(0.05);
    // A low-confidence pose counts as lost too.
    const back = run(c, 2500, (t) => (t < 7000 ? person(0.6, 0.22, 0.72, 0.2) : person(0.6)), 6500);
    expect(back.at(-1)!.tracking).toBe('ok');
  });

  it('a trip behind pauses while tracking is unsure instead of guessing', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    run(c, 2500, () => person(0.4));
    c.setIntent({ kind: 'navigate_behind_user' });
    run(c, 600, () => person(0.4), 2500);
    const paused = run(c, 1200, () => null, 3100);
    expect(paused.at(-1)!.crossing).toBe(true);
    const done = run(c, MOTE_SPATIAL.crossMs + 1000, () => person(0.4), 4300);
    expect(done.at(-1)!.crossing).toBe(false);
  });

  it('is deterministic: same observations, same path', () => {
    const a = run(new CompanionController(MOTE_SPATIAL), 3000, (t) => person(0.3 + 0.0001 * t));
    const b = run(new CompanionController(MOTE_SPATIAL), 3000, (t) => person(0.3 + 0.0001 * t));
    expect(a).toEqual(b);
  });
});

describe('spatial boundaries', () => {
  it('the shared spatial layer imports no character, renderer, browser or vision-library code', () => {
    const dir = join(__dirname, '../src/spatial');
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/from '\.\.\/(characters|hosts|stage|app)|@mediapipe|document\.|window\./);
    }
  });
});
