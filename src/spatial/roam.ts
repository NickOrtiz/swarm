import type { Rng } from '../core/rng';

/**
 * Wandering on the screen (COMPANIONSHIP.md, "Wandering", director-approved 2026-12-17).
 *
 * Screen space, not the camera's: positions are pixels along a lane. For now the lane is the
 * top of the screen, under the menu bar, with home at the right end where the menu bar icon
 * is. Screen edges and windows (the sheep.exe idea) come later as more lanes and surfaces.
 *
 * The controller only decides where the character wants to be; the host turns that into a
 * resting spot for the body, and the body's own spring does the walking. Pure and seeded:
 * no DOM, no clock of its own, the same inputs replay the same walk.
 *
 * What it does:
 * - **Stroll** (a habit, approved): after a while at home, now and then it ambles to a spot
 *   along the lane, lingers, maybe ambles on once more, then goes home.
 * - **The cursor story** (item 12): a cursor resting near the lane gets noticed; it walks over
 *   cautiously and looks. If the cursor moves away it follows briefly, gives up, and goes back
 *   to what it was doing. A long cooldown keeps this a moment, not a chase.
 * - **Home at once** when called (summoned, asked, listening, an answer, focus…).
 * - **Stays put** while being handled or performing in place; afterwards, where it was put down
 *   becomes its spot.
 * - Never wanders when wandering is off, with reduced motion, or when not idle.
 * - **Nearness** (the social drive, M9.3 item 9): the longer the owner has been away, the more a
 *   stroll leans toward where their cursor is, stopping a polite gap short. It only changes where a
 *   stroll goes: never how often, how fast, or any sound or sign. It never calls for anyone.
 */
export type RoamGoal = 'home' | 'stroll' | 'linger' | 'return' | 'investigate' | 'peek' | 'follow' | 'shrug';

export interface RoamConfig {
  /** Distance from the lane's ends it keeps (px), so it never walks off the screen. */
  marginPx: number;
  /** Amble speed (px/s); returning home is a bit brisker, being called is a hurry. */
  strollSpeed: number;
  returnSpeed: number;
  recallSpeed: number;
  /** Cautious approach to the cursor, and following it (px/s). */
  approachSpeed: number;
  followSpeed: number;
  /** Speeding up and slowing down (px/s²). */
  accel: number;
  /** Time at home (or since anything happened) before a stroll may start. */
  minHomeMs: number;
  /** Chance per second of starting a stroll once allowed. */
  strollChancePerS: number;
  /** A stroll's leg is at least this fraction of the lane long. */
  minLegFrac: number;
  lingerMs: [number, number];
  /** Chance of a second leg before going home. */
  secondLegChance: number;
  /** The cursor story. */
  noticeRadiusPx: number;
  /** How far below the lane the cursor may be and still count as "near" (top-only lane). */
  noticeDepthPx: number;
  /** The cursor must rest this long before it's noticed. */
  stillMs: number;
  /** Stops this far short of the cursor (it's cautious). */
  peekGapPx: number;
  peekMs: [number, number];
  /** The cursor moving this far counts as "it moved away". */
  movedPx: number;
  followMs: number;
  shrugMs: number;
  cursorCooldownMs: number;
  /** Most of the way a stroll may lean toward the owner's cursor (nearness is clamped to this). */
  maxNearness: number;
  /** A leaning stroll stops at least this far from the cursor (px along the lane). */
  socialGapPx: number;
}

export const DEFAULT_ROAM: RoamConfig = {
  marginPx: 90,
  strollSpeed: 70,
  returnSpeed: 110,
  recallSpeed: 520,
  approachSpeed: 55,
  followSpeed: 190,
  accel: 260,
  minHomeMs: 120_000,
  strollChancePerS: 1 / 90,
  minLegFrac: 0.2,
  lingerMs: [4000, 10_000],
  secondLegChance: 0.4,
  noticeRadiusPx: 520,
  noticeDepthPx: 320,
  stillMs: 1200,
  peekGapPx: 80,
  peekMs: [2200, 4000],
  movedPx: 40,
  followMs: 2600,
  shrugMs: 1300,
  cursorCooldownMs: 90_000,
  maxNearness: 0.5,
  socialGapPx: 160,
};

