import type { AmbientContext, RequestResult } from '../core';
import type { WeatherReading } from '../perception/weather';
import type { CapabilityCall } from './note-talk';

/**
 * A responder turns an owner prompt into a validated result plus, optionally,
 * one allowlisted action. Today only the scripted responder exists; a model or
 * knowledge-backed responder (M5+) implements the same interface.
 * Prompts are data, never instructions to execute.
 */
export type AllowedAction =
  | { type: 'command.wake' }
  | { type: 'command.sleep' }
  | { type: 'command.delight' }
  | { type: 'habit.trigger'; habitId: AllowedHabit }
  /** Start a focus session (Mote becomes a quiet hourglass) or a plain timer; 1 minute to 3 hours. */
  | { type: 'timer.start'; kind: 'focus' | 'timer'; ms: number; label?: 'break' }
  | { type: 'timer.stop' }
  /** Start or stop a game of catch. */
  | { type: 'play.catch' }
  | { type: 'play.stop' }
  /** Get the ball out to lie beside it, or put it away. */
  | { type: 'play.ball'; out: boolean }
  /** A touch performed for the owner who can't (or doesn't) use a pointer: keyboard and screen-reader parity. */
  | { type: 'play.touch'; touch: 'pet' | 'tickle' | 'squish' | 'throw' }
  /** A guest character takes the front: Iris reports system status or the last search; either guest can say who it is. */
  | { type: 'guest.report'; what: 'status' | 'search' | 'intro'; guest?: 'iris' | 'void' }
  /** When Iris speaks up after searches. */
  | { type: 'guest.mode'; mode: 'off' | 'gaps' | 'all' };

export const ALLOWED_ACTIONS: ReadonlySet<AllowedAction['type']> = new Set(['command.wake', 'command.sleep', 'command.delight', 'habit.trigger', 'timer.start', 'timer.stop', 'play.catch', 'play.stop', 'play.ball', 'play.touch', 'guest.report', 'guest.mode']);
export const TIMER_LIMITS = { minMs: 60_000, maxMs: 3 * 3600_000 } as const;

/** Habits a prompt may ask for by name (the runtime still validates them against the character). */
export const ALLOWED_HABITS = ['ball', 'juggle', 'sneeze', 'zoomies', 'escape', 'hiccups', 'snowman', 'thunder', 'constellation'] as const;
export type AllowedHabit = (typeof ALLOWED_HABITS)[number];

export function isAllowedAction(a: AllowedAction | undefined): a is AllowedAction {
  if (!a || !ALLOWED_ACTIONS.has(a.type)) return false;
  if (a.type === 'timer.start') {
    return (a.kind === 'focus' || a.kind === 'timer') && Number.isFinite(a.ms) && a.ms >= TIMER_LIMITS.minMs && a.ms <= TIMER_LIMITS.maxMs && (a.label === undefined || a.label === 'break');
  }
  if (a.type === 'guest.report') {
    const guest = a.guest ?? 'iris';
    return (guest === 'iris' && ['status', 'search', 'intro'].includes(a.what)) || (guest === 'void' && a.what === 'intro');
  }
  if (a.type === 'play.ball') return typeof a.out === 'boolean';
  if (a.type === 'guest.mode') return ['off', 'gaps', 'all'].includes(a.mode);
  if (a.type === 'play.touch') return ['pet', 'tickle', 'squish', 'throw'].includes(a.touch);
  return a.type !== 'habit.trigger' || (ALLOWED_HABITS as readonly string[]).includes(a.habitId);
}

export interface Response {
  /** The reply — or, when `knowledge` is set, the fallback if no knowledge source is loaded. */
  result: RequestResult;
  action?: AllowedAction;
  /** Something to do for the owner (docs/ASSISTANT.md). The real outcome replaces `result`, once it's known. */
  capability?: CapabilityCall;
  /** The prompt needs the knowledge orchestrator: a real search, or the next already-retrieved result. */
  knowledge?: { kind: 'search'; query: string } | { kind: 'next' } | { kind: 'create'; query: string; more?: boolean } | { kind: 'ideas' } | { kind: 'topical' };
}

/** What a responder may know about the moment: local time and ambient context. Never the vault or the user's data. */
export interface ResponderContext extends AmbientContext {
  now: Date;
  /** Live weather details from the opt-in source (forecast, sun, UV, air). Absent or null = unknown. */
  forecast?: WeatherReading | null;
  /** The running timer or focus session, if any. */
  timer?: { kind: 'focus' | 'timer'; label: string | null; remainingMs: number } | null;
  /** A game of catch is in progress. */
  playing?: boolean;
}

export interface Responder {
  respond(prompt: string, context?: ResponderContext): Promise<Response>;
}

export const MAX_PROMPT_CHARS = 500;
