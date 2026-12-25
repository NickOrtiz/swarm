import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MOTE_SPATIAL, MoteBody } from '../src/characters/mote';
import { voiceFor } from '../src/characters/mote/voice/channel';
import { describeIntent } from '../src/communication/text-embodiment';
import { parseInputEvent, type ExpressionIntent } from '../src/core';
import { attachOpenness, CompanionController, HandTouch, PALM, palmFacing, PalmPerch, type HandTouchEvent, type PalmEvent, type PalmFacing, type PersonPose, type Pt, type SpatialPose } from '../src/spatial';
import { makeRuntime, run } from './helpers';

const ASPECT = 16 / 9;
const CHAR: SpatialPose = { x: 0.7, y: 0.4, size: 0.14, behind: 0, side: 'right', tracking: 'ok', crossing: false, intent: 'hover_near_user', userDepth: 1, depth: 1 };
const UP: PalmFacing = { up: 0.9, lean: 0, flat: 1.8 };
const person = (palm: Pt | null, facing?: PalmFacing): PersonPose => ({
  nose: { x: 0.4, y: 0.35 },
  shoulderL: { x: 0.28, y: 0.6 },
  shoulderR: { x: 0.52, y: 0.6 },
  confidence: 0.9,
  hands: palm ? [{ id: 0, palm, tip: { x: palm.x + 0.02, y: palm.y }, wrist: { x: palm.x - 0.06, y: palm.y }, confidence: 0.9, ...(facing ? { facing, openness: 1.8 } : {}) }] : [],
});
const OUT = { x: 0.68, y: 0.7 };

/** 15 looks a second, each with a fresh reading of the palm. */
function feed(p: PalmPerch, t0: number, ms: number, who: (t: number) => PersonPose | null, willing = true, open = true): Array<PalmEvent & { t: number }> {
  const out: Array<PalmEvent & { t: number }> = [];
  for (let t = t0; t < t0 + ms; t += 1000 / 15) for (const e of p.update(t, CHAR, who(t), open, willing)) out.push({ ...e, t });
  return out;
}
const kinds = (es: PalmEvent[]) => es.map((e) => e.kind);
const seeds = Array.from({ length: 60 }, (_, i) => i + 1);
/** A perch whose first answer is yes (or no). */
function perch(yes = true): PalmPerch {
  for (const s of seeds) if (kinds(feed(new PalmPerch(s), 0, 2500, () => person(OUT, UP))).includes(yes ? 'land' : 'decline')) return new PalmPerch(s);
  throw new Error('no such seed');
}

describe('Which way a palm faces', () => {
  /** A right hand with its palm up, seen from the front: fingers right, thumb (index side) towards or away. */
  const hand = (rot: (v: { x: number; y: number; z: number }) => { x: number; y: number; z: number }, index: number) => {
    const w = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
    const set = (i: number, x: number, z: number) => (w[i] = rot({ x, y: 0, z: z * index }));
    set(5, 0.09, 0.03); set(9, 0.095, 0.01); set(17, 0.08, -0.04);
    set(8, 0.17, 0.035); set(12, 0.18, 0.01); set(16, 0.17, -0.015); set(20, 0.15, -0.05);
    return w;
  };
  const flat = (w: Array<{ x: number; y: number }>) => w.map((p) => ({ x: p.x, y: p.y }));
  const same = (v: { x: number; y: number; z: number }) => v;

  it('is up, down or sideways, and a left hand mirrors a right one', () => {
    const a = hand(same, -1);
    const b = hand(same, 1);
    const up = palmFacing(a, flat(a), true)!.up;
    expect(Math.abs(up)).toBeCloseTo(1, 5);
    expect(palmFacing(b, flat(b), true)!.up).toBeCloseTo(-up, 5);
    expect(palmFacing(a, flat(a), false)!.up).toBeCloseTo(-up, 5);
    // A right hand reaching to the right of the picture, thumb on the camera's side: palm up.
    expect(up).toBeGreaterThan(0.9);
    expect(palmFacing(a, flat(a), true)!.flat).toBeGreaterThan(PALM.open);
  });

  it('agrees with MediaPipe on its own sample photos: the back of a right hand faces the camera', () => {
    // Points as in right_hands.jpg: upright, index knuckle on the left, 3D normal pointing away.
    const w = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
    w[5] = { x: -0.03, y: -0.09, z: 0 }; w[9] = { x: 0, y: -0.095, z: 0 }; w[17] = { x: 0.04, y: -0.075, z: 0 };
    for (const i of [8, 12, 16, 20]) w[i] = { x: 0, y: -0.17, z: 0 };
    expect(Math.abs(palmFacing(w, flat(w), true)!.up)).toBeLessThan(0.01);
    // The 3D guess says "up", but the back plainly shows: not an offer.
    const wrong = hand(same, -1);
    expect(palmFacing(wrong, flat(wrong), true)!.up).toBeGreaterThan(0.9);
    expect(palmFacing(wrong, flat(w), true)!.up).toBeLessThanOrEqual(0);
  });

  it('makes nothing of missing or collapsed points', () => {
    const none = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
    expect(palmFacing(none, none, true)).toBeNull();
    expect(palmFacing([], [], true)).toBeNull();
  });
});