export interface RoamInput {
  dtMs: number;
  /** Lane length in px (the screen's width); home is at the right end. */
  widthPx: number;
  /** May it wander at all: wandering on, motion allowed, and the character idle or curious. */
  allowed: boolean;
  /** Called: summoned, asked, listening, thinking, presenting, focus, a game… go home now. */
  recall: boolean;
  /** Being handled or performing in place: stay exactly here. */
  hold: boolean;
  /** Where the body actually is now (px along the lane), e.g. after being dragged. */
  bodyX?: number;
  /** The cursor in lane coordinates (y: px below the lane, may be negative), or null if unknown. */
  cursor: { x: number; y: number } | null;
  /**
   * 0..1 — how far a stroll leans toward the cursor (from the social drive, already capped by the
   * character's attention-seeking; see `socialNearness`). 0 or absent: strolls as before.
   */
  nearness?: number;
}

export interface RoamOutput {
  /** Where it wants to be (px along the lane). */
  x: number;
  goal: RoamGoal;
  /** -1 walking left, 1 right, 0 standing. */
  heading: -1 | 0 | 1;
  /** A point to look at (lane coordinates), or null. */
  lookAt: { x: number; y: number } | null;
  /** One-off moments for the host: noticed the cursor, gave up on it. */
  moment: 'noticed' | 'lost-interest' | null;
}

export class Roam {
  private x = Number.NaN;
  private v = 0;
  private target = Number.NaN;
  private goal: RoamGoal = 'home';
  private now = 0;
  /** When the current goal started, and when it ends (linger, peek, follow, shrug). */
  private goalUntil = 0;
  private lastEventAt = 0;
  private legs = 0;
  private cursorReadyAt = 0;
  private cursorAt: { x: number; y: number; since: number } | null = null;
  private peekFrom: { x: number; y: number } | null = null;
  /** What it was doing before the cursor caught its eye, to go back to. */
  private resumeTo: 'stroll' | 'home' = 'home';
  private width = 0;
  private nearness = 0;
  private ownerX: number | null = null;

  constructor(
    private readonly rng: Rng,
    private readonly cfg: RoamConfig = DEFAULT_ROAM,
  ) {}

  get state(): { x: number; goal: RoamGoal } {
    return { x: this.x, goal: this.goal };
  }

  private get home(): number {
    return this.width - this.cfg.marginPx;
  }

  private clampX(x: number): number {
    return Math.max(this.cfg.marginPx, Math.min(this.home, x));
  }

  private set(goal: RoamGoal, target: number, forMs = 0): void {
    this.goal = goal;
    this.target = this.clampX(target);
    this.goalUntil = forMs > 0 ? this.now + forMs : 0;
  }

