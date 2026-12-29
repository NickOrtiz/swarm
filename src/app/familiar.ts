import type { InputEvent } from '../core';
import { fresh, greets, interacted, merge, met, parseFamiliarity, parseShared, type Familiarity, type Pastime } from '../familiarity';

/** A greeting comes soon after being called, or not at all. */
const GREET_WITHIN_MS = 15_000;
const SAVE_EVERY_MS = 60_000;

export interface FamiliarHost {
  now(): Date;
  /** A name for this device in the counts: random, the same after a restart. */
  newName(): string;
  /** Keep this for the next start. */
  save(text: string): void;
  /** Free to greet: awake, with nothing going on. */
  free(): boolean;
  greet(): void;
  /** How long ago each habit last ran, ms. */
  habits(): Record<string, number>;
}

/** Turns what happens in the World into the few counts and dates it keeps (src/familiarity). */
export class Familiar {
  private f: Familiarity | null = null;
  private device = '';
  private dirty = false;
  private savedAt = 0;
  private greetBy = 0;
  /** Told to forget then: habits from before stay forgotten. */
  private forgotAt = 0;
  /** Called before what was saved had been read. */
  private early: { greet: boolean } | null = null;

  constructor(private readonly host: FamiliarHost) {}

  get state(): Familiarity | null {
    return this.f;
  }

  /** What was saved last time. Until this, nothing is remembered. */
  recall(saved: string | null): void {
    this.f = parseFamiliarity(saved);
    this.device = nameIn(saved) ?? this.host.newName();
    this.forgotAt = this.f.epoch;
    this.savedAt = this.host.now().getTime();
    if (this.early) this.here(this.early.greet);
    this.early = null;
  }

  /** The owner called it out or put it away. `greet`: a greeting would fit. */
  here(greet: boolean): void {
    if (!this.f) {
      this.early = { greet };
      return;
    }
    const now = this.host.now();
    this.greetBy = greet && greets(this.f, now) ? now.getTime() + GREET_WITHIN_MS : 0;
    this.set(met(this.f, now));
  }

  /** The owner did something with it. */
  event(e: InputEvent): void {
    if (!this.f) return;
    const what = pastimeOf(e);
    if (what === undefined) return;
    this.set(interacted(this.f, this.host.now(), this.device, what ?? undefined));
  }

  update(): void {
    const now = this.host.now().getTime();
    if (this.greetBy && now > this.greetBy) this.greetBy = 0;
    if (this.greetBy && this.host.free()) {
      this.greetBy = 0;
      this.host.greet();
    }
    if (this.dirty && now - this.savedAt >= SAVE_EVERY_MS) this.keep();
  }

  /** Save now. */
  keep(): void {
    if (!this.f) return;
    const now = this.host.now().getTime();
    const habits = { ...this.f.habits };
    for (const [id, ago] of Object.entries(this.host.habits())) if (now - ago > this.forgotAt) habits[id] = Math.max(habits[id] ?? 0, Math.round(now - ago));
    this.f = merge(this.f, { ...this.f, habits });
    this.write(now);
  }

  /** All of it, for the owner's other devices. Null until it's loaded. */
  shared(): string | null {
    return this.f && JSON.stringify(this.f);
  }

  /** What another device remembers. False: unreadable. */
  join(text: string): boolean {
    const now = this.host.now().getTime();
    const other = this.f && parseShared(text, now);
    if (!this.f || !other) return false;
    const before = JSON.stringify(this.f);
    this.f = merge(this.f, other);
    if (this.f.epoch > this.forgotAt) {
      this.forgotAt = this.f.epoch; // told to forget there: here too
      this.greetBy = 0;
    }
    if (JSON.stringify(this.f) !== before) this.write(now);
    return true;
  }

  /** The owner wants it all gone. */
  forget(): void {
    this.greetBy = 0;
    const now = this.host.now().getTime();
    this.forgotAt = Math.max(now, (this.f?.epoch ?? 0) + 1);
    this.f = fresh(this.forgotAt);
    this.write(now);
  }

  private write(now: number): void {
    this.dirty = false;
    this.savedAt = now;
    this.host.save(JSON.stringify({ ...this.f, device: this.device }));
  }

  private set(f: Familiarity): void {
    this.f = f;
    this.dirty = true;
  }
}

function nameIn(saved: string | null): string | null {
  try {
    const { device } = JSON.parse(saved ?? 'null') as { device?: unknown };
    return typeof device === 'string' && /^[\w-]{1,40}$/.test(device) ? device : null;
  } catch {
    return null;
  }
}

/** Undefined: not the owner doing something with it. Null: something, but not play. */
function pastimeOf(e: InputEvent): Pastime | null | undefined {
  switch (e.type) {
    case 'game.start':
      return 'ball';
    case 'touch.end':
      return e.touch === 'pet' || e.touch === 'perch' ? 'calm' : e.touch === 'hold' && !e.fling ? null : 'lively';
    case 'interaction.poke':
      return null;
    case 'request.start':
      return e.via === 'ritual' ? undefined : null;
    default:
      return undefined;
  }
}
