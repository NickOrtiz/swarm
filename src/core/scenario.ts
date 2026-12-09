import type { TimedEvent } from './events';
import type { CharacterRuntime, TraceEntry } from './runtime';
import { parseTimedEvents, ValidationError } from './validate';

/**
 * A replayable behavior scenario. In M0–M2 every scenario is a scripted
 * fixture, so `mock` must be true: nothing in it reflects a real source.
 */
export interface Scenario {
  id: string;
  title: string;
  description: string;
  mock: true;
  seed: number;
  durationMs: number;
  events: TimedEvent[];
}

export function parseScenario(raw: unknown): Scenario {
  if (typeof raw !== 'object' || raw === null) throw new ValidationError('scenario must be an object');
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(r.id)) throw new ValidationError('scenario.id must be a slug');
  if (typeof r.title !== 'string') throw new ValidationError('scenario.title required');
  if (r.mock !== true) throw new ValidationError('scenarios must be labeled mock: true in M0–M2');
  if (typeof r.seed !== 'number' || !Number.isInteger(r.seed)) throw new ValidationError('scenario.seed must be an integer');
  if (typeof r.durationMs !== 'number' || r.durationMs <= 0) throw new ValidationError('scenario.durationMs must be > 0');
  const events = parseTimedEvents(r.events);
  return {
    id: r.id,
    title: r.title,
    description: typeof r.description === 'string' ? r.description : '',
    mock: true,
    seed: r.seed,
    durationMs: r.durationMs,
    events,
  };
}

/**
 * Feeds scenario events into a runtime as virtual time passes. Used both for
 * headless tests (`runHeadless`) and for live replay in the Laboratory.
 */
export class ScenarioPlayer {
  private elapsed = 0;
  private index = 0;

  constructor(
    readonly scenario: Scenario,
    private readonly runtime: CharacterRuntime,
  ) {}

  get done(): boolean {
    return this.elapsed >= this.scenario.durationMs;
  }

  get progress(): number {
    return Math.min(1, this.elapsed / this.scenario.durationMs);
  }

  /** Advance by dt, dispatching any events that fall due (at their exact times). */
  advance(dtMs: number): void {
    const target = Math.min(this.elapsed + dtMs, this.scenario.durationMs);
    const events = this.scenario.events;
    while (this.index < events.length && events[this.index]!.at <= target) {
      const next = events[this.index]!;
      if (next.at > this.elapsed) {
        this.runtime.advance(next.at - this.elapsed);
        this.elapsed = next.at;
      }
      this.runtime.dispatch(next.event);
      this.index++;
    }
    if (target > this.elapsed) {
      this.runtime.advance(target - this.elapsed);
      this.elapsed = target;
    }
  }
}

/** Run a whole scenario without a renderer and return the trace. */
export function runHeadless(
  runtime: CharacterRuntime,
  scenario: Scenario,
  options: { stepMs?: number; onStep?: (dtMs: number) => void } = {},
): TraceEntry[] {
  const trace: TraceEntry[] = [];
  const off = runtime.onTrace((e) => trace.push(e));
  runtime.start();
  const player = new ScenarioPlayer(scenario, runtime);
  const step = options.stepMs ?? 16;
  while (!player.done) {
    player.advance(step);
    options.onStep?.(step);
  }
  off();
  return trace;
}
