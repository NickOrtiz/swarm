import { describe, expect, it } from 'vitest';
import { attachOpenness, CompanionController, HandTouch, type HandTouchEvent, type PersonPose, type SpatialPose } from '../src/spatial';
import { MOTE_SPATIAL } from '../src/characters/mote';

const ASPECT = 16 / 9;
/** The character, drawn in front of the person, by their shoulder. Radius 0.07 frame widths. */
const CHAR: SpatialPose = { x: 0.62, y: 0.45, size: 0.14, behind: 0, side: 'right', tracking: 'ok', crossing: false, intent: 'hover_near_user', userDepth: 1, depth: 1 };
const R = CHAR.size / 2;

/** A person with one hand, its fingertip and palm at (u, v) character radii from the character's centre. */
function withHand(u: number, v: number, pu = u, pv = v, id = 0, openness?: number): PersonPose {
  const at = (a: number, b: number) => ({ x: CHAR.x + a * R, y: CHAR.y + b * R * ASPECT });
  return {
    nose: { x: 0.4, y: 0.4 },
    shoulderL: { x: 0.3, y: 0.6 },
    shoulderR: { x: 0.5, y: 0.6 },
    confidence: 0.9,
    hands: [{ id, tip: at(u, v), palm: at(pu, pv), wrist: at(pu + 0.5, pv + 1), confidence: 0.9, ...(openness === undefined ? {} : { openness }) }],
  };
}
const OPEN = 2;
const FIST = 1;
/** A hand with its palm at (u, v) radii, open or closed. */
const handAt = (u: number, v: number, openness: number) => withHand(u, v, u, v, 0, openness);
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
    expect(furthest).toBeLessThan(0.35);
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

