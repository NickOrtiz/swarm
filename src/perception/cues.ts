/**
 * Cue sheets for script mode (docs/SCRIPT_MODE.md): phrases heard on-device are matched, locally,
 * against a sheet of cues, each mapped to an allowlisted local reaction. Character-independent:
 * actions are opaque strings the caller allows. Phrases are matched and dropped; nothing here
 * keeps what was heard. Pure and deterministic (time comes in from the caller).
 */

export interface Cue {
  id: string;
  /** Whole-word phrases, anywhere in what was heard; case and punctuation ignored. */
  phrases: readonly string[];
  /** `display:<library id>` or `event:<allowlisted event>`. */
  action: string;
  cooldownMs: number;
  once: boolean;
  /** This cue can't fire until the named cue has (a scene's order). */
  after?: string;
}

export interface CueSheet {
  title: string;
  minGapMs: number;
  cues: readonly Cue[];
}

const DEFAULT_COOLDOWN_MS = 8000;
const DEFAULT_GAP_MS = 2500;
const MAX_CUES = 64;
const MAX_PHRASES = 12;

/** Lowercase words only: "That's so CRINGE!" → "thats so cringe". */
export function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Parse and check a sheet (untrusted data: a file or pasted text). Actions must be in `allowed`;
 * anything malformed is reported, and the sheet is null if there are errors.
 */
export function parseCueSheet(raw: unknown, allowed: ReadonlySet<string>): { sheet: CueSheet | null; errors: string[] } {
  const errors: string[] = [];
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return { sheet: null, errors: ['Not valid JSON.'] };
    }
  }
  if (!data || typeof data !== 'object') return { sheet: null, errors: ['A cue sheet is an object with "cues".'] };
  const d = data as Record<string, unknown>;
  const title = typeof d.title === 'string' && d.title.trim() ? d.title.trim().slice(0, 80) : 'Untitled scene';
  const minGapMs = typeof d.minGapMs === 'number' && d.minGapMs >= 0 && d.minGapMs <= 60000 ? d.minGapMs : DEFAULT_GAP_MS;
  if (!Array.isArray(d.cues) || !d.cues.length) return { sheet: null, errors: ['"cues" must be a non-empty list.'] };
  if (d.cues.length > MAX_CUES) errors.push(`At most ${MAX_CUES} cues.`);
  const cues: Cue[] = [];
  const ids = new Set<string>();
  d.cues.slice(0, MAX_CUES).forEach((c, i) => {
    const at = `cue ${i + 1}`;
    if (!c || typeof c !== 'object') return void errors.push(`${at}: not an object.`);
    const o = c as Record<string, unknown>;
    const id = typeof o.id === 'string' && /^[a-z0-9-]{1,40}$/.test(o.id) ? o.id : null;
    if (!id) return void errors.push(`${at}: "id" must be 1–40 lowercase letters, digits or dashes.`);
    if (ids.has(id)) return void errors.push(`${at}: duplicate id "${id}".`);
    ids.add(id);
    const phrases = Array.isArray(o.phrases) ? o.phrases.filter((p): p is string => typeof p === 'string').map(normalizePhrase).filter(Boolean).slice(0, MAX_PHRASES) : [];
    if (!phrases.length) return void errors.push(`${id}: needs at least one phrase.`);
    const action = typeof o.action === 'string' ? o.action : '';
    if (!allowed.has(action)) return void errors.push(`${id}: action "${action}" is not allowed.`);
    const cooldownMs = typeof o.cooldownMs === 'number' && o.cooldownMs >= 0 && o.cooldownMs <= 3600000 ? o.cooldownMs : DEFAULT_COOLDOWN_MS;
    const after = typeof o.after === 'string' ? o.after : undefined;
    cues.push({ id, phrases, action, cooldownMs, once: o.once === true, ...(after ? { after } : {}) });
  });
  for (const c of cues) if (c.after && !ids.has(c.after)) errors.push(`${c.id}: "after" names an unknown cue "${c.after}".`);
  return errors.length ? { sheet: null, errors } : { sheet: { title, minGapMs, cues }, errors };
}

/** Matches heard phrases against a sheet, with cooldowns, a gap between reactions, `once` and `after`. */
export class CueMatcher {
  private lastFired = new Map<string, number>();
  private lastAny = -Infinity;

  constructor(readonly sheet: CueSheet) {}

  /** The cue a phrase fires now, or null. The phrase itself is not kept. */
  hear(text: string, nowMs: number): Cue | null {
    const heard = ` ${normalizePhrase(text)} `;
    if (heard.trim() === '' || nowMs - this.lastAny < this.sheet.minGapMs) return null;
    let best: { cue: Cue; at: number } | null = null;
    for (const cue of this.sheet.cues) {
      const last = this.lastFired.get(cue.id);
      if (last !== undefined && (cue.once || nowMs - last < cue.cooldownMs)) continue;
      if (cue.after && !this.lastFired.has(cue.after)) continue;
      for (const p of cue.phrases) {
        const at = heard.indexOf(` ${p} `);
        // The earliest phrase in what was heard wins; the longer one at the same place.
        if (at >= 0 && (!best || at < best.at || (at === best.at && p.length > (best.cue.phrases.find((q) => heard.indexOf(` ${q} `) === at)?.length ?? 0)))) best = { cue, at };
      }
    }
    if (!best) return null;
    this.lastFired.set(best.cue.id, nowMs);
    this.lastAny = nowMs;
    return best.cue;
  }

  /** Start the scene over: every cue can fire again. */
  reset(): void {
    this.lastFired.clear();
    this.lastAny = -Infinity;
  }
}
