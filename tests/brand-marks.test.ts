import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, planMote } from '../src/characters/mote';
import { parseBrandMark, sampleMark, type BrandMark } from '../src/culture/brand-marks';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { LocalInbox } from '../src/app/inbox';
import { World } from '../src/app/world';
import type { ExternalSource, ResearchApi } from '../src/knowledge';

// Synthetic test shapes only: no real logos in the repository.
const RINGS: BrandMark = {
  brand: 'pepsi',
  shapes: [
    { kind: 'circle', cx: 0, cy: 0, r: 1, color: '#ff0000' },
    { kind: 'circle', cx: 0, cy: 0, r: 0.5, color: 'none' },
    { kind: 'rect', x: -1, y: -0.1, w: 2, h: 0.2, color: '#0000ff' },
  ],
};

describe('brand marks: validation and sampling', () => {
  it('accepts well-formed marks and rejects anything off, whole', () => {
    expect(parseBrandMark(RINGS)).toEqual(RINGS);
    expect(parseBrandMark({ brand: 'x', shapes: [{ kind: 'stroke', points: [[0, 0], [1, 1]], width: 0.2, color: '#ffc72c' }] })).not.toBeNull();
    for (const bad of [
      null,
      'pepsi',
      { brand: 'Pepsi!', shapes: RINGS.shapes },
      { brand: 'x', shapes: [] },
      { brand: 'x', shapes: [{ kind: 'circle', cx: 0, cy: 0, r: 1, color: 'red' }] },
      { brand: 'x', shapes: [{ kind: 'script', src: 'alert(1)', color: '#ffffff' }] },
      { brand: 'x', shapes: [{ kind: 'rect', x: 0, y: 0, w: 1e9, h: 1, color: '#ffffff' }] },
      { brand: 'x', shapes: [...RINGS.shapes, { kind: 'circle', cx: Number.NaN, cy: 0, r: 1, color: '#ffffff' }] },
      { brand: 'x', shapes: Array.from({ length: 30 }, () => RINGS.shapes[0]) },
    ]) {
      expect(parseBrandMark(bad)).toBeNull();
    }
  });

  it('fills the budget closely, paints in order, and leaves cut gaps empty', () => {
    const dots = sampleMark(RINGS, 200, 1);
    expect(dots.length).toBeLessThanOrEqual(200);
    expect(dots.length).toBeGreaterThan(160);
    expect(dots.every((d) => Math.hypot(d.x, d.y) <= 1.0001)).toBe(true);
    // The hole is empty except where the bar is painted over it.
    const inHole = dots.filter((d) => Math.hypot(d.x, d.y) < 0.48);
    expect(inHole.every((d) => d.rgb[2] === 255 && Math.abs(d.y) <= 0.1001)).toBe(true);
    expect(dots.some((d) => d.rgb[0] === 255)).toBe(true);
    expect(sampleMark(RINGS, 200, 1)).toEqual(dots); // deterministic
  });
});

describe('Mote forms a mark with its own dots', () => {
  it('assigned dots go to the mark in its colours, spares fade, and all come back after', () => {
    const b = new MoteBody(4, DEFAULT_TUNING);
    b.setViewport(800, 800);
    b.perform({ requestId: 'p', kind: 'present', intensity: 0.5, reason: 't' } as never);
    for (let i = 0; i < 60; i++) b.step(16);
    const n = b.particles.length;
    const dots = sampleMark(RINGS, Math.floor(n * 0.85));
    b.setMark(dots);
    for (let i = 0; i < 150; i++) b.step(16);
    expect(b.markAmount).toBeGreaterThan(0.95);
    const c = b.center;
    const placed = b.particles.filter((p) => b.markColor(p.id));
    expect(placed.length).toBe(dots.length);
    // Each placed dot is near some mark spot.
    const near = placed.filter((p) => dots.some((d) => Math.hypot(p.x - c.x - d.x, p.y - c.y - d.y) < 0.12));
    expect(near.length / placed.length).toBeGreaterThan(0.9);
    // Spares are hidden; no dot was removed.
    expect(b.particles.length).toBe(n);
    expect(b.particles.filter((p) => !b.markColor(p.id) && p.vis > 0.2).length).toBe(0);
    // The plan draws them in the mark's colours.
    expect(planMote(b, 800, 800).dots.some((d) => d.rgb[0] > 200 && d.rgb[1] < 80 && d.rgb[2] < 80)).toBe(true);
    b.setMark(null);
    for (let i = 0; i < 200; i++) b.step(16);
    expect(b.markAmount).toBe(0);
    expect(b.particles.every((p) => p.vis > 0.9)).toBe(true);
  });
});

describe('world: a brand with a local mark', () => {
  const PEPSI: ExternalSource = {
    id: 'src-wikipedia-1234',
    provider: 'wikipedia',
    title: 'Pepsi',
    url: 'https://en.wikipedia.org/wiki/Pepsi',
    extract: 'Pepsi is a carbonated soft drink with a cola flavor, manufactured by PepsiCo.',
    truncated: false,
    license: { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    lastModified: null,
    accessed: '2026-12-11',
  };
  const make = (marks: Map<string, BrandMark>) => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const research: ResearchApi = { name: 'fake', lookup: async () => PEPSI };
    const w = new World({ seed: 9, tuning: { ...DEFAULT_TUNING }, storage, clock: () => new Date('2026-12-11T12:00:00'), brandMarks: marks, knowledge: { vault: loadFixtureVault(), inbox: new LocalInbox(storage), research } });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    w.setResearchEnabled(true);
    return w;
  };
  async function run(w: World, ms: number) {
    for (let t = 0; t < ms; t += 16) {
      w.tick(16);
      if (t % 160 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  }

  it('forms the mark while presenting, and returns to its body after', async () => {
    const w = make(new Map([['pepsi', RINGS]]));
    w.submitPrompt('tell me about pepsi');
    for (let i = 0; i < 60 && !w.brandShown; i++) await run(w, 200);
    // The colour spreads first; the logo only starts once it has (about a second).
    await run(w, 600);
    expect(w.body.markAmount).toBe(0);
    expect(w.body.tintAmount).toBeGreaterThan(0.5);
    await run(w, 1900);
    expect(w.body.markAmount).toBeGreaterThan(0.9);
    for (let i = 0; i < 100 && w.snapshot().state === 'presenting'; i++) await run(w, 500);
    await run(w, 4000);
    expect(w.body.markAmount).toBe(0);
  });

  it('without a local mark: colours only', async () => {
    const w = make(new Map());
    w.submitPrompt('tell me about pepsi');
    for (let i = 0; i < 60 && !w.brandShown; i++) await run(w, 200);
    await run(w, 1500);
    expect(w.body.tintAmount).toBeGreaterThan(0.9);
    expect(w.body.markAmount).toBe(0);
  });
});