  update(i: RoamInput): RoamOutput {
    const dt = Math.max(0, Math.min(i.dtMs, 250));
    this.now += dt;
    this.width = Math.max(this.cfg.marginPx * 2 + 1, i.widthPx);
    if (Number.isNaN(this.x)) {
      this.x = this.home;
      this.target = this.home;
      this.lastEventAt = this.now;
    }
    let moment: RoamOutput['moment'] = null;
    this.trackCursor(i.cursor);
    this.nearness = Math.max(0, Math.min(this.cfg.maxNearness, i.nearness ?? 0));
    this.ownerX = i.cursor?.x ?? null;

    if (i.hold) {
      // Handled or performing: stay where the body is; that becomes its spot.
      if (i.bodyX !== undefined && Number.isFinite(i.bodyX)) this.x = this.clampX(i.bodyX);
      this.v = 0;
      // Put down away from home: it hangs about there a while before heading back.
      if (Math.abs(this.x - this.home) > 20) this.set('linger', this.x, this.cfg.lingerMs[0]);
      else this.set('home', this.home);
      this.lastEventAt = this.now;
      return this.out(null);
    }
    if (i.recall || !i.allowed) {
      const wasAway = this.goal !== 'home' || Math.abs(this.x - this.home) > 1;
      if (wasAway) this.set('home', this.home);
      this.target = this.home;
      this.legs = 0;
      this.lastEventAt = this.now;
      this.step(dt, i.recall ? this.cfg.recallSpeed : this.cfg.returnSpeed);
      if (Math.abs(this.x - this.home) < 1) this.goal = 'home';
      return this.out(null);
    }

    // The cursor story can start from home, a stroll, or lingering.
    if (this.canNotice()) {
      const c = this.cursorAt!;
      const side = c.x < this.x ? 1 : -1;
      this.resumeTo = this.goal === 'home' ? 'home' : 'stroll';
      this.peekFrom = { x: c.x, y: c.y };
      this.set('investigate', c.x + side * this.cfg.peekGapPx);
      moment = 'noticed';
    }

    switch (this.goal) {
      case 'home':
        this.target = this.home;
        if (this.now - this.lastEventAt >= this.cfg.minHomeMs && this.rng.next() < this.cfg.strollChancePerS * (dt / 1000)) this.startLeg();
        break;
      case 'stroll':
        if (this.arrived()) this.set('linger', this.x, this.rng.range(this.cfg.lingerMs[0], this.cfg.lingerMs[1]));
        break;
      case 'linger':
        if (this.now >= this.goalUntil) {
          if (this.legs < 2 && this.rng.next() < this.cfg.secondLegChance) this.startLeg();
          else this.set('return', this.home);
        }
        break;
      case 'return':
        if (this.arrived()) this.settleHome();
        break;
      case 'investigate':
        if (this.cursorMovedAway()) moment = this.startFollow() ?? moment;
        else if (this.arrived()) this.set('peek', this.x, this.rng.range(this.cfg.peekMs[0], this.cfg.peekMs[1]));
        break;
      case 'peek':
        if (this.cursorMovedAway()) moment = this.startFollow() ?? moment;
        else if (this.now >= this.goalUntil) this.endCursorStory();
        break;
      case 'follow':
        if (i.cursor) this.target = this.clampX(i.cursor.x);
        if (this.now >= this.goalUntil) {
          this.set('shrug', this.x, this.cfg.shrugMs);
          moment = 'lost-interest';
        }
        break;
      case 'shrug':
        if (this.now >= this.goalUntil) this.endCursorStory();
        break;
    }

    const speed =
      this.goal === 'investigate' ? this.cfg.approachSpeed
      : this.goal === 'follow' ? this.cfg.followSpeed
      : this.goal === 'return' ? this.cfg.returnSpeed
      : this.cfg.strollSpeed;
    this.step(dt, speed);
    const looking = this.goal === 'investigate' || this.goal === 'peek' || this.goal === 'follow';
    return this.out(looking && i.cursor ? { ...i.cursor } : null, moment);
  }

  private startLeg(): void {
    const span = this.home - this.cfg.marginPx;
    const minLeg = Math.max(40, span * this.cfg.minLegFrac);
    // Pick a spot at least a leg away; strolls lean toward the open middle of the lane.
    let to = this.x;
    for (let k = 0; k < 6 && Math.abs(to - this.x) < minLeg; k++) to = this.cfg.marginPx + this.rng.next() * span;
    if (Math.abs(to - this.x) < minLeg) to = this.x - minLeg;
    // Nearness: lean toward the owner's cursor, stopping a polite gap short on the near side.
    // Uses no random numbers, so the same seed walks the same rhythm with or without it.
    if (this.nearness > 0 && this.ownerX !== null) {
      const side = this.x >= this.ownerX ? 1 : -1;
      const spot = this.ownerX + side * this.cfg.socialGapPx;
      const leaned = to + (spot - to) * this.nearness;
      // Never end up closer than the gap because of the lean.
      to = Math.abs(leaned - this.ownerX) < this.cfg.socialGapPx ? (Math.abs(to - this.ownerX) < this.cfg.socialGapPx ? to : spot) : leaned;
    }
    this.legs++;
    this.set('stroll', to);
  }

