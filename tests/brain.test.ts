import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, planMote } from '../src/characters/mote';
import { brainPoints } from '../src/characters/mote/embodiment/objects3d';
import { World } from '../src/app/world';

describe('the brain (3D object, prototype)', () => {
  it('is a deterministic point set: two hemispheres with a gap, longer than wide', () => {
    const a = brainPoints(255);
    expect(a).toHaveLength(255);
    expect(brainPoints(255)).toEqual(a);
    const left = a.filter((q) => q.x < -0.05).length;
    const right = a.filter((q) => q.x > 0.05).length;
    expect(Math.abs(left - right) / a.length).toBeLessThan(0.12);
    // The fissure: almost nothing on the midline along the top.
    expect(a.filter((q) => Math.abs(q.x) < 0.05 && q.y > 0.2).length).toBeLessThanOrEqual(2);
    const span = (k: 'x' | 'y' | 'z') => Math.max(...a.map((q) => q[k])) - Math.min(...a.map((q) => q[k]));
    expect(span('z')).toBeGreaterThan(span('x'));
    expect(span('x')).toBeGreaterThan(span('y'));
  });

  it('Mote becomes it from its own dots, it turns with depth, and it lets go', () => {
    const body = new MoteBody(3);
    body.setViewport(1200, 800);
    for (let i = 0; i < 30; i++) body.step(16);
    const restW = Math.max(...body.particles.map((p) => p.x)) - Math.min(...body.particles.map((p) => p.x));
    body.setObject3D(brainPoints(Math.floor(body.particles.length * 0.85)));
    for (let i = 0; i < 190; i++) body.step(16);
    expect(body.object3DAmount).toBeGreaterThan(0.95);
    const shown = body.particles.filter((p) => p.vis > 0.5);
    expect(shown.length).toBeGreaterThan(body.particles.length * 0.8);
    expect(body.particles.filter((p) => p.vis < 0.2).length).toBeGreaterThan(body.particles.length * 0.1); // spares tucked away
    const depths = shown.map((p) => p.depth);
    expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(1.2); // near and far sides
    const w = Math.max(...shown.map((p) => p.x)) - Math.min(...shown.map((p) => p.x));
    expect(w).toBeGreaterThan(restW);
    // Its folds are drawn as lines: short ones, between dots of the brain itself.
    const edges = body.object3DEdges();
    expect(edges.length).toBeGreaterThan(150);
    for (const [i, j] of edges) {
      expect(body.particles[i]!.vis).toBeGreaterThan(0.5);
      expect(Math.hypot(body.particles[i]!.x - body.particles[j]!.x, body.particles[i]!.y - body.particles[j]!.y)).toBeLessThan(0.45);
    }
    // It turns: the same dot moves while the shape stays put.
    const before = body.particles.map((p) => ({ x: p.x, y: p.y }));
    for (let i = 0; i < 120; i++) body.step(16);
    const moved = body.particles.filter((p, i) => p.vis > 0.5 && Math.hypot(p.x - before[i]!.x, p.y - before[i]!.y) > 0.08).length;
    expect(moved).toBeGreaterThan(shown.length * 0.5);
    body.setObject3D(null);
    for (let i = 0; i < 250; i++) body.step(16);
    expect(body.object3DAmount).toBe(0);
    expect(body.object3DEdges()).toEqual([]);
    expect(body.particles.filter((p) => p.vis < 0.5).length).toBe(0); // everyone back
  });

  function world() {
    const m = new Map<string, string>();
    const w = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) } });
    w.setViewport(1200, 800);
    w.dispatch({ type: 'command.wake' });
    return w;
  }

  it('“show me your brain” shows it locally (no request, nothing logged); “hide your brain” ends it', () => {
    const w = world();
    expect(w.submitPrompt('Show me your brain!')).toBeNull();
    expect(w.brainShown).toBe(true);
    expect(w.conversation).toHaveLength(0);
    expect(w.submitPrompt('hide your brain')).toBeNull();
    expect(w.brainShown).toBe(false);
    w.submitPrompt('brain mode');
    expect(w.brainShown).toBe(true);
    w.submitPrompt('stop being a brain');
    expect(w.brainShown).toBe(false);
    for (const on of ['brain', 'show brain', 'Can you become a brain?', 'turn into a brain please', 'Mote, brain mode', 'hey mote show the brain!']) {
      w.showBrain(false);
      expect(w.submitPrompt(on), on).toBeNull();
      expect(w.brainShown, on).toBe(true);
    }
    for (const off of ['hide the brain', 'no more brain', 'brain off', 'end brain mode']) {
      w.showBrain(true);
      w.submitPrompt(off);
      expect(w.brainShown, off).toBe(false);
    }
    expect(w.conversation).toHaveLength(0);
  });

  it('only the whole phrase: questions about the brain or the second brain are asked as usual', () => {
    const w = world();
    w.submitPrompt('what is in my second brain about cats');
    expect(w.brainShown).toBe(false);
    expect(w.conversation.length).toBeGreaterThan(0);
    w.submitPrompt('how does the brain store memories');
    expect(w.brainShown).toBe(false);
    for (const q of ['brain teasers for kids', 'show me notes about the brain', 'is my brain tired', 'what does a brain look like']) {
      w.submitPrompt(q);
      expect(w.brainShown, q).toBe(false);
    }
  });

  it('privacy stop and sleep end it', () => {
    const w = world();
    w.showBrain(true);
    w.dispatch({ type: 'privacy.stop' });
    expect(w.brainShown).toBe(false);
    w.showBrain(true);
    expect(w.brainShown).toBe(false); // not while stopped
    w.dispatch({ type: 'privacy.resume' });
    w.showBrain(true);
    w.dispatch({ type: 'command.sleep' });
    expect(w.brainShown).toBe(false);
  });
});

