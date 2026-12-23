/**
 * Recognizes intentional touch gestures on a character's body from raw pointer
 * samples. Pure and deterministic: the host feeds samples (time in ms,
 * position in body units, button state, and whether the point is on the body).
 *
 * - tap: a quick press and release without moving → an ordinary poke
 * - hold: press on the body and move → picked up and dragged; release fast → thrown
 * - squish: press on the body and keep still → squeezed until release
 * - pet: hover over the body with slow, sustained strokes
 * - tickle: quick back-and-forth wiggles over the body
 *
 * Hover gestures (pet, tickle) need a mouse or pen; touch screens only press.
 */
export interface PointerSample {
  t: number;
  /** Body units (character radius ≈ 1), y down. */
  x: number;
  y: number;
  down: boolean;
  onBody: boolean;
}

export type Gesture =
  | { type: 'tap'; onBody: boolean }
  | { type: 'start'; touch: 'pet' | 'tickle' | 'hold' | 'squish' }
  /** velocity: body units per second at release (only for a hold that was thrown). */
  | { type: 'end'; touch: 'pet' | 'tickle' | 'hold' | 'squish'; velocity?: { x: number; y: number } };

export const GESTURE = {
  /** Movement that turns a press into a pick-up (units). */
  dragStart: 0.25,
  /** Holding still this long on the body squeezes it (ms). */
  squishAfter: 350,
  /** A press shorter than this without moving is a tap (ms). */
  tapMax: 300,
  /** Release faster than this throws (units/s). */
  flingSpeed: 4,
  /** Stroking speed band for petting (units/s), sustained for petAfter ms. */
  petMin: 0.3,
  petMax: 4.5,
  petAfter: 500,
  /** Petting ends after this long off the body or still (ms). */
  petGrace: 600,
  /** Tickle: this many direction reversals at speed within the window. */
  tickleReversals: 4,
  tickleWindow: 700,
  tickleSpeed: 2.5,
};

/** Recognizer settings: the pointer defaults, or another input's (e.g. tracked hands). */
export type GestureConfig = { -readonly [K in keyof typeof GESTURE]: number };

type Touch = 'pet' | 'tickle' | 'hold' | 'squish';

export class GestureRecognizer {
  private readonly g: GestureConfig;
  constructor(config: Partial<GestureConfig> = {}) {
    this.g = { ...GESTURE, ...config };
  }
  private samples: PointerSample[] = [];
  private press: { t: number; x: number; y: number; onBody: boolean } | null = null;
  private active: Touch | null = null;
  private strokeSince: number | null = null;
  private lastStroke = -Infinity;
  private reversals: number[] = [];
  private lastDir: { x: number; y: number } | null = null;

  /** When the current run of stroking began (ms), or null: for readouts, not for decisions. */
  get strokingSince(): number | null {
    return this.strokeSince;
  }

  /** Feed one sample; returns the gestures it completes or starts (in order). */
  push(s: PointerSample): Gesture[] {
    const out: Gesture[] = [];
    const prev = this.samples.at(-1);
    this.samples.push(s);
    while (this.samples.length && s.t - this.samples[0]!.t > 1000) this.samples.shift();

    // ── presses ──
    if (s.down && !prev?.down) {
      if (this.active === 'pet' || this.active === 'tickle') out.push(this.finish());
      this.press = { t: s.t, x: s.x, y: s.y, onBody: s.onBody };
      return out;
    }
    if (this.press) {
      const moved = Math.hypot(s.x - this.press.x, s.y - this.press.y);
      if (s.down) {
        if (this.press.onBody && !this.active && moved > this.g.dragStart) out.push(this.begin('hold'));
        else if (this.press.onBody && !this.active && s.t - this.press.t >= this.g.squishAfter) out.push(this.begin('squish'));
        else if (this.active === 'squish' && moved > this.g.dragStart * 2) out.push(this.finish(), this.begin('hold'));
        return out;
      }
      // released
      const press = this.press;
      this.press = null;
      if (this.active === 'hold') {
        const v = this.velocity(s.t, 100);
        const thrown = Math.hypot(v.x, v.y) >= this.g.flingSpeed;
        out.push(this.finish(thrown ? v : undefined));
      } else if (this.active === 'squish') out.push(this.finish());
      else if (s.t - press.t <= this.g.tapMax || moved < this.g.dragStart) out.push({ type: 'tap', onBody: press.onBody });
      return out;
    }

    // ── hover: pet and tickle ──
    if (!s.down && prev && !prev.down) {
      const dt = (s.t - prev.t) / 1000;
      if (dt <= 0) return out;
      const vx = (s.x - prev.x) / dt;
      const vy = (s.y - prev.y) / dt;
      const speed = Math.hypot(vx, vy);
      // Reversals of direction at speed (wiggles).
      if (s.onBody && speed >= this.g.tickleSpeed) {
        const dir = { x: vx / speed, y: vy / speed };
        if (this.lastDir && dir.x * this.lastDir.x + dir.y * this.lastDir.y < -0.3) this.reversals.push(s.t);
        this.lastDir = dir;
      }
      this.reversals = this.reversals.filter((t) => s.t - t <= this.g.tickleWindow);
      const wiggling = this.reversals.length >= this.g.tickleReversals;
      if (wiggling && this.active !== 'tickle') {
        if (this.active) out.push(this.finish());
        out.push(this.begin('tickle'));
        return out;
      }
      if (this.active === 'tickle') {
        if (this.reversals.length < 2) out.push(this.finish());
        return out;
      }
      const stroking = s.onBody && speed >= this.g.petMin && speed <= this.g.petMax;
      if (stroking) {
        this.strokeSince ??= s.t;
        this.lastStroke = s.t;
        if (!this.active && s.t - this.strokeSince >= this.g.petAfter) out.push(this.begin('pet'));
      } else if (s.t - this.lastStroke > this.g.petGrace) {
        this.strokeSince = null;
        if (this.active === 'pet') out.push(this.finish());
      }
    }
    return out;
  }

  /** No sample has come for `ms`: the pointer is still, or gone without a word. Stroking ends; a press is still a press. */
  quiet(ms: number): Gesture[] {
    if ((this.active !== 'pet' && this.active !== 'tickle') || ms <= this.g.petGrace) return [];
    this.lastDir = null;
    return [this.finish()];
  }

  /** The pointer left the surface: end whatever was going on. */
  leave(t: number): Gesture[] {
    const out: Gesture[] = [];
    if (this.active) out.push(this.finish());
    this.press = null;
    this.strokeSince = null;
    this.reversals = [];
    this.lastDir = null;
    this.samples = this.samples.filter((x) => x.t > t);
    return out;
  }

  get touching(): Touch | null {
    return this.active;
  }

  private begin(touch: Touch): Gesture {
    this.active = touch;
    return { type: 'start', touch };
  }

  private finish(velocity?: { x: number; y: number }): Gesture {
    const touch = this.active!;
    this.active = null;
    this.strokeSince = null;
    this.reversals = [];
    return velocity ? { type: 'end', touch, velocity } : { type: 'end', touch };
  }

  private velocity(now: number, windowMs: number): { x: number; y: number } {
    const recent = this.samples.filter((x) => now - x.t <= windowMs);
    if (recent.length < 2) return { x: 0, y: 0 };
    const a = recent[0]!;
    const b = recent.at(-1)!;
    const dt = (b.t - a.t) / 1000;
    return dt > 0 ? { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt } : { x: 0, y: 0 };
  }
}
