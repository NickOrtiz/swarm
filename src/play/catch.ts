import { createRng, type GameMoment, type Rng } from '../core';

/**
 * Catch: the character tosses a ball (one of its own dots) to the owner, who
 * grabs it and flicks it back. Pure, deterministic simulation in body units
 * (character radius ≈ 1, origin at the middle of the surface, y down); the
 * host feeds pointer input and reads back where the ball and the character are.
 */
export interface CatchInput {
  /** Pointer position in body units, or null if it's off the surface. */
  pointer: { x: number; y: number } | null;
  /** The button went down / up during this step. */
  pressed: boolean;
  released: boolean;
  /** Pointer velocity (units/s) over the last ~100 ms, for throws. */
  pointerVelocity: { x: number; y: number };
}

export type CatchPhase = 'carried' | 'flying' | 'owner' | 'loose';

export interface CatchView {
  phase: CatchPhase;
  ball: { x: number; y: number };
  /** Where the character should be (it runs and jumps there). */
  character: { x: number; y: number };
  /** Who threw the ball in flight. */
  thrower: 'character' | 'owner' | null;
  streak: number;
  best: number;
  catches: number;
}

export const CATCH = {
  gravity: 14,
  /** Ball rests on this line (the character's ground). */
  floorY: 1.25,
  /** Grab radius for the owner (generous) and catch radius for the character. */
  ownerReach: 0.7,
  characterReach: 1.05,
  /** Character run speed (units/s) and how high it can jump. */
  runSpeed: 7.5,
  jump: 1.8,
  /** Seconds of air time for the character's tosses and for gentle lobs back. */
  tossTime: 1.05,
  lobTime: 1.1,
  /** Pause before tossing again after a catch or a fetch (s). */
  tossDelay: 0.9,
  /** A loose ball waits this long before the character fetches it (s). */
  fetchDelay: 1.2,
  maxThrow: 16,
  /** Owner throws slower than this are turned into a gentle lob to the character. */
  lobBelow: 2,
  /** No owner input for this long ends the game (s). */
  idleEnd: 45,
} as const;

export class CatchGame {
  private phase: CatchPhase = 'carried';
  private ball = { x: 0, y: -1.25, vx: 0, vy: 0 };
  private chr = { x: 0, y: 0 };
  private thrower: 'character' | 'owner' | null = null;
  private wait: number = CATCH.tossDelay;
  private flightTime = 0;
  private bounces = 0;
  private streak = 0;
  private best = 0;
  private catches = 0;
  private quietFor = 0;
  private lastPointer: { x: number; y: number } | null = null;
  private readonly rng: Rng;
  private readonly homeX: number;
  private readonly top: number;

  constructor(
    private readonly view: { w: number; h: number },
    seed = 1,
    /** Where the character plays (home), the surface's top edge from there, and the ball if the owner already has it. */
    from: { homeX?: number; top?: number; ball?: { x: number; y: number } } = {},
  ) {
    this.rng = createRng(seed).fork(7);
    this.homeX = this.clampX(from.homeX ?? 0, 1.1);
    this.top = from.top ?? -view.h / 2;
    this.chr.x = this.homeX;
    this.ball.x = this.homeX;
    if (from.ball) {
      this.phase = 'owner';
      this.ball.x = from.ball.x;
      this.ball.y = from.ball.y;
      this.lastPointer = { ...from.ball };
    }
  }

  /** Advance by dt seconds. Returns the moments that happened (for the character to react to), or 'end'. */
  step(dt: number, input: CatchInput): Array<GameMoment | 'end'> {
    const out: Array<GameMoment | 'end'> = [];
    if (input.pointer) this.lastPointer = input.pointer;
    this.quietFor = input.pressed || input.released || this.phase === 'owner' ? 0 : this.quietFor + dt;
    if (this.quietFor >= CATCH.idleEnd && this.phase !== 'flying') return ['end'];

    // The owner can grab the ball whenever it's in the air or loose.
    if (input.pressed && input.pointer && (this.phase === 'flying' || this.phase === 'loose')) {
      const d = Math.hypot(input.pointer.x - this.ball.x, input.pointer.y - this.ball.y);
      if (d <= CATCH.ownerReach) {
        const fair = this.phase === 'flying' && this.thrower === 'character';
        this.phase = 'owner';
        this.thrower = null;
        if (fair) {
          this.bump();
          out.push('owner-caught');
        }
      }
    }

    switch (this.phase) {
      case 'carried': {
        this.moveCharacterTo(this.homeX, dt);
        this.ball.x = this.chr.x;
        this.ball.y = this.chr.y - 1.25;
        this.wait -= dt;
        if (this.wait <= 0) {
          this.toss();
          out.push('toss');
        }
        break;
      }
      case 'owner': {
        const p = input.pointer ?? this.lastPointer ?? { x: this.chr.x + 3, y: 0 };
        this.ball.x = this.clampX(p.x);
        this.ball.y = Math.min(CATCH.floorY, Math.max(this.top + 0.3, p.y));
        this.moveCharacterTo(this.chr.x, dt);
        if (input.released || !input.pointer) {
          const v = input.pointerVelocity;
          if (Math.hypot(v.x, v.y) < CATCH.lobBelow) this.launchTo(this.chr.x, this.chr.y - 0.3, CATCH.lobTime);
          else {
            const k = Math.min(1, CATCH.maxThrow / Math.hypot(v.x, v.y));
            this.launch(v.x * k, v.y * k);
          }
          this.thrower = 'owner';
          out.push('owner-threw');
        }
        break;
      }
      case 'flying': {
        this.flightTime += dt;
        this.integrate(dt);
        if (this.thrower === 'owner') {
          // Run under it; jump for high ones.
          const target = this.predictX();
          this.moveCharacterTo(target, dt);
          const near = Math.abs(this.ball.x - this.chr.x) < 2.2 && this.ball.vy > -2;
          this.chr.y = near ? Math.max(-CATCH.jump, Math.min(0, this.ball.y + 0.4)) : 0;
          if (Math.hypot(this.ball.x - this.chr.x, this.ball.y - this.chr.y) <= CATCH.characterReach) {
            this.phase = 'carried';
            this.chr.y = 0;
            this.wait = CATCH.tossDelay;
            this.bump();
            out.push('caught');
            break;
          }
          if (this.bounces >= 2 || this.flightTime > 4) {
            this.miss('missed', out);
          }
        } else {
          this.moveCharacterTo(this.chr.x, dt);
          if (this.bounces >= 2 || this.flightTime > 4) this.miss('owner-missed', out);
        }
        break;
      }
      case 'loose': {
        this.integrate(dt);
        this.chr.y = 0;
        this.wait -= dt;
        if (this.wait <= 0) {
          if (this.wait + dt > 0) out.push('fetch');
          this.moveCharacterTo(this.ball.x, dt);
          if (Math.abs(this.ball.x - this.chr.x) < 0.6) {
            this.phase = 'carried';
            this.wait = CATCH.tossDelay;
          }
        }
        break;
      }
    }
    return out;
  }