describe('Landing on an open palm', () => {
  it('looks at a flat, still palm, hops over and lands', () => {
    const p = perch();
    const ev = feed(p, 0, 2500, () => person(OUT, UP));
    expect(kinds(ev)).toEqual(['notice', 'hop', 'land']);
    expect(ev[0]!.t).toBeGreaterThanOrEqual(PALM.offerMs);
    expect(p.state).toBe('on');
    expect(p.handId).toBe(0);
  });

  it.each([
    ['moving about', (t: number) => person({ x: 0.68 + 0.1 * Math.sin(t / 150), y: 0.7 }, UP)],
    ['a palm facing the camera', () => person(OUT, { ...UP, up: 0.1 })],
    ['palm down', () => person(OUT, { ...UP, up: -0.9 })],
    ['half closed', () => person(OUT, { ...UP, flat: 1.1 })],
    ['far away', () => person({ x: 0.1, y: 0.9 }, UP)],
    ['no word from the hand model', () => person(OUT)],
    ['only a glimpse', (t: number) => person(OUT, t < 300 ? UP : { ...UP, up: 0 })],
  ])('is not an offer: %s', (_what, who) => {
    for (const s of seeds.slice(0, 10)) expect(feed(new PalmPerch(s), 0, 4000, who)).toEqual([]);
  });

  it('one bad reading in the middle doesn’t undo the offer', () => {
    const p = perch();
    let n = 0;
    expect(kinds(feed(p, 0, 2600, () => person(OUT, ++n % 6 === 0 ? { ...UP, up: 0.1 } : UP)))).toContain('hop');
  });

  it('stays where it is when busy, or when touch can’t happen', () => {
    expect(feed(perch(), 0, 4000, () => person(OUT, UP), false)).toEqual([]);
    expect(feed(perch(), 0, 4000, () => person(OUT, UP), true, false)).toEqual([]);
  });

  it('sometimes declines, never twice running, and asks nothing more of a hand still held out', () => {
    const said = seeds.map((s) => kinds(feed(new PalmPerch(s), 0, 2500, () => person(OUT, UP))).includes('decline'));
    const share = said.filter(Boolean).length / said.length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.45);

    const p = perch(false);
    expect(kinds(feed(p, 0, 8000, () => person(OUT, UP)))).toEqual(['notice', 'decline']);
    feed(p, 8000, 1500, () => person(null));
    expect(kinds(feed(p, 9500, 2500, () => person(OUT, UP)))).toEqual(['notice', 'hop', 'land']);
  });

  it('slides off the way the hand tips, and rests before landing again', () => {
    const p = perch();
    feed(p, 0, 3000, () => person(OUT, UP));
    const off = feed(p, 3000, 1000, () => person(OUT, { up: 0, lean: -0.9, flat: 1.8 }));
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ kind: 'off', why: 'slip', landed: true, dir: -1 });
    expect(feed(p, 4000, 2500, () => person(OUT, UP))).toEqual([]);
  });

  it('is left in the air when the hand goes, and gets off by itself in the end', () => {
    const gone = perch();
    feed(gone, 0, 3000, () => person(OUT, UP));
    expect(feed(gone, 3000, 1500, () => person(null))).toMatchObject([{ kind: 'off', why: 'gone', landed: true }]);
    const p = perch();
    const ev = feed(p, 0, 60_000, () => person(OUT, UP));
    expect(kinds(ev)).toEqual(['notice', 'hop', 'land', 'off']);
    const stayed = ev[3]!.t - ev[2]!.t;
    expect(ev[3]).toMatchObject({ why: 'bored' });
    expect(stayed).toBeGreaterThanOrEqual(PALM.stay[0]);
    expect(stayed).toBeLessThanOrEqual(PALM.stay[1] + 100);
  });

  it('switching touch off (or losing track) ends it with one event', () => {
    const p = perch();
    feed(p, 0, 3000, () => person(OUT, UP));
    expect(feed(p, 3000, 500, () => person(OUT, UP), true, false)).toMatchObject([{ kind: 'off', why: 'gone' }]);
    expect(p.state).toBe('away');
  });

  it('is the same every time for the same seed', () => {
    const run = () => feed(new PalmPerch(7), 0, 60_000, (t) => person({ x: OUT.x + 0.02 * Math.sin(t / 900), y: OUT.y }, UP));
    expect(run()).toEqual(run());
  });
});