describe('the brain’s detail layer (beads and pulses, prototype)', () => {
  function formed() {
    const body = new MoteBody(3);
    body.setViewport(1200, 800);
    body.setObject3D(brainPoints(body.particles.length));
    for (let i = 0; i < 200; i++) body.step(16);
    return body;
  }
  /** The detail layer's pulses: extra dots (after Mote's own) with the wide glow; beads glow 3×. */
  const sparksOf = (body: MoteBody) => {
    body.object3DDetail = false;
    const n = planMote(body, 1200, 800).dots.length;
    body.object3DDetail = true;
    return planMote(body, 1200, 800).dots.slice(n).filter((d) => d.glowR > d.r * 4.5);
  };

  it('adds light on the lines, not particles: off draws only Mote’s own dots', () => {
    const body = formed();
    body.object3DDetail = false;
    const off = planMote(body, 1200, 800);
    body.object3DDetail = true;
    const on = planMote(body, 1200, 800);
    expect(body.particles).toHaveLength(DEFAULT_TUNING.density);
    expect(on.dots.length - off.dots.length).toBeGreaterThan(body.object3DEdges().length * 2 - 5);
    // Restrained: beads are smaller and fainter than Mote's dots.
    const own = Math.max(...off.dots.map((d) => d.r));
    const extra = on.dots.slice(off.dots.length).filter((d) => d.glowR < d.r * 4.5);
    expect(Math.max(...extra.map((d) => d.r))).toBeLessThan(own);
    expect(Math.max(...extra.map((d) => d.alpha))).toBeLessThan(0.7);
  });

  it('pulses run along the lines now and then (not constantly), and repeat exactly', () => {
    const body = formed();
    let withSpark = 0;
    const frames = 900;
    const sample: string[] = [];
    for (let f = 0; f < frames; f++) {
      body.step(16);
      const sparks = sparksOf(body);
      if (sparks.some((d) => d.alpha > 0.15)) withSpark++;
      if (f % 50 === 0) sample.push(sparks.map((d) => `${d.x.toFixed(1)},${d.y.toFixed(1)}`).join(' '));
    }
    expect(withSpark).toBeGreaterThan(frames * 0.2);
    expect(withSpark).toBeLessThan(frames * 0.8); // quiet stretches between them
    const again = formed();
    const replay: string[] = [];
    for (let f = 0; f < frames; f++) {
      again.step(16);
      if (f % 50 === 0) replay.push(sparksOf(again).map((d) => `${d.x.toFixed(1)},${d.y.toFixed(1)}`).join(' '));
    }
    expect(replay).toEqual(sample);
  });

  it('“brain details off/on” switches it, locally', () => {
    const m = new Map<string, string>();
    const w = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) } });
    expect(w.brainDetail).toBe(true);
    expect(w.submitPrompt('brain details off')).toBeNull();
    expect(w.brainDetail).toBe(false);
    w.submitPrompt('Brain detail on.');
    expect(w.brainDetail).toBe(true);
    expect(w.conversation).toHaveLength(0);
  });
});