describe('Touch with hands: pick up, carry, throw (fist)', () => {
  const kinds = (ev: Array<HandTouchEvent & { t: number }>) => ev.map((e) => (e.kind === 'carry' ? 'carry' : e.kind === 'poke' ? 'poke' : `${e.kind} ${e.touch}`));

  it('an open hand on it closing into a fist picks it up; it rides along; opening lets go', () => {
    const d = new HandTouch();
    feed(d, 600, () => handAt(0.3, 0.2, OPEN));
    const grab = feed(d, 300, () => handAt(0.3, 0.2, FIST), 600);
    expect(kinds(grab)[0]).toBe('start hold');
    expect(d.touching).toBe('hold');
    // Carry it 3 radii to the left, slowly.
    const carry = feed(d, 1500, (t) => handAt(0.3 - (3 * (t - 900)) / 1500, 0.2, FIST), 900);
    const at = carry.filter((e) => e.kind === 'carry').at(-1)! as Extract<HandTouchEvent, { kind: 'carry' }>;
    expect(at.at.x).toBeLessThan(CHAR.x - 2 * R);
    expect(carry.some((e) => e.kind === 'poke' || e.kind === 'start')).toBe(false);
    // Open the hand, still: let go, not thrown.
    const drop = feed(d, 300, () => handAt(-2.7, 0.2, OPEN), 2400);
    const end = drop.find((e) => e.kind === 'end')!;
    expect(end).toMatchObject({ kind: 'end', touch: 'hold' });
    expect('fling' in end && end.fling).toBeFalsy();
    expect(d.touching).toBeNull();
  });

  it('opening the hand while swinging it throws, in the direction of the swing', () => {
    const d = new HandTouch();
    feed(d, 600, () => handAt(0, 0, OPEN));
    feed(d, 300, () => handAt(0, 0, FIST), 600);
    // Swing right fast (6 radii in 200 ms ≈ 2 frame widths/s), opening at the end.
    const ev = feed(d, 400, (t) => handAt(Math.min(6, (6 * (t - 900)) / 200), 0, t < 1080 ? FIST : OPEN), 900);
    const end = ev.find((e) => e.kind === 'end') as Extract<HandTouchEvent, { kind: 'end'; touch: 'hold' }>;
    expect(end?.fling).toBeDefined();
    expect(end.fling!.x).toBeGreaterThan(0.6);
  });

  it('a fist that arrives already closed, or closes away from it, does not pick it up', () => {
    const d = new HandTouch();
    const ev = feed(d, 2000, (t) => handAt(Math.max(0.2, 3 - (3 * t) / 1500), 0.2, FIST)); // slow, so no poke either
    expect(kinds(ev)).not.toContain('start hold');
    const far = new HandTouch();
    feed(far, 600, () => handAt(3, 0, OPEN));
    expect(kinds(feed(far, 600, () => handAt(3, 0, FIST), 600))).not.toContain('start hold');
  });

  it('cupping: an open hand on it closing around it reads 0 → 1; a fist that arrived closed, a far hand or being held read 0', () => {
    const d = new HandTouch();
    feed(d, 500, () => handAt(0, 0, OPEN));
    expect(d.cupping).toBe(0);
    feed(d, 100, () => handAt(0, 0, 1.62), 500);
    expect(d.cupping).toBeGreaterThan(0.4);
    expect(d.cupping).toBeLessThan(0.8);
    feed(d, 100, () => handAt(0, 0, FIST), 600);
    expect(d.touching).toBe('hold');
    expect(d.cupping).toBe(0); // the grasp takes over
    const closed = new HandTouch();
    feed(closed, 1500, () => handAt(0.2, 0.2, FIST));
    expect(closed.cupping).toBe(0);
    const far = new HandTouch();
    feed(far, 500, () => handAt(3, 0, OPEN));
    feed(far, 100, () => handAt(3, 0, 1.5), 500);
    expect(far.cupping).toBe(0);
  });

  it('without the hand model (no openness) nothing is picked up', () => {
    const d = new HandTouch();
    expect(kinds(feed(d, 2000, () => withHand(0.3, 0.2)))).not.toContain('start hold');
  });

  it('losing the hand while holding drops it (not thrown); being switched off lets go too', () => {
    const d = new HandTouch();
    feed(d, 600, () => handAt(0, 0, OPEN));
    feed(d, 300, () => handAt(0, 0, FIST), 600);
    const lost = feed(d, 600, () => noHands(), 900);
    expect(lost.find((e) => e.kind === 'end')).toEqual({ kind: 'end', touch: 'hold', t: expect.any(Number) });
    const e = new HandTouch();
    feed(e, 600, () => handAt(0, 0, OPEN));
    feed(e, 300, () => handAt(0, 0, FIST), 600);
    e.enabled = false;
    expect(kinds(feed(e, 100, () => handAt(0, 0, FIST), 900))).toEqual(['end hold']);
  });

  it('a hand close by gets its attention (like a mouse pointer); far away, none', () => {
    const d = new HandTouch();
    feed(d, 300, () => handAt(2.5, 0, OPEN));
    expect(d.attention).not.toBeNull();
    expect(d.attention!.x).toBeGreaterThan(CHAR.x);
    feed(d, 600, () => handAt(8, 0, OPEN), 300);
    expect(d.attention).toBeNull();
  });

  it('the hand model’s shapes are matched to the pose’s hands by position', () => {
    const p = withHand(0, 0);
    const wrist = p.hands![0]!.wrist;
    const matched = attachOpenness(p, [
      { wrist: { x: wrist.x + 0.5, y: wrist.y }, palm: { x: 0.9, y: 0.9 }, openness: 1, confidence: 1 },
      { wrist: { x: wrist.x + 0.01, y: wrist.y }, palm: { x: 0, y: 0 }, openness: 2, confidence: 1 },
    ]);
    expect(matched.hands![0]!.openness).toBe(2);
    expect(attachOpenness(p, [{ wrist: { x: 0.99, y: 0.01 }, palm: { x: 0.99, y: 0.01 }, openness: 1, confidence: 1 }]).hands![0]!.openness).toBeUndefined();
  });
});

describe('the character’s body when carried', () => {
  const person = (cx: number): PersonPose => ({ nose: { x: cx, y: 0.56 }, shoulderL: { x: cx - 0.11, y: 0.72 }, shoulderR: { x: cx + 0.11, y: 0.72 }, confidence: 0.95 });
  it('rides just above the hand, in front, without bobbing; let go, it springs back to its spot', () => {
    const c = new CompanionController(MOTE_SPATIAL);
    let rest!: SpatialPose;
    for (let t = 0; t < 3000; t += 1000 / 60) rest = c.update(1000 / 60, { t, person: person(0.4) });
    const hand = { x: 0.2, y: 0.5 };
    let held!: SpatialPose;
    for (let t = 3000; t < 4500; t += 1000 / 60) {
      c.carry(hand);
      held = c.update(1000 / 60, { t, person: person(0.4) });
    }
    expect(Math.abs(held.x - hand.x)).toBeLessThan(0.01);
    expect(held.y).toBeLessThan(hand.y);
    expect(held.y).toBeGreaterThan(hand.y - 0.15);
    expect(held.behind).toBe(0);
    c.carry(null);
    let back!: SpatialPose;
    for (let t = 4500; t < 7500; t += 1000 / 60) back = c.update(1000 / 60, { t, person: person(0.4) });
    expect(Math.hypot(back.x - rest.x, back.y - rest.y)).toBeLessThan(0.03);
  });
});
