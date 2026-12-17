#!/usr/bin/env node
/**
 * Turn an original low-poly 3D model (Wavefront .obj) into a 3D object for Mote's dots.
 *
 *   node scripts/obj-to-points.mjs models/mug.obj --id mug [--budget 300] [--angle 40] [--out dir]
 *
 * Sharp edges (where the faces meet at more than --angle degrees, plus open borders) become
 * lines of evenly spaced dots, drawn like the brain's folds; about a fifth of the dots go on the
 * surfaces to hold the outline. Smooth edges are kept too ("outline"), with the directions of the
 * faces on either side, so the outline of a curved side can be drawn as the object turns.
 * Output: <out>/<id>.json, { id, source, points: [{x,y,z,line?}], outline: [[a(3), b(3), n1(3), n2(3)]] },
 * centred and scaled to about ±1 body unit, y up, z toward the viewer.
 *
 * Only original models, or ones with clear rights (docs/CULTURE.md, docs/DISPLAYS.md): the
 * source file and its provenance belong in the display registry. Deterministic: the same model
 * gives the same points.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';

export function parseObj(text) {
  const verts = [];
  const faces = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const [x, y, z] = line.slice(2).trim().split(/\s+/).map(Number);
      verts.push({ x, y, z });
    } else if (line.startsWith('f ')) {
      const idx = line
        .slice(2)
        .trim()
        .split(/\s+/)
        .map((t) => {
          const i = Number.parseInt(t.split('/')[0], 10);
          return i < 0 ? verts.length + i : i - 1;
        });
      if (idx.length >= 3 && idx.every((i) => i >= 0 && i < verts.length)) faces.push(idx);
    }
  }
  if (!verts.length || !faces.length) throw new Error('No vertices or faces found: is this a Wavefront .obj?');
  return { verts, faces };
}

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const len = (a) => Math.hypot(a.x, a.y, a.z);
const lerp3 = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Points for a model: lines along its sharp edges, plus a few on its surfaces. */
export function modelPoints({ verts, faces }, { budget = 300, angle = 40, surface = 0.2 } = {}) {
  // Centre and scale to about ±1 (largest half-extent = 1).
  const lo = { x: Infinity, y: Infinity, z: Infinity };
  const hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const v of verts) for (const k of ['x', 'y', 'z']) (lo[k] = Math.min(lo[k], v[k])), (hi[k] = Math.max(hi[k], v[k]));
  const mid = lerp3(lo, hi, 0.5);
  const half = Math.max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) / 2 || 1;
  const V = verts.map((v) => ({ x: (v.x - mid.x) / half, y: (v.y - mid.y) / half, z: (v.z - mid.z) / half }));

  // Face normals and areas (fan-triangulated).
  const tris = [];
  const normals = faces.map((f) => {
    let n = { x: 0, y: 0, z: 0 };
    for (let i = 1; i + 1 < f.length; i++) {
      const c = cross(sub(V[f[i]], V[f[0]]), sub(V[f[i + 1]], V[f[0]]));
      tris.push({ a: V[f[0]], b: V[f[i]], c: V[f[i + 1]], area: len(c) / 2 });
      n = { x: n.x + c.x, y: n.y + c.y, z: n.z + c.z };
    }
    const l = len(n) || 1;
    return { x: n.x / l, y: n.y / l, z: n.z / l };
  });

  // Edges and the faces on each side.
  const edges = new Map();
  faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      const e = edges.get(key) ?? { a: Math.min(a, b), b: Math.max(a, b), faces: [] };
      e.faces.push(fi);
      edges.set(key, e);
    }
  });
  const cosMax = Math.cos((angle * Math.PI) / 180);
  const sharp = [...edges.values()].filter((e) => {
    if (e.faces.length !== 2) return true; // an open border
    const [n1, n2] = e.faces.map((fi) => normals[fi]);
    return n1.x * n2.x + n1.y * n2.y + n1.z * n2.z < cosMax;
  });
  if (!sharp.length) throw new Error('No sharp edges: try a smaller --angle.');

  // Line groups: sharp edges that share a vertex are one line (a rim, a handle's edge).
  const parent = new Map();
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  for (const e of sharp) {
    for (const v of [e.a, e.b]) if (!parent.has(v)) parent.set(v, v);
    parent.set(find(e.a), find(e.b));
  }
  const groupOf = new Map();
  const group = (v) => {
    const r = find(v);
    if (!groupOf.has(r)) groupOf.set(r, groupOf.size + 1);
    return groupOf.get(r);
  };

  // Even spacing along the lines for the line share of the budget.
  const lineBudget = Math.max(8, Math.round(budget * (1 - surface)));
  const total = sharp.reduce((s, e) => s + len(sub(V[e.b], V[e.a])), 0);
  const step = total / lineBudget;
  const points = [];
  const seen = new Set();
  const key = (p) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`;
  for (const e of sharp) {
    const a = V[e.a];
    const b = V[e.b];
    const n = Math.max(1, Math.round(len(sub(b, a)) / step));
    const line = group(e.a);
    for (let i = 0; i <= n; i++) {
      const p = lerp3(a, b, i / n);
      const k = key(p);
      if (seen.has(k)) continue; // shared corners once
      seen.add(k);
      points.push({ x: +p.x.toFixed(4), y: +p.y.toFixed(4), z: +p.z.toFixed(4), line });
    }
  }
  // Trim to the line share, evenly.
  const lines = points.length > lineBudget ? points.filter((_, i) => Math.floor((i * lineBudget) / points.length) !== Math.floor(((i - 1) * lineBudget) / points.length)) : points;

  // Surface dots, area-weighted and deterministic, to hold the outline.
  const rand = rng(0x51f0);
  const areaSum = tris.reduce((s, t) => s + t.area, 0) || 1;
  const surf = [];
  const want = Math.max(0, budget - lines.length);
  for (let i = 0; i < want; i++) {
    let r = rand() * areaSum;
    let t = tris[0];
    for (const tri of tris) {
      r -= tri.area;
      if (r <= 0) {
        t = tri;
        break;
      }
    }
    let u = rand();
    let v = rand();
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const p = { x: t.a.x + (t.b.x - t.a.x) * u + (t.c.x - t.a.x) * v, y: t.a.y + (t.b.y - t.a.y) * u + (t.c.y - t.a.y) * v, z: t.a.z + (t.b.z - t.a.z) * u + (t.c.z - t.a.z) * v };
    surf.push({ x: +p.x.toFixed(4), y: +p.y.toFixed(4), z: +p.z.toFixed(4) });
  }
  return [...lines, ...surf];
}

/**
 * Smooth edges (between two faces, not sharp, not flat): where one face turns toward the viewer
 * and the other away, the edge is on the outline. Each: [ax,ay,az, bx,by,bz, n1(3), n2(3)].
 */
export function modelOutline({ verts, faces }, { angle = 40 } = {}) {
  const lo = { x: Infinity, y: Infinity, z: Infinity };
  const hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const v of verts) for (const k of ['x', 'y', 'z']) (lo[k] = Math.min(lo[k], v[k])), (hi[k] = Math.max(hi[k], v[k]));
  const mid = lerp3(lo, hi, 0.5);
  const half = Math.max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) / 2 || 1;
  const V = verts.map((v) => ({ x: (v.x - mid.x) / half, y: (v.y - mid.y) / half, z: (v.z - mid.z) / half }));
  const normals = faces.map((f) => {
    let n = { x: 0, y: 0, z: 0 };
    for (let i = 1; i + 1 < f.length; i++) {
      const c = cross(sub(V[f[i]], V[f[0]]), sub(V[f[i + 1]], V[f[0]]));
      n = { x: n.x + c.x, y: n.y + c.y, z: n.z + c.z };
    }
    const l = len(n) || 1;
    return { x: n.x / l, y: n.y / l, z: n.z / l };
  });
  const edges = new Map();
  faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      const e = edges.get(key) ?? { a, b, faces: [] };
      e.faces.push(fi);
      edges.set(key, e);
    }
  });
  const cosMax = Math.cos((angle * Math.PI) / 180);
  const r = (v) => +v.toFixed(4);
  const out = [];
  for (const e of edges.values()) {
    if (e.faces.length !== 2) continue;
    const [n1, n2] = e.faces.map((fi) => normals[fi]);
    const d = n1.x * n2.x + n1.y * n2.y + n1.z * n2.z;
    if (d < cosMax || d > 0.9995) continue; // sharp (already a line) or flat (never an outline)
    const a = V[e.a];
    const b = V[e.b];
    out.push([a.x, a.y, a.z, b.x, b.y, b.z, n1.x, n1.y, n1.z, n2.x, n2.y, n2.z].map(r));
  }
  return out;
}

function main(argv) {
  const args = argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a));
  const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  if (!file) {
    console.error('Usage: node scripts/obj-to-points.mjs model.obj --id name [--budget 300] [--angle 40] [--out src/characters/mote/embodiment/objects]');
    process.exit(1);
  }
  const id = opt('id', basename(file).replace(/\.obj$/i, ''));
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('--id: lowercase letters, digits and dashes only');
  const model = parseObj(readFileSync(file, 'utf8'));
  const points = modelPoints(model, { budget: Number(opt('budget', 300)), angle: Number(opt('angle', 40)) });
  const outline = modelOutline(model, { angle: Number(opt('angle', 40)) });
  const out = opt('out', 'src/characters/mote/embodiment/objects');
  mkdirSync(out, { recursive: true });
  const dest = join(out, `${id}.json`);
  writeFileSync(dest, `${JSON.stringify({ id, source: file.replace(/\\/g, '/'), points, outline })}\n`);
  console.log(`${dest}: ${points.length} points (${points.filter((p) => p.line).length} on lines), ${outline.length} outline edges`);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv);
