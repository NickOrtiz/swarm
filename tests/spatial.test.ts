import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bodyAnchors, CompanionController, discTouchesBody, OneEuro, sanitizeSpatialProfile, SPATIAL_PROFILE_CONTROLS, type PersonPose, type SpatialPose, type VisionObservation } from '../src/spatial';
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

/** The same person turned partly sideways: shoulders foreshortened to `shoulderW`, head and neck unchanged. */
function turned(cx: number, w: number, shoulderW: number, y = 0.72): PersonPose {
  const p = person(cx, w, y);
  return { ...p, shoulderL: { x: cx - shoulderW / 2, y }, shoulderR: { x: cx + shoulderW / 2, y } };
}

const steps = (ps: SpatialPose[]) => ps.slice(1).map((p, i) => Math.hypot(p.x - ps[i]!.x, p.y - ps[i]!.y));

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

  it('never fades through the person: behind/in front changes only while clear of them', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const all = run(c, 2500, () => person(0.4));
    for (let k = 0; k < 2; k++) {
      c.setIntent({ kind: 'navigate_behind_user' });
      all.push(...run(c, MOTE_SPATIAL.crossMs + 2500, () => person(0.4), 2500 + k * (MOTE_SPATIAL.crossMs + 2500)));
    }
    const a = bodyAnchors(person(0.4), 16 / 9);
    let changes = 0;
    for (let i = 1; i < all.length; i++) {
      if (all[i]!.behind === all[i - 1]!.behind) continue;
      changes++;
      expect(discTouchesBody(a, all[i]!, 0.65 * all[i]!.size, 16 / 9), `frame ${i}`).toBe(false);
    }
    expect(changes).toBeGreaterThanOrEqual(4); // in and out, twice
    expect(all.at(-1)!.behind).toBe(0);
  });

  it('with a person mask (an arm held out), it stays behind until clear of what the mask covers', () => {
    // The mask: the body, plus an arm stretched out to the left (screen x 0.05..0.3, at shoulder height).
    const body = bodyAnchors(person(0.4), 16 / 9);
    const mask = {
      touches: (p: { x: number; y: number }, r: number) =>
        discTouchesBody(body, p, r, 16 / 9) || (p.x + r > 0.05 && p.x - r < 0.3 && Math.abs(p.y - 0.6) < r + 0.06),
    };
    const c = new CompanionController(MOTE_SPATIAL);
    const out: SpatialPose[] = [];
    const step = (ms: number, t0: number) => {
      for (let t = t0; t < t0 + ms; t += 1000 / 60) out.push(c.update(1000 / 60, { t, person: person(0.4) }, mask));
    };
    step(2500, 0);
    expect(out.at(-1)!.side).toBe('right');
    c.setIntent({ kind: 'navigate_behind_user' });
    step(MOTE_SPATIAL.crossMs + 3000, 2500);
    let changes = 0;
    for (let i = 1; i < out.length; i++) {
      if (out[i]!.behind === out[i - 1]!.behind) continue;
      changes++;
      expect(mask.touches(out[i]!, 0.65 * out[i]!.size), `frame ${i}`).toBe(false);
    }
    expect(changes).toBe(1); // went behind while clear on the right…
    const end = out.at(-1)!;
    expect(end.side).toBe('left');
    expect(mask.touches(end, 0.65 * end.size)).toBe(true); // …and waits behind the arm, not in front of it
    expect(end.behind).toBe(1);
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

describe('S2: follow, hold, and how far away the person is', () => {
  it('follow_user: trails more than hover, and goes round to the trailing side when the person moves across', () => {
    const walk = (t: number) => person(0.25 + 0.45 * Math.min(1, Math.max(0, (t - 2500) / 3000)));
    const hover = new CompanionController(MOTE_SPATIAL);
    const follow = new CompanionController(MOTE_SPATIAL);
    run(hover, 2500, walk);
    run(follow, 2500, walk);
    follow.setIntent({ kind: 'follow_user' });
    expect(follow.update(16, null).side).toBe('right'); // started on the roomier side
    const h = run(hover, 1000, walk, 2500);
    const f = run(follow, 1000, walk, 2500);
    // Early in the walk: the follower is further behind the person's head than the hoverer.
    const headX = 0.25 + 0.45 * (1000 / 3000);
    expect(f.at(-1)!.crossing).toBe(true); // heading round to the trailing side
    expect(Math.abs(f.at(-1)!.x - headX)).toBeLessThan(0.2);
    expect(h.at(-1)!.crossing).toBe(false); // hover stays put on its side
    const rest = run(follow, 6000, walk, 3500);
    expect(rest.at(-1)!.side).toBe('left'); // walked right → it trails on the left
    expect(rest.at(-1)!.intent).toBe('follow_user');
    expect(Math.max(...steps([...f, ...rest]))).toBeLessThan(0.02);
  });

  it('follow_user does not ping-pong when the person stands still or sways', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    run(c, 2000, () => person(0.4));
    c.setIntent({ kind: 'follow_user' });
    const sway = run(c, 8000, (t) => person(0.4 + 0.015 * Math.sin(t / 400)), 2000);
    expect(sway.some((p) => p.crossing)).toBe(false);
  });

  it('hold_position: stays put while the person moves, then comes back when asked', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const at = run(c, 2500, () => person(0.35)).at(-1)!;
    c.setIntent({ kind: 'hold_position' });
    const held = run(c, 3000, (t) => person(0.35 - 0.2 * Math.min(1, (t - 2500) / 1000)), 2500);
    for (const p of held) expect(Math.hypot(p.x - at.x, p.y - at.y)).toBeLessThan(0.03); // only the bob
    expect(held.at(-1)!.intent).toBe('hold_position');
    // Losing the person while holding: still holds (no drift to the start spot).
    const gone = run(c, 3000, () => null, 5500);
    expect(Math.hypot(gone.at(-1)!.x - at.x, gone.at(-1)!.y - at.y)).toBeLessThan(0.03);
    c.setIntent({ kind: 'hover_near_user' });
    const back = run(c, 3000, () => person(0.15), 8500);
    expect(Math.abs(back.at(-1)!.x - (0.15 + 0.11 + 0.55 * 0.22))).toBeLessThan(0.03);
    expect(Math.max(...steps(back))).toBeLessThan(0.02);
  });

  it('stepping back reads as further away; the reference is taken from the first sightings', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    expect(run(c, 300, () => person(0.4))[5]!.userDepth).toBeNull(); // no reference yet
    const near = run(c, 2000, () => person(0.4, 0.22), 300).at(-1)!;
    expect(near.userDepth).toBeCloseTo(1, 1);
    const far = run(c, 3000, () => person(0.45, 0.11), 2300).at(-1)!;
    expect(far.userDepth!).toBeGreaterThan(1.85);
    expect(far.userDepth!).toBeLessThan(2.15);
    expect(far.size).toBeLessThan(near.size * 0.6); // and smaller, in proportion
  });

  it('turning sideways is not mistaken for stepping back', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const front = run(c, 2500, () => person(0.4, 0.22)).at(-1)!;
    const side = run(c, 3000, () => turned(0.4, 0.22, 0.12), 2500).at(-1)!;
    expect(side.userDepth!).toBeLessThan(1.1);
    expect(side.size).toBeGreaterThan(front.size * 0.9);
  });

  it('behind the person is a little further than the person; a reset takes a new reference', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const before = run(c, 2500, () => person(0.4)).at(-1)!;
    expect(before.depth!).toBeCloseTo(before.userDepth!, 2);
    c.setIntent({ kind: 'navigate_behind_user' });
    const trip = run(c, MOTE_SPATIAL.crossMs, () => person(0.4), 2500);
    const mid = trip[Math.round(trip.length / 2)]!;
    expect(mid.depth!).toBeGreaterThan(mid.userDepth! * 1.1);
    run(c, 2000, () => person(0.4, 0.11), 2500 + MOTE_SPATIAL.crossMs);
    c.resetDepthReference();
    const again = run(c, 2000, () => person(0.4, 0.11), 4500 + MOTE_SPATIAL.crossMs).at(-1)!;
    expect(again.userDepth!).toBeCloseTo(1, 1);
  });

  it('profiles from storage or the Laboratory are made safe', () => {
    const p = sanitizeSpatialProfile({ stiffness: 9999, damping: Number.NaN, bob: -1, size: 0.8, extra: 'x' }, MOTE_SPATIAL);
    const ctl = (k: string) => SPATIAL_PROFILE_CONTROLS.find((c) => c.key === k)!;
    expect(p.stiffness).toBe(ctl('stiffness').max);
    expect(p.damping).toBe(MOTE_SPATIAL.damping);
    expect(p.bob).toBe(ctl('bob').min);
    expect(p.size).toBe(0.8);
    expect(p).not.toHaveProperty('extra');
    expect(sanitizeSpatialProfile('garbage', MOTE_SPATIAL)).toEqual(MOTE_SPATIAL);
    // Mote's approved profile sits inside every range.
    for (const c of SPATIAL_PROFILE_CONTROLS) {
      expect(MOTE_SPATIAL[c.key], c.key).toBeGreaterThanOrEqual(c.min);
      expect(MOTE_SPATIAL[c.key], c.key).toBeLessThanOrEqual(c.max);
    }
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

describe('Stage: reading the person mask', () => {
  it('a disc touches the person where the mask says they are, mirrored for display', async () => {
    const { maskOccupancy } = await import('../src/stage/occupancy');
    // A 16×9 mask with the person filling the left quarter of the camera picture.
    const w = 16, hgt = 9;
    const data = new Uint8ClampedArray(w * hgt * 4);
    for (let y = 0; y < hgt; y++) for (let x = 0; x < 4; x++) data[(y * w + x) * 4 + 3] = 255;
    const mask = { width: w, height: hgt, data };
    const plain = maskOccupancy(mask, false, 16 / 9);
    expect(plain.touches({ x: 0.1, y: 0.5 }, 0.05)).toBe(true);
    expect(plain.touches({ x: 0.6, y: 0.5 }, 0.05)).toBe(false);
    expect(plain.touches({ x: 0.33, y: 0.5 }, 0.1)).toBe(true); // just the edge of the disc
    // Mirrored display: the person appears on the right.
    const mirror = maskOccupancy(mask, true, 16 / 9);
    expect(mirror.touches({ x: 0.9, y: 0.5 }, 0.05)).toBe(true);
    expect(mirror.touches({ x: 0.1, y: 0.5 }, 0.05)).toBe(false);
  });
});

describe('spatial personalities: Mote, Iris and Void move differently', async () => {
  const { IRIS_SPATIAL } = await import('../src/characters/iris');
  const { VOID_SPATIAL } = await import('../src/characters/void');
  const settle = (profile: typeof MOTE_SPATIAL, cx = 0.35) => {
    const c = new CompanionController(profile);
    const end = run(c, 4000, () => person(cx)).at(-1)!;
    return { c, end };
  };

  it('every approved profile sits inside the director’s slider ranges', () => {
    for (const [name, p] of Object.entries({ MOTE_SPATIAL, IRIS_SPATIAL, VOID_SPATIAL })) {
      expect(sanitizeSpatialProfile(p, p), name).toEqual(p);
    }
  });

  it('Iris holds a stable observation point: small sways don’t move it', () => {
    const { c, end } = settle(IRIS_SPATIAL);
    const sway = run(c, 4000, (t) => person(0.35 + 0.02 * Math.sin(t / 300)), 4000);
    for (const p of sway) expect(Math.abs(p.x - end.x)).toBeLessThan(0.006);
    // Mote, by contrast, follows the same sway.
    const m = settle(MOTE_SPATIAL);
    const ms = run(m.c, 4000, (t) => person(0.35 + 0.02 * Math.sin(t / 300)), 4000);
    expect(Math.max(...ms.map((p) => Math.abs(p.x - m.end.x)))).toBeGreaterThan(0.01);
  });

  it('Iris relocates for a real move in one deliberate motion, stopping without overshoot', () => {
    const { c } = settle(IRIS_SPATIAL);
    const move = run(c, 3000, () => person(0.5), 4000);
    const final = move.at(-1)!.x;
    expect(final).toBeGreaterThan(0.6);
    expect(Math.max(...move.map((p) => p.x))).toBeLessThan(final + 0.004); // no overshoot
    const t90 = move.findIndex((p) => p.x > final - 0.1 * (final - move[0]!.x));
    expect(t90 / 60).toBeLessThan(0.9); // gets there quickly
  });

  it('Iris sits at about eye level; Void sits closer, and lower', () => {
    const m = settle(MOTE_SPATIAL).end;
    const i = settle(IRIS_SPATIAL).end;
    const v = settle(VOID_SPATIAL).end;
    expect(i.y).toBeLessThan(m.y - 0.03); // higher on screen
    expect(i.y).toBeLessThan(0.72 - 0.22 * (16 / 9) * 0.4); // above the nose line
    const shoulderR = 0.35 + 0.11;
    expect(v.x - shoulderR).toBeLessThan(m.x - shoulderR); // closer to you
    expect(v.y).toBeGreaterThan(m.y);
  });

  it('Void drifts: slower to arrive, with a slow, deep breathing sway', () => {
    const m = settle(MOTE_SPATIAL).c;
    const v = settle(VOID_SPATIAL).c;
    const mm = run(m, 600, () => person(0.5), 4000);
    const vv = run(v, 600, () => person(0.5), 4000);
    expect(vv.at(-1)!.x - vv[0]!.x).toBeLessThan((mm.at(-1)!.x - mm[0]!.x) * 0.7);
    const still = run(v, 15000, () => person(0.5), 4600).slice(-60 * 8);
    const ys = still.map((p) => p.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.02); // visible breathing
  });
});
