import { describe, expect, it } from 'vitest';
import { CompanionController, HandTouch, type HandTouchEvent, type PersonPose, type SpatialPose } from '../src/spatial';
import { MOTE_SPATIAL } from '../src/characters/mote';

const ASPECT = 16 / 9;
/** The character, drawn in front of the person, by their shoulder. Radius 0.07 frame widths. */
const CHAR: SpatialPose = { x: 0.62, y: 0.45, size: 0.14, behind: 0, side: 'right', tracking: 'ok', crossing: false, intent: 'hover_near_user', userDepth: 1, depth: 1 };
const R = CHAR.size / 2;

/** A person with one hand, its fingertip and palm at (u, v) character radii from the character's centre. */
function withHand(u: number, v: number, pu = u, pv = v, id = 0): PersonPose {
  const at = (a: number, b: number) => ({ x: CHAR.x + a * R, y: CHAR.y + b * R * ASPECT });
  return {
    nose: { x: 0.4, y: 0.4 },
    shoulderL: { x: 0.3, y: 0.6 },
    shoulderR: { x: 0.5, y: 0.6 },
    confidence: 0.9,
    hands: [{ id, tip: at(u, v), palm: at(pu, pv), wrist: at(pu + 0.5, pv + 1), confidence: 0.9 }],
  };
}
const noHands = (): PersonPose => ({ ...withHand(0, 0), hands: [] });

/** Run the detector at 30 vision frames per second; collect every event. */
function feed(d: HandTouch, ms: number, who: (t: number) => PersonPose | null, t0 = 0, char = CHAR): Array<HandTouchEvent & { t: number }> {
  const out: Array<HandTouchEvent & { t: number }> = [];
  for (let t = t0; t < t0 + ms; t += 1000 / 30) for (const e of d.update(t, char, who(t))) out.push({ ...e, t });
  return out;
}
/** Deterministic tracking jitter, in character radii. */
const jit = (t: number, k: number, amp: number) => amp * Math.sin(t * 12.9898 + k * 78.233) * Math.cos(t * 4.1414 + k);

describe('Touch with hands: poke', () => {
  it('a quick jab of the fingertip into the character is a poke, in the jab’s direction', () => {
    const d = new HandTouch();
    feed(d, 500, () => withHand(3, 0)); // a hand resting off to the side
    // From 3 radii right to the centre in 150 ms.
    const ev = feed(d, 600, (t) => withHand(Math.max(0, 3 - (3 * (t - 500)) / 150), 0), 500);
    const pokes = ev.filter((e) => e.kind === 'poke');
    expect(pokes).toHaveLength(1);
    const p = pokes[0]! as Extract<HandTouchEvent, { kind: 'poke' }>;
    expect(p.dir.x).toBeLessThan(-0.9); // moving left, into it
  });

  it('reaching past slowly, or a hand that is already there, is not a poke', () => {
    const d = new HandTouch();
    const slow = feed(d, 3000, (t) => withHand(Math.max(0, 3 - (3 * t) / 2000), 0));
    expect(slow.filter((e) => e.kind === 'poke')).toHaveLength(0);
    const resting = feed(d, 3000, (t) => withHand(0.3 + jit(t, 1, 0.15), 0.2 + jit(t, 2, 0.15)), 3000);
    expect(resting.filter((e) => e.kind === 'poke')).toHaveLength(0);
  });

  it('two jabs in quick succession poke once; a jab after a pause pokes again', () => {
    const d = new HandTouch();
    const jab = (start: number) => (t: number) => withHand(t < start ? 3 : Math.max(0, 3 - (3 * (t - start)) / 120), 0);
    let ev = feed(d, 300, jab(100));
    ev = ev.concat(feed(d, 200, () => withHand(3, 0), 300)); // pull back
    ev = ev.concat(feed(d, 400, jab(550), 500)); // ~450 ms after the first
    expect(ev.filter((e) => e.kind === 'poke')).toHaveLength(1);
    ev = feed(d, 900, () => withHand(3, 0), 900).concat(feed(d, 500, jab(1900), 1800));
    expect(ev.filter((e) => e.kind === 'poke')).toHaveLength(1);
  });
});

