import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, renderMote, sanitizeTuning, type MoteTuning } from '../src/characters/mote';

/** Minimal recording stand-in for a 2D context (headless; no DOM). */
function stubCtx() {
  const rec = { lines: 0, fills: [] as string[] };
  const grad = { addColorStop() {} };
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get: (t, k) => {
      if (k === 'createRadialGradient') return () => grad;
      if (k === 'lineTo') return () => void rec.lines++;
      if (k === 'fill') return () => void rec.fills.push(String(t.fillStyle));
      return k in t ? t[k as string] : () => undefined;
    },
    set: (t, k, v) => ((t[k as string] = v), true),
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, rec };
}

function settled(tuning: Partial<MoteTuning> = {}, intent: Parameters<MoteBody['perform']>[0] = { requestId: 'i', kind: 'idle', intensity: 0.3 }) {
  const body = new MoteBody(1, { ...DEFAULT_TUNING, ...tuning });
  body.setViewport(1000, 700);
  body.perform(intent);
  for (let i = 0; i < 200; i++) body.step(16);
  return body;
}

describe('Mote look (render only)', () => {
  it('links neighbouring dots, and none when links = 0', () => {
    const on = stubCtx();
    renderMote(on.ctx, settled(), 1000, 700);
    expect(on.rec.lines).toBeGreaterThan(150);
    const off = stubCtx();
    renderMote(off.ctx, settled({ links: 0 }), 1000, 700);
    expect(off.rec.lines).toBe(0);
  });

  it('colour variety: mostly white/blue-white, a few orchid / mint dots (brand), none at 0', () => {
    const neon = (colors: number) => {
      const { ctx, rec } = stubCtx();
      renderMote(ctx, settled({ colors }), 1000, 700);
      return rec.fills.filter((f) => f.startsWith('rgba(233, 163, 221') || f.startsWith('rgba(115, 234, 197')).length;
    };
    expect(neon(0)).toBe(0);
    const n = neon(1);
    expect(n).toBeGreaterThan(5);
    expect(n).toBeLessThan(DEFAULT_TUNING.density * 0.15);
  });

  it('render settings never change physics', () => {
    const a = settled({ glow: 0, links: 0, colors: 0 });
    const b = settled({ glow: 1, links: 1, colors: 1 });
    expect(a.particles.map((p) => [p.x, p.y])).toEqual(b.particles.map((p) => [p.x, p.y]));
  });

  it('older saved tunings without look keys get the defaults', () => {
    const { glow, links, colors, ...old } = DEFAULT_TUNING;
    expect(sanitizeTuning({ ...old, glow: 'x' })).toMatchObject({ glow, links, colors });
  });
});
