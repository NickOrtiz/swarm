/** A pretend network for tests and the travel page: delay, lost messages, and devices cut off. No real one. */
export class SimNetwork {
  private queue: Array<{ due: number; from: string; to: string; message: unknown }> = [];
  private readonly cut = new Set<string>();
  private dropNext = 0;

  constructor(
    private readonly deliver: (to: string, from: string, message: unknown) => void,
    private readonly delayMs: () => number = () => 40,
    private readonly lost: () => boolean = () => false,
  ) {}

  send(now: number, from: string, to: string, message: unknown): void {
    if (this.cut.has(from) || this.cut.has(to) || this.lost()) return;
    if (this.dropNext > 0 && (message as { t?: string }).t !== 'hello') {
      this.dropNext--;
      return;
    }
    // As text, as a real connection would carry it.
    this.queue.push({ due: now + this.delayMs(), from, to, message: JSON.parse(JSON.stringify(message)) });
  }

  update(now: number): void {
    const due = this.queue.filter((q) => q.due <= now).sort((a, b) => a.due - b.due);
    this.queue = this.queue.filter((q) => q.due > now);
    for (const q of due) if (!this.cut.has(q.from) && !this.cut.has(q.to)) this.deliver(q.to, q.from, q.message);
  }

  setCut(id: string, cut: boolean): void {
    if (cut) this.cut.add(id);
    else this.cut.delete(id);
  }

  isCut(id: string): boolean {
    return this.cut.has(id);
  }

  /** Lose the next few handover messages (not the regular hellos). */
  loseNext(n: number): void {
    this.dropNext = n;
  }
}