describe('Riding: with the companion', () => {
  function ride(calm = false) {
    const p = perch();
    p.calm = calm;
    const c = new CompanionController(MOTE_SPATIAL);
    let pose = c.update(16, { t: 0, person: person(null) });
    for (let i = 0; i < 180; i++) pose = c.update(1000 / 60, { t: 0, person: person(null) });
    const path: Array<{ t: number; x: number; y: number; shadow: number; state: string }> = [];
    const go = (t0: number, ms: number, palm: (t: number) => Pt) => {
      for (let t = t0, i = 0; t < t0 + ms; t += 1000 / 60, i++) {
        const obs = i % 4 === 0 ? person(palm(t), UP) : null;
        pose = c.update(1000 / 60, obs ? { t, person: obs } : null);
        if (obs) p.update(t, pose, obs, true, true);
        const at = p.target(t);
        c.carry(at);
        path.push({ t, x: pose.x, y: pose.y, shadow: p.shadow(pose)?.amount ?? 0, state: p.state });
      }
      return pose;
    };
    return { p, go, path };
  }

  it('hops without a jump, sits just above the hand, and follows it down', () => {
    const { p, go, path } = ride();
    let pose = go(0, 3500, () => OUT);
    expect(p.state).toBe('on');
    const above = (y: number) => (y - pose.y) / (pose.size * ASPECT);
    expect(Math.abs(pose.x - OUT.x)).toBeLessThan(0.01);
    expect(above(OUT.y)).toBeGreaterThan(0.5);
    expect(above(OUT.y)).toBeLessThan(0.7);
    // No teleporting: at most 4% of the frame between drawn frames.
    for (let i = 1; i < path.length; i++) expect(Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y)).toBeLessThan(0.04);
    pose = go(3500, 2500, (t) => ({ x: OUT.x, y: Math.min(0.85, OUT.y + (t - 3500) * 0.0001) }));
    expect(p.state).toBe('on');
    expect(above(0.85)).toBeGreaterThan(0.45);
    expect(above(0.85)).toBeLessThan(0.75);
  });

  it('the shadow is there on the hand and only there', () => {
    const { go, path } = ride();
    go(0, 3500, () => OUT);
    expect(path.at(-1)!.shadow).toBeGreaterThan(0.8);
    expect(path.filter((f) => f.state === 'away' || f.state === 'notice').every((f) => f.shadow === 0)).toBe(true);
  });

  it('with reduced motion it glides over with no arc', () => {
    const top = (calm: boolean) => {
      const { go, path } = ride(calm);
      go(0, 3500, () => OUT);
      return Math.min(...path.filter((f) => f.state === 'hop').map((f) => f.y));
    };
    expect(top(true)).toBeGreaterThan(top(false));
  });
});

