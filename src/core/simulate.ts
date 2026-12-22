import type { AutonomyConfig, SimulationReport } from './autonomy';
import type { CharacterDefinition } from './character';
import type { AmbientContext } from './context';
import { CharacterRuntime } from './runtime';

/**
 * The Laboratory's fast-forward clock (M9.3 item 13): run a headless copy of the runtime awake
 * and alone for some hours and report what it chose. The live world is not touched. Seeded, so
 * the same inputs give the same report.
 */
export function simulateAutonomy(
  character: CharacterDefinition,
  options: { seed: number; hours: number; autonomy?: Partial<AutonomyConfig>; context?: Partial<AmbientContext> },
): SimulationReport {
  const runtime = new CharacterRuntime({ character, seed: options.seed, initialState: 'idle', autonomy: options.autonomy });
  runtime.setStayAwake(true);
  const ids: string[] = [];
  runtime.onTrace((e) => {
    if (e.type !== 'transition' || e.to !== 'playing') return;
    const m = /^habit (\S+)$/.exec(e.reason);
    if (m) ids.push(m[1]!);
  });
  runtime.start();
  const ctx = options.context ?? {};
  runtime.dispatch({ type: 'context.update', occasions: ctx.occasions ?? [], daypart: ctx.daypart ?? null, weather: ctx.weather ?? null });
  const hourly = [];
  const hours = Math.max(0, Math.min(24, options.hours));
  for (let h = 0; h < hours; h++) {
    for (let t = 0; t < 3_600_000; t += 250) runtime.advance(250);
    hourly.push(runtime.snapshot().autonomy.drives);
  }
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  let backToBack = 0;
  for (let i = 1; i < ids.length; i++) if (ids[i] === ids[i - 1]) backToBack++;
  return {
    hours,
    total: ids.length,
    perHour: hours ? ids.length / hours : 0,
    backToBack,
    counts: [...counts].map(([id, plays]) => ({ id, plays })).sort((a, b) => b.plays - a.plays || a.id.localeCompare(b.id)),
    hourly,
  };
}
