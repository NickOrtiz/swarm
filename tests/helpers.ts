import { CharacterRuntime, type TraceEntry } from '../src/core';
import type { RuntimeState } from '../src/core';
import { MOTE } from '../src/characters/mote';

export function makeRuntime(seed = 1, initialState: 'dormant' | 'idle' = 'idle') {
  const runtime = new CharacterRuntime({ character: MOTE, seed, initialState });
  const trace: TraceEntry[] = [];
  runtime.onTrace((e) => trace.push(e));
  runtime.start();
  return { runtime, trace };
}

/** Advance in fixed frames, like a 60 Hz host loop. */
export function run(runtime: CharacterRuntime, ms: number, frame = 16): void {
  let left = ms;
  while (left > 0) {
    const dt = Math.min(frame, left);
    runtime.advance(dt);
    left -= dt;
  }
}

export const performs = (trace: TraceEntry[]) =>
  trace.flatMap((e) => (e.type === 'perform' ? [e.intent] : []));

export const drops = (trace: TraceEntry[]) => trace.flatMap((e) => (e.type === 'drop' ? [e] : []));

export const transitions = (trace: TraceEntry[]): RuntimeState[] =>
  trace.flatMap((e) => (e.type === 'transition' ? [e.to] : []));