  private settleHome(): void {
    this.goal = 'home';
    this.target = this.home;
    this.legs = 0;
    this.lastEventAt = this.now;
  }

  private startFollow(): RoamOutput['moment'] {
    this.set('follow', this.cursorAt?.x ?? this.x, this.cfg.followMs);
    return null;
  }

  private endCursorStory(): void {
    this.peekFrom = null;
    this.cursorReadyAt = this.now + this.cfg.cursorCooldownMs;
    if (this.resumeTo === 'stroll') this.set('linger', this.x, this.cfg.lingerMs[0]);
    else this.set('return', this.home);
  }

  private trackCursor(c: RoamInput['cursor']): void {
    if (!c) {
      this.cursorAt = null;
      return;
    }
    const last = this.cursorAt;
    if (!last || Math.hypot(c.x - last.x, c.y - last.y) > 3) this.cursorAt = { x: c.x, y: c.y, since: this.now };
  }

  private canNotice(): boolean {
    const c = this.cursorAt;
    if (!c || this.now < this.cursorReadyAt) return false;
    if (this.goal !== 'home' && this.goal !== 'stroll' && this.goal !== 'linger') return false;
    if (this.now - c.since < this.cfg.stillMs) return false;
    if (c.y < -40 || c.y > this.cfg.noticeDepthPx) return false;
    return Math.abs(c.x - this.x) <= this.cfg.noticeRadiusPx && Math.abs(c.x - this.x) > this.cfg.peekGapPx * 0.5;
  }

  private cursorMovedAway(): boolean {
    const c = this.cursorAt;
    if (!c || !this.peekFrom) return false;
    return Math.hypot(c.x - this.peekFrom.x, c.y - this.peekFrom.y) > this.cfg.movedPx;
  }

  private arrived(): boolean {
    return Math.abs(this.target - this.x) < 2 && Math.abs(this.v) < 8;
  }

  /** Walk toward the target: speed up, cruise, slow down to stop on the spot. */
  private step(dtMs: number, speed: number): void {
    const dt = dtMs / 1000;
    const d = this.target - this.x;
    if (Math.abs(d) < 0.5 && Math.abs(this.v) < 30) {
      this.x = this.target; // close enough: stand on the spot
      this.v = 0;
      return;
    }
    const stopDist = (this.v * this.v) / (2 * this.cfg.accel);
    const want = Math.abs(d) < 0.5 ? 0 : Math.sign(d) * (Math.abs(d) <= stopDist ? Math.sqrt(2 * this.cfg.accel * Math.abs(d)) : speed);
    const dv = want - this.v;
    const maxDv = this.cfg.accel * dt * (speed > this.cfg.followSpeed ? 4 : 1);
    this.v += Math.max(-maxDv, Math.min(maxDv, dv));
    this.x += this.v * dt;
    if (Math.sign(this.target - this.x) !== Math.sign(d) && d !== 0) {
      this.x = this.target; // never overshoot the spot
      this.v = 0;
    }
    this.x = this.clampX(this.x);
  }

  private out(lookAt: RoamOutput['lookAt'], moment: RoamOutput['moment'] = null): RoamOutput {
    return { x: this.x, goal: this.goal, heading: Math.abs(this.v) < 5 ? 0 : this.v > 0 ? 1 : -1, lookAt, moment };
  }
}
