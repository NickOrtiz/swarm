import { DEFAULT_TUNING, sanitizeTuning, type MoteTuning } from './tuning';

/**
 * Named, versioned tuning presets. Approved presets ship with the code and are
 * read-only; director presets live in a Storage (localStorage in the browser)
 * and can be exported/imported as JSON.
 */
export const PRESET_SCHEMA = 1;

export interface Preset {
  schema: typeof PRESET_SCHEMA;
  name: string;
  savedAt: string;
  approved: boolean;
  tuning: MoteTuning;
  notes?: string;
}

export const APPROVED_PRESETS: readonly Preset[] = [
  {
    schema: PRESET_SCHEMA,
    name: 'Mote default v2 (proposed)',
    savedAt: '2026-12-08',
    approved: true,
    tuning: DEFAULT_TUNING,
    notes: 'Livelier defaults after first director feedback (more idle motion, smaller dots, bouncier). Not yet director-approved.',
  },
  {
    schema: PRESET_SCHEMA,
    name: 'Calm (reduced motion)',
    savedAt: '2026-12-08',
    approved: true,
    tuning: { ...DEFAULT_TUNING, energy: 0.25, elasticity: 0.2, activity: 0.15, reducedMotion: true },
  },
];

/** Minimal subset of the Web Storage API so tests can supply a fake. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'swarm.mote.presets.v1';
const NAME_RE = /^[\p{L}\p{N} ._()\-]{1,48}$/u;

export function parsePreset(raw: unknown): Preset {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (r.schema !== PRESET_SCHEMA) throw new Error(`unsupported preset schema ${String(r.schema)}`);
  if (typeof r.name !== 'string' || !NAME_RE.test(r.name)) throw new Error('preset name must be 1–48 plain characters');
  return {
    schema: PRESET_SCHEMA,
    name: r.name,
    savedAt: typeof r.savedAt === 'string' ? r.savedAt.slice(0, 32) : new Date(0).toISOString(),
    // Imported or saved presets are never "approved" by import alone.
    approved: false,
    tuning: sanitizeTuning(r.tuning),
    ...(typeof r.notes === 'string' ? { notes: r.notes.slice(0, 500) } : {}),
  };
}

export class PresetStore {
  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(): Preset[] {
    return [...APPROVED_PRESETS, ...this.saved()];
  }

  saved(): Preset[] {
    try {
      const raw = JSON.parse(this.store.getItem(KEY) ?? '[]');
      if (!Array.isArray(raw)) return [];
      return raw.flatMap((p) => {
        try {
          return [parsePreset(p)];
        } catch {
          return [];
        }
      });
    } catch {
      return [];
    }
  }

  save(name: string, tuning: MoteTuning, notes?: string): Preset {
    if (APPROVED_PRESETS.some((p) => p.name === name)) throw new Error('approved presets are read-only; choose another name');
    const preset = parsePreset({ schema: PRESET_SCHEMA, name, savedAt: this.now().toISOString(), tuning, notes });
    const others = this.saved().filter((p) => p.name !== name);
    this.write([...others, preset]);
    return preset;
  }

  remove(name: string): void {
    this.write(this.saved().filter((p) => p.name !== name));
  }

  exportJson(): string {
    return JSON.stringify(this.saved(), null, 2);
  }

  /** Import presets from JSON text; invalid entries are rejected, not repaired silently. */
  importJson(text: string): { imported: number; rejected: number } {
    const raw: unknown = JSON.parse(text);
    const items = Array.isArray(raw) ? raw : [raw];
    let rejected = 0;
    const incoming: Preset[] = [];
    for (const item of items) {
      try {
        const p = parsePreset(item);
        if (APPROVED_PRESETS.some((a) => a.name === p.name)) throw new Error('name collides with approved preset');
        incoming.push(p);
      } catch {
        rejected++;
      }
    }
    const names = new Set(incoming.map((p) => p.name));
    this.write([...this.saved().filter((p) => !names.has(p.name)), ...incoming]);
    return { imported: incoming.length, rejected };
  }

  private write(presets: Preset[]): void {
    this.store.setItem(KEY, JSON.stringify(presets));
  }
}
