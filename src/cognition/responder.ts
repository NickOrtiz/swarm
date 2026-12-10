import type { AmbientContext, RequestResult } from '../core';
import type { WeatherReading } from '../perception/weather';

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
  | { type: 'habit.trigger'; habitId: AllowedHabit };

export const ALLOWED_ACTIONS: ReadonlySet<AllowedAction['type']> = new Set(['command.wake', 'command.sleep', 'command.delight', 'habit.trigger']);

/** Habits a prompt may ask for by name (the runtime still validates them against the character). */
export const ALLOWED_HABITS = ['juggle', 'sneeze', 'zoomies', 'escape', 'hiccups', 'snowman', 'thunder', 'constellation'] as const;
export type AllowedHabit = (typeof ALLOWED_HABITS)[number];

export function isAllowedAction(a: AllowedAction | undefined): a is AllowedAction {
  if (!a || !ALLOWED_ACTIONS.has(a.type)) return false;
  return a.type !== 'habit.trigger' || (ALLOWED_HABITS as readonly string[]).includes(a.habitId);
}

export interface Response {
  /** The reply — or, when `knowledge` is set, the fallback if no knowledge source is loaded. */
  result: RequestResult;
  action?: AllowedAction;
  /** The prompt needs the knowledge orchestrator: a real search, or the next already-retrieved result. */
  knowledge?: { kind: 'search'; query: string } | { kind: 'next' } | { kind: 'create'; query: string; more?: boolean } | { kind: 'ideas' } | { kind: 'topical' };
}

/** What a responder may know about the moment: local time and ambient context. Never the vault or the user's data. */
export interface ResponderContext extends AmbientContext {
  now: Date;
  /** Live weather details from the opt-in source (forecast, sun, UV, air). Absent or null = unknown. */
  forecast?: WeatherReading | null;
}

export interface Responder {
  respond(prompt: string, context?: ResponderContext): Promise<Response>;
}

export const MAX_PROMPT_CHARS = 500;