describe('Touch with hands: pet', () => {
  it('stroking back and forth over the character starts petting; taking the hand away ends it', () => {
    const d = new HandTouch();
    const stroke = (t: number) => withHand(1.6, -0.6, 0.8 * Math.sin((2 * Math.PI * t) / 1100), -0.6);
    const ev = feed(d, 3000, stroke);
    const start = ev.find((e) => e.kind === 'start');
    expect(start).toBeDefined();
    expect(start!.t).toBeLessThan(1500);
    expect(d.touching).toBe('pet');
    expect(ev.filter((e) => e.kind === 'poke')).toHaveLength(0);
    const after = feed(d, 1500, () => noHands(), 3000);
    expect(after.filter((e) => e.kind === 'end')).toHaveLength(1);
    expect(d.touching).toBeNull();
  });

  it('a hand resting on it, with tracking jitter, is not petting', () => {
    const d = new HandTouch();
    const ev = feed(d, 5000, (t) => withHand(0.4 + jit(t, 3, 0.25), 0.1 + jit(t, 4, 0.25)));
    expect(ev).toHaveLength(0);
  });

  it('a hand passing over it once is not petting', () => {
    const d = new HandTouch();
    const ev = feed(d, 2000, (t) => withHand(-3 + (6 * t) / 500, 0.3, -3 + (6 * t) / 500, 0.3));
    expect(ev.filter((e) => e.kind === 'start')).toHaveLength(0);
  });
});

describe('Touch with hands: when it counts', () => {
  const stroke = (t: number) => withHand(1.6, -0.6, 0.8 * Math.sin((2 * Math.PI * t) / 1100), -0.6);
  const jab = (t: number) => withHand(Math.max(0, 3 - (3 * Math.max(0, t - 300)) / 150), 0);

  it('not while the character is behind the person, crossing, or tracking is unsure', () => {
    for (const char of [
      { ...CHAR, behind: 1 },
      { ...CHAR, crossing: true },
      { ...CHAR, tracking: 'holding' as const },
    ]) {
      const d = new HandTouch();
      expect(feed(d, 3000, stroke, 0, char)).toHaveLength(0);
      expect(feed(d, 800, jab, 0, char)).toHaveLength(0);
    }
  });

  it('not when switched off; switching off mid-pet ends the pet', () => {
    const off = new HandTouch();
    off.enabled = false;
    expect(feed(off, 3000, stroke)).toHaveLength(0);
    const d = new HandTouch();
    feed(d, 3000, stroke);
    expect(d.touching).toBe('pet');
    d.enabled = false;
    const ev = feed(d, 100, stroke, 3000);
    expect(ev.map((e) => e.kind)).toEqual(['end']);
  });

  it('is deterministic', () => {
    const a = feed(new HandTouch(), 3000, stroke).concat(feed(new HandTouch(), 800, jab));
    const b = feed(new HandTouch(), 3000, stroke).concat(feed(new HandTouch(), 800, jab));
    expect(a).toEqual(b);
  });
});

describe('the character’s body answers a touch', () => {
  const person = (cx: number): PersonPose => ({ nose: { x: cx, y: 0.56 }, shoulderL: { x: cx - 0.11, y: 0.72 }, shoulderR: { x: cx + 0.11, y: 0.72 }, confidence: 0.95 });
  const run = (c: CompanionController, ms: number, cx: (t: number) => number, t0 = 0) => {
    const out: SpatialPose[] = [];
    for (let t = t0; t < t0 + ms; t += 1000 / 60) out.push(c.update(1000 / 60, { t, person: person(cx(t)) }));
    return out;
  };

  it('a poke bumps it away, and it springs back; the bump is capped', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const rest = run(c, 3000, () => 0.4).at(-1)!;
    c.nudge(-50, 0); // absurdly hard: capped
    const after = run(c, 3000, () => 0.4, 3000);
    const furthest = Math.max(...after.map((p) => Math.abs(p.x - rest.x)));
    expect(furthest).toBeGreaterThan(0.02);
    expect(furthest).toBeLessThan(0.15);
    expect(Math.abs(after.at(-1)!.x - rest.x)).toBeLessThan(0.02);
  });

  it('while petted it stays under the hand, even if the person shifts; then it goes back to its spot', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    const rest = run(c, 3000, () => 0.4).at(-1)!;
    c.attending = true;
    const petted = run(c, 2000, (t) => 0.4 - 0.1 * Math.min(1, (t - 3000) / 500), 3000);
    for (const p of petted) expect(Math.abs(p.x - rest.x)).toBeLessThan(0.03);
    c.attending = false;
    const back = run(c, 3000, () => 0.3, 5000).at(-1)!;
    expect(Math.abs(back.x - (rest.x - 0.1))).toBeLessThan(0.03);
  });
});
