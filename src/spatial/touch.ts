import { GestureRecognizer, type GestureConfig } from '../play/gestures';
import { OneEuro } from './one-euro';
import type { SpatialPose } from './companion';
import type { HandPoint, HandShape, PersonPose, Pt } from './types';

/**
 * Touch with tracked hands (docs/SPATIAL.md, Touch): turns hand movement near the character
 * into the same semantic touches a pointer makes, so the character reacts with its existing,
 * approved performances.
 *
 * - poke: a fingertip jabbing quickly into the character → `poke` (with the jab's direction)
 * - pet: the flat of a hand stroking slowly back and forth over it → `start`/`end` pet,
 *   recognized by the Habitat's pointer recognizer with settings for hands
 * - hold: an open hand on it closing into a fist picks it up (`start` hold), it rides along
 *   (`carry`), and opening the hand lets go (`end` hold), thrown if the hand was moving fast.
 *   Needs the hand model's openness on the hand; a fist that arrives already closed doesn't grab.
 * - attention: the nearest hand close by, for the character to watch (like a mouse pointer)
 *
 * Deterministic and pure (no DOM, no camera). Touch only counts while the character is in
 * front of the person and tracking is good; hand tracking from body pose is coarse and noisy,
 * so the thresholds lean towards missing a touch rather than inventing one.
 */
export type HandTouchEvent =
  | { kind: 'poke'; at: Pt; dir: Pt }
  | { kind: 'start'; touch: 'pet' | 'hold' }
  | { kind: 'end'; touch: 'pet' }
  /** While held: where the hand is now (display coordinates). */
  | { kind: 'carry'; at: Pt }
  /** Let go: `fling` is the hand's velocity (normalized display units per second) if it was thrown. */
  | { kind: 'end'; touch: 'hold'; fling?: Pt };

/** Distances are in character radii (body units); speeds in radii per second. */
export const HAND_TOUCH = {
  /** A poke: the fingertip goes from outside `pokeFrom` to inside `pokeInto` within `pokeWindowMs`… */
  pokeFrom: 1.5,
  pokeInto: 0.85,
  pokeWindowMs: 350,
  /** …moving at least this fast towards the centre. */
  pokeSpeed: 4,
  /** No second poke this soon after one (ms). */
  pokeRefractoryMs: 900,
  /** Grip, from openness (with hysteresis): a fist below `fistBelow`, open above `openAbove`. */
  fistBelow: 1.35,
  openAbove: 1.6,
  /** A hand on the character that was open closes around it from this openness down to `fistBelow` (`cupping` 0 → 1). */
  cupFrom: 1.9,
  /** Openness older than this is forgotten (ms). */
  gripStaleMs: 500,
  /** A grab needs the hand to have been seen open on or near the character this recently (ms). */
  grabOpenWithinMs: 900,
  /** A hand moving faster than this when it opens throws (normalized display units/s). */
  throwSpeed: 0.6,
  /** Hands within this many radii get the character's attention. */
  attention: 4,
  /** A hand unseen this long is gone: its touch ends (ms). */
  lostMs: 300,
  /** The flat of the hand counts as on the body within this radius… */
  onBody: 1.25,
  /** …and only counts as stroking if it has travelled this far (any direction) in the last strokeWindowMs: tracking jitter doesn't. */
  strokeSpan: 0.6,
  strokeWindowMs: 600,
} as const;

/**
 * Pointer gesture settings adjusted for hands seen through a camera: strokes are larger and
 * faster than a mouse, and tracking jitter must not read as tickling (tickle is off for now).
 */
export const HAND_GESTURES: Partial<GestureConfig> = {
  petMin: 0.5,
  petMax: 10,
  petAfter: 600,
  petGrace: 500,
  tickleReversals: Number.POSITIVE_INFINITY,
};

/** A palm facing up at least this much is seen nearly edge-on. */
const PALM_UP = 0.4;