describe('The other touches', () => {
  it('the hand it sits on doesn’t pet or poke it, but can still close around it', () => {
    const run = (perched: boolean, openness: (t: number) => number) => {
      const d = new HandTouch();
      d.perchedOn = perched ? 0 : null;
      const out: HandTouchEvent[] = [];
      for (let t = 0; t < 3000; t += 33) {
        const who = person({ x: CHAR.x + 0.05 * Math.sin(t / 175), y: CHAR.y });
        who.hands![0]!.openness = openness(t);
        out.push(...d.update(t, CHAR, who));
      }
      return out.filter((e) => e.kind === 'start').map((e) => e.touch);
    };
    expect(run(false, () => 2)).toEqual(['pet']);
    expect(run(true, () => 2)).toEqual([]);
    expect(run(true, (t) => (t < 1500 ? 2 : 1))).toEqual(['hold']);
  });

  it('a palm seen edge-on isn’t taken for a fist; any other hand is read as before', () => {
    const who = person(OUT);
    const shape = { wrist: who.hands![0]!.wrist, palm: OUT, openness: 1.1, confidence: 0.9 };
    expect(attachOpenness(who, [shape]).hands![0]!.openness).toBe(1.1);
    expect(attachOpenness(who, [{ ...shape, facing: UP }]).hands![0]!.openness).toBe(1.8);
    expect(attachOpenness(who, [{ ...shape, facing: { ...UP, up: 0 } }]).hands![0]!.openness).toBe(1.1);
  });

  it('sitting is a touch that ends quietly; a slide ends in a wobble; both have words and a small sound', () => {
    const { runtime } = makeRuntime();
    run(runtime, 3000);
    runtime.dispatch({ type: 'touch.start', touch: 'perch' });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'touch', variant: 'perch' });
    runtime.dispatch({ type: 'touch.end', touch: 'perch' });
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'touch.start', touch: 'perch' });
    runtime.dispatch({ type: 'touch.end', touch: 'perch', slip: true });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'touch', variant: 'slipped' });
    run(runtime, 2500);
    expect(runtime.snapshot().state).toBe('idle');
    for (const variant of ['perch', 'slipped']) {
      const intent: ExpressionIntent = { requestId: 'p', kind: 'touch', intensity: 0.6, variant };
      expect(describeIntent(intent, 'Mote')).toMatch(/hand/);
      expect(voiceFor(intent)).not.toBeNull();
    }
  });

  it('squashes as it lands, then sits a little flat', () => {
    const b = new MoteBody(4, { ...DEFAULT_TUNING });
    b.setViewport(800, 800);
    b.perform({ requestId: 'awake', kind: 'idle', intensity: 0.3 });
    for (let i = 0; i < 180; i++) b.step(16);
    const shape = () => {
      const sd = (k: 'x' | 'y') => Math.sqrt(b.particles.reduce((s, p) => s + (p[k] - b.center[k]) ** 2, 0) / b.particles.length);
      return sd('x') / sd('y');
    };
    const before = shape();
    b.perform({ requestId: 'land', kind: 'touch', intensity: 0.6, variant: 'perch' });
    let widest = 0;
    for (let i = 0; i < 40; i++) {
      b.step(16);
      widest = Math.max(widest, shape());
    }
    for (let i = 0; i < 120; i++) b.step(16);
    expect(widest).toBeGreaterThan(before * 1.15);
    expect(shape()).toBeLessThan(widest);
    expect(shape()).toBeGreaterThan(before * 1.02);
  });

  it('only a perch can slip', () => {
    expect(parseInputEvent({ type: 'touch.end', touch: 'perch', slip: true })).toEqual({ type: 'touch.end', touch: 'perch', slip: true });
    expect(() => parseInputEvent({ type: 'touch.end', touch: 'pet', slip: true })).toThrow();
    expect(() => parseInputEvent({ type: 'touch.end', touch: 'perch', slip: 'yes' })).toThrow();
    expect(() => parseInputEvent({ type: 'touch.end', touch: 'perch', fling: { vx: 1, vy: 1 } })).toThrow();
  });
});
