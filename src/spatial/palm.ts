import { createRng, type Rng } from '../core';
import { CARRY_LIFT, type SpatialPose } from './companion';
import { OneEuro } from './one-euro';
import type { HandPoint, PalmFacing, PersonPose, Pt } from './types';

/**
 * Landing on an open palm (docs/PRESENCE.md, B1 and A3): hold out a flat, still hand, palm up. The
 * character looks, then hops over and lands, rides along, and hops off when it has had enough. Tilt the
 * hand and it slides off. Now and then it would rather not, but never twice running.
 *
 * Deterministic and pure (seeded; no DOM, no camera). Which way a palm faces is a noisy guess from one
 * camera, so an offer needs several signs at once, for a while: it leans towards missing one.
 */
export const PALM = {
  /** Palm up at least this much (1 = straight up) to offer, and below this it can't stay on. */
  offerUp: 0.5,
  keepUp: 0.2,
  /** An open, flat hand (fingertip reach over palm size). */
  open: 1.45,
  /** Held like that, and this still (frame widths per second), for this long (ms). */
  stillSpeed: 0.2,
  offerMs: 500,
  /** A single bad reading doesn't undo an offer; this long without a good one does. */
  graceMs: 250,
  /** Offers count within this many character radii. */
  reach: 6,
  /** Looks at the hand first (ms), then hops (ms). */
  noticeMs: 700,
  hopMs: 650,
  /** Chance that it would rather not. */
  decline: 0.25,
  /** How long it stays, if you let it (ms): somewhere in here. */
  stay: [20_000, 50_000],
  /** After getting off, no new offer for this long (ms). */
  restMs: 4000,
  /** Tilted for this long: it slides (ms). */
  slipMs: 200,
  /** A hand pulled away faster than this (frame widths per second) leaves it in the air. */
  snatchSpeed: 1.3,
  /** Its centre sits this far above the palm, in its own heights, so its lowest dots rest on the hand. */
  seat: 0.6,
  /** Not seen for this long: gone (ms). */
  lostMs: 900,
} as const;

export type PalmEvent =
  | { kind: 'notice' }
  | { kind: 'decline' }
  | { kind: 'hop' }
  | { kind: 'land' }
  /** Off again. `landed`: it had been on the hand. `dir`: which way it slid (-1 left, 1 right). */
  | { kind: 'off'; why: 'slip' | 'bored' | 'gone'; landed: boolean; dir: -1 | 0 | 1 };

type V3 = { x: number; y: number; z: number };

/**
 * Which way a palm faces, from a hand model's points: `world` in 3D (y down, z away from the camera),
 * `image` as seen (not mirrored; x scaled so units are square). Null if the points make no hand.
 *
 * Across the wrist and the first and last knuckles, the palm of a right hand is on one side and of a left
 * hand on the other. The 3D guess is shaky, so it's overruled when the picture plainly shows the back.
 */
export function palmFacing(world: readonly V3[], image: readonly Pt[], rightHand: boolean): PalmFacing | null {
  if (world.length < 21 || image.length < 21) return null;
  const from = (i: number): V3 => ({ x: world[i]!.x - world[0]!.x, y: world[i]!.y - world[0]!.y, z: world[i]!.z - world[0]!.z });
  const a = from(5);
  const b = from(17);
  const side = rightHand ? 1 : -1;
  const n = { x: side * (a.y * b.z - a.z * b.y), y: side * (a.z * b.x - a.x * b.z), z: side * (a.x * b.y - a.y * b.x) };
  const size = Math.hypot(n.x, n.y, n.z);
  const palm = Math.hypot(...Object.values(from(9)));
  if (!(size > 1e-9) || !(palm > 1e-6)) return null;
  const flat = [8, 12, 16, 20].reduce((s, i) => s + Math.hypot(...Object.values(from(i))), 0) / 4 / palm;
  // In the picture: positive when the palm shows, negative when the back does, near 0 edge-on.
  const u = { x: image[5]!.x - image[0]!.x, y: image[5]!.y - image[0]!.y };
  const v = { x: image[17]!.x - image[0]!.x, y: image[17]!.y - image[0]!.y };
  const shows = (-side * (u.x * v.y - u.y * v.x)) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y) || 1);
  const up = -n.y / size;
  return { up: shows < -0.25 ? Math.min(up, 0) : up, lean: n.x / size, flat };
}

interface Seen {
  id: number;
  at: Pt;
  speed: number;
  /** The last reading of which way it faces, and when. */
  facing: PalmFacing | null;
  facingAt: number;
}

