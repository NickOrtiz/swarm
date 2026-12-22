import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, planMote } from '../src/characters/mote';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { LocalInbox } from '../src/app/inbox';
import { World } from '../src/app/world';
import type { BrandMark } from '../src/culture/brand-marks';
import type { ExpressionIntent } from '../src/core';
import type { ExternalSource } from '../src/knowledge';

/** Mote as a universe of its own knowledge: retrieval is light moving through it, never a camera move. */
const step = (b: MoteBody, ms: number) => {
  for (let t = 0; t < ms; t += 16) b.step(16);
};
const body = () => {
  const b = new MoteBody(6, DEFAULT_TUNING);
  b.setViewport(800, 800);
  return b;
};
const intent = (i: Partial<ExpressionIntent>) => ({ requestId: 'r', intensity: 0.6, ...i }) as ExpressionIntent;

describe('reaching outward and bringing something back', () => {
  it('research: a few feeler dots stretch out of the body; one comes back carrying the source', () => {
    const b = body();
    b.perform(intent({ kind: 'search', variant: 'external' }));
    step(b, 1500);
    const feelers = b.reaching;
    expect(feelers.length).toBe(7);
    const c = b.center;
    for (const id of feelers) {
      const p = b.particles[id]!;
      expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeGreaterThan(Math.hypot(p.hx, p.hy) + 0.8);
    }
    b.perform(intent({ kind: 'discover', referenceId: 'src-wikipedia-42' }));
    step(b, 16);
    expect(feelers).toContain(b.highlightId); // the one that went out
    const out = b.particles[b.highlightId]!;
    const far = Math.hypot(out.x - b.center.x, out.y - b.center.y);
    step(b, 2000);
    const back = b.particles[b.highlightId]!;
    expect(Math.hypot(back.x - b.center.x, back.y - b.center.y)).toBeLessThan(far - 0.6);
    expect(b.reaching).toEqual([]);
  });

  it('the number of dots never changes', () => {
    const b = body();
    const n = b.particles.length;
    for (const k of [intent({ kind: 'search', variant: 'external' }), intent({ kind: 'discover', referenceId: 'src-wikipedia-1' })]) {
      b.perform(k);
      step(b, 1500);
      expect(b.particles.length).toBe(n);
    }
  });
});

describe('ripples and spreading colour', () => {
  it('a ripple starts at one dot and travels outward, then fades', () => {
    const b = body();
    step(b, 300);
    const from = b.knowledgeDot('inbox-pepsi');
    b.ripple(from);
    const o = b.particles[from]!;
    const dist = (id: number) => Math.hypot(b.particles[id]!.x - o.x, b.particles[id]!.y - o.y);
    const meanLitDistance = () => {
      const lit = b.particles.filter((p) => p.spark > 0.3);
      return lit.reduce((s, p) => s + dist(p.id), 0) / (lit.length || 1);
    };
    step(b, 160);
    const early = meanLitDistance();
    step(b, 500);
    const later = meanLitDistance();
    expect(later).toBeGreaterThan(early + 0.4);
    step(b, 1200);
    expect(b.particles.every((p) => p.spark === 0)).toBe(true);
  });

  it('a tint spreads from the dot holding the answer: near dots first', () => {
    const b = body();
    step(b, 300);
    const origin = b.knowledgeDot('note-x');
    b.setTint([{ rgb: [255, 0, 0], weight: 1 }], origin);
    step(b, 250);
    const o = b.particles[origin]!;
    const byDist = [...b.particles].sort((p, q) => Math.hypot(p.hx - o.hx, p.hy - o.hy) - Math.hypot(q.hx - o.hx, q.hy - o.hy));
    const near = byDist.slice(0, 20).reduce((s, p) => s + b.tintAmountOf(p.id), 0) / 20;
    const far = byDist.slice(-20).reduce((s, p) => s + b.tintAmountOf(p.id), 0) / 20;
    expect(near).toBeGreaterThan(far + 0.2);
    step(b, 2000);
    expect(b.particles.every((p) => b.tintAmountOf(p.id) > 0.95)).toBe(true);
  });
});

describe('no flash from retrieval to the answer (the camera never moves)', () => {
  const SRC: ExternalSource = {
    id: 'src-wikipedia-1234',
    provider: 'wikipedia',
    title: 'Pepsi',
    url: 'https://en.wikipedia.org/wiki/Pepsi',
    extract: 'Pepsi is a carbonated soft drink with a cola flavor, manufactured by PepsiCo.',
    truncated: false,
    license: { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    lastModified: null,
    accessed: '2026-12-12',
  };
  const DISC: BrandMark = { brand: 'pepsi', shapes: [{ kind: 'circle', cx: 0, cy: 0, r: 1, color: '#c9002b' }] };

  it('Mote’s total light stays steady through search, discovery and the brand mark', async () => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const w = new World({ seed: 9, tuning: { ...DEFAULT_TUNING }, storage, brandMarks: new Map([['pepsi', DISC]]), knowledge: { vault: loadFixtureVault(), inbox: new LocalInbox(storage), research: { name: 'f', lookup: async () => SRC } } });
    w.setViewport(800, 800);
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 300; i++) w.tick(16);
    w.setResearchEnabled(true);
    // Everything drawn: dot cores and glows, links, the result dot's halo and core, the aura.
    const light = () => {
      const plan = planMote(w.body, 800, 800);
      const dots = plan.dots.reduce((a, d) => a + d.alpha * d.r * d.r + (d.glowAlpha * d.glowR * d.glowR) / 30, 0);
      const links = plan.links.buckets.reduce((a, k) => a + (k.alpha * k.segs.length) / 4, 0);
      const r = plan.result;
      const result = r ? r.core.alpha * r.core.r ** 2 + (r.halo ? (r.halo.alpha * r.halo.r ** 2) / 30 : 0) : 0;
      return dots + links + result + (plan.aura ? plan.aura.alpha * 1000 : 0);
    };
    const visible = () => w.body.particles.reduce((a, p) => a + p.vis, 0) / w.body.particles.length;
    const resting = light();
    w.submitPrompt('tell me about pepsi');
    let max = 0;
    let maxZoom = 1;
    let prev = resting;
    let jump = 0;
    let presentedAt = -1;
    let atPresent = 0;
    let minAfter = Infinity;
    let minVisible = 1;
    for (let t = 0; t < 16000; t += 16) {
      w.tick(16);
      if (t % 160 === 0) await new Promise((r) => setTimeout(r, 0));
      const l = light();
      max = Math.max(max, l);
      jump = Math.max(jump, Math.abs(l - prev) / prev);
      prev = l;
      maxZoom = Math.max(maxZoom, w.body.camera.zoom);
      if (presentedAt < 0 && w.snapshot().state === 'presenting') {
        presentedAt = t;
        atPresent = l;
      }
      if (presentedAt >= 0 && t - presentedAt < 3000) {
        minAfter = Math.min(minAfter, l);
        minVisible = Math.min(minVisible, visible());
      }
    }
    expect(w.brandShown).toBeNull(); // the whole moment played out
    expect(maxZoom).toBeLessThan(1.01);
    expect(max / resting).toBeLessThan(1.8); // was ~4× with the zoom
    expect(jump).toBeLessThan(0.12); // no frame-to-frame flash
    // No dip on the way into the logo: the dots never half-form a caption and blink out first.
    expect(minAfter / atPresent).toBeGreaterThan(0.75);
    expect(minVisible).toBeGreaterThan(0.75);
  }, 15_000); // a long world simulation: near the 5 s default under a full parallel run
});
