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

describe('searching its own notes, Mote becomes the brain (retrieval)', () => {
  const step = (b: MoteBody, ms: number) => {
    for (let t = 0; t < ms; t += 16) b.step(16);
  };
  function searcher() {
    const body = new MoteBody(3);
    body.setViewport(1200, 800);
    body.setSearchForm(brainPoints(body.particles.length));
    return body;
  }
  const discover = { requestId: 'd', kind: 'discover', intensity: 0.8, referenceId: 'note-a', alternates: 2, mock: true } as const;

  it('the brain forms quickly while finders hop through it, from brain dot to brain dot', () => {
    const body = searcher();
    body.perform({ requestId: 's', kind: 'search', intensity: 0.6, mock: true });
    step(body, 900);
    expect(body.object3DAmount).toBeGreaterThan(0.9);
    const finders = body.finding;
    expect(finders.length).toBe(10);
    for (const id of finders) expect(body.particles[id]!.vis).toBeGreaterThan(0.8); // never tucked away
    const brainDots = new Set(body.object3DEdges().flat());
    const touched = new Set<number>();
    let moved = 0;
    for (let f = 0; f < 100; f++) {
      const prev = finders.map((id) => ({ x: body.particles[id]!.x, y: body.particles[id]!.y }));
      step(body, 16);
      finders.forEach((id, i) => (moved += Math.hypot(body.particles[id]!.x - prev[i]!.x, body.particles[id]!.y - prev[i]!.y)));
      body.particles.filter((p) => p.spark > 0.5).forEach((p) => touched.add(p.id));
    }
    expect(touched.size).toBeGreaterThan(15);
    // The spots being checked are the brain's own dots (folds, cerebellum, stem) or its outline.
    const onBrain = [...touched].filter((id) => brainDots.has(id) || body.particles[id]!.vis > 0.8);
    expect(onBrain.length).toBe(touched.size);
    expect(moved / finders.length).toBeGreaterThan(0.8);
    // It spans the brain, wider than Mote at rest.
    const xs = body.particles.filter((p) => p.vis > 0.5).map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(2.2);
  });

  it('thoughts fire while it searches: more pulses than the quiet brain', () => {
    const sparks = (body: MoteBody, frames: number) => {
      let n = 0;
      for (let f = 0; f < frames; f++) {
        step(body, 16);
        body.object3DDetail = false;
        const base = planMote(body, 1200, 800).dots.length;
        body.object3DDetail = true;
        n += planMote(body, 1200, 800).dots.slice(base).filter((d) => d.glowR > d.r * 4.5 && d.alpha > 0.15).length;
      }
      return n;
    };
    const busy = searcher();
    busy.perform({ requestId: 's', kind: 'search', intensity: 0.6, mock: true });
    step(busy, 900);
    expect(busy.object3DBusy).toBeGreaterThan(0.9);
    const quiet = new MoteBody(3);
    quiet.setViewport(1200, 800);
    quiet.setObject3D(brainPoints(quiet.particles.length));
    step(quiet, 900);
    expect(quiet.object3DBusy).toBe(0);
    expect(sparks(busy, 200)).toBeGreaterThan(sparks(quiet, 200) * 1.5);
  });

  it('found: the finders circle the answer inside the brain, then the brain lets go as it is drawn into the centre', () => {
    const body = searcher();
    body.perform({ requestId: 's', kind: 'search', intensity: 0.6, mock: true });
    step(body, 1500);
    const finders = body.finding;
    body.perform(discover);
    step(body, 16);
    const id = body.highlightId;
    expect(id).toBe(body.knowledgeDot('note-a')); // the same dot that holds that note
    const at = () => body.particles[id]!;
    const spread = () => finders.reduce((s, f) => s + Math.hypot(body.particles[f]!.x - at().x, body.particles[f]!.y - at().y), 0) / finders.length;
    const startSpread = spread();
    step(body, 700);
    expect(body.object3DAmount).toBeGreaterThan(0.8); // still the brain while they gather
    expect(spread()).toBeLessThan(Math.min(0.3, startSpread * 0.5));
    step(body, 1300);
    expect(Math.hypot(at().x - body.center.x, at().y - body.center.y)).toBeLessThan(0.2);
    step(body, 1500);
    expect(body.object3DAmount).toBe(0); // Mote again, holding the answer
    expect(body.finding).toEqual([]);
    expect(body.particles.filter((p) => p.vis < 0.5)).toHaveLength(0);
    expect(body.camera.zoom).toBeLessThan(1.01);
  });

  it('nothing found: the brain lets go too, with no fake highlight', () => {
    const body = searcher();
    body.perform({ requestId: 's', kind: 'search', intensity: 0.6, mock: true });
    step(body, 1200);
    body.perform({ requestId: 'n', kind: 'discover', intensity: 0.5, durationMs: 2600, variant: 'none', mock: true });
    step(body, 600);
    expect(body.object3DAmount).toBeGreaterThan(0.5); // the finders give up first, then the brain lets go
    step(body, 3000);
    expect(body.highlightId).toBe(-1);
    expect(body.object3DAmount).toBe(0);
  });

  it('searching outside its notes (feelers) keeps Mote as itself', () => {
    const body = searcher();
    body.perform({ requestId: 'x', kind: 'search', intensity: 0.6, variant: 'external', mock: true });
    step(body, 1500);
    expect(body.object3DAmount).toBe(0);
  });

  it('asked to be a brain, it stays one through a search and after', () => {
    const body = searcher();
    body.setObject3D(brainPoints(body.particles.length));
    step(body, 1000);
    body.perform({ requestId: 's', kind: 'search', intensity: 0.6, mock: true });
    step(body, 1000);
    body.perform(discover);
    step(body, 3500);
    expect(body.object3DAmount).toBeGreaterThan(0.95);
  });
});