export class PalmPerch {
  private phase: 'away' | 'notice' | 'hop' | 'on' = 'away';
  private since = 0;
  private hand: number | null = null;
  private seenAt = -Infinity;
  private hopFrom: Pt = { x: 0, y: 0 };
  private stayMs = 0;
  private tiltedAt: number | null = null;
  private restUntil = -Infinity;
  private declinedLast = false;
  /** A declined hand isn't asked about again until it has been put away. */
  private refused: number | null = null;
  private readonly offers = new Map<number, { since: number; good: number }>();
  private readonly tracks = new Map<number, { x: OneEuro; y: OneEuro; trail: Array<Pt & { t: number }>; facing: PalmFacing | null; facingAt: number }>();
  private readonly rng: Rng;
  private lastT = 0;
  private palm: Pt = { x: 0, y: 0 };
  /** The character's height on screen, when last seen. */
  private height = 0;
  /** Reduced motion: it glides over instead of hopping in an arc. */
  calm = false;
  /** The best offer right now, for a readout. */
  readout: { up: number; flat: number; speed: number } | null = null;

  constructor(
    seed = 1,
    private readonly aspect = 16 / 9,
  ) {
    this.rng = createRng((seed >>> 0) ^ 0x50414c4d);
  }

  /** The hand it is on, or on its way to. */
  get handId(): number | null {
    return this.phase === 'hop' || this.phase === 'on' ? this.hand : null;
  }
  get state(): 'away' | 'notice' | 'hop' | 'on' {
    return this.phase;
  }
  /** The hand it is looking at before it decides. */
  get attention(): Pt | null {
    return this.phase === 'notice' ? { ...this.palm } : null;
  }

  /** Let go of everything without a word (a fist took over, touch was switched off, the camera stopped). */
  reset(): void {
    this.phase = 'away';
    this.hand = null;
    this.offers.clear();
    this.tracks.clear();
    this.readout = null;
  }

  /**
   * One vision frame. `open`: touch can happen at all (in front, tracked, switched on). `willing`: the
   * character is resting, so it may take up an offer.
   */
  update(t: number, char: SpatialPose, person: PersonPose | null, open: boolean, willing: boolean): PalmEvent[] {
    const dt = Math.max(1e-3, (t - this.lastT) / 1000);
    this.lastT = t;
    this.height = char.size * this.aspect;
    if (!open) {
      const off = this.phase === 'hop' || this.phase === 'on' ? [this.leave(t, 'gone')] : [];
      this.reset();
      return off;
    }
    const seen = (person?.hands ?? []).map((h) => this.track(t, dt, h));
    for (const [id, tr] of this.tracks) if (t - tr.trail.at(-1)!.t > PALM.lostMs) this.tracks.delete(id);
    const offered = this.offered(t, char, seen);
    const mine = seen.find((h) => h.id === this.hand) ?? null;
    if (mine) {
      this.palm = mine.at;
      this.seenAt = t;
    }

    switch (this.phase) {
      case 'away':
        if (!offered || !willing || t < this.restUntil) return [];
        this.hand = offered.id;
        this.palm = offered.at;
        this.seenAt = t;
        this.enter('notice', t);
        return [{ kind: 'notice' }];
      case 'notice':
        if (offered?.id !== this.hand || !willing) {
          this.enter('away', t);
          return [];
        }
        if (t - this.since < PALM.noticeMs) return [];
        if (!this.declinedLast && this.rng.next() < PALM.decline) {
          this.declinedLast = true;
          this.refused = this.hand;
          this.enter('away', t);
          return [{ kind: 'decline' }];
        }
        this.declinedLast = false;
        // The target sits below the character by its own height off a hand, so the hop starts where it is.
        this.hopFrom = { x: char.x, y: char.y + CARRY_LIFT * char.size * this.aspect };
        this.enter('hop', t);
        return [{ kind: 'hop' }];
      case 'hop':
      case 'on': {
        if (t - this.seenAt > PALM.lostMs || (mine && mine.speed > PALM.snatchSpeed)) return [this.leave(t, 'gone')];
        if (mine?.facing && mine.facingAt === t) {
          if (mine.facing.up >= PALM.keepUp) this.tiltedAt = null;
          else this.tiltedAt ??= t;
          if (this.tiltedAt !== null && t - this.tiltedAt >= PALM.slipMs) return [this.leave(t, 'slip', mine.facing.lean)];
        }
        if (this.phase === 'hop') {
          if (t - this.since < PALM.hopMs) return [];
          this.stayMs = this.rng.range(PALM.stay[0], PALM.stay[1]);
          this.enter('on', t);
          return [{ kind: 'land' }];
        }
        return t - this.since >= this.stayMs ? [this.leave(t, 'bored')] : [];
      }
    }
  }

