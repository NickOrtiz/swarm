import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { objectPoints } from '../src/characters/mote/embodiment/objects3d';
import { loadFixtureVault } from '../src/app/fixture-vault';
import { World } from '../src/app/world';

const step = (b: MoteBody, ms: number) => {
  for (let t = 0; t < ms; t += 16) b.step(16);
};
const awake = () => {
  const b = new MoteBody(3);
  b.setViewport(1200, 800);
  b.perform({ requestId: 'awake', kind: 'idle', intensity: 0.3 });
  step(b, 300);
  return b;
};

describe('pointing at something on screen', () => {
  it('a dotted line stretches from the edge toward the spot, the tip furthest out, and the body leans that way', () => {
    const b = awake();
    const x0 = b.center.x;
    b.pointAt({ x: 0.9, y: 0.8 });
    step(b, 1500);
    expect(b.pointing).toBeGreaterThan(0.95);
    const ids = b.pointerDots;
    expect(ids).toHaveLength(9);
    const view = (b as unknown as { view: { w: number; h: number } }).view; // world units of the surface
    const target = { x: (0.9 - 0.5) * view.w, y: (0.8 - 0.5) * view.h };
    const d = Math.hypot(target.x - b.center.x, target.y - b.center.y);
    const dir = { x: (target.x - b.center.x) / d, y: (target.y - b.center.y) / d };
    const along = ids.map((id) => {
      const p = b.particles[id]!;
      return (p.x - b.center.x) * dir.x + (p.y - b.center.y) * dir.y;
    });
    for (let i = 1; i < along.length; i++) expect(along[i]!).toBeGreaterThan(along[i - 1]!); // a line, in order
    expect(along.at(-1)!).toBeGreaterThan(1.5); // well outside the body
    expect(along.at(-1)!).toBeLessThan(d); // pointing at it, not covering it
    for (const id of ids) expect(b.particles[id]!.vis).toBeGreaterThan(0.8);
    expect(b.center.x).toBeGreaterThan(x0 + 0.05); // leaning toward it
  });

  it('let go: the dots come home; nothing to point at when the spot is on top of Mote', () => {
    const b = awake();
    b.pointAt({ x: 0.9, y: 0.8 });
    step(b, 1200);
    b.pointAt(null);
    step(b, 1500);
    expect(b.pointing).toBeLessThan(0.02);
    const near = awake();
    near.pointAt({ x: 0.5, y: 0.5 });
    step(near, 1000);
    expect(near.pointerDots).toHaveLength(0);
  });

  it('a sign stays whole: the pointer takes only dots the sign tucks away', () => {
    const plain = awake();
    const pointing = awake();
    for (const b of [plain, pointing]) b.perform({ requestId: 'r', kind: 'present', intensity: 0.6, variant: 'answer', caption: 'YES', durationMs: 6000 });
    pointing.pointAt({ x: 0.9, y: 0.8 });
    step(plain, 1500);
    step(pointing, 1500);
    const signDots = new Set(plain.particles.filter((p) => p.vis > 0.5).map((p) => p.id));
    expect(signDots.size).toBeGreaterThan(20);
    for (const id of pointing.pointerDots) expect(signDots.has(id), `dot ${id}`).toBe(false);
  });

  it('not while it is a 3D object (a prop)', () => {
    const b = awake();
    b.setObject3D(objectPoints('mug', b.particles.length));
    step(b, 800);
    b.pointAt({ x: 0.9, y: 0.8 });
    step(b, 1000);
    expect(b.pointing).toBeLessThan(0.05);
  });
});

describe('Mote points at a found note’s source card while the answer shows', () => {
  const setup = () => {
    const mem = new Map<string, string>([['swarm.mote.ritual.daily-word.v1', 'off']]);
    const w = new World({
      seed: 5,
      tuning: { ...DEFAULT_TUNING },
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
      knowledge: { vault: loadFixtureVault() },
    });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    return w;
  };

  it('points while presenting, stops when the answer is done', async () => {
    const w = setup();
    w.setSourceAnchor({ x: 0.85, y: 0.8 });
    w.submitPrompt('my audiocontext is suspended, no sound');
    await Promise.resolve();
    let pointed = 0;
    for (let t = 0; t < 8000 && w.snapshot().state !== 'presenting'; t += 16) w.tick(16);
    expect(w.conversation.at(-1)!.citations?.length).toBeGreaterThan(0);
    expect(w.pointingAtSource).toBe(true);
    for (let t = 0; t < 1500; t += 16) {
      w.tick(16);
      pointed = Math.max(pointed, w.body.pointing);
    }
    expect(pointed).toBeGreaterThan(0.5);
    for (let t = 0; t < 15_000 && w.snapshot().state === 'presenting'; t += 16) w.tick(16);
    expect(w.pointingAtSource).toBe(false);
    for (let t = 0; t < 1500; t += 16) w.tick(16);
    expect(w.body.pointing).toBeLessThan(0.05);
  });

  it('no card on screen (panel hidden): no pointing', async () => {
    const w = setup();
    w.setSourceAnchor(null);
    w.submitPrompt('my audiocontext is suspended, no sound');
    await Promise.resolve();
    for (let t = 0; t < 8000; t += 16) w.tick(16);
    expect(w.body.pointing).toBeLessThan(0.01);
  });
});