/**
 * Give each pose hand the openness of the hand-model hand nearest its wrist (each used once),
 * within `maxDist` (normalized display units). Pure: returns a new pose.
 */
export function attachOpenness(person: PersonPose, shapes: readonly HandShape[], maxDist = 0.08): PersonPose {
  if (!person.hands?.length || !shapes.length) return person;
  const free = [...shapes];
  const hands = person.hands.map((h) => {
    let best = -1;
    let bestD = maxDist;
    free.forEach((s, i) => {
      const d = Math.min(Math.hypot(s.wrist.x - h.wrist.x, s.wrist.y - h.wrist.y), Math.hypot(s.palm.x - h.palm.x, s.palm.y - h.palm.y));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return h;
    const [s] = free.splice(best, 1);
    const f = s!.facing;
    // Palm up, the camera sees the hand edge-on and it looks half closed: go by its 3D shape.
    return { ...h, openness: f && f.up > PALM_UP ? Math.max(s!.openness, f.flat) : s!.openness, ...(f ? { facing: f } : {}) };
  });
  return { ...person, hands };
}

/**
 * Why touch is (or isn't) happening, for a readout on the Stage (J). Read-only: it reports
 * the same numbers the detector decides with and never changes a decision.
 */
export interface TouchReadout {
  t: number;
  /** Why touch is closed right now, or null when it's open. */
  blocked: 'off' | 'tracking' | 'crossing' | 'behind' | null;
  state: 'pet' | 'hold' | null;
  /** The hand nearest the character (the one that would pet), or null. */
  hand: {
    id: number;
    /** Palm distance from the character's centre, in character radii (on the body within `HAND_TOUCH.onBody`). */
    distance: number;
    /** How far the palm moved in the last `HAND_TOUCH.strokeWindowMs`, in radii (needs `HAND_TOUCH.strokeSpan`). */
    span: number;
    /** Palm speed, in radii per second (petting band: `HAND_GESTURES.petMin`–`petMax`). */
    speed: number;
    /** How long the current stroke has lasted, ms (pet starts at `HAND_GESTURES.petAfter`). */
    strokingMs: number;
    grip: 'open' | 'fist' | null;
    confidence: number;
    /** The palm in display coordinates (filtered), for drawing. */
    palm: Pt;
  } | null;
  /** When the last poke was (ms), or null. */
  lastPoke: number | null;
}

interface HandTrack {
  tip: { x: OneEuro; y: OneEuro };
  palm: { x: OneEuro; y: OneEuro };
  /** Filtered palm position, body units. */
  palmAt: Pt;
  /** Palm in display coordinates, filtered there (stable while the character itself moves). */
  disp: { x: OneEuro; y: OneEuro };
  dispTrail: Array<{ t: number; x: number; y: number }>;
  grip: 'open' | 'fist' | null;
  gripAt: number;
  /** When this hand was last seen open within reach of the character. */
  openNearAt: number;
  lastGrip: number;
  /** The hand model's latest openness for this hand. */
  openness: number | null;
  /** Recent fingertip samples (body units, ms). */
  tips: Array<{ t: number; x: number; y: number; dx: number; dy: number }>;
  seen: number;
}

export class HandTouch {
  /** Off: no touches are recognized (a director toggle on the Stage). */
  enabled = true;
  private readonly hands = new Map<number, HandTrack>();
  private gestures = new GestureRecognizer(HAND_GESTURES);
  private petHand: number | null = null;
  private petting = false;
  private palmTrail: Array<{ t: number; x: number; y: number }> = [];
  private lastPoke = Number.NEGATIVE_INFINITY;
  private lastT = 0;
  private holdHand: number | null = null;
  /** The nearest hand close to the character (display coordinates), or null. */
  attention: Pt | null = null;
  /** The latest readout (see TouchReadout). */
  readout: TouchReadout = { t: 0, blocked: null, state: null, hand: null, lastPoke: null };
  /**
   * How far a hand that was open on the character has closed around it (0..1), for the body to
   * huddle and start swirling before the grab. 0 while held (the grasp takes over) or with no hand.
   */
  cupping = 0;
  /** The hand the character sits on (or is hopping to): it can close around it, but doesn't poke or pet it. */
  perchedOn: number | null = null;
  private prevNear: { t: number; id: number; x: number; y: number } | null = null;

  constructor(private readonly aspect = 16 / 9) {}

  /** Forget every hand and any touch in progress (the caller ends the touch it reported). */
  reset(): void {
    this.hands.clear();
    this.petting = false;
    this.petHand = null;
    this.holdHand = null;
    this.attention = null;
    this.palmTrail = [];
    this.cupping = 0;
    this.gestures = new GestureRecognizer(HAND_GESTURES);
  }

  get touching(): 'pet' | 'hold' | null {
    return this.holdHand !== null ? 'hold' : this.petting ? 'pet' : null;
  }

  /**
   * Feed one vision frame: t in ms, where the character is drawn, and the person seen (or null).
   * Returns the touches this frame starts or ends.
   */
  update(t: number, char: SpatialPose, person: PersonPose | null): HandTouchEvent[] {
    const dt = Math.max(1e-3, (t - this.lastT) / 1000);
    this.lastT = t;
    const out: HandTouchEvent[] = [];
    this.cupping = 0;
    const open = this.enabled && char.tracking === 'ok' && !char.crossing && char.behind === 0;
    const lastPoke = Number.isFinite(this.lastPoke) ? this.lastPoke : null;
    if (!open) {
      this.endHold(out, null);
      this.endPet(t, out);
      this.hands.clear();
      this.attention = null;
      this.prevNear = null;
      const blocked = !this.enabled ? 'off' : char.tracking !== 'ok' ? 'tracking' : char.crossing ? 'crossing' : 'behind';
      this.readout = { t, blocked, state: null, hand: null, lastPoke };
      return out;
    }
    this.readout = { t, blocked: null, state: this.touching, hand: null, lastPoke };
    const radius = Math.max(1e-3, char.size / 2);
    const toUnits = (p: Pt) => ({ x: (p.x - char.x) / radius, y: (p.y - char.y) / this.aspect / radius });

    for (const hand of person?.hands ?? []) this.observe(t, dt, hand, toUnits, char, out);
    for (const [id, h] of this.hands) {
      if (t - h.seen > HAND_TOUCH.lostMs) {
        this.hands.delete(id);
        if (id === this.petHand) this.endPet(t, out);
        if (id === this.holdHand) this.endHold(out, null); // lost the hand: dropped, not thrown
      }
    }

    // Holding: ride along with the hand; let go when it opens (thrown if it was moving fast).
    if (this.holdHand !== null) {
      const h = this.hands.get(this.holdHand)!;
      const last = h.dispTrail.at(-1)!;
      if (h.grip === 'open') {
        const first = h.dispTrail.find((p) => last.t - p.t <= 150) ?? last;
        const secs = (last.t - first.t) / 1000;
        const v = secs > 0 ? { x: (last.x - first.x) / secs, y: (last.y - first.y) / secs } : { x: 0, y: 0 };
        this.endHold(out, Math.hypot(v.x, v.y) >= HAND_TOUCH.throwSpeed ? v : null);
      } else {
        out.push({ kind: 'carry', at: { x: last.x, y: last.y } });
      }
      this.attention = null;
      return out;
    }

    // Grabbing: an open hand on the character closes into a fist.
    for (const hand of person?.hands ?? []) {
      const h = this.hands.get(hand.id);
      if (!h || h.seen !== t) continue;
      const near = Math.hypot(h.palmAt.x, h.palmAt.y) < HAND_TOUCH.onBody;
      if (!near) continue;
      if (h.grip === 'open') h.openNearAt = t;
      if (h.openness !== null && t - h.openNearAt <= HAND_TOUCH.grabOpenWithinMs) {
        const c = Math.min(1, Math.max(0, (HAND_TOUCH.cupFrom - h.openness) / (HAND_TOUCH.cupFrom - HAND_TOUCH.fistBelow)));
        this.cupping = Math.max(this.cupping, c);
      }
      if (h.grip === 'fist' && h.gripAt === t && t - h.openNearAt <= HAND_TOUCH.grabOpenWithinMs) {
        this.endPet(t, out);
        this.holdHand = hand.id;
        h.tips = [];
        out.push({ kind: 'start', touch: 'hold' });
        const last = h.dispTrail.at(-1)!;
        out.push({ kind: 'carry', at: { x: last.x, y: last.y } });
        this.attention = null;
        return out;
      }
    }

    // Petting: the hand whose palm is nearest the character drives the stroke recognizer.
    let near: { id: number; x: number; y: number; d: number } | null = null;
    for (const hand of person?.hands ?? []) {
      const h = this.hands.get(hand.id);
      if (!h || hand.id === this.perchedOn) continue;
      const p = h.palmAt;
      const d = Math.hypot(p.x, p.y);
      if (!near || d < near.d) near = { id: hand.id, ...p, d };
    }
    this.attention = null;
    if (near && near.d < HAND_TOUCH.attention) {
      const h = this.hands.get(near.id)!;
      const last = h.dispTrail.at(-1)!;
      this.attention = { x: last.x, y: last.y };
    }
    if (!near) {
      this.endPet(t, out);
      this.prevNear = null;
      this.readout = { ...this.readout, state: this.touching, lastPoke: Number.isFinite(this.lastPoke) ? this.lastPoke : null };
      return out;
    }
    if (this.petHand !== null && near.id !== this.petHand) this.endPet(t, out);
    this.petHand = near.id;
    this.palmTrail.push({ t, x: near.x, y: near.y });
    while (t - this.palmTrail[0]!.t > HAND_TOUCH.strokeWindowMs) this.palmTrail.shift();
    const xs = this.palmTrail.map((p) => p.x);
    const ys = this.palmTrail.map((p) => p.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const onBody = near.d < HAND_TOUCH.onBody && span >= HAND_TOUCH.strokeSpan;
    for (const g of this.gestures.push({ t, x: near.x, y: near.y, down: false, onBody })) {
      if (g.type === 'start' && g.touch === 'pet') {
        this.petting = true;
        out.push({ kind: 'start', touch: 'pet' });
      } else if (g.type === 'end' && g.touch === 'pet') {
        this.petting = false;
        out.push({ kind: 'end', touch: 'pet' });
      }
    }
    // Readout: the same numbers the recognizer just used (speed between this sample and the last).
    const prev = this.prevNear;
    const speed = prev && prev.id === near.id && t > prev.t ? Math.hypot(near.x - prev.x, near.y - prev.y) / ((t - prev.t) / 1000) : 0;
    this.prevNear = { t, id: near.id, x: near.x, y: near.y };
    const since = this.gestures.strokingSince;
    const nh = this.hands.get(near.id)!;
    const disp = nh.dispTrail.at(-1)!;
    const seen = person?.hands?.find((x) => x.id === near.id);
    this.readout = {
      t,
      blocked: null,
      state: this.touching,
      lastPoke: Number.isFinite(this.lastPoke) ? this.lastPoke : null,
      hand: { id: near.id, distance: near.d, span, speed, strokingMs: since === null ? 0 : t - since, grip: nh.grip, confidence: seen?.confidence ?? 0, palm: { x: disp.x, y: disp.y } },
    };
    return out;
  }

  private observe(t: number, dt: number, hand: HandPoint, toUnits: (p: Pt) => Pt, char: SpatialPose, out: HandTouchEvent[]): void {
    let h = this.hands.get(hand.id);
    if (!h) {
      h = { tip: { x: new OneEuro(1.5, 0.3), y: new OneEuro(1.5, 0.3) }, palm: { x: new OneEuro(1, 0.2), y: new OneEuro(1, 0.2) }, palmAt: { x: 0, y: 0 }, tips: [], seen: t,
        disp: { x: new OneEuro(1.2, 0.4), y: new OneEuro(1.2, 0.4) }, dispTrail: [], grip: null, gripAt: -Infinity, openNearAt: -Infinity, lastGrip: -Infinity, openness: null };
      this.hands.set(hand.id, h);
    }
    h.seen = t;
    const tip = toUnits(hand.tip);
    const palm = toUnits(hand.palm);
    const tx = h.tip.x.filter(tip.x, dt);
    const ty = h.tip.y.filter(tip.y, dt);
    h.palmAt = { x: h.palm.x.filter(palm.x, dt), y: h.palm.y.filter(palm.y, dt) };
    h.dispTrail.push({ t, x: h.disp.x.filter(hand.palm.x, dt), y: h.disp.y.filter(hand.palm.y, dt) });
    while (t - h.dispTrail[0]!.t > 300) h.dispTrail.shift();
    // Grip, with hysteresis; forgotten when the hand model hasn't spoken for a while.
    if (hand.openness !== undefined) {
      const was = h.grip;
      const g = hand.openness < HAND_TOUCH.fistBelow ? 'fist' : hand.openness > HAND_TOUCH.openAbove ? 'open' : h.grip;
      h.grip = g;
      h.lastGrip = t;
      h.openness = hand.openness;
      if (g !== was) h.gripAt = t;
    } else if (t - h.lastGrip > HAND_TOUCH.gripStaleMs) {
      h.grip = null;
      h.openness = null;
    }
    h.tips.push({ t, x: tx, y: ty, dx: hand.tip.x, dy: hand.tip.y });
    while (h.tips.length && t - h.tips[0]!.t > HAND_TOUCH.pokeWindowMs) h.tips.shift();

    // Poke: in from outside, quickly, heading for the centre. Not while being petted or held.
    if (hand.id === this.perchedOn || this.petting || this.holdHand !== null || t - this.lastPoke < HAND_TOUCH.pokeRefractoryMs) return;
    const now = h.tips.at(-1)!;
    if (Math.hypot(now.x, now.y) > HAND_TOUCH.pokeInto) return;
    const from = h.tips.find((s) => Math.hypot(s.x, s.y) > HAND_TOUCH.pokeFrom);
    if (!from) return;
    const secs = (now.t - from.t) / 1000;
    if (secs <= 0) return;
    const inward = (Math.hypot(from.x, from.y) - Math.hypot(now.x, now.y)) / secs;
    if (inward < HAND_TOUCH.pokeSpeed) return;
    this.lastPoke = t;
    const ddx = now.dx - from.dx;
    const ddy = now.dy - from.dy;
    const n = Math.hypot(ddx, ddy) || 1;
    out.push({ kind: 'poke', at: { x: char.x, y: char.y }, dir: { x: ddx / n, y: ddy / n } });
    h.tips = [];
  }

  private endHold(out: HandTouchEvent[], fling: Pt | null): void {
    if (this.holdHand === null) return;
    this.holdHand = null;
    out.push(fling ? { kind: 'end', touch: 'hold', fling } : { kind: 'end', touch: 'hold' });
  }

  private endPet(t: number, out: HandTouchEvent[]): void {
    if (!this.petting && this.petHand === null) return;
    if (this.petting) out.push({ kind: 'end', touch: 'pet' });
    this.petting = false;
    this.petHand = null;
    this.palmTrail = [];
    this.gestures.leave(t);
    this.gestures = new GestureRecognizer(HAND_GESTURES);
  }
}
