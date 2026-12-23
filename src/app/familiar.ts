import type { InputEvent } from '../core';
import { fresh, greets, interacted, met, parseFamiliarity, type Familiarity, type Pastime } from '../familiarity';

/** A greeting comes soon after being called, or not at all. */
const GREET_WITHIN_MS = 15_000;
const SAVE_EVERY_MS = 60_000;

export interface FamiliarHost {
  now(): Date;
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
    this.set(interacted(this.f, this.host.now(), what ?? undefined));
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
    this.f = { ...this.f, habits };
    this.dirty = false;
    this.savedAt = now;
    this.host.save(JSON.stringify(this.f));
  }

  /** The owner wants it all gone. */
  forget(): void {
    this.greetBy = 0;
    this.forgotAt = this.host.now().getTime();
    this.f = fresh();
    this.dirty = false;
    this.host.save(JSON.stringify(this.f));
  }

  private set(f: Familiarity): void {
    this.f = f;
    this.dirty = true;
  }
}

/** Undefined: not the owner doing something with it. Null: something, but not play. */
function pastimeOf(e: InputEvent): Pastime | null | undefined {
  switch (e.type) {
    case 'game.start':
      return 'ball';
    case 'touch.end':
      return e.touch === 'pet' ? 'calm' : e.touch === 'hold' && !e.fling ? null : 'lively';
    case 'interaction.poke':
      return null;
    case 'request.start':
      return e.via === 'ritual' ? undefined : null;
    default:
      return undefined;
  }
}
