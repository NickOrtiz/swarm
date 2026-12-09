import type { RequestResult } from '../core';

/**
 * A responder turns an owner prompt into a validated result plus, optionally,
 * one allowlisted action. Today only the scripted responder exists; a model or
 * knowledge-backed responder (M5+) implements the same interface.
 * Prompts are data, never instructions to execute.
 */
export type AllowedAction = { type: 'command.wake' } | { type: 'command.sleep' } | { type: 'command.delight' };

export const ALLOWED_ACTIONS: ReadonlySet<AllowedAction['type']> = new Set(['command.wake', 'command.sleep', 'command.delight']);

export interface Response {
  result: RequestResult;
  action?: AllowedAction;
}

export interface Responder {
  respond(prompt: string): Promise<Response>;
}

export const MAX_PROMPT_CHARS = 500;
