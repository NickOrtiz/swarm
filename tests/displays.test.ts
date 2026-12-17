import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SYMBOLS } from '../src/core';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { moteDisplays } from '../src/characters/mote/displays';
import { objectPoints, OBJECTS } from '../src/characters/mote/embodiment/objects3d';
import { World } from '../src/app/world';
// @ts-expect-error: a plain Node script, no type declarations
import { modelPoints, parseObj } from '../scripts/obj-to-points.mjs';

type P = { x: number; y: number; z: number; line?: number };

describe('the display library', () => {
  const all = moteDisplays();

  it('lists every face, sign, 3D object and ritual once, each with what review needs', () => {
    expect(new Set(all.map((d) => d.id)).size).toBe(all.length);
    for (const s of SYMBOLS) expect(all.some((d) => d.id === `face-${s}` || d.id === `sign-${s}`), s).toBe(true);
    expect(all.find((d) => d.id === 'object-brain')).toMatchObject({ status: 'approved', decided: '2026-12-16' });
    expect(all.find((d) => d.id === 'object-mug')).toMatchObject({ status: 'approved', decided: '2026-12-16' });
    expect(all.find((d) => d.id === 'ritual-filing')).toMatchObject({ status: 'approved', decided: '2026-12-16' });
    for (const d of all) {
      expect(d.text.length, d.id).toBeGreaterThan(8);
      expect(d.provenance, d.id).toBeTruthy();
      expect(d.reducedMotion, d.id).toBeTruthy();
    }
  });

  it('converted objects load, and fit the dots', () => {
    expect(OBJECTS.has('mug')).toBe(true);
    const mug = objectPoints('mug', 300)!;
    expect(mug.length).toBeLessThanOrEqual(300);
    expect(mug.filter((q) => q.line).length).toBeGreaterThan(mug.length * 0.6);
    expect(objectPoints('mug', 120)!.length).toBeLessThanOrEqual(120);
    expect(objectPoints('nope', 300)).toBeNull();
  });
});

describe('the model converter (scripts/obj-to-points.mjs)', () => {
  const CUBE = ['v -1 -1 -1', 'v 1 -1 -1', 'v 1 1 -1', 'v -1 1 -1', 'v -1 -1 1', 'v 1 -1 1', 'v 1 1 1', 'v -1 1 1', 'f 1 2 3 4', 'f 5 8 7 6', 'f 1 5 6 2', 'f 2 6 7 3', 'f 3 7 8 4', 'f 4 8 5 1'].join('\n');

  it('a cube: its 12 sharp edges become evenly dotted lines, centred and scaled to ±1', () => {
    const pts: P[] = modelPoints(parseObj(CUBE), { budget: 100, surface: 0.2 });
    expect(pts).toHaveLength(100);
    const lines = pts.filter((p) => p.line);
    expect(lines.length).toBeGreaterThanOrEqual(76);
    // Every line dot sits on an edge of the cube: two coordinates at ±1.
    for (const p of lines) expect([p.x, p.y, p.z].filter((v) => Math.abs(Math.abs(v) - 1) < 1e-3).length, JSON.stringify(p)).toBeGreaterThanOrEqual(2);
    expect(new Set(lines.map((p) => p.line)).size).toBe(1); // one connected wireframe
    expect(Math.max(...pts.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))))).toBeLessThanOrEqual(1.0001);
    expect(modelPoints(parseObj(CUBE), { budget: 100 })).toEqual(pts); // deterministic
  });

  it('smooth faces are not lines: a fine cylinder keeps only its rims', () => {
    const n = 24;
    const v: string[] = [];
    const f: string[] = [];
    for (let i = 0; i < n; i++) v.push(`v ${Math.cos((i / n) * 2 * Math.PI)} 0 ${Math.sin((i / n) * 2 * Math.PI)}`, `v ${Math.cos((i / n) * 2 * Math.PI)} 2 ${Math.sin((i / n) * 2 * Math.PI)}`);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      f.push(`f ${2 * i + 1} ${2 * j + 1} ${2 * j + 2} ${2 * i + 2}`);
    }
    const pts: P[] = modelPoints(parseObj([...v, ...f].join('\n')), { budget: 120 });
    for (const p of pts.filter((q) => q.line)) expect(Math.abs(Math.abs(p.y) - 1)).toBeLessThan(1e-3); // top or bottom rim
    expect(new Set(pts.filter((q) => q.line).map((q) => q.line)).size).toBe(2);
  });

  it('rejects what is not a model', () => {
    expect(() => parseObj('hello')).toThrow(/Wavefront/);
  });

  it('the committed mug matches its model (regenerate after editing models/mug.obj)', () => {
    const file = JSON.parse(readFileSync('src/characters/mote/embodiment/objects/mug.json', 'utf8'));
    expect(file.points).toEqual(modelPoints(parseObj(readFileSync('models/mug.obj', 'utf8')), { budget: 300, angle: 40 }));
  });
});

describe('the gallery in the World (Laboratory)', () => {
  const step = (w: World, ms: number) => {
    for (let t = 0; t < ms; t += 16) w.tick(16);
  };
  function world() {
    const m = new Map<string, string>();
    const w = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) } });
    w.setViewport(1200, 800);
    w.dispatch({ type: 'command.wake' });
    step(w, 4000);
    return w;
  }

  it('a sign shows for a few seconds and ends on its own; nothing is logged', () => {
    const w = world();
    expect(w.previewDisplay('sign-star')).toBeNull();
    expect(w.displayPreviewing).toBe('sign-star');
    step(w, 600);
    expect(w.body.figureAmount).toBeGreaterThan(0.5);
    step(w, 3500);
    expect(w.displayPreviewing).toBeNull();
    expect(w.conversation).toHaveLength(0);
  });

  it('a 3D object turns for ten seconds, or until stopped', () => {
    const w = world();
    expect(w.previewDisplay('object-mug')).toBeNull();
    expect(w.objectShown).toBe('mug');
    step(w, 1500);
    expect(w.body.object3DAmount).toBeGreaterThan(0.8);
    w.stopDisplayPreview();
    expect(w.objectShown).toBeNull();
    w.previewDisplay('object-mug');
    step(w, 10200);
    expect(w.objectShown).toBeNull();
  });

  it('filing is previewed only when awake and idle; unknown ids and privacy stop are handled', () => {
    const w = world();
    expect(w.previewDisplay('ritual-filing')).toBeNull();
    step(w, 800);
    expect(w.body.filingDot).not.toBeNull();
    const asleep = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage: { getItem: () => null, setItem: () => {} } });
    expect(asleep.previewDisplay('ritual-filing')).toMatch(/awake and idle/);
    expect(w.previewDisplay('nope')).toMatch(/Unknown/);
    w.previewDisplay('object-brain');
    w.dispatch({ type: 'privacy.stop' });
    expect(w.displayPreviewing).toBeNull();
    expect(w.objectShown).toBeNull();
  });
});
