/**
 * One Euro filter (Casiez, Roussel & Vogel, 2012): smooths jittery tracking
 * when it moves slowly, and keeps up when it moves fast. Deterministic.
 */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;

  constructor(
    private readonly minCutoff = 1.2,
    private readonly beta = 0.6,
    private readonly dCutoff = 1,
  ) {}

  filter(value: number, dtS: number): number {
    if (this.x === null || dtS <= 0) {
      this.x = value;
      return value;
    }
    const a = (cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dtS));
    const rawDx = (value - this.x) / dtS;
    this.dx += a(this.dCutoff) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += a(cutoff) * (value - this.x);
    return this.x;
  }

  reset(): void {
    this.x = null;
    this.dx = 0;
  }
}