  get state(): CatchView {
    return {
      phase: this.phase,
      ball: { x: this.ball.x, y: this.ball.y },
      character: { ...this.chr },
      thrower: this.thrower,
      streak: this.streak,
      best: this.best,
      catches: this.catches,
    };
  }

  private bump(): void {
    this.streak++;
    this.catches++;
    this.best = Math.max(this.best, this.streak);
  }

  private miss(moment: 'missed' | 'owner-missed', out: Array<GameMoment | 'end'>): void {
    this.phase = 'loose';
    this.thrower = null;
    this.streak = 0;
    this.wait = CATCH.fetchDelay;
    this.chr.y = 0;
    out.push(moment);
  }

  /** Toss toward the owner's pointer, or a seeded spot away from the character. */
  private toss(): void {
    const p = this.lastPointer;
    const far = p && Math.abs(p.x - this.chr.x) > 1.5;
    const side = this.rng.next() < 0.5 ? -1 : 1;
    const dist = 2.5 + this.rng.next() * 2.5;
    // Toward the side with room, when home is by an edge.
    const open = Math.abs(this.clampX(this.chr.x + side * dist) - this.chr.x) >= 2 ? side : -side;
    const tx = far ? this.clampX(p.x) : this.clampX(this.chr.x + open * dist);
    const ty = far ? Math.min(CATCH.floorY - 0.3, Math.max(this.top + 1, p.y)) : -0.5 - this.rng.next();
    this.ball.x = this.chr.x;
    this.ball.y = this.chr.y - 1.25;
    this.launchTo(tx, ty, CATCH.tossTime);
    this.thrower = 'character';
  }

  private launchTo(tx: number, ty: number, t: number): void {
    this.launch((tx - this.ball.x) / t, (ty - this.ball.y - 0.5 * CATCH.gravity * t * t) / t);
  }

  private launch(vx: number, vy: number): void {
    this.ball.vx = vx;
    this.ball.vy = vy;
    this.phase = 'flying';
    this.flightTime = 0;
    this.bounces = 0;
  }

  private integrate(dt: number): void {
    const b = this.ball;
    b.vy += CATCH.gravity * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const wall = this.view.w / 2 - 0.3;
    if (b.x < -wall || b.x > wall) {
      b.x = Math.max(-wall, Math.min(wall, b.x));
      b.vx *= -0.7;
    }
    const top = this.top + 0.2;
    if (b.y < top) {
      b.y = top;
      b.vy = Math.abs(b.vy) * 0.5;
    }
    if (b.y > CATCH.floorY) {
      b.y = CATCH.floorY;
      if (Math.abs(b.vy) > 1) this.bounces++;
      b.vy = Math.abs(b.vy) > 1 ? -Math.abs(b.vy) * 0.55 : 0;
      b.vx *= 0.85;
    }
    if (b.y >= CATCH.floorY && b.vy === 0) b.vx *= Math.max(0, 1 - 3 * dt);
  }

  /** Where the ball will be when it comes down to catching height (or now, if it's already low). */
  private predictX(): number {
    const b = this.ball;
    const catchY = -0.3;
    // Solve y(t) = catchY on the way down: y + vy t + g t²/2 = catchY.
    const a = CATCH.gravity / 2;
    const disc = b.vy * b.vy - 4 * a * (b.y - catchY);
    const t = disc >= 0 ? (-b.vy + Math.sqrt(disc)) / (2 * a) : 0;
    return this.clampX(b.x + b.vx * Math.max(0, Math.min(2, t)));
  }

  private moveCharacterTo(x: number, dt: number): void {
    const dx = this.clampX(x, 1.1) - this.chr.x;
    const step = CATCH.runSpeed * dt;
    this.chr.x += Math.abs(dx) <= step ? dx : Math.sign(dx) * step;
  }

  private clampX(x: number, margin = 0.4): number {
    const lim = this.view.w / 2 - margin;
    return Math.max(-lim, Math.min(lim, x));
  }
}
