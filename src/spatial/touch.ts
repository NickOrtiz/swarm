import { GestureRecognizer, type GestureConfig } from '../play/gestures';
import { OneEuro } from './one-euro';
import type { SpatialPose } from './companion';
import type { HandPoint, PersonPose, Pt } from './types';

/**
 * Touch with tracked hands (docs/SPATIAL.md, Touch): turns hand movement near the character
 * into the same semantic touches a pointer makes, so the character reacts with its existing,
 * approved performances.
 *
 * - poke: a fingertip jabbing quickly into the character → `poke` (with the jab's direction)
 * - pet: the flat of a hand stroking slowly back and forth over it → `start`/`end` pet,
 *   recognized by the Habitat's pointer recognizer with settings for hands
 *
 * Deterministic and pure (no DOM, no camera). Touch only counts while the character is in
 * front of the person and tracking is good; hand tracking from body pose is coarse and noisy,
 * so the thresholds lean towards missing a touch rather than inventing one.
 */
export type HandTouchEvent = { kind: 'poke'; at: Pt; dir: Pt } | { kind: 'start'; touch: 'pet' } | { kind: 'end'; touch: 'pet' };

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

interface HandTrack {
  tip: { x: OneEuro; y: OneEuro };
  palm: { x: OneEuro; y: OneEuro };
  /** Filtered palm position, body units. */
  palmAt: Pt;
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

  constructor(private readonly aspect = 16 / 9) {}

  /** Forget every hand and any touch in progress (the caller ends the touch it reported). */
  reset(): void {
    this.hands.clear();
    this.petting = false;
    this.petHand = null;
    this.palmTrail = [];
    this.gestures = new GestureRecognizer(HAND_GESTURES);
  }

  get touching(): 'pet' | null {
    return this.petting ? 'pet' : null;
  }

  /**
   * Feed one vision frame: t in ms, where the character is drawn, and the person seen (or null).
   * Returns the touches this frame starts or ends.
   */
  update(t: number, char: SpatialPose, person: PersonPose | null): HandTouchEvent[] {
    const dt = Math.max(1e-3, (t - this.lastT) / 1000);
    this.lastT = t;
    const out: HandTouchEvent[] = [];
    const open = this.enabled && char.tracking === 'ok' && !char.crossing && char.behind === 0;
    if (!open) {
      this.endPet(t, out);
      this.hands.clear();
      return out;
    }
    const radius = Math.max(1e-3, char.size / 2);
    const toUnits = (p: Pt) => ({ x: (p.x - char.x) / radius, y: (p.y - char.y) / this.aspect / radius });

    for (const hand of person?.hands ?? []) this.observe(t, dt, hand, toUnits, char, out);
    for (const [id, h] of this.hands) {
      if (t - h.seen > HAND_TOUCH.lostMs) {
        this.hands.delete(id);
        if (id === this.petHand) this.endPet(t, out);
      }
    }

    // Petting: the hand whose palm is nearest the character drives the stroke recognizer.
    let near: { id: number; x: number; y: number; d: number } | null = null;
    for (const hand of person?.hands ?? []) {
      const h = this.hands.get(hand.id);
      if (!h) continue;
      const p = h.palmAt;
      const d = Math.hypot(p.x, p.y);
      if (!near || d < near.d) near = { id: hand.id, ...p, d };
    }
    if (!near) {
      this.endPet(t, out);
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
    return out;
  }

  private observe(t: number, dt: number, hand: HandPoint, toUnits: (p: Pt) => Pt, char: SpatialPose, out: HandTouchEvent[]): void {
    let h = this.hands.get(hand.id);
    if (!h) {
      h = { tip: { x: new OneEuro(1.5, 0.3), y: new OneEuro(1.5, 0.3) }, palm: { x: new OneEuro(1, 0.2), y: new OneEuro(1, 0.2) }, palmAt: { x: 0, y: 0 }, tips: [], seen: t };
      this.hands.set(hand.id, h);
    }
    h.seen = t;
    const tip = toUnits(hand.tip);
    const palm = toUnits(hand.palm);
    const tx = h.tip.x.filter(tip.x, dt);
    const ty = h.tip.y.filter(tip.y, dt);
    h.palmAt = { x: h.palm.x.filter(palm.x, dt), y: h.palm.y.filter(palm.y, dt) };
    h.tips.push({ t, x: tx, y: ty, dx: hand.tip.x, dy: hand.tip.y });
    while (h.tips.length && t - h.tips[0]!.t > HAND_TOUCH.pokeWindowMs) h.tips.shift();

    // Poke: in from outside, quickly, heading for the centre. Not while being petted.
    if (this.petting || t - this.lastPoke < HAND_TOUCH.pokeRefractoryMs) return;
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
