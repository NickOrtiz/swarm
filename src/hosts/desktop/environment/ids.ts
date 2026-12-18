/**
 * Opaque ids for the session: the platform's own handles (a Hyprland address, a macOS window number)
 * stay inside the adapter; the environment only ever sees "w1", "w2", … in first-seen order.
 */
export class OpaqueIds {
  private readonly map = new Map<string, string>();
  private n = 0;

  constructor(private readonly prefix: string) {}

  of(handle: string | number): string {
    const key = String(handle);
    let id = this.map.get(key);
    if (!id) {
      id = `${this.prefix}${++this.n}`;
      this.map.set(key, id);
    }
    return id;
  }

  /** Forget handles no longer present (closed windows), so the map doesn't grow all day. */
  keepOnly(handles: Iterable<string | number>): void {
    const keep = new Set([...handles].map(String));
    for (const k of this.map.keys()) if (!keep.has(k)) this.map.delete(k);
  }
}
