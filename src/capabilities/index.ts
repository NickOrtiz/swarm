import type { KeyValueStore, Receipt } from './log';
import { ActionLog } from './log';
export { ActionLog, MAX_RECEIPTS, type Receipt } from './log';

/**
 * Things Swarm can do for the owner without a language model (docs/ASSISTANT.md). A plain registry of
 * known entries, not a plugin system: input is validated, a result is reported only after the work is
 * done, and every run leaves a line in the local action log. Knows nothing about any character.
 */
export interface Outcome {
  ok: boolean;
  /** Readable, plain: what actually happened. */
  message: string;
  /** A note this run created or opened. */
  noteId?: string;
  /** Follow-ups the owner can choose, as prompts ("undo that"). */
  followUps?: ReadonlyArray<{ label: string; prompt: string }>;
}

export interface Capability<I = unknown> {
  id: string;
  title: string;
  /** What to say for it. */
  examples: readonly string[];
  /** What it touches, in the owner's words. */
  touches: string;
  /** Checks untrusted input; null refuses it. */
  parse(raw: unknown): I | null;
  /** Null when it can run here, else why not. */
  unavailable(): string | null;
  run(input: I): Promise<Outcome>;
}

export const CAPABILITY_ID = /^[a-z]+\.[a-z]+$/;

export class Capabilities {
  private readonly all = new Map<string, Capability>();
  readonly log: ActionLog;

  constructor(
    store: KeyValueStore,
    private readonly now: () => Date,
  ) {
    this.log = new ActionLog(store);
  }

  add<I>(c: Capability<I>): this {
    if (!CAPABILITY_ID.test(c.id) || this.all.has(c.id)) throw new Error(`bad or repeated capability id ${c.id}`);
    this.all.set(c.id, c as Capability);
    return this;
  }

  list(): Array<Pick<Capability, 'id' | 'title' | 'examples' | 'touches'> & { unavailable: string | null }> {
    return [...this.all.values()].map((c) => ({ id: c.id, title: c.title, examples: c.examples, touches: c.touches, unavailable: c.unavailable() }));
  }

  /** Run one. Never throws: refusals and failures are outcomes, and say so. */
  async run(id: string, raw: unknown): Promise<Outcome> {
    const c = this.all.get(id);
    if (!c) return { ok: false, message: "That isn't something I can do." };
    const why = c.unavailable();
    if (why) return { ok: false, message: why };
    const input = c.parse(raw);
    if (input === null) return { ok: false, message: "I couldn't make sense of that, so I did nothing." };
    let out: Outcome;
    try {
      out = await c.run(input);
    } catch {
      out = { ok: false, message: `“${c.title}” failed.` };
    }
    const line: Receipt = { at: this.now().toISOString(), id, ok: out.ok };
    if (!id.startsWith('log.')) this.log.add(line);
    return out;
  }
}