describe('saving: the note is filed into the brain', () => {
  const step = (b: MoteBody, ms: number) => {
    for (let t = 0; t < ms; t += 16) b.step(16);
  };
  function body() {
    const b = new MoteBody(3);
    b.setViewport(1200, 800);
    b.setSearchForm(brainPoints(b.particles.length));
    b.perform({ requestId: 'awake', kind: 'idle', intensity: 0.3 }); // awake and idle (a new body sleeps)
    step(b, 200);
    return b;
  }

  it('the brain forms, the dot comes in glowing at the front, settles on a fold with a ripple, and the brain lets go', () => {
    const b = body();
    const id = b.knowledgeDot('inbox-theremin');
    b.fileAway(id);
    const dot = () => b.particles[id]!;
    let closest = Infinity;
    let depth = -1;
    for (let t = 0; t < 700; t += 16) {
      b.step(16);
      const d = Math.hypot(dot().x - b.center.x, dot().y - b.center.y + 0.15);
      if (d < closest) [closest, depth] = [d, dot().depth];
    }
    expect(b.filingDot?.id).toBe(id);
    expect(closest).toBeLessThan(0.3); // it comes in at the front, centre
    expect(depth).toBeGreaterThan(0.5); // nearest the viewer
    step(b, 100);
    expect(b.object3DAmount).toBeGreaterThan(0.85);
    expect(b.object3DBusy).toBeGreaterThan(0); // a few signals while it travels
    step(b, 700); // ~1.5 s: settled
    expect(dot().vis).toBeGreaterThan(0.8);
    const others = b.particles.filter((p) => p.id !== id && p.vis > 0.5);
    const nearest = Math.min(...others.map((p) => Math.hypot(p.x - dot().x, p.y - dot().y)));
    expect(nearest).toBeLessThan(0.25); // on a fold, among the brain's dots
    step(b, 250);
    expect(b.particles.filter((p) => p.spark > 0.3).length).toBeGreaterThan(5); // the ripple runs out from it
    expect(b.object3DBusy).toBeGreaterThan(0.5); // signals burst along the folds
    step(b, 2500);
    expect(b.object3DAmount).toBe(0);
    expect(b.filingDot).toBeNull();
    expect(b.particles.filter((p) => p.vis < 0.5)).toHaveLength(0);
  });

  it('waits for a quiet moment: never over an answer being presented', () => {
    const b = body();
    b.perform({ requestId: 'p', kind: 'present', intensity: 0.7, durationMs: 2500, message: 'Saved', mock: true });
    step(b, 100);
    b.fileAway(b.knowledgeDot('n1'));
    let during = 0;
    for (let t = 0; t < 2000; t += 16) {
      b.step(16);
      during = Math.max(during, b.object3DAmount);
    }
    expect(during).toBe(0);
    b.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
    step(b, 1000);
    expect(b.object3DAmount).toBeGreaterThan(0.5);
  });

  it('asleep, it waits; if no quiet moment comes, the save still shows as a ripple', () => {
    const b = new MoteBody(3);
    b.setViewport(1200, 800);
    b.setSearchForm(brainPoints(b.particles.length));
    step(b, 200);
    b.fileAway(b.knowledgeDot('n1'));
    step(b, 2000);
    expect(b.object3DAmount).toBe(0); // no brain while asleep
    step(b, 18100);
    expect(b.particles.filter((p) => p.spark > 0.2).length).toBeGreaterThan(3);
  });

  it('without a search form, saving is the ripple it always was', () => {
    const b = new MoteBody(3);
    b.setViewport(1200, 800);
    step(b, 200);
    b.fileAway(b.knowledgeDot('n1'));
    step(b, 300);
    expect(b.object3DAmount).toBe(0);
    expect(b.particles.filter((p) => p.spark > 0.3).length).toBeGreaterThan(3);
  });
});