  /** Where it should be carried now (what `CompanionController.carry` takes), every drawn frame. Null: nowhere. */
  target(t: number): Pt | null {
    // Being carried already lifts it above a hand; a seat is a little higher.
    const seat = { x: this.palm.x, y: this.palm.y - (PALM.seat - CARRY_LIFT) * this.height };
    if (this.phase === 'on') return seat;
    if (this.phase !== 'hop') return null;
    const p = Math.min(1, Math.max(0, (t - this.since) / PALM.hopMs));
    const e = p * p * (3 - 2 * p);
    const arc = this.calm ? 0 : 0.09 * Math.sin(Math.PI * p);
    return { x: this.hopFrom.x + (seat.x - this.hopFrom.x) * e, y: this.hopFrom.y + (seat.y - this.hopFrom.y) * e - arc };
  }

  /** The soft shadow on the hand: where, and how strong (1 touching, fading as it rises). Null: none. */
  shadow(char: SpatialPose): (Pt & { amount: number }) | null {
    if (this.phase !== 'hop' && this.phase !== 'on') return null;
    const height = char.size * this.aspect;
    const gap = this.palm.y - (char.y + PALM.seat * height);
    const side = Math.abs(this.palm.x - char.x) / char.size;
    const amount = Math.min(1, Math.max(0, 1 - Math.abs(gap) / height)) * Math.min(1, Math.max(0, 1.5 - 1.5 * side));
    return amount > 0.01 ? { ...this.palm, amount } : null;
  }

  private enter(phase: PalmPerch['phase'], t: number): void {
    this.phase = phase;
    this.since = t;
    this.tiltedAt = null;
    if (phase === 'away') this.hand = null;
  }

  private leave(t: number, why: 'slip' | 'bored' | 'gone', lean = 0): PalmEvent {
    const landed = this.phase === 'on';
    // Off a hand that is still held out: it would only be asked again at once.
    this.refused = this.hand;
    this.restUntil = t + PALM.restMs;
    this.enter('away', t);
    return { kind: 'off', why, landed, dir: why !== 'slip' ? 0 : lean < 0 ? -1 : 1 };
  }

  private track(t: number, dt: number, h: HandPoint): Seen {
    let tr = this.tracks.get(h.id);
    if (!tr) this.tracks.set(h.id, (tr = { x: new OneEuro(1.5, 0.5), y: new OneEuro(1.5, 0.5), trail: [], facing: null, facingAt: -Infinity }));
    const at = { x: tr.x.filter(h.palm.x, dt), y: tr.y.filter(h.palm.y, dt) };
    tr.trail.push({ t, ...at });
    while (t - tr.trail[0]!.t > 250) tr.trail.shift();
    if (h.facing) {
      tr.facing = h.facing;
      tr.facingAt = t;
    }
    const first = tr.trail[0]!;
    const secs = (t - first.t) / 1000;
    const speed = secs > 0 ? Math.hypot(at.x - first.x, (at.y - first.y) / this.aspect) / secs : 0;
    return { id: h.id, at, speed, facing: tr.facing, facingAt: tr.facingAt };
  }

  /** The hand being held out now, if any: flat, palm up, still and within reach for long enough. */
  private offered(t: number, char: SpatialPose, seen: readonly Seen[]): Seen | null {
    this.readout = null;
    let best: Seen | null = null;
    for (const id of [...this.offers.keys()]) if (!seen.some((h) => h.id === id)) this.drop(id, t);
    for (const h of seen) {
      if (h.facing && t - h.facingAt < PALM.lostMs && (!this.readout || h.facing.up > this.readout.up)) this.readout = { up: h.facing.up, flat: h.facing.flat, speed: h.speed };
      const reach = Math.hypot(h.at.x - char.x, (h.at.y - char.y) / this.aspect) / (char.size / 2);
      const good = h.facing !== null && t - h.facingAt < PALM.graceMs * 2 && h.facing.up >= PALM.offerUp && h.facing.flat >= PALM.open && h.speed <= PALM.stillSpeed && reach <= PALM.reach;
      const o = this.offers.get(h.id);
      if (!good) {
        this.drop(h.id, t);
        if (!this.offers.has(h.id)) continue;
      } else if (o) o.good = t;
      else this.offers.set(h.id, { since: t, good: t });
      if (h.id === this.refused) continue;
      if (t - this.offers.get(h.id)!.since >= PALM.offerMs && !best) best = h;
    }
    // Put away, a refused hand may ask again.
    if (this.refused !== null && !this.offers.has(this.refused)) this.refused = null;
    return best;
  }

  private drop(id: number, t: number): void {
    const o = this.offers.get(id);
    if (o && t - o.good > PALM.graceMs) this.offers.delete(id);
  }
}
