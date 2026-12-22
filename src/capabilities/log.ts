/** The local action log: when, which capability, whether it worked. Never the input or any note text. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Receipt {
  at: string;
  id: string;
  ok: boolean;
}

const KEY = 'swarm.actions.v1';
export const MAX_RECEIPTS = 200;

export class ActionLog {
  constructor(private readonly store: KeyValueStore) {}

  /** Newest last. Anything malformed is dropped. */
  list(): Receipt[] {
    try {
      const raw = JSON.parse(this.store.getItem(KEY) ?? '[]') as unknown;
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((r): r is Receipt => typeof r?.at === 'string' && !Number.isNaN(Date.parse(r.at)) && typeof r.id === 'string' && typeof r.ok === 'boolean')
        .map(({ at, id, ok }) => ({ at, id, ok }))
        .slice(-MAX_RECEIPTS);
    } catch {
      return [];
    }
  }

  add(r: Receipt): void {
    try {
      this.store.setItem(KEY, JSON.stringify([...this.list(), r].slice(-MAX_RECEIPTS)));
    } catch {
      /* storage full: the action itself still stands */
    }
  }

  clear(): void {
    this.store.setItem(KEY, '[]');
  }
}
